# Company logos

The Applications list uses the Android catalog and its preferred company artwork, plus Walmart and Workday. Names and short aliases resolve locally. An unmatched company gets an initial. The renderer never uses a listing domain for identification.

To refresh the snapshot, check out the Android source (currently `android-v0.4.3`) and run `node scripts/import-company-logos.mjs path/to/android` from this repository. Commit the index, artwork and notices together. The importer converts the vectors into transparent 64 px WebP images and keeps the color WebP files. The normal desktop build checks the snapshot and writes individually addressable images inside the app.

See [the source and license references](NOTICES.txt) for artwork credits.
