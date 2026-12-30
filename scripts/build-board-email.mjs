import sharp from "sharp";
import { readFile } from "node:fs/promises";
import catalog from "../public/company-logos/index.json" with { type: "json" };

import cities from "../credits-service/cities/catalog.json" with { type: "json" };
import { illustration } from "../credits-service/cities/illustrate.mjs";

// Convert WebP once, keeping transparent PNG corners in both appearances.
// White marks still need their own dark backing.
async function mailLogos(archive) {
  const logos = [];
  let offset = 0;
  for (let start = 0; start < catalog.entries.length; start += 16) {
    const batch = catalog.entries.slice(start, start + 16).map(async ({ size, background }) => {
      const image = sharp(archive.subarray(offset, offset + size));
      offset += size;
      if (background === "dark") {
        // A few marks are white. Give those a rounded ink backing for contrast.
        const mat = Buffer.from('<svg width="42" height="42"><rect width="42" height="42" rx="10" fill="#514a45"/></svg>');
        const mark = await image.resize(32, 32).png().toBuffer();
        return sharp({ create: { width: 42, height: 42, channels: 4, background: "#0000" } })
          .composite([{ input: mat }, { input: mark }]).png().toBuffer();
      }
      return image.resize(42, 42).ensureAlpha().png().toBuffer();
    });
    for (const png of await Promise.all(batch)) logos.push(png.toString("base64"));
  }
  if (offset !== archive.length) throw new Error("Incomplete company logo archive.");
  return logos;
}

async function cityPrints() {
  const prints = {};
  for (const city of cities) {
    if (!/^[a-z0-9-]+$/.test(city.id) || Object.hasOwn(prints, city.id)) throw new Error("Invalid city: " + city.id);
    const png = await sharp(await illustration(city)).resize(440).png({ palette: true, colours: 128 }).toBuffer();
    prints[city.id] = png.toString("base64");
  }
  return prints;
}

export async function emailArtwork() {
  const [brand, prints, logos] = await Promise.all([
    sharp("public/brand-icon.png").resize(96, 96).ensureAlpha().png().toBuffer(),
    cityPrints(),
    readFile("public/company-logos/artwork.bin").then(mailLogos),
  ]);
  return { brand: brand.toString("base64"), cities: prints, logos };
}
