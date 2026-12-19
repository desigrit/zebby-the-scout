// Build the offline Android catalog. See README.md for the source revisions.
import { deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const sources = resolve(process.argv[2] || '.')
const require = createRequire(join(sources, 'package.json'))
const sharp = require('sharp')
const { getIconSlug } = require('simple-icons/sdk')
const revision = '875d71c5a8e4aa90a33f8b3ea15b8945de9cc183'
const root = join(sources, 'logos-' + revision)
const simple = join(sources, 'node_modules/simple-icons')
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const logos = json(join(root, 'logos.json'))
const icons = json(join(simple, 'data/simple-icons.json'))
assert.equal(json(join(simple, 'package.json')).version, '16.41.0')
assert.equal(sharp.versions.sharp, '0.34.5')
const out = fileURLToPath(new URL('../app/src/main/assets/', import.meta.url))
const vectors = readFileSync(join(sources, 'simple-data.json'))
const sha = data => createHash('sha256').update(data).digest('hex')
assert.equal(sha(vectors), '529bed9e0c92a79f4b51a2939a960a2e6dd316cae2e0c22fa7db970e804620c6')
const catalog = JSON.parse(vectors)
assert.ok(catalog.width === 24 && catalog.height === 24)
const entries = new Map()
const normalize = name => name.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
function register(name, file, source, aliases, color) {
  const key = normalize(name)
  const entry = entries.get(key) ?? { name, aliases: new Set(), versions: [] }
  for (const alias of aliases) if (alias) entry.aliases.add(alias)
  entry.versions.push({ file, source, color })
  entries.set(key, entry)
}
for (const logo of logos) {
  const file = logo.files.find(x => x.endsWith('-icon.svg')) || logo.files[0]
  register(logo.name, join(root, 'logos', file), 'logos/' + file, [logo.shortname])
}
// The library has seven pairs of identically titled marks. Preserve the second
// symbol under its qualified name instead of silently dropping it.
const qualified = {
  backstage_casting: 'Backstage Casting', graphite_editor: 'Graphite Editor',
  handshake_protocol: 'Handshake Protocol', hive_blockchain: 'Hive Blockchain',
  mongoosedotws: 'Mongoose.ws', spring_creators: 'Spring Creators', uniqlo_ja: 'Uniqlo Japan'
}
for (const icon of icons) {
  const slug = getIconSlug(icon)
  const a = icon.aliases ?? {}
  const body = catalog.icons[slug.replaceAll('_', '-')].body
  const path = body.match(/^<path fill="currentColor" d="([A-Za-z0-9., -]+)"\s*\/>$/)?.[1]
  assert.ok(path, slug)
  register(qualified[slug] ?? icon.title, path, 'simple-icons/' + slug + '.svg',
    [...a.aka ?? [], ...Object.values(a.loc ?? {}), ...(a.dup ?? []).map(x => x.title)], icon.hex)
}

const backdrop = luma => luma < 105 ? 'light' : luma > 173 ? 'dark' : 'auto'
async function render(entry) {
  // Prefer a full-color symbol to a wordmark. If only a wide wordmark
  // is available, use the compact Simple Icons equivalent where possible.
  for (const asset of entry.versions) {
    if (asset.color) {
      // Compress each path separately so Android can seek straight to a single logo.
      assert.ok(asset.file.length <= 65536)
      const bytes = deflateSync(asset.file, { level:9 })
      const [r, g, b] = asset.color.match(/../g).map(value => parseInt(value, 16))
      return { bytes, color:asset.color, source:asset.source,
        background:backdrop(.2126*r + .7152*g + .0722*b) }
    }
    const svg = readFileSync(asset.file, 'utf8')
    const image = sharp(Buffer.from(svg), { density: 144 })
    const { width, height } = await image.metadata()
    if (asset !== entry.versions.at(-1) && width > 1.85 * height) continue
    const raw = await image.resize(64, 64, { fit:'contain', background:'#00000000' })
      .ensureAlpha().raw().toBuffer()
    let weight = 0, luma = 0
    for (let i = 0; i < raw.length; i += 4) {
      const alpha = raw[i + 3]
      weight += alpha
      luma += alpha * (raw[i] * .2126 + raw[i + 1] * .7152 + raw[i + 2] * .0722)
    }
    assert.ok(weight > 0, 'Empty mark: ' + asset.source)
    const bytes = await sharp(raw, { raw: { width:64, height:64, channels:4 } })
      .webp({ lossless:true, effort:4 }).toBuffer()
    const background = backdrop(luma / weight)
    return { bytes, background, source:asset.source }
  }
}

const rows = [], chunks = [], records = [...entries.values()]
const included = new Set()
let offset = 0
for (let i = 0; i < records.length; i += 12) {
  const batch = records.slice(i, i + 12)
  const result = await Promise.all(batch.map(render))
  result.forEach((mark, j) => {
    const { name, aliases } = batch[j]
    const { bytes, background, source, color } = mark
    const fields = [offset, bytes.length, background, color ?? '-',
      source, name, ...[...aliases].filter(a => normalize(a) !== normalize(name))]
    assert.ok(fields.every(x => !/[\n\t\r]/.test(x)))
    rows.push(fields.join('\t'))
    included.add(source)
    chunks.push(bytes)
    offset += bytes.length
  })
}
const pack = Buffer.concat(chunks)
const header = [sha(pack), pack.length, rows.length].join('\t')
mkdirSync(out, { recursive:true })
writeFileSync(join(out, 'employer-logos.tsv'), [header, ...rows, ''].join('\n'))
writeFileSync(join(out, 'employer-logos.zlogos'), pack)

// Carry source and license references alongside the offline artwork.
const notices = [
  'SVG Logos (color artwork rendered at 64 px)',
  'https://github.com/gilbarbara/logos/tree/' + revision,
  'Simple Icons 16.41.0 (brand colors and source metadata)',
  'https://github.com/simple-icons/simple-icons/tree/16.41.0',
  'Iconify Simple Icons 1.2.107 (vector paths)',
  'https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json',
  'The collection licenses are CC0-1.0. Individual logos belong to their respective owners.',
  '', 'Simple Icons artwork, sources and individual license references', ''
]
for (const icon of icons) {
  const source = 'simple-icons/' + getIconSlug(icon) + '.svg'
  if (!included.has(source)) continue
  const type = icon.license?.type
  const licenseUrl = icon.license?.url || (type && 'https://spdx.org/licenses/' + type + '.html')
  notices.push([source, icon.source, type, licenseUrl, icon.guidelines].filter(Boolean).join(' | '))
}
writeFileSync(join(out, 'employer-logo-notices.txt'), notices.join('\n') + '\n')
console.log({ svgLogos: logos.length, simpleIcons: icons.length, records: records.length,
  bytes:pack.length, digest:sha(pack) })
