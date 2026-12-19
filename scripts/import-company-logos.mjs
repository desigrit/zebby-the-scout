// Refresh the checked-in snapshot from a local Android source tree. No network or mobile SDK needed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { load } from "cheerio";
import sharp from "sharp";

const android = path.resolve(process.argv[2] || "android", "app/src/main");
const out = "public/company-logos";
const source = (file) => readFile(path.join(android, file), "utf8");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const data = await readFile(path.join(android, "assets/employer-logos.zlogos"));
const [header, ...rows] = (await source("assets/employer-logos.tsv")).trimEnd().split(/\r?\n/);
assert.equal(header, [sha(data), data.length, rows.length].join("\t"));
const logos = new Map();
const notes = [(await source("assets/employer-logo-notices.txt")).trimEnd(), "", "Additional artwork from the Android app"];

async function rasterize(svg) {
  return sharp(Buffer.from(svg), { density: 192 }).resize(64, 64, { fit: "contain", background: "#00000000" })
    .webp({ lossless: true }).toBuffer();
}

// Never ship live SVG markup. Render Android's path and gradient subset once at import.
function drawable(xml, id) {
  const $ = load(xml.replaceAll("android:", ""), { xmlMode: true });
  const width = $("vector").attr("viewportWidth");
  const height = $("vector").attr("viewportHeight");
  const color = (value) => value?.replace(/^#(..)(......)$/, "#$2$1");
  const attributes = (e, names) => Object.entries(names).map(([from, to]) =>
    `${to}="${e.attr(from)}"`).join(" ");
  const paths = $("path").toArray().map((node, i) => {
    const p = $(node);
    const g = p.find("gradient");
    let defs = "";
    let fill = color(p.attr("fillColor")) || "none";
    if (g.length) {
      const radial = g.attr("type") === "radial";
      const tag = radial ? "radialGradient" : "linearGradient";
      const coords = attributes(g, radial ? { centerX: "cx", centerY: "cy", gradientRadius: "r" }
        : { startX: "x1", startY: "y1", endX: "x2", endY: "y2" });
      const stops = g.find("item").toArray().map((item) =>
        `<stop offset="${$(item).attr("offset")}" stop-color="${color($(item).attr("color"))}"/>`).join("");
      defs = `<defs><${tag} id="g${i}" gradientUnits="userSpaceOnUse" ${coords}>${stops}</${tag}></defs>`;
      fill = `url(#g${i})`;
    }
    if (id === "amazon") {
      defs = '<defs><linearGradient id="ink" x1="0" y1="0" x2="0" y2="1"><stop offset=".70" stop-color="#222e3a"/><stop offset=".70" stop-color="#ff9900"/></linearGradient></defs>';
      fill = "url(#ink)";
    }
    return `${defs}<path d="${p.attr("pathData")}" fill="${fill}" fill-opacity="${p.attr("fillAlpha") || 1}" stroke="${color(p.attr("strokeColor")) || "none"}" stroke-width="${p.attr("strokeWidth") || 0}"/>`;
  });
  assert.ok(paths.length && !$("group,clip-path").length, id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${paths.join("")}</svg>`;
}

for (const row of rows) {
  const [offset, length, background, rgb, , name, ...aliases] = row.split("\t");
  let image = data.subarray(Number(offset), Number(offset) + Number(length));
  if (rgb !== "-") {
    const d = inflateSync(image).toString("ascii");
    assert.match(d, /^[a-z0-9., -]+$/i);
    assert.match(rgb, /^[0-9a-f]{6}$/i);
    image = await rasterize(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${d}" fill="#${rgb}"/></svg>`);
  }
  logos.set(name.normalize("NFKC").toLowerCase(), { image, background, names: [name, ...aliases] });
}
assert.equal(logos.size, rows.length);

// Keep the same priority and aliases as the 82 hand-picked mobile drawables.
const identity = await source("java/com/desigrit/zebby/ui/Identity.kt");
const names = [...identity.matchAll(/"([^"]+)" to R\.drawable\.employer_(\w+)/g)];
const light = new Set(["amazon", ...identity.split("val lightMat = setOf(")[1].split(")")[0].match(/[\w]+/g)]);
const dark = new Set(identity.split("val darkMat = setOf(")[1].split(")")[0].match(/(?<=employer_)\w+/g));
const folder = "res/drawable";
for (const file of (await readdir(path.join(android, folder))).sort()) {
  const id = file.match(/^employer_(\w+)\.xml$/)?.[1];
  if (!id) continue;
  const xml = await source(folder + "/" + file);
  const [name, ...aliases] = names.filter(([, , key]) => key === id).map(([, label]) => label);
  assert.ok(name, id);
  const labels = [...new Set([...(logos.get(name)?.names || [name]), ...aliases])];
  const background = light.has(id) ? "light" : dark.has(id) ? "dark" : "auto";
  logos.set(name, { image: await rasterize(drawable(xml, id)), background, names: labels });
  notes.push(`${name} | https://${xml.match(/Source: (github\.com\/\S+)/)[1]}`);
}

const spark = Array.from({ length: 6 }, (_, i) =>
  `<path fill="#f5b716" transform="rotate(${60 * i} 12 12)" d="M10.12 1.88C10.02.05 13.96.05 13.88 1.88L13.32 7.8C13.22 9.1 10.78 9.1 10.68 7.8Z"/>`).join("");
const workday = '<path fill="none" d="M1.6 9.2a11.6 11.6 0 0 1 20.8 0" stroke="#f79b36" stroke-width="2.2" stroke-linecap="round"/><path fill="#1874bc" d="M2 10h3.5l2.4 8.1 2.5-8.1h3.2l2.5 8.1 2.4-8.1H22l-4.1 12h-3.5L12 14.3 9.6 22H6.1z"/>';
for (const [name, art] of [["Walmart", spark], ["Workday", workday]]) {
  const image = await rasterize(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${art}</svg>`);
  logos.set(name.toLowerCase(), { names: [name], image, background: "auto" });
}
notes.push("", "Walmart and Workday marks from the Zebby desktop design.");

const pack = Buffer.concat([...logos.values()].map(entry => entry.image));
const entries = [...logos.values()].map(({ image, names, background }) =>
  JSON.stringify({ size: image.length, background, names }));
await mkdir(out, { recursive: true });
await writeFile(out + "/artwork.bin", pack);
await writeFile(out + "/index.json", `{"sha256":"${sha(pack)}","entries":[\n${entries.join(",\n")}\n]}\n`);
await writeFile(out + "/NOTICES.txt", notes.join("\n").replaceAll("\r", "") + "\n");
console.log(`${logos.size} logos, ${pack.length} bytes.`);
