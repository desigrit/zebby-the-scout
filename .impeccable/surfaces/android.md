# Android

Zebby 0.4.2 extends the Ember Search Ledger with Jetpack Compose and Material 3. The desktop system lives in `PRODUCT.md`, `DESIGN.md` and `.impeccable/design.json`.

Primary target: `android/app/src/main/java/com/desigrit/zebby/ui/App.kt`.
Related targets: `Theme.kt`, `Navigation.kt`, `Identity.kt`, `Jobs.kt`, `Components.kt`, `Editor.kt`, `Boards.kt`, `Settings.kt` and `PreferenceRows.kt` in the same directory.

## Surface strategy

TASK: Scan applications and change a hiring status directly from the list on Pixel 9.

FREQUENCY: Short phone sessions between applications, with longer editing and review sessions on tablets.

INFORMATION: Role, employer, match and current stage lead each application. The activity summary shows recent volume and average match. Plans and boards keep the next role within reach.

STATES: Database welcome, empty and filtered lists, active analysis, open status menu, selected record, unsaved edits, board checks and sync conflicts.

SUCCESS: The user can identify a role, record an interview type or rejection stage and continue scanning from the same position.

CONSTRAINTS: Keep actions usable at larger text sizes. Protect unsaved edits and show which database copy the user is choosing during conflict resolution.

## Direction contract

MODE: Operate.

THESIS: Ember's role ledger becomes a native Material 3 workspace for short phone sessions and wider tablet review.

OWN-WORLD: Warm neutral canvas, rust actions, quiet selection washes, readable semantic hiring colors, fine rules, Android system type, and the approved circular sunglasses zebra. Preserve brand through Material color roles and native component behavior.

STORY: Find or create a plan, work in Job & resume, inspect Analysis, edit or copy recommendations, and save or Move to Applied. Review Applications and its selected record. Configure analysis, credits, appearance, and explicit database transfer in Settings.

FIRST VIEWPORT: Keep the database welcome screen. Plan uses the approved Daily brief with Today and Last 7 days, then Older only when needed to disambiguate. An older-only list has no heading. In Applications the compact 30-day activity summary and Most recent / Filter controls lead into Company ledger rows. Each row leads with the role, then a small employer mark, company and numeric match, as in Daily brief. Status opens an anchored menu. Boards uses Daily brief groups and a listing sheet. Settings follows Stages with a slim thinking track, a Workspace entry for storage, credits and appearance shortcuts and five palette choices.

FORM: On phones the ink-colored four-destination dock labels only the current tab. The separate circular add action lives in the top right. Retain wide tablet navigation and the list / inspector split. Keep 48 dp touch targets around compact controls. Use the existing palette in both lighting conditions with Ember as default.

SIGNATURE: Change a status including interview type and rejection stage from the row while preserving score and scroll position.

## Colors

`ZebbyTheme` pairs each accent with its own paper for System, Light and Dark appearance. Ember defaults to rust on warm paper (light `#A6442B` on `#F8F6F3`, dark `#FFAC8C` on `#23211F`). Pine, Ink, Plum and Ochre use the same roles. The selected application uses a light wash of the accent.

Status pairs an icon and text with a distinct color. Applied is neutral, Heard back ochre, Interview scheduled green, Rejected red and Offer received blue.

## Typography

The header uses semibold Material `titleLarge`. Role titles use semibold 15 sp type with a 19 sp line height and wrap to two lines. A 17 dp employer mark precedes the company in `bodySmall`. Keep the same 17 dp space for bundled marks, cached catalog marks and initials. Show an initial while a saved employer logo loads or when no match exists. Group headings use semibold 14 sp type.

## Layout

Phone lists have 20 dp side insets. The header pairs the 29 dp zebra with the destination title. Search replaces the title row with a focused field. Plan, Applications and Boards place a circular 32 dp add button in a 48 dp target at the top right.

The bottom dock holds four tabs in a pill up to 420 dp wide. It reverses from dark ink to pale paper in dark mode. Only the selected tab shows its name when space permits. All four retain accessible names.

At 840 dp the dock becomes a labeled rail with a 40 dp zebra. Plan, Boards and Settings center within 840 dp. Applications and editors extend to 1240 dp. On phones, plans and applications open in a half-height Material sheet over the list. Board rows use the same gesture. Drag up to expand, scroll the content, then drag down to collapse and dismiss. On wider screens, the application inspector stays beside the list.

## Elevation & Depth

Fine rules separate flat application and preference rows. Anchored menus for row status and preference choices use `surfaceContainerHigh` with 16 dp corners. Sheets hold activity, filters, board listings and preference details.

## Components

### Applications

The Stages summary pairs the last 30 days of submissions with a 21 dp plot and the average across scored applications. Tapping opens a 98 dp stacked chart with three date labels and all-time counts. Each stage filters the full ledger. All applications clears filters. Typing a search query hides the summary.

Most recent, Highest match and Company control sorting. Filter opens status and company choices. Each row puts the role above the employer and available match percentage. The status button opens the menu in place and has a minimum height of 48 dp. Interview scheduled and Rejected lead to a type or stage, with an unspecified option in each. Active analysis replaces the status control with a spinner.

### Plan

Group visible plans by local edit date, falling back to creation date. Today shows the date beside its heading. Last 7 days covers the preceding seven days. Show Older only alongside a newer group. The trailing column shows Draft, a progress spinner or the match percentage above a 3 dp track.

The editor switches between Job & resume and Analysis. Save and Move to Applied stay outside the scrolling document. Running analysis stays with the record across navigation.

### Boards

Show board and new listing totals beside Check all or Stop all. Group boards under New listings, Check incomplete, Not checked and Up to date. Every row leads with the employer and check time. A pencil marks boards with tracking instructions. Tap the new count for new roles only, or the employer for the full board. Each row has its own check or stop action. The listing sheet separates new and existing openings and offers Mark reviewed and plan creation.

### Settings

Analysis leads with provider and model controls. Thinking appears for multiple choices. The track is 32 dp high. The selected segment has a minimum height of 28 dp and its touch target spans at least 48 dp. Labels shorten or wrap into additional rows as needed, retaining full accessible names.

Workspace, Zebby credits, Appearance and Help open sheets. Workspace groups local databases, OneDrive, Google Drive and device folder controls. Appearance selects System, Light or Dark. Five theme swatches remain on the main screen, with an outline and checkmark on the selected color.
