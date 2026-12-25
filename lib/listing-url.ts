export function linkedInJobId(url?: URL) {
  if (!url || !/(?:^|\.)linkedin\.com$/i.test(url.hostname)) return "";
  return url.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d+)\/?$/i)?.[1] || "";
}

/** An explicit re-import can repair the old page capture without losing edits. */
export function unchangedLinkedInDescription(
  record: { listingUrl: string; snapshotText?: string; snapshotSource?: string },
  description: string,
) {
  return record.snapshotSource === "page" && Boolean(record.snapshotText?.trim()) &&
    description.trim() === record.snapshotText?.trim() && URL.canParse(record.listingUrl) &&
    Boolean(linkedInJobId(new URL(record.listingUrl)));
}

export function normalizedListingUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.*|source|ref|referrer|gh_src)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/$/, "");
    return url.toString().replace(/\/$/, "");
  } catch { return value.trim(); }
}
