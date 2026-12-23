# Zebby privacy

Last updated: December 18, 2026

Zebby is a job application tracker from Desigrit Labs. This page explains what stays on your computer and what is sent when you use connected features.

## Your applications and resumes

Zebby stores your plans, applications, job descriptions, notes, resume files, and saved analysis in the SQLite database you choose. It does not automatically upload that database to a Zebby account.

If you put the database in OneDrive or another synced folder, that service handles synchronization under its own terms. Zebby also keeps local working and recovery copies to protect database saves. Databases and recovery files outside the app's data folder remain on disk when you uninstall Zebby. You control those files.

Boards stores saved board URLs and filters, company names, tracking instructions, job identities, observed titles, departments, locations, scan and review history in a second SQLite file alongside Applications. Its working copy, recovery data and cache of validated model decisions stay in the app's local folders. Your chosen sync service may transfer both workspace files.

## Android connections

Drive sync is optional. On Android, Google Picker grants access to the files you choose. OneDrive requests Microsoft Graph file read and write access to browse your folders and update the chosen databases. Zebby syncs the selected Applications file, including its embedded resumes, and the linked Boards file directly with your drive. The phone keeps working and recovery copies in private app storage.

Pause or disconnect sync in **Settings > Database**. Disconnecting keeps both copies. To revoke the app’s permission, remove Zebby from your Google or Microsoft account connections. Clearing Android app data removes local copies and saved sign-ins. Export any pending changes first.

Android keeps provider credentials in encrypted app storage or uses Google Play services to request access. ChatGPT requests go directly to OpenAI. When checking boards, the phone reads public feeds or web pages and can send listing text, page links, navigation controls and your filters to the selected model. Android does not create the desktop analysis history folder.

## Analysis choices

| Method | Where analysis content goes |
| --- | --- |
| Downloaded model | The model runs on your computer. Job and resume content is not sent to an online model provider. Downloading a model contacts its hosting service. |
| Local server | Job text, your summary, and extracted resume text go to the server URL you enter. A server on another computer receives that content. |
| Your OpenAI API key | Job text, your summary, and the selected resume file go directly to OpenAI. Your OpenAI account is billed. |
| Your Anthropic API key | Job text, your summary, and extracted resume text go directly to Anthropic. Your Anthropic account is billed. |
| ChatGPT plan | Job and resume content and any required board text or screenshots go directly to OpenAI using your connected ChatGPT account. |
| Zebby credits | Job text, your summary, and extracted resume text pass through Zebby's credits service to the selected online model provider. |

For a Boards check, Zebby contacts the public careers site and applicable recruiting-platform feed from your computer. When a model is needed it receives the relevant URLs, titles, department headings, page excerpts, observed link and control IDs, and any tracking instructions. When these are insufficient, visual reading sends screenshots of the public page in Zebby's isolated browser. It does not capture your desktop or other browser windows.

A downloaded model processes text on your computer. Ollama receives text and, for a vision-capable model, screenshots at your selected server. Personal keys send the required text and screenshots directly to OpenAI or Anthropic. Zebby credits send them through the credits service to the selected provider. For API-key, local and credits analysis, Zebby does not save the screenshots to a database, cache or log. ChatGPT plan analysis saves its required screenshots with the local analysis job, as described below. It keeps validated results and request hashes for interrupted-check recovery. The credits service retains validated decisions under its normal recovery policy.

Automatic thorough checks can navigate public results, inspect job descriptions, and examine samples of public JSON responses loaded by the careers page. The selected model receives the relevant evidence, including screenshots. Local recovery logs retain discovered jobs, the saved search, model selection, and navigation steps so checks can resume. Older recovery logs remain in the app folder until you remove them. Successful navigation steps may be reused, but each new check verifies the current page and filters.

Model providers process requests under their own terms. Retention and use for model improvement depend on the provider and the data-sharing settings of the account serving the request. With your own API key, those are your account settings. With Zebby credits, those are the service operator's account settings. OpenAI requests set `store: false`; this does not override separate provider retention or data-sharing settings.

## ChatGPT connection and local history

ChatGPT plan analysis connects directly to OpenAI through its documented account authorization flow. Your operating system encrypts the connection credentials in the app's local profile. They are excluded from shared databases, logs and analysis job folders. Disconnect cancels active work, requests revocation and removes the local tokens.

