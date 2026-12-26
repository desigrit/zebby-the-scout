# Zebby for iPhone and iPad

Keep a shortlist, work on your resume and follow applications from first contact to offer. Zebby runs on iOS and iPadOS 17 or later.

## Run the preview

Download [Zebby for iOS 0.1.0](https://github.com/desigrit/zebby-the-scout/releases/tag/ios-v0.1.0). On a Mac with Apple silicon and Xcode 26, open Simulator and start an iPhone or iPad. Unzip `Zebby-Simulator.zip` and drag `Zebby.app` onto the simulator.

For a physical device, open `ios/Zebby.xcodeproj` in Xcode 26. Select the Zebby app target, choose your team under Signing & Capabilities and use a bundle ID registered to your team. Select your connected device and run the Zebby scheme. Xcode signs the build for that device.

## First use

Choose **Create database** to start fresh. To use your existing job search, close Zebby on your computer and let the files finish syncing. Choose **Open existing database** and select your Applications file and optional companion ending in `-boards.sqlite` together in Files.

Each import creates a private copy on the device. Switch copies under **Settings > Your data > Workspace**. **Export both files** opens the share sheet so you can save them together to iCloud Drive or another Files provider. Open the exported copy on your computer to continue. The two copies change independently.

## Plan and apply

1. In Plan, tap **+** and paste a public listing link. Tap **Fill from listing** or paste the description yourself. The reader fills empty fields and keeps your edits.
2. Add a PDF, Word document or plain text resume. Subsequent roles can reuse it. Include the current summary if you want to replace it in a tailored copy.
3. Open the saved plan to compare the role with your resume. **Why this score** explains the match. Choose a model in Settings for resume themes, a suggested summary and a wording explanation. Use **Edit analysis** to revise the result and export Word and PDF copies.
4. **Move to Applied** keeps your plan and carries the posting, resume and score into Applications. Tap a status to update it, or open Activity to filter by stage. Activity counts each application on its original date.

In **Boards**, add a public careers page from Greenhouse, Lever, Ashby, SmartRecruiters, Canva or a site with structured listings. The first check records current openings. Future checks identify new ones. Tap a new count to review changes or start a plan from a listing.

## Analysis and privacy

On-device matching counts how many of the posting’s most frequent terms occur in your resume. It works offline. OpenAI and Anthropic use your API account, and Ollama uses the server you select. Keys stay in the device Keychain. Matching with a model sends job and resume text and your current summary to that provider. **Match on save** is off by default. Boards with custom instructions ask before sending role details for filtering.

Reading a listing contacts the job site. Checking for iOS updates reads public release metadata from GitHub. Employer artwork comes from the [local catalog](../public/company-logos/README.md).

## Development

The iOS app shares desktop database formats (Applications v10 and Boards v1 or v2), artwork, and model definitions. The main project file is generated from `ios/project.yml`. Run `xcodegen generate` from this directory after adding source files. Swift Package Manager resolves SwiftSoup and ZIPFoundation. Their licenses ship with the app.

Use Node 22.18 or newer to refresh the analysis contracts from the repository root.

```sh
node ios/Zebby/Analysis/refresh.mjs
```

Use Product > Test in Xcode with an iPhone simulator. [iOS checks](../.github/workflows/ios.yml) compile the device build, run the tests and capture phone and tablet screens on macOS. iOS preview tags use `ios-v` followed by the marketing version so desktop update feeds stay separate.
