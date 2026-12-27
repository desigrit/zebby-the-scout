const brands = new Map([
  ["careersatdoordash", "DoorDash"], ["doordash", "DoorDash"], ["doordashusa", "DoorDash"],
  ["lifeatcanva", "Canva"], ["metacareers", "Meta"], ["redditinc", "Reddit"],
]);
const hosted = /^(?:(?:job-)?boards\.greenhouse\.io|jobs\.(?:eu\.)?lever\.co|jobs\.ashbyhq\.com)$/;
const opaque = /^(?:[\d,\s]+|[a-f\d-]{18,}|[a-z\d_-]{24,})$/i;
const locale = /^[a-z]{2}(?:-[a-z]{2})?$/i;

function words(value: string) {
  return value.replace(/["“”]/g, "").replace(/[_-]+/g, " ").trim().replace(/\s+/g, " ")
    .replace(/(^|\s)\p{L}/gu, letter => letter.toUpperCase());
}

function company(url: URL) {
  const domain = url.hostname.split(".");
  let name = domain.at(-2) || domain[0];
  if (/^(?:co|com|org|net)$/.test(name) && domain.length > 2) name = domain.at(-3)!;
  if (hosted.test(url.hostname)) {
    const tenant = url.pathname.split("/")[1];
    name = tenant === "embed" ? url.searchParams.get("for") || name : tenant || name;
  } else if (url.hostname.endsWith(".myworkdayjobs.com")) name = domain[0];
  else if (url.hostname === "atoz.amazon") name = "amazon";
  return brands.get(name.toLowerCase()) || words(name);
}

export function companyFromUrl(value: string) {
  return URL.canParse(value) ? company(new URL(value)) : "";
}

// Keep presentation independent of the saved URL, including its filters and fragment.
export function boardLabel(value: string): string {
  try {
    const url = new URL(value), name = company(url);
    const path = url.pathname.split("/").filter(Boolean).map(part => decodeURIComponent(part));
    const params = new URLSearchParams(url.search);
    const hash = url.hash.split("?")[1];
    if (hash) for (const [key, item] of new URLSearchParams(hash)) params.append(key, item);
    const segments = [name];
    function add(part: string) {
      const label = words(part);
      if (label && !opaque.test(part) && !segments.some(item => item.toLowerCase() === label.toLowerCase())) segments.push(label);
    }
    if (hosted.test(url.hostname) || url.hostname.endsWith(".myworkdayjobs.com")) {
      add("Jobs");
    } else {
      if (locale.test(path[0] || "")) path.shift();
      if (url.hostname.startsWith("jobs.") && !path.some(part => /^(jobs|careers)$/i.test(part))) add("Jobs");
      for (const part of path) {
        if (/^(?:index\.html?|about|company|applications)$/i.test(part)) continue;
        if (/^jobs$/i.test(part) && segments.includes("Careers")) continue;
        add(part);
      }
      if (segments.length === 1) add(url.hostname.split(".").includes("careers") ? "Careers" : "Jobs");
    }
    // Prefer the most specific role or team. Locations, pagination, tracking
    // parameters and opaque IDs stay in the original link.
    if (url.hostname.replace(/^www\./, "") === "motional.com" && params.get("search")?.trim()) {
      add("Search");
    } else {
      const fields = [...params];
      for (const key of ["subteam", "q", "query", "search", "keywords", "keyword", "function", "role", "job", "teams", "team", "department", "category"]) {
        const values = fields.filter(([k]) => k.toLowerCase() === key).flatMap(([, v]) => v.split("|"))
          .map(v => v.trim()).filter(v => v && !opaque.test(v) && !/[{}[\]<>]/.test(v));
        if (values.length) { add(values.join(", ")); break; }
      }
    }
    return segments.join(" · ");
  } catch {
    return "Board link";
  }
}
