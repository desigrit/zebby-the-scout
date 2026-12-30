# Boards (Beta)

Use **Add board** to save public careers searches, including their filters. Paste one link per line, optionally enter a company and describe the roles you want. For example, “Look under the Product heading for product manager roles.” **Add and check** shows **Indexing** while saving your starting point. The first complete check has zero new listings.

The link below a company shows the source and search, such as **Uber · Jobs · Product Management**. Right-click it to open or copy the full URL. A pencil beside the company name indicates saved tracking instructions.

**Check all** reads up to two different hiring sites at once. Zebby tries supported job feeds first, including Applied Intuition and Avride. A page that needs navigation opens in an isolated, hidden window. Requests to your selected model run one at a time.

For a title search, try “Only track roles with Product Manager in the title.” Zebby can match that phrase directly. Use broader instructions when you want the model to interpret a role.

Each completed check shows the number of listings matching your instructions, for example **7 listings checked**. With no instructions, this count includes every listing in the saved search. During a recheck, current progress replaces that count on the same line.

When matching roles are new, choose **4 new listings** to expand their titles, departments and locations directly below the board. Separate posting IDs remain separate listings even when their titles are identical. Opening a listing does not mark it reviewed. The check icon beside the new-listing count has a **Mark as reviewed** tooltip. It clears the discoveries you have seen, including an unread posting that has since disappeared. A small spinner shows while the review saves, followed by a gentle fade. Reduced-motion settings skip that transition. If saving fails, the discoveries remain available to retry.

If a check fails, hover over **Check incomplete**, focus it with the keyboard, or select it to read the error. Escape closes the explanation. **Retry** checks the same saved search again. The last successful count and new discoveries remain available.

Zebby collects every results page before comparing job IDs. On Netflix, each batch must confirm the saved filters and the final count. Motional searches titles and descriptions and groups postings for the same opening across offices. DoorDash checks the selected job functions. Changing a link or tracking instructions starts a new baseline. An interrupted or incomplete scan keeps its previous successful check.

## How pages are read

1. Use a published job feed when it preserves the saved search. Netflix's filtered batches and supported Greenhouse, Lever and Ashby searches provide explicit posting identities. Unknown query parameters and filters prevent a broader feed from replacing your saved search.
2. Read the rendered page when a feed is unavailable or unsuitable. This includes embedded results, open shadow components, headings, scrolling lists and pagination. A model can identify the results document and classify unfamiliar links.
3. Use visual reading when the text leaves jobs or navigation uncertain. Zebby scrolls its isolated browser and sends labelled page screenshots to the selected model. The model can return only links and controls the browser observed. It cannot invent a job URL or click arbitrary page elements.
4. Automatically try a thorough check if the normal layers cannot verify the inventory. The selected vision model can restore filters, open collapsed result groups, inspect vacancy controls and details, follow pagination, and scroll nested lists. It can examine samples of public job responses already loaded by the page. Each visible link must be classified or inspected.
5. Verify the complete inventory in a fresh pass before applying tracking instructions or saving a thorough result. The two passes must agree on posting identities. Selected controls must prove the saved filters, and reliable filtered totals must match. A changing or incomplete inventory keeps the last successful check intact.

## Thorough checks and recovery

**Automatically try a thorough check** is on by default in Settings, below the Boards file. It uses the provider and model already selected for analysis. Under **Reading limits**, set the time and model requests allowed for each attempt. The defaults are 15 minutes and 60 requests. Cached results do not consume the request allowance. Online analysis uses the selected account's allowance or available credits.

Choose **Stop check** to pause. **Resume check** reopens the saved search and verifies its current state, reusing completed inventory passes and validated analysis when they still apply. An unfinished inventory pass is read again. **Found so far** opens partial results; these are not new-listing notifications, and tracking instructions are applied only after the inventory is complete. The previous successful date, discoveries and review history stay intact until a new check is verified and saved.

To force this path, edit a board and choose **Thorough recheck**. Save any link or instruction changes first. This starts a fresh verification without replaying the previous navigation shortcut.

Successful navigation steps are saved as a shortcut for later thorough checks. They are matched against current controls and never substitute for fresh filter and completeness checks. Local recovery logs remain in the app's `board-runs` folder; switching databases never displays another workspace's partial results.

Visual reading is available with the supported online models or an Ollama model that reports vision support. Downloaded text models continue to handle text-based checks. If a page requires vision, choose a compatible model in Settings and retry. Zebby keeps your selected provider until you change it. Very large or ambiguous boards may need a more specific results link.

## Email digest

In **Settings > Boards**, turn on **Automatically check all boards**. Choose weekdays, every day, weekly or specific days. Checks start at 11 AM local time by default. Keep your computer awake with the right database selected.

Closing the window keeps Zebby running in the system tray by default. Use the tray menu to open Zebby, check all boards or quit. On Mac, look in the menu bar. **Quit Zebby** stops scheduled checks. In **Settings > Preferences**, you can change the close behavior and turn on **Start Zebby when I sign in**.

Enter your email address, choose **Send code**, then enter the six digits and choose **Verify and save**. The code expires in 10 minutes. You can change the time and days without another code.

If you set up email in 2.12.0, turn scheduled checks back on and verify your address. Zebby keeps your days and time and removes the old mail password when you open the workspace.

Scheduled checks use your normal analysis settings and allowance. Zebby skips the first index of each board and sends nothing when there are no new matches. If delivery fails, Zebby retries the email without repeating the check.

Each opening leads with the job title and links directly to the posting. Zebby reads the locations in order and includes one illustration for the first city it recognizes. If none of the locations match, the email skips the illustration.

Turn the switch off to pause this computer. Choose **Remove schedule** to delete its saved mail settings.

To stop Boards emails on all computers, choose **Unsubscribe** in a digest and confirm. This works even when Zebby is closed. To start again, verify your address in **Settings > Boards** on each computer you want to use.

## Storage

Choose your Applications file at setup. If it is named `Job Search.sqlite` or `Job Search.db`, Boards uses `Job Search-boards.sqlite` in the same folder. Settings shows both paths. Wait for both files to sync before switching computers.

To reuse your beta history, finish any pending save and close the beta. Copy its saved Boards file beside the Applications file with the companion name before opening the workspace. If an empty companion already exists, choose **Import Boards history** in Settings. If Zebby cannot find a previously opened Boards file, Boards and Settings show its exact filename and folder. Move or copy the file back beside Applications, then choose **Retry**. The filename must match, including spaces.

Choose **Create new Boards file** to start with an empty list. Zebby keeps any cached history in a separate `-saved-` file in that folder before starting fresh. **Import Boards history** in Settings can bring that saved history back. Pending changes must be saved or copied first. A file restored by sync during creation is opened instead of replaced. Existing Applications files retain their schema.

## Analysis and billing

Boards uses your **Analyze with** selection. Fetching pages and feeds, comparing verified IDs and marking jobs reviewed use no AI credits. Some sites need a model to identify the results document, navigation or listing links. Tracking instructions can require a model to classify unseen roles. Visual reading also uses the selected model, with screenshots included in its token quote.

Personal OpenAI and Anthropic keys bill your provider account directly. Zebby credits use your existing wallet. A single check may use multiple paid batches. Each validated batch appears as **Boards analysis** in credit history. If the next batch needs more credits, choose **Top up**, then **Retry**. Zebby reuses completed batches and only commits the full scan after it succeeds.

Screenshots stay in memory during the check. Zebby saves validated results and request hashes so an identical completed batch can be reused after an interruption. A changed page or screenshot can require fresh analysis. See the [privacy guide](privacy.md) for provider and storage details.
