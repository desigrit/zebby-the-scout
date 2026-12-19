import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import test from "node:test";
import { companyInitial, companyLogo, createCompanyLookup } from "../lib/company-logos.ts";
import catalog from "../public/company-logos/index.json" with { type: "json" };

test("all bundled company names resolve locally to their own image", async () => {
  const pack = await readFile(new URL("../public/company-logos/artwork.bin", import.meta.url));
  assert.equal(createHash("sha256").update(pack).digest("hex"), catalog.sha256);
  assert.ok(catalog.entries.length >= 4291);
  let offset = 0;
  catalog.entries.forEach(({ names, background, size }, i) => {
    assert.deepEqual(companyLogo(names[0]), { src: `./company-logos/${i}.webp`, background }, names[0]);
    assert.ok(["auto", "light", "dark"].includes(background));
    assert.equal(pack.toString("ascii", offset + 8, offset + 12), "WEBP");
    assert.equal(pack.readUInt32LE(offset + 4) + 8, size);
    offset += size;
  });
  assert.equal(offset, pack.length);
});

test("aliases, legal suffixes, accents and spacing match without a domain lookup", () => {
  for (const [name, variant] of [
    ["Amazon", "Amazon.com, Inc."], ["Walmart", "WALMART INC"], ["Workday", "Workday, Inc."],
    ["Google", "Ｇｏｏｇｌｅ LLC"], ["Stripe", "  Stripe  "], ["Meta", "Meta Platforms, Inc."],
    ["Expedia", "Expedia Group"], ["Hugging Face", "Húgging-Face"], ["AWS", "Amazon Web Services"],
  ]) {
    assert.ok(companyLogo(name), name);
    assert.deepEqual(companyLogo(variant), companyLogo(name));
  }
  for (const value of ["", "Northstar Labs", "google.com", "https://jobs.example/google", "A Google Partner", "../1.webp"]) {
    assert.equal(companyLogo(value), null, value);
  }
});

test("full names beat ambiguous variants, unmatched rows use a single initial", () => {
  const find = createCompanyLookup([
    { names: ["Blue Sky", "Sky"], background: "auto" }, { names: ["BlueSky", "Sky"], background: "auto" },
  ]);
  assert.notEqual(find("Blue Sky").src, find("BlueSky").src);
  assert.equal(find("Blue-Sky"), null);
  assert.equal(find("Sky"), null);
  assert.equal(companyInitial("  northstar"), "N");
  assert.equal(companyInitial("🌱 Ventures"), "🌱");
  assert.equal(companyInitial("  "), "?");
});
