import Fuse from "fuse.js";
import { z } from "zod";
import { boardUrl } from "../lib/board-identity";

type MotionalFilters = { search: string; departments: string[]; locations: string[] };
export type CareerSiteFeed = { url: string; endpoint: string; board: string } & (
  | { kind: "motional"; filters: MotionalFilters }
  | { kind: "doordash"; functions: string[] }
);

function supported(params: URLSearchParams, keys: string[]) {
  return [...params].every(([key, value]) => /^utm_/i.test(key) || key === "gh_src" ||
    (keys.includes(key) && params.getAll(key).length === 1 && value.length <= 500 && !value.includes("\uFFFD")));
}

// Use a feed only when every part of the saved search can be reproduced.
export function careerSiteFeed(url: URL): CareerSiteFeed | null {
  if (/^(?:www\.)?motional\.com$/.test(url.hostname) && /^\/open-positions\/?$/.test(url.pathname) &&
      supported(url.searchParams, []) && (!url.hash || /^#\/(?:\?[^#]*)?$/.test(url.hash))) {
    const params = new URLSearchParams(url.hash.slice(2));
    if (!supported(params, ["search", "department", "location"])) return null;
    const locations = (params.get("location") || "").split(",").filter(Boolean);
    if (locations.some(id => !/^\d+$/.test(id))) return null;
    return { kind: "motional", board: "Motional", url: url.href,
      endpoint: "https://boards-api.greenhouse.io/v1/boards/motional/jobs?content=true",
      filters: { search: params.get("search") || "", locations,
        departments: (params.get("department") || "").split(",").filter(Boolean) } };
  }
  if (/^(?:www\.)?careersatdoordash\.com$/.test(url.hostname) && /^\/job-search\/?$/.test(url.pathname) &&
      !url.hash && supported(url.searchParams, ["function"])) {
    const functions = (url.searchParams.get("function") || "").split("|").map(value => value.trim().toLowerCase()).filter(Boolean);
    if (url.searchParams.has("function") && !functions.length) return null;
    return { kind: "doordash", board: "DoorDash", url: url.href,
      endpoint: "https://boards-api.greenhouse.io/v1/boards/doordashusa/jobs", functions };
  }
  return null;
}

const id = z.number().int().positive().safe();
const job = z.object({
  id, internal_job_id: id.nullable(), title: z.string().trim().min(1), absolute_url: z.string(),
  location: z.object({ name: z.string() }),
  metadata: z.array(z.object({ name: z.string(), value: z.unknown() })),
});
const motionalJob = job.extend({ content: z.string(), offices: z.array(z.object({ id })) });
const inventory = z.object({ meta: z.object({ total: z.number().int().nonnegative().max(10000) }),
  jobs: z.array(z.unknown()).max(10000) });

function field(post: z.infer<typeof job>, name: string) {
  const entries = post.metadata.filter(entry => entry.name === name);
  if (entries.length !== 1 || typeof entries[0].value !== "string" || !entries[0].value.trim()) {
    throw new Error("The job feed did not confirm the saved filters.");
  }
  return entries[0].value.trim();
}

export function careerSiteListings(feed: CareerSiteFeed, response: unknown) {
  const { jobs, meta } = inventory.parse(response);
  const ids = new Set<number>();
  function validate(post: z.infer<typeof job>) {
    if (ids.has(post.id)) throw new Error("The job feed repeated a listing ID.");
    ids.add(post.id);
    return boardUrl(post.absolute_url);
  }
  if (jobs.length !== meta.total) throw new Error("The job feed returned an incomplete inventory.");
  if (feed.kind === "doordash") {
    return jobs.flatMap(row => {
      const post = job.parse(row), link = validate(post);
      if (link.href !== "https://job-boards.greenhouse.io/doordashusa/jobs/" + post.id) {
        throw new Error("DoorDash returned an unexpected listing link.");
      }
      if (post.internal_job_id === null) return [];
      const department = field(post, "Job Family");
      if (feed.functions.length && !feed.functions.includes(department.toLowerCase())) return [];
      return [{ url: link.href, title: post.title, department, location: post.location.name }];
    });
  }

  const { locations, departments, search } = feed.filters, seen = new Set<number>();
  // Motional applies its office and department filters before grouping multi-office
  // posts. Search the same title and description fields as the careers page.
  const filtered = jobs.flatMap(row => {
    const post = motionalJob.parse(row), link = validate(post);
    if (link.origin !== "https://motional.com" || !/^\/open-positions\/?$/.test(link.pathname) ||
        link.hash !== "#/" + post.id || (link.search && link.search !== "?gh_jid=" + post.id)) {
      throw new Error("Motional returned an unexpected listing link.");
    }
    if (post.internal_job_id === null) return [];
    const department = field(post, "Department (For Website)");
    if (locations.length && !post.offices.some(office => locations.includes(String(office.id)))) return [];
    if (departments.length && !departments.includes(department)) return [];
    if (seen.has(post.internal_job_id)) return [];
    seen.add(post.internal_job_id);
    return [{ url: "https://motional.com/open-positions" + link.hash, title: post.title,
      location: post.location.name, department, content: post.content }];
  });
  const results = search ? new Fuse(filtered, { threshold: 0.1, ignoreLocation: true,
    keys: [{ name: "title", weight: 0.9 }, { name: "content", weight: 0.1 }] }).search(search).map(hit => hit.item) : filtered;
  return results.map(({ url, title, department, location }) => ({ url, title, department, location }));
}
