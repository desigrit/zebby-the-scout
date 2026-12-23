import { ServiceError } from "./errors.ts";

export const unsubscribePath = "/v1/board-email/unsubscribe";

// An email scanner may visit every link. Only an explicit form submission
// or a mail client's RFC 8058 POST can change the subscription.
export async function unsubscribeResponse(
  url: URL, method: string, contentType: string, body: Uint8Array,
  unsubscribe: (key: string) => boolean,
) {
  const key = url.searchParams.get("key") || "";
  const invalid = () => new ServiceError("Invalid unsubscribe request.", 400);
  if (!/^[a-f0-9]{64}$/.test(key)) throw invalid();
  if (method === "GET" || method === "HEAD") return page("Unsubscribe from Boards?",
    "This stops Boards emails from every computer using this address.", true);
  if (method !== "POST") throw new ServiceError("Unknown email request.", 405);
  const data = await new Response(new Uint8Array(body), { headers: { "Content-Type": contentType } })
    .formData().catch(() => { throw invalid(); });
  const oneClick = data.get("List-Unsubscribe") === "One-Click";
  if (!oneClick && data.get("confirm") !== "unsubscribe") throw invalid();
  const removed = unsubscribe(key);
  if (oneClick) return "";
  return removed
    ? page("You’re unsubscribed", "To get new openings again, verify your email in Zebby under Settings › Boards.")
    : page("This link is no longer active", "To manage your schedule, open Settings › Boards in Zebby.");
}

function page(title: string, description: string, confirm = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Zebby</title><style>
*{box-sizing:border-box}body{margin:0;color:#302c29;background:#fffefc;font:16px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:30rem;margin:16vh auto;padding:24px}strong{color:#a64a34;font-size:18px}
h1{margin:20px 0 12px;font:normal 34px/1.12 Georgia,serif;letter-spacing:-.02em}
p{margin:0;color:#675c53}button{margin-top:26px;background:#a64a34;color:white;border:0;border-radius:8px;
font:600 15px/22px system-ui;padding:12px 20px;cursor:pointer}button:hover{background:#913d2a}
button:focus-visible{outline:3px solid #a64a34;outline-offset:4px}
@media(prefers-reduced-motion:no-preference){button:active{transform:scale(.95)}}
</style></head><body><main><strong>Zebby</strong><h1>${title}</h1><p>${description}</p>
${confirm ? '<form method="post"><button type="submit" name="confirm" value="unsubscribe">Unsubscribe</button></form>' : ""}
</main></body></html>`;
}
