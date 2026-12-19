import catalog from "../public/company-logos/index.json" with { type: "json" };

const normalize = (value: string) => value.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
const compact = (value: string) => value.normalize("NFD").replace(/[\p{M}\s\-‐‑’']/gu, "");
const suffix = /(?:[,\s]+(?:incorporated|inc|corporation|corp|llc|ltd|limited|plc|pbc|gmbh|sarl|pty|pvt)\.?)+$/;

// A job board's URL is often shared across employers. Only the company name identifies a logo.
export function createCompanyLookup(entries: readonly { names: readonly string[]; background: string }[]) {
  const exact = new Map<string, number>();
  const variants = new Map<string, number | null>();
  entries.forEach(({ names }, index) => {
    exact.set(normalize(names[0]), index);
    for (const name of names) {
      const key = compact(normalize(name));
      if (!key) continue;
      // A shared alias must never silently choose one company over another.
      variants.set(key, !variants.has(key) || variants.get(key) === index ? index : null);
    }
  });
  return (company: string) => {
    const name = normalize(company);
    const base = name.replace(suffix, "");
    const id = exact.get(name) ?? exact.get(base) ?? variants.get(compact(name)) ?? variants.get(compact(base));
    return id == null ? null : { src: `./company-logos/${id}.webp`, background: entries[id].background };
  };
}

let lookup: ReturnType<typeof createCompanyLookup> | undefined;
export function companyLogo(company: string) {
  lookup ??= createCompanyLookup(catalog.entries);
  return lookup(company);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function companyInitial(company: string) {
  const first = graphemes.segment(company.trim()).containing(0)?.segment;
  return first ? graphemes.segment(first.toUpperCase()).containing(0)?.segment : "?";
}
