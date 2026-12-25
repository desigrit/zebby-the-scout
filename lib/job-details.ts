import { load } from "cheerio";
import { decodeJobEntities, normalizeJobText } from "./job-text.ts";
import { parseLocations, serializeLocations } from "./locations.ts";
import { atlassianJobContent } from "./atlassian-job.ts";
import { linkedInJobContent } from "./linkedin-job.ts";

export type JobDetails = {
  company: string;
  title: string;
  team: string;
  locations: string;
};

type Data = Record<string, unknown>;

export function emptyJobDetails(): JobDetails {
  return { company: "", title: "", team: "", locations: "" };
}

function record(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function text(value: unknown, max = 500): string {
  return typeof value === "string"
    ? decodeJobEntities(value).replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function named(value: unknown): string {
  return text(typeof value === "string" ? value : record(value).name);
}

function joinedLocations(values: unknown[]): string {
  return serializeLocations(values.flatMap((value) => typeof value === "string"
    ? parseLocations(decodeJobEntities(value)).map((location) => text(location)) : []));
}

export function detailsFromDescription(value: unknown): Pick<JobDetails, "team" | "locations"> {
  if (typeof value !== "string") return { team: "", locations: "" };
  const lines = normalizeJobText(value.slice(0, 200_000))
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim().replace(/^•\s+/, ""));
  let team = "";
  let locations = "";
  for (const line of lines) {
    if (!team) {
      const match = line.match(/^(?:Team|Department|Business Unit)(?:\s*:\s*|\s+-\s+)(.{2,80})$/i);
      if (match && !/[.!?]/.test(match[1])) team = text(match[1], 160);
    }
    if (!locations) {
      const match = line.match(/^(?:Location|Locations|Office Location)(?:\s*:\s*|\s+-\s+)(.{2,200})$/i);
      if (match) locations = joinedLocations([match[1]]);
    }
    if (team && locations) break;
  }
  return { team, locations };
}

function locationNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(locationNames);
  if (typeof value === "string") return [value];
  const place = record(value);
  if (!Object.keys(place).length) return [];
  const address = record(place.address);
  const parts = [address.addressLocality, address.addressRegion, address.addressCountry]
    .map(named)
    .filter(Boolean);
  const location = named(place.name) || text(place.address) || parts.join(", ");
  return location ? [location] : [];
}

export function mergeJobDetails(primary: JobDetails, fallback: JobDetails): JobDetails {
  const merged = {
    company: primary.company || fallback.company,
    title: primary.title || fallback.title,
    team: primary.team || fallback.team,
    locations: joinedLocations([primary.locations || fallback.locations]),
  };
  return separateTitleAndTeam(merged);
}

export function separateTitleAndTeam(details: JobDetails, linkedIn = false): JobDetails {
  const title = linkedIn ? details.title.replace(/\s+[-\u2013\u2014]\s+/, ", ") : details.title;
  const match = title.match(/^((?:(?:Senior|Sr\.?|Staff|Principal|Group|Lead|Associate|Technical|Director of|Head of|VP of|Vice President of)\s+)*(?:Product Manager|Product Management|Product Owner|Program Manager|Technical Program Manager|Growth Product Manager))(?:\s*,\s*)([^,]{2,80})$/i);
  if (!match) return details;
  const suffix = match[2].trim();
  if (linkedIn && /^(?:contract|full[- ]time|part[- ]time|temporary|internship)$/i.test(suffix)) return details;
  if (/^(?:remote|hybrid|onsite|on-site|united states|usa|us|canada|uk|[a-z .]+,\s*[a-z]{2})$/i.test(suffix)) return details;
  if (parseLocations(details.locations).some((location) =>
    location.toLowerCase() === suffix.toLowerCase() || location.split(",")[0].trim().toLowerCase() === suffix.toLowerCase())) return details;
  if (details.team && details.team.toLowerCase() !== suffix.toLowerCase()) return details;
  return { ...details, title: match[1].trim(), team: details.team || suffix };
}

function isJobPosting(value: Data) {
  const kinds = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  return kinds.some((kind) => typeof kind === "string" && /(?:^|\/)JobPosting$/i.test(kind));
}

function collectJobPostings(value: unknown, found: Data[], depth = 0) {
  if (depth > 5 || found.length >= 20) return;
  if (Array.isArray(value)) {
    for (const item of value) collectJobPostings(item, found, depth + 1);
    return;
  }
  const item = record(value);
  if (!Object.keys(item).length) return;
  if (isJobPosting(item)) found.push(item);
  for (const key of ["@graph", "mainEntity", "itemListElement"]) {
    if (item[key]) collectJobPostings(item[key], found, depth + 1);
  }
}

