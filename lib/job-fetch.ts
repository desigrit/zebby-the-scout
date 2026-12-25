import { lookup } from "node:dns/promises";
import { load } from "cheerio";
import { Agent, fetch as safeFetch } from "undici";
import { isPublicAddress } from "./public-address.ts";
import { normalizeJobText } from "./job-text.ts";
import { atlassianJobContent } from "./atlassian-job.ts";
import { linkedInJobContent } from "./linkedin-job.ts";
import {
  companyFromBoardName,
  detailsFromAshby,
  detailsFromGreenhouse,
  detailsFromHtml,
  detailsFromLever,
  emptyJobDetails,
  mergeJobDetails,
  type JobDetails,
} from "./job-details.ts";

const MAX_BYTES = 4_000_000;
const MAX_DESCRIPTION_CHARS = 80_000;
export function publicHttpsUrl(value: string, ownHost: string): URL {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    host === ownHost || !host.includes(".") || !/^[a-z0-9.-]+$/.test(host) ||
    /^\d+(?:\.\d+){3}$/.test(host) ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|lan)$/.test(host)
  ) {
    throw new Error("Use a public HTTPS job listing link to fill details.");
  }
  return url;
}

async function readBounded(response: Awaited<ReturnType<typeof safeFetch>>): Promise<string> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BYTES) throw new Error("The listing is too large to read.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new Error("The listing is too large to read.");
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function readListingResponse(response: Awaited<ReturnType<typeof safeFetch>>, url: URL) {
  // Cloudflare marks verification responses explicitly, including challenges
  // returned with a successful HTTP status. They must never become job content.
  const challenged = response.headers.get("cf-mitigated")?.toLowerCase() === "challenge";
  if (!response.ok || challenged) {
    await response.body?.cancel();
    const message = challenged
      ? "This site requires browser verification. Open the listing in your browser and paste the job description into Zebby."
      : response.status === 403
        ? "This site blocked automatic import. Open the listing in your browser and paste the job description into Zebby."
        : "The listing could not be read.";
    // Error causes are captured by the diagnostic log. Keep URLs, cookies and
    // challenge HTML out of the log; the hostname and response status suffice.
    throw new Error(message, { cause: new Error(
      `Job listing response: host=${url.hostname}, status=${response.status}, browserVerification=${challenged}`,
    ) });
  }
  return { body: await readBounded(response), contentType: response.headers.get("content-type") || "" };
}

async function fetchText(url: URL, signal: AbortSignal, ownHost: string, accept: string) {
  let current = url;
  for (let redirects = 0; redirects < 4; redirects++) {
    publicHttpsUrl(current.href, ownHost);
    const addresses = await lookup(current.hostname, { all: true });
    if (!addresses.length || addresses.some((item) => !isPublicAddress(item.address))) {
      throw new Error("Use a public HTTPS job listing link to fill details.");
    }
    const chosen = addresses.find((item) => item.family === 4) || addresses[0];
    // Pin the checked address so a second DNS answer cannot reach a private endpoint.
    const agent = new Agent({
      connect: {
        autoSelectFamily: false,
        lookup: (_hostname, _options, callback) => callback(null, chosen.address, chosen.family),
      },
    });
    try {
      const response = await safeFetch(current.href, {
        method: "GET",
        redirect: "manual",
        signal,
        // Keep compression within the reliably decoded formats in our desktop
        // runtime. Amazon's zstd response was silently truncated at 1 KB.
        headers: { Accept: accept, "Accept-Encoding": "gzip, deflate" },
        dispatcher: agent,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) throw new Error("The listing redirected without a destination.");
        current = publicHttpsUrl(new URL(location, current).href, ownHost);
        continue;
      }
      return await readListingResponse(response, current);
    } finally {
      await agent.close();
    }
  }
  throw new Error("The listing redirected too many times.");
}

type Platform = { kind: "lever" | "greenhouse" | "ashby"; endpoint: URL; board: string };

function platformFor(url: URL): Platform | null {
  const path = url.pathname.split("/").filter(Boolean);
  if ((url.hostname === "jobs.lever.co" || url.hostname === "jobs.eu.lever.co") && path.length >= 2) {
    const apiHost = url.hostname === "jobs.eu.lever.co" ? "api.eu.lever.co" : "api.lever.co";
    return {
      kind: "lever", board: path[0],
      endpoint: new URL(`https://${apiHost}/v0/postings/${encodeURIComponent(path[0])}/${encodeURIComponent(path[1])}`),
    };
  }
  if (url.hostname === "boards.greenhouse.io" || url.hostname === "job-boards.greenhouse.io") {
    const board = path[0] === "embed" ? url.searchParams.get("for") : path[0];
    const id = path[0] === "embed" ? url.searchParams.get("token") : path[1] === "jobs" ? path[2] : null;
    if (board && id && /^\d+$/.test(id)) {
      return {
        kind: "greenhouse", board,
        endpoint: new URL(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${id}`),
      };
    }
  }
  if (url.hostname === "jobs.ashbyhq.com" && path.length >= 2) {
    return {
      kind: "ashby", board: path[0],
      endpoint: new URL(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(path[0])}`),
    };
  }
  return null;
}

export function formattedJobText(value: string, html = false): string {
  return normalizeJobText(value, html).replace(/\r\n?/g, "\n").trim().slice(0, MAX_DESCRIPTION_CHARS);
}

export function descriptionFromHtml(html: string, source?: URL): string {
  const $ = load(html);
  const linkedIn = linkedInJobContent($, source);
  if (linkedIn) {
    const description = formattedJobText(linkedIn.descriptionHtml, true);
    if (description.length >= 80) return description;
  }
  const scripts = $('script[type="application/ld+json"]').toArray().slice(0, 20);
  for (const script of scripts) {
    try {
      const root: unknown = JSON.parse($(script).html() || "");
      const queue: unknown[] = [root];
      for (let index = 0; index < queue.length && index < 100; index++) {
        const value = queue[index];
        if (Array.isArray(value)) { queue.push(...value); continue; }
        if (!value || typeof value !== "object") continue;
        const item = value as Record<string, unknown>;
        const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
        if (types.some((type) => typeof type === "string" && /(?:^|\/)JobPosting$/i.test(type)) &&
            typeof item.description === "string" && item.description.trim().length >= 80) {
          return formattedJobText(item.description);
        }
        for (const key of ["@graph", "mainEntity", "itemListElement"]) {
          if (linkedIn && key === "itemListElement") continue;
          if (item[key]) queue.push(item[key]);
        }
      }
    } catch { /* Continue with visible HTML. */ }
  }
  if (linkedIn) throw new Error("LinkedIn didn’t show the full listing. Open it and paste the description into Zebby.");
  const atlassian = atlassianJobContent($);
  if (atlassian) {
    const description = formattedJobText(atlassian.descriptionHtml, true);
    if (description.length >= 80) return description;
  }
  // Amazon renders the description and both qualification sections together,
  // followed by a separate sidebar for locations and recruiting categories.
  const selectors = ["#job-detail-body .content", "[itemprop='description']", "[data-testid*='job-description']",
    "[class*='job-description']", "[class*='jobDescription']", "article", "main", "body"];
  for (const selector of selectors) {
    const element = $(selector).first();
    if (!element.length) continue;
    // This is known HTML, even when its first element is a script or comment.
    const result = formattedJobText(element.html() || "", true);
    if (result.length >= 80) return result;
  }
  return "";
}

export function descriptionText(platform: Platform, data: unknown, url: URL): string {
  if (!data || typeof data !== "object") return "";
  const row = data as Record<string, unknown>;
  if (platform.kind === "lever") {
    const lists = Array.isArray(row.lists) ? row.lists : [];
    return [formattedJobText(String(row.description || row.descriptionPlain || "")),
      ...lists.map((entry) => {
        const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
        return `${item.text || ""}\n${formattedJobText(String(item.content || ""))}`.trim();
      })].filter(Boolean).join("\n\n").trim().slice(0, MAX_DESCRIPTION_CHARS);
  }
  if (platform.kind === "greenhouse") return formattedJobText(String(row.content || ""));
  const postings = Array.isArray(row.jobs) ? row.jobs : [];
  const slug = url.pathname.split("/").filter(Boolean)[1];
  const posting = postings.find((entry) => entry && typeof entry === "object" &&
    ((entry as Record<string, unknown>).slug === slug || (() => {
      try { return new URL(String((entry as Record<string, unknown>).jobUrl)).pathname.replace(/\/$/, "") === url.pathname.replace(/\/$/, ""); }
      catch { return false; }
    })()));
  const item = posting && typeof posting === "object" ? posting as Record<string, unknown> : {};
  return formattedJobText(String(item.descriptionHtml || item.descriptionPlain || ""));
}

export async function fetchJobPosting(value: string, ownHost = ""):
  Promise<{ details: JobDetails; text: string }> {
  const url = publicHttpsUrl(value, ownHost);
  const platform = platformFor(url);
  const timeout = AbortSignal.timeout(12_000);
  const [platformResult, htmlResult] = await Promise.allSettled([
    platform ? fetchText(platform.endpoint, timeout, ownHost, "application/json") : Promise.resolve(null),
    fetchText(url, timeout, ownHost, "text/html,application/xhtml+xml"),
  ]);
  let api = emptyJobDetails();
  let apiText = "";
  if (platform && platformResult.status === "fulfilled" && platformResult.value &&
      (platformResult.value.contentType.toLowerCase().includes("json") || platformResult.value.body.trimStart().startsWith("{"))) {
    try {
      const data: unknown = JSON.parse(platformResult.value.body);
      api = platform.kind === "lever" ? detailsFromLever(data)
        : platform.kind === "greenhouse" ? detailsFromGreenhouse(data) : detailsFromAshby(data, url);
      apiText = descriptionText(platform, data, url);
    } catch { /* The HTML page can still provide details. */ }
  }
  let html = emptyJobDetails();
  let htmlText = "";
  if (htmlResult.status === "fulfilled" && (htmlResult.value.contentType.toLowerCase().includes("html") ||
      /^\s*(?:<!doctype html|<html|<head|<body|<main|<article)/i.test(htmlResult.value.body))) {
    html = await detailsFromHtml(htmlResult.value.body, url);
    htmlText = descriptionFromHtml(htmlResult.value.body, url);
  }
  if (!apiText && !htmlText && !api.company && !api.title && !api.team && !api.locations &&
      htmlResult.status === "rejected") throw htmlResult.reason;
  const details = mergeJobDetails(api, html);
  if (platform && !details.company && (details.title || details.team || details.locations)) {
    details.company = companyFromBoardName(platform.board);
  }
  if (!apiText && !htmlText && !Object.values(details).some(Boolean)) {
    throw new Error("The listing returned no job details. Paste the job description to continue.");
  }
  return { details, text: (apiText || htmlText).slice(0, MAX_DESCRIPTION_CHARS) };
}
