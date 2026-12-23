import sharp from "sharp";
import { readFile } from "node:fs/promises";
import catalog from "../public/company-logos/index.json" with { type: "json" };

// Mail clients may discard WebP alpha. Render opaque, double-density PNGs
// once at build time, keeping the desktop and mobile artwork untouched.
const paper = "#fffefc";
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
        return sharp({ create: { width: 42, height: 42, channels: 3, background: paper } })
          .composite([{ input: mat }, { input: mark }]).removeAlpha().png().toBuffer();
      }
      return image.resize(42, 42).flatten({ background: paper }).png().toBuffer();
    });
    for (const png of await Promise.all(batch)) logos.push(png.toString("base64"));
  }
  if (offset !== archive.length) throw new Error("Incomplete company logo archive.");
  return logos;
}

export async function emailArtwork() {
  const [brand, bridge, logos] = await Promise.all([
    sharp("public/brand-icon.png").resize(96, 96).flatten({ background: "#f9f1e6" }).png().toBuffer(),
    sharp("build/board-digest-bridge.svg").png().toBuffer(),
    readFile("public/company-logos/artwork.bin"),
  ]);
  return { brand: brand.toString("base64"), bridge: bridge.toString("base64"), logos: await mailLogos(logos) };
}
