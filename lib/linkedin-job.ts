import type { CheerioAPI } from "cheerio";

function jobId(url?: URL) {
  if (!url || !/(?:^|\.)linkedin\.com$/i.test(url.hostname)) return "";
  return url.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d+)\/?$/i)?.[1] || "";
}

/** Public LinkedIn job pages can omit JSON-LD and include other jobs inside main. */
export function linkedInJobContent($: CheerioAPI, source?: URL) {
  const canonical = $('link[rel="canonical"]').first().attr("href") || $('meta[property="og:url"]').first().attr("content");
  const requested = jobId(source);
  const listed = canonical && URL.canParse(canonical, source) ? jobId(new URL(canonical, source)) : "";
  if (!requested && !listed) return null;
  if (requested && listed && requested !== listed) {
    throw new Error("LinkedIn opened a different job. Paste the original description to continue.");
  }

  const layout = $(".top-card-layout, .topcard").first();
  const card = layout.length ? layout : $("body");
  const row = card.find(".topcard__flavor-row").first();
  const title = card.find("h1.top-card-layout__title, h1.topcard__title").first().text();
  const company = card.find(".topcard__org-name-link").first().text().trim() ||
    row.find(".topcard__flavor:not(.topcard__flavor--bullet)").first().text();
  const location = row.find(".topcard__flavor--bullet").first().text().trim() ||
    card.find(".topcard__flavor--bullet:not(.topcard__flavor--metadata)").first().text();
  const rich = $(".description__text .show-more-less-html__markup, .jobs-description__content .jobs-box__html-content, #job-details").first();
  const body = (rich.length ? rich : $(".description__text").first()).clone();
  body.find("button, form, script, style").remove();
  // LinkedIn interleaves bare text and bold headings with paragraph blocks.
  // Preserve those boundaries while keeping emphasis within a paragraph inline.
  body.children("p, ul, ol, h1, h2, h3, h4").before("<br>");
  return { title, company, location, descriptionHtml: "<div>" + (body.html() || "").trim() + "</div>" };
}