export function detailsFromStructuredData(value: unknown): JobDetails {
  const postings: Data[] = [];
  collectJobPostings(value, postings);
  const posting = postings[0];
  if (!posting) return emptyJobDetails();
  const remote = text(posting.jobLocationType).toLowerCase().includes("telecommute");
  const locationParts = locationNames(posting.jobLocation);
  const fromDescription = detailsFromDescription(posting.description);
  if (remote) {
    const required = locationNames(posting.applicantLocationRequirements).join(", ");
    locationParts.push(required ? `Remote (${required})` : "Remote");
  }
  return {
    company: named(posting.hiringOrganization).slice(0, 120),
    title: (text(posting.title) || text(posting.name)).slice(0, 160),
    team: (named(posting.employmentUnit) || named(posting.department) || named(posting.team) || fromDescription.team).slice(0, 160),
    locations: joinedLocations(locationParts) || fromDescription.locations,
  };
}

export function detailsFromLever(value: unknown): JobDetails {
  const posting = record(value);
  const categories = record(posting.categories);
  const fromDescription = detailsFromDescription(posting.descriptionPlain || posting.description);
  const locations = Array.isArray(categories.allLocations) && categories.allLocations.length
    ? categories.allLocations
    : [categories.location];
  if (text(posting.workplaceType).toLowerCase() === "remote") locations.push("Remote");
  return {
    company: "",
    title: text(posting.text, 160),
    team: (text(categories.team) || text(categories.department) || fromDescription.team).slice(0, 160),
    locations: joinedLocations(locations) || fromDescription.locations,
  };
}

export function detailsFromGreenhouse(value: unknown): JobDetails {
  const posting = record(value);
  const fromDescription = detailsFromDescription(posting.content);
  const metadata = Array.isArray(posting.metadata) ? posting.metadata.map(record) : [];
  const teamField = metadata.find((field) => /^team$/i.test(text(field.name)));
  const departmentField = metadata.find((field) => /^department$/i.test(text(field.name)));
  const departments = Array.isArray(posting.departments) ? posting.departments.map(named) : [];
  const offices = Array.isArray(posting.offices)
    ? posting.offices.map((office) => text(record(office).location) || named(office))
    : [];
  // The advertised location can include offices missing from the board's office
  // metadata, or specify Remote despite the company having physical offices.
  const advertisedLocation = named(posting.location);
  const details = separateTitleAndTeam({
    company: text(posting.company_name, 120),
    title: text(posting.title, 160),
    team: text(teamField?.value, 160),
    locations: joinedLocations(advertisedLocation ? [advertisedLocation] : offices) || fromDescription.locations,
  });
  // A department is often a broad recruiting category. Use the role-specific
  // title suffix first, while preserving an explicit Team custom field.
  return { ...details, team: (details.team || fromDescription.team || text(departmentField?.value) || departments[0] || "").slice(0, 160) };
}

export function detailsFromAshby(value: unknown, listingUrl: URL): JobDetails {
  const board = record(value);
  const jobs = Array.isArray(board.jobs) ? board.jobs.map(record) : [];
  const targetPath = listingUrl.pathname.replace(/\/(apply)?\/?$/i, "").toLowerCase();
  const posting = jobs.find((job) => {
    const jobUrl = text(job.jobUrl);
    if (!jobUrl) return false;
    try {
      return new URL(jobUrl).pathname.replace(/\/$/, "").toLowerCase() === targetPath;
    } catch {
      return false;
    }
  });
  if (!posting) return emptyJobDetails();
  const fromDescription = detailsFromDescription(posting.descriptionPlain || posting.descriptionHtml);
  const secondary = Array.isArray(posting.secondaryLocations)
    ? posting.secondaryLocations.map((item) => text(record(item).location))
    : [];
  const locations = [posting.location, ...secondary];
  if (posting.isRemote === true && !locations.some((item) => /remote/i.test(text(item)))) {
    locations.push("Remote");
  }
  return {
    company: "",
    title: text(posting.title, 160),
    team: (text(posting.team) || text(posting.department) || fromDescription.team).slice(0, 160),
    locations: joinedLocations(locations) || fromDescription.locations,
  };
}

export function companyFromBoardName(name: string) {
  return decodeJobEntities(name.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim()).slice(0, 120);
}

