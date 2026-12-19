// Validate every record and decoded image before attaching the pack to an Android release.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] || '.')
const sharp = createRequire(resolve(root, 'package.json'))('sharp')
const file = new URL('../app/src/main/assets/employer-logos.tsv', import.meta.url)
const data = readFileSync(resolve(root, 'employer-logos.bin'))
const [header, ...rows] = readFileSync(file, 'utf8').trimEnd().split(/\r?\n/)
const [digest, size, vectorHash, vectorSize, count] = header.split('\t')
assert.equal(createHash('sha256').update(data).digest('hex'), digest)
assert.equal(data.length, Number(size))
assert.equal(rows.length, Number(count))
const vectors = readFileSync(resolve(root, 'simple-data.json'))
assert.equal(vectors.length, Number(vectorSize))
assert.equal(createHash('sha256').update(vectors).digest('hex'), vectorHash)
const catalog = JSON.parse(vectors)
const names = new Set()
const samples = []
let end = 0
for (const row of rows) {
  const [offset, length, mat, color, source, title] = row.split('\t')
  assert.ok(Number(length) > 0 && Number(length) <= 65536)
  assert.match(mat, /^(auto|light|dark)$/)
  assert.match(source, /^(logos|simple-icons)\/[^/]+\.svg$/)
  assert.ok(!names.has(title))
  names.add(title)
  let image
  if (color === '-') {
    assert.equal(Number(offset), end)
    end += Number(length)
    image = data.subarray(Number(offset), end)
    if (['.NET', '100tb'].includes(title)) samples.push(image)
  } else {
    assert.match(color, /^[0-9A-Fa-f]{6}$/)
    const path = vectors.toString('ascii', Number(offset), Number(offset) + Number(length))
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
assert.deepEqual(Buffer.concat(samples), readFileSync(new URL('../app/src/test/resources/marks.webptest', import.meta.url)))
console.log('Verified', rows.length, 'marks and both test samples.', digest)
