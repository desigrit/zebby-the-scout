# Zebby for Android

A native Kotlin and Jetpack Compose companion to Zebby for Windows and Mac, in the same repository. This is an installable **Android preview**, not a stable release or a Play Store submission.

## A look inside

<p>
  <img src="../docs/screenshots/android/plans.png" width="24%" alt="Plans grouped by last edit with match scores" />
  <img src="../docs/screenshots/android/applications.png" width="24%" alt="Android Applications with activity and quick status changes" />
  <img src="../docs/screenshots/android/boards.png" width="24%" alt="Boards with new openings first" />
  <img src="../docs/screenshots/android/settings.png" width="24%" alt="Android Settings with provider, model and named thinking choices" />
</p>

[Plan analysis](../docs/screenshots/android/plan.png) · [Tablet layout](../docs/screenshots/android/tablet-applications.png)

## What is included

- Plan, Applications, Boards and Settings, with five themes in light and dark modes.
- A welcome screen with Create database and Open existing database. Existing workspaces reopen on upgrade.
- A compact phone dock with the active destination labeled. Tablets keep a navigation rail and application inspector.
- Job extraction, reusable PDF/DOCX/text resumes, editable summaries, ATS keywords, resume themes, match explanations and per-item copy.
- Create tailored Word and PDF resumes from an analyzed Plan. Open each file or save a copy through Android's file picker.
- Move to Applied reuses the existing score and resume. All application fields remain optional.
- Plans grouped by local edit date. Applications show the role, employer and match together. Tap a status to change it without opening the application.
- On phones, tap a plan, application or board to open it over the list. Pull up for full details or down to return.
- Tap the activity strip for the last 30 days, average match and all-time counts. Choose a stage to filter the list or **All applications** to reset it.
- Choose a ChatGPT account and model, use an OpenAI or Anthropic key, connect to Ollama, or use Zebby credits.
- Open **Settings > Zebby credits** to buy or manage credits. Open **Settings > Workspace** to connect storage.
- Background analysis with progress, cancellation and a notification. Only the analyzed record is protected; other screens remain available.
- Connect OneDrive or Google Drive to sync an existing desktop workspace. Import and export are also available offline.
- Tap the new count to see just the new openings. Tap the employer for all checked listings and board controls. A pencil marks boards with custom instructions.
- Track recruiter screens, pre-loops and full loops in Applications.

Open **Settings > Help > Check for updates** to check the Android preview version. If an update is available, tap **Download update** and open the downloaded APK to finish installing. The check sends no account or workspace data.

Models that run directly on the phone are deferred.

## Install the preview

Android 8.0 or newer is required. Transfer `app-preview.apk` to your phone, open it and allow installation from that source when Android asks. The preview uses `com.desigrit.zebby.debug`, so it can coexist with a future stable build.

The preview is signed with the build computer's development certificate. Rebuilding elsewhere may produce a different certificate. Export your database and save your credits recovery code before uninstalling or changing signing certificates. Android removes private app data on uninstall.

## Use your desktop database

1. Close Zebby on your computer and wait for your drive to finish uploading.
2. Choose **OneDrive** or **Google Drive** on the welcome screen or under **Settings > Database**.
3. For OneDrive, select your Applications file. Zebby finds its Boards companion in the same folder. For Google Drive, select both files together, such as `Applications.sqlite` and `Applications-boards.sqlite`. Choosing only Applications keeps Boards on the phone.
4. Changes sync after saves, when you return to Zebby and periodically while connected. Check **Last synced** before moving between devices. The refresh icon syncs immediately.

Zebby works on a private phone copy of the desktop Applications (version 10) and Boards (version 1 or 2) files. If both copies changed, choose the phone or drive version. Find the other copy under **Saved on this device**. Each database syncs separately. Use **Pause sync** to work offline.

**OneDrive** uses Microsoft Graph with delegated file read and write access. Only the selected databases sync. **Google Drive** uses Google Picker and per-file access. Google sign-in is limited to approved testers during this preview. Each person signs into their own drive. Reconnecting the same files keeps pending changes on the phone.

