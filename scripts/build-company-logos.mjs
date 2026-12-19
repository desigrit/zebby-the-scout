import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import catalog from "../public/company-logos/index.json" with { type: "json" };

// Expand only at build time. Electron serves individual local images directly from app.asar.
export async function buildCompanyLogos(renderer) {
  const directory = join(renderer, "company-logos");
  const pack = await readFile(new URL("../public/company-logos/artwork.bin", import.meta.url));
  if (createHash("sha256").update(pack).digest("hex") !== catalog.sha256) {
    throw new Error("The company logo artwork does not match its index.");
  }
  await mkdir(directory, { recursive: true });
  let offset = 0;
  const images = catalog.entries.map(({ size }) => {
    const image = pack.subarray(offset, offset + size);
    if (image.length !== size || image.toString("ascii", 8, 12) !== "WEBP" || image.readUInt32LE(4) + 8 !== size) {
      throw new Error(`Invalid company logo at byte ${offset}.`);
    }
    offset += size;
    return image;
  });
  if (offset !== pack.length) throw new Error("Unindexed company logo artwork.");
  for (let i = 0; i < images.length; i += 32) {
    await Promise.all(images.slice(i, i + 32).map((image, n) => writeFile(join(directory, `${i + n}.webp`), image)));
  }
  await copyFile(new URL("../public/company-logos/NOTICES.txt", import.meta.url), join(directory, "NOTICES.txt"));
}