Each analysis saves its request, instructions, source content, output schema, validated result, reported token usage and recovery state under the local `analysis-jobs` folder. Source content can include resumes, job descriptions, tracking instructions and screenshots from Zebby's isolated board browser. These files remain on disk until you remove them. Settings shows the most recent seven days and provides **Run details** and **Open jobs folder** links. The files are separate from your Applications and Boards databases.

**Manage usage** opens ChatGPT's allowance controls. Your ChatGPT account settings govern any use of additional credits and OpenAI's treatment of this data. Zebby does not switch automatically to an API key or Zebby credits when that allowance runs out. Token measurements shown in Zebby are separate from the balance shown in ChatGPT.

## Credits, payments, and connected computers

Zebby credits uses a wallet without requiring a Zebby signup. The service stores wallet balances, purchases, credit usage, model and thinking selections for paid analyses, request identifiers, device names, connection times, and hashed device, recovery, and pairing credentials. These records support purchases, access recovery, connected computers, and usage history.

Stripe processes checkout and payment details. Zebby's database stores transaction references, pack amounts, and payment status, not full card numbers. Stripe may collect billing and contact details during checkout. The credits service uses Microsoft Azure for hosting and Supabase for its database. Earlier app versions continue to connect through Render during the transition. Both hosts use the same wallet ledger.

The credits service processes job and resume text for the requested analysis. Raw input text is not saved as a separate database record. Generated analysis can contain information from your resume and is retained so an interrupted response can be recovered without another charge. Results become eligible for automatic cleanup after 24 hours and are cleared when the service next runs cleanup. Request hashes and financial, device, and usage records remain for wallet operation, payment reconciliation, and abuse prevention.

## Scheduled Boards emails

Zebby encrypts your schedule, recipient address, delivery token and pending emails on this computer. They stay out of the synced databases.

When you request a code, Zebby and its email provider, Resend, receive your address to verify it. For each digest they receive your address, schedule, check date, board count and new openings with companies, titles, locations and links. Emails exclude resumes, application notes and custom instructions.

The Zebby service stores hashes for verification, delivery access, unsubscribe links, rate limits and duplicate prevention. Codes expire after 10 minutes, delivery records after 14 days and rate limits after 32 days. Delivery access expires after 180 days of inactivity.

Unsubscribing revokes delivery access for that address on every computer. Before a scheduled check, Zebby confirms access using the delivery token. If access was revoked, it pauses the schedule and clears pending emails. To delete the local schedule, pause scheduled checks in **Settings > Boards** and choose **Remove schedule**.

## Keys, logs, and network requests

Saved API keys and wallet credentials use the operating system's protected storage. If protected storage is unavailable, personal API keys can be kept for the current session; paid credits require protected storage.

Error logs are stored locally with size and rotation limits. They can contain technical details and file paths. Known secrets are redacted. Zebby does not automatically upload these local logs.

Importing a listing contacts the job website and, where available, its public recruiting-platform API. Downloading models contacts the model host. Microsoft Store handles updates for the Store edition; other editions check GitHub for updates. Network services receive ordinary connection information such as your IP address. The credits service uses network information to limit abusive requests, and its hosting and payment providers may retain their own operational records.

## Your controls

You can choose a local analysis method, remove saved API keys, delete downloaded models, manage connected computers, and edit or delete your application records. Deleting a local application or plan does not erase an earlier provider request or payment record. To remove a database completely, also manage any recovery copies and copies kept by your sync or backup service.

For questions or a request concerning service-held information, [contact the developer](https://github.com/desigrit/zebby-the-scout/issues) to arrange a private data request. Payment, security, and legal obligations may require some records to be retained.

## Service policies

- [OpenAI privacy](https://openai.com/policies/privacy-policy/)
- [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)
- [Anthropic privacy](https://www.anthropic.com/legal/privacy)
- [Anthropic API retention](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)
- [Stripe privacy](https://stripe.com/privacy)
- [Supabase privacy](https://supabase.com/privacy)
- [Render privacy](https://render.com/privacy)
- [Hugging Face privacy](https://huggingface.co/privacy)
- [Microsoft privacy](https://privacy.microsoft.com/privacystatement)

Updates to this page will be published here with a revised date.
