import cities from "./catalog.json" with { type: "json" };
import type { DigestListing } from "../../shared/board-digest.ts";

// Fold punctuation and Latin accents, keeping non-Latin scripts intact.
function words(label: string) {
  return label.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

const index = new Map<string, string | null>();
let longest = 0;
function register(value: string, id: string | null) {
  const tokens = words(value);
  const key = tokens.join(" ");
  if (!key || (index.has(key) && index.get(key) !== id)) throw new Error("Ambiguous city alias: " + value);
  index.set(key, id);
  longest = Math.max(longest, tokens.length);
}
for (const city of cities) {
  for (const label of [city.name, ...city.aliases ?? []]) register(label, city.id);
}
// Don't illustrate a different place with the same name. A later city can
// still match, including one in the same location field.
for (const label of ["New York State", "State of New York", "London Ontario", "London ON",
  "Portland Maine", "Portland ME", "Paris TX", "Paris Texas", "Vancouver WA", "Vancouver Washington",
  "Melbourne FL", "Melbourne Florida", "Arlington TX", "Arlington Texas", "Mexico City Beach"]) {
  register(label, null);
}

export function firstCity(listings: readonly Pick<DigestListing, "location">[]): string | undefined {
  for (const {location} of listings) {
    for (const place of location.split(/[;|/•·\n]/)) {
      const tokens = words(place);
      for (let i = 0; i < tokens.length; i++) {
        // Prefer the most specific name starting here, never a later city.
        for (let end = Math.min(i + longest, tokens.length); end > i; end--) {
          const hit = index.get(tokens.slice(i, end).join(" "));
          if (hit) return hit;
          if (hit === null) {
            i = end - 1;
            break;
          }
        }
      }
    }
  }
}
