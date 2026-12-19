# Company logos on Android

The name index combines 1,529 entries from [SVG Logos](https://github.com/gilbarbara/logos/tree/875d71c5a8e4aa90a33f8b3ea15b8945de9cc183) and 3,478 from [Simple Icons 16.41.0](https://github.com/simple-icons/simple-icons/tree/16.41.0). It contains 4,291 named marks after combining overlaps and qualifying seven shared names. The collections include companies, products and projects.

## How lookup works

A save schedules work after the database write. A visible saved row can also start a lookup, including rows from synced databases. The 82 bundled drawables take priority. Full names take priority over unambiguous spelling variants and aliases. Shared job board domains never identify an employer.

Each library has an independent download, SHA-256 check and private cache. A row decodes only the matching 64 px image or path. The app keeps up to 96 decoded icons in memory. A failed download leaves the initial visible and allows another attempt after one minute.

## Sources and rebuilding

The [index](../app/src/main/assets/employer-logos.tsv) records each source file. SVG Logos provides the color symbols in `employer-logos.bin`. The path ranges for Simple Icons refer to the signed app's pinned [Iconify JSON](https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json) and use the brand colors in the [Simple Icons data](https://cdn.jsdelivr.net/npm/simple-icons@16.41.0/data/simple-icons.json). The data also links to the [individual icon sources, licenses and guidelines](https://github.com/simple-icons/simple-icons/blob/16.41.0/DISCLAIMER.md).

Run from `android` with Node 22 and a separate, empty source directory.

```sh
sources=$(mktemp -d)
revision=875d71c5a8e4aa90a33f8b3ea15b8945de9cc183
npm install --prefix "$sources" --save-exact --ignore-scripts sharp@0.34.5 simple-icons@16.41.0
curl -fsSL "https://codeload.github.com/gilbarbara/logos/tar.gz/$revision" -o "$sources/logos.tgz"
tar -xzf "$sources/logos.tgz" -C "$sources"
curl -fsSL 'https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json' -o "$sources/simple-data.json"
node company-logos/build.mjs "$sources"
node company-logos/verify.mjs "$sources"
ZEBBY_LOGO_SOURCES="$sources" ./gradlew testDebugUnitTest --tests '*EmployerLogosTest' --rerun-tasks
```

For a catalog change, update the pinned source URLs in `EmployerLogos.kt` and the generator together. Attach the matching `employer-logos.bin` to the Android release named in `PACK_URL`. Keep older assets available for installed versions. The test fixture contains the .NET and 100tb WebP records from the pack.
