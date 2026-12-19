// Validate every record and decoded image before packaging the Android app.
import { inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] || '.')
const sharp = createRequire(resolve(root, 'package.json'))('sharp')
const file = new URL('../app/src/main/assets/employer-logos.tsv', import.meta.url)
const data = readFileSync(new URL('employer-logos.zlogos', file))
const notices = readFileSync(new URL('employer-logo-notices.txt', file), 'utf8')
const [header, ...rows] = readFileSync(file, 'utf8').trimEnd().split(/\r?\n/)
const [digest, size, count] = header.split('\t')
assert.equal(createHash('sha256').update(data).digest('hex'), digest)
assert.equal(data.length, Number(size))
assert.equal(rows.length, Number(count))
const vectors = readFileSync(resolve(root, 'simple-data.json'))
assert.equal(createHash('sha256').update(vectors).digest('hex'), '529bed9e0c92a79f4b51a2939a960a2e6dd316cae2e0c22fa7db970e804620c6')
const catalog = JSON.parse(vectors)
const names = new Set()
let paths = 0
let end = 0
for (const row of rows) {
  const [offset, length, mat, color, source, title] = row.split('\t')
  assert.ok(Number(length) > 0 && Number(length) <= 65536)
  assert.match(mat, /^(auto|light|dark)$/)
  assert.match(source, /^(logos|simple-icons)\/[^/]+\.svg$/)
  assert.ok(!names.has(title))
  names.add(title)
  assert.equal(Number(offset), end)
  end += Number(length)
  let image = data.subarray(Number(offset), end)
  if (color !== '-') {
    paths++
    assert.ok(notices.includes(source + ' | '), source)
    assert.match(color, /^[0-9A-Fa-f]{6}$/)
    const path = inflateSync(image, { maxOutputLength:65536 }).toString('ascii')
    const slug = source.split('/')[1].slice(0, -4).replaceAll('_', '-')
    assert.equal(catalog.icons[slug].body.split(' d="')[1].split('"')[0], path)
    image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="64" height="64"><path d="' + path + '"/></svg>')
  }
  const { data:pixels, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject:true })
  assert.equal(info.width, 64)
  assert.equal(info.height, 64)
  assert.ok(pixels.some((v,i) => i % 4 === 3 && v > 0), title)
}
assert.equal(end, data.length)
console.log('Verified', rows.length - paths, 'color marks and', paths, 'vector paths.', digest)
