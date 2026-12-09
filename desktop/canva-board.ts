import { z } from "zod";
import type { BoardCandidate } from "../shared/boards";

export const canvaPostings = "https://api.smartrecruiters.com/v1/companies/Canva/postings";

export function isCanvaSearch(url: URL) {
  return ["www.lifeatcanva.com", "lifeatcanva.com"].includes(url.hostname) && /^\/en\/jobs\/?$/.test(url.pathname);
}

export function usesCanvaFeed(url: URL) {
  if (!isCanvaSearch(url) || (url.hash && url.hash !== "#results")) return false;
  return [...url.searchParams].every(([key, value]) =>
    key === "search" && value.trim() === "" || /^(?:page|pagesize)$/.test(key) && /^[1-9]\d*$/.test(value) || /^utm_/i.test(key));
}

const posting = z.object({
  id: z.string().regex(/^\d+$/), name: z.string().trim().min(1), company: z.object({ identifier: z.literal("Canva") }),
  visibility: z.literal("PUBLIC"), location: z.object({ fullLocation: z.string().optional() }),
  department: z.object({ label: z.string().optional() }).optional(),
  customField: z.array(z.object({ fieldLabel: z.string(), valueLabel: z.string().optional() })).optional(),
});
const batch = z.object({
  offset: z.number().int().nonnegative(), totalFound: z.number().int().min(0).max(10000), content: z.array(posting).max(100),
});

// The careers page links to these public postings. Treat its results anchor,
// blank keyword and pagination as presentation only. Real search filters keep
// using their saved page, since the published inventory is company-wide.
export async function readCanvaPostings(read: (url: string) => Promise<unknown>): Promise<BoardCandidate[]> {
  const jobs: BoardCandidate[] = [], seen = new Set<string>();
  let expected: number | undefined;
  for (let pages = 0; pages < 100; pages++) {
    const url = new URL(canvaPostings);
    url.searchParams.set("limit", "100");
    url.searchParams.set("offset", String(jobs.length));
    const page = batch.parse(await read(url.href));
    expected ??= page.totalFound;
    if (page.offset !== jobs.length || page.totalFound !== expected || jobs.length + page.content.length > expected ||
        (!page.content.length && jobs.length < expected)) throw new Error("Canva returned an incomplete job list.");
    for (const job of page.content) {
      if (seen.has(job.id)) throw new Error("Canva repeated a posting during this check.");
      seen.add(job.id);
      const fields = job.customField || [];
      const specialties = ["Specialty", "Subspecialty"].map(label => fields.find(field => field.fieldLabel === label)?.valueLabel);
      const department = [...new Set([job.department?.label, ...specialties].filter(Boolean))].join(" / ").slice(0, 200);
      const title = job.name.slice(0, 300), location = (job.location.fullLocation || "").slice(0, 300);
      jobs.push({ id: "l" + jobs.length, url: "https://jobs.smartrecruiters.com/Canva/" + job.id, title, department, location,
        text: [title, department, location].filter(Boolean).join(" · ").slice(0, 600) });
    }
    if (jobs.length === expected) return jobs;
  }
  throw new Error("Canva returned too many pages to verify in one check.");
}
