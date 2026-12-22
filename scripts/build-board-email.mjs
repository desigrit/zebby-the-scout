import sharp from "sharp";
import { readFile } from "node:fs/promises";

export async function emailArtwork() {
  const [brand, bridge, logos] = await Promise.all([
    sharp("public/brand-icon.png").resize(96, 96).png().toBuffer(),
    sharp("build/board-digest-bridge.svg").png().toBuffer(),
    readFile("public/company-logos/artwork.bin"),
  ]);
  return { brand: brand.toString("base64"), bridge: bridge.toString("base64"), logos: logos.toString("base64") };
}
