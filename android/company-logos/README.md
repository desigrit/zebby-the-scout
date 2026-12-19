# Company logos on Android

The name index combines 1,529 entries from [SVG Logos](https://github.com/gilbarbara/logos/tree/875d71c5a8e4aa90a33f8b3ea15b8945de9cc183) and 3,478 from [Simple Icons 16.41.0](https://github.com/simple-icons/simple-icons/tree/16.41.0). It contains 4,291 named marks after combining overlaps and qualifying seven shared names. The collections include companies, products and projects.

## How lookup works

After a save, Zebby prepares the logo in the background. A visible saved row can also start a lookup, including rows from synced databases. The 82 bundled drawables take priority. Full names take priority over unambiguous spelling variants and aliases. Shared job board domains never identify an employer.

All 4,291 records ship in `employer-logos.zlogos` inside the APK. The index identifies the byte range of each color WebP or individually compressed vector path. Android reads just that range and caches up to 96 decoded icons in memory. Upgrades discard the two private logo downloads from 0.4.2.

## Sources and rebuilding

The [index](../app/src/main/assets/employer-logos.tsv) records the source of each logo. The generator renders SVG Logos at 64 px and stores the vector paths from [Iconify](https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json) with the brand colors from [Simple Icons](https://cdn.jsdelivr.net/npm/simple-icons@16.41.0/data/simple-icons.json). The app includes [source and license references](../app/src/main/assets/employer-logo-notices.txt).

Regular builds use the checked-in assets. To refresh the catalog, run these commands from `android` with Node 22.

```sh
sources=$(mktemp -d)
revision=875d71c5a8e4aa90a33f8b3ea15b8945de9cc183
npm install --prefix "$sources" --save-exact --ignore-scripts sharp@0.34.5 simple-icons@16.41.0
curl -fsSL "https://codeload.github.com/gilbarbara/logos/tar.gz/$revision" -o "$sources/logos.tgz"
tar -xzf "$sources/logos.tgz" -C "$sources"
curl -fsSL 'https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json' -o "$sources/simple-data.json"
node company-logos/build.mjs "$sources"
node company-logos/verify.mjs "$sources"
./gradlew testDebugUnitTest --tests '*EmployerLogosTest' --rerun-tasks
```

Commit the pack, index and notices together. The Android tests verify the digest and decode every record. The emulator also checks that the pack can be opened for random access directly in the installed APK.