**Open existing database** imports a private copy. **Use a device folder** retains the manual folder workflow for Android file providers that support safe replacement.

## Boards

Add a public careers link and optional tracking instructions. The first check establishes a baseline. Later checks surface new roles and preserve the last complete results if a page is unavailable. Tap a listing to visit the employer or use its Plan action.

The phone reads supported Greenhouse, Lever, Ashby and Canva feeds directly. For other pages, an Android web view loads the site and the selected model identifies listing links and pagination controls. The model can also apply your tracking instructions. Board checks can use provider allowances or Zebby credits. The desktop app can stay closed.

## Analysis

Choose a method in Settings. Personal keys and wallet credentials are encrypted with Android Keystore and excluded from Android backup. They never enter the shared SQLite file or diagnostic logs.

For Ollama, enter the computer's LAN or private-network address, for example `http://192.168.1.20:11434`. `localhost` on the phone refers to the phone. Your server must accept the phone's connection. Use a trusted private network; do not expose an unauthenticated Ollama port to the public internet. HTTPS is required for credentialed provider requests.

ChatGPT supplies its own model list and thinking levels. API and credit models use the desktop contracts. The app never substitutes a weaker provider silently. Unsupported thinking controls stay hidden. Malformed results are rejected instead of inventing a score.

ChatGPT sign-in opens in your system browser. Return to Zebby after approval. Switch accounts or refresh the models available to your plan from Settings. Quotes and reservations use the existing backend. A durable request receipt recovers a completed result after a lost response without a second charge. Recover a pending paid result before editing or deleting its source. Real payments and paid inference have not been exercised from the Android build.

Job extraction currently covers Greenhouse, structured JobPosting data and readable page content. Some sites block automated reading or render their description only in JavaScript; paste the description when extraction cannot retrieve it. The complete set of desktop site-specific adapters is not yet ported.

## Company icons

Plans, Applications and Boards match company names on the phone. The full catalog comes with the app and works offline from the first launch. Unknown companies show an initial.

The [catalog](company-logos/README.md) combines [SVG Logos](https://github.com/gilbarbara/logos) and [Simple Icons](https://github.com/simple-icons/simple-icons). The original bundled vectors retain their individual source references.

## Build

Install Android Studio, JDK 17 and Android SDK 36. Let Android Studio create the ignored `local.properties`, or set `ANDROID_HOME` to your SDK.

```sh
# From the repository root, with Node 22.18 or newer
node scripts/export-android-contracts.mjs
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug assemblePreview assembleRelease
```

- Installable preview: `app/build/outputs/apk/preview/app-preview.apk`
- Unsigned optimized build: `app/build/outputs/apk/release/app-release-unsigned.apk`
- Tests: `app/build/reports/tests/testDebugUnitTest/index.html`
- Lint: `app/build/reports/lint-results-debug.html`

The Android GitHub workflow checks shared-contract drift, tests, lint and both builds. Its preview artifact is retained for one day to limit Actions storage. GitHub's artifact download wraps files in a ZIP; the APK inside is the Android installer. A future release should attach the APK directly as a release asset.

### Stable distribution

Before a public stable release, create and securely back up a dedicated Android signing key, configure release signing through private CI secrets, and use that certificate for every update. Do not commit keys or passwords. Validate OneDrive on a physical phone, test an actual provider analysis and checkout, and check the hardware keyboard, gestures, accessibility and background behavior on the devices you support. Play Store distribution also requires its own billing and policy review; this preview targets direct APK distribution.

## Verification

Automated tests use synthetic records, resumes and provider responses. They cover optional applications, desktop-compatible persistence, score reuse, source invalidation, read-only import, cloud conflicts, interrupted replacement, durable wallet connections, paid-result recovery and cancellation. Emulator tests cover the screen flow, saving a blank application and finishing an Ollama analysis after switching to Settings.

Visual evidence is captured from an Android 15 ARM64 emulator at phone, tablet and dark/large-font sizes. This is not physical-device certification. No personal database, real API key or charge is used by the tests.