export async function detailsFromHtml(html: string, source?: URL): Promise<JobDetails> {
  const $ = load(html);
  const meta = new Map<string, string>();
  $("meta").each((_, element) => {
    const tag = $(element);
    const key = (tag.attr("property") || tag.attr("name") || tag.attr("itemprop") || "").toLowerCase();
    const value = tag.attr("content");
    if (key && value && !meta.has(key)) meta.set(key, value);
  });
  const pageTitle = $("title").first().text();
  const scripts = $('script[type="application/ld+json"]').toArray()
    .slice(0, 20)
    .map((element) => $(element).html() || "")
    .filter((script) => script.length <= 200_000);

  let structured = emptyJobDetails();
  for (const script of scripts) {
    try {
      const parsed = detailsFromStructuredData(JSON.parse(script));
      if (Object.values(parsed).filter(Boolean).length > Object.values(structured).filter(Boolean).length) {
        structured = parsed;
      }
    } catch {
      // A malformed JSON-LD block does not prevent other metadata from being used.
    }
  }
  const linkedIn = linkedInJobContent($, source);
  if (linkedIn) {
    const fromBody = detailsFromDescription(normalizeJobText(linkedIn.descriptionHtml, true));
    return separateTitleAndTeam({
      company: text(linkedIn.company, 120) || structured.company,
      title: text(linkedIn.title, 160) || structured.title,
      team: fromBody.team || structured.team,
      locations: joinedLocations([linkedIn.location]) || structured.locations || fromBody.locations,
    }, true);
  }
  const pick = (...keys: string[]) => keys.map((key) => meta.get(key)).find(Boolean) || "";
  const siteName = text(pick("job:company", "company", "og:site_name", "application-name"), 120);
  const genericSites = /^(greenhouse|lever|ashby|linkedin|indeed|workday)$/i;
  const headerTitle = text($(".job__title h1, #header .app-title").first().text(), 160);
  const headerLocations = $(".job__title .job__location, #header .location").toArray()
    .map((element) => $(element).text());
  const pageHeading = text(pick("job:title") || headerTitle || pick("og:title", "twitter:title") || pageTitle, 160);
  const genericHeading = /^(?:jobs?|careers?|open (?:roles|positions|jobs)|job openings|join our team|page not found)(?:\s*(?:[|:\-]|at)\s*.*)?$/i;
  const fromDescription = detailsFromDescription(normalizeJobText(html, true));
  const fallback: JobDetails = {
    company: genericSites.test(siteName) ? "" : siteName,
    title: genericHeading.test(pageHeading) ? "" : pageHeading,
    team: text(pick("job:team", "team", "job:department", "department"), 160) || fromDescription.team,
    locations: joinedLocations([pick("job:location", "job_location", "location")]) || joinedLocations(headerLocations) || fromDescription.locations,
  };
  const atlassian = atlassianJobContent($);
  if (atlassian) {
    fallback.company = "Atlassian";
    fallback.title = text(atlassian.title, 160);
    fallback.locations = joinedLocations(atlassian.locations) || fallback.locations;
    // A specific title suffix takes precedence over the broad recruiting category.
    const role = separateTitleAndTeam(fallback);
    fallback.title = role.title;
    fallback.team = role.team || text(atlassian.department, 160);
  }
  if (/^(?:www\.)?amazon\.jobs$/i.test(siteName) && $("#job-detail").length) {
    fallback.company = "Amazon";
    fallback.title = text($("#job-detail .apply-header h1.title").first().text(), 160) || fallback.title;
    fallback.locations ||= joinedLocations($("#job-detail-body .association.location-icon .association-content li")
      .toArray().map((element) => $(element).text()));
    // PMT is Amazon's product-manager technical title. Its comma suffix is the
    // specific team, whereas the sidebar category spans many unrelated teams.
    const role = fallback.title.match(/^((?:(?:Senior|Sr\.?|Principal|Lead)\s+)*PMT)\s*,\s*(.{2,80})$/i);
    const locationSuffix = role && (/^(remote|hybrid|onsite|on-site)$/i.test(role[2]) ||
      parseLocations(fallback.locations).some((location) => location.split(",")
        .some((part) => part.trim().toLowerCase() === role[2].toLowerCase())));
    if (role && !fallback.team && !locationSuffix) {
      fallback.title = role[1];
      fallback.team = role[2];
    }
  }
  return mergeJobDetails(structured, fallback);
}
