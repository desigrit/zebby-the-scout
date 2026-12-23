import catalog from "../public/company-logos/index.json" with { type: "json" };
import { companyLogo } from "../lib/company-logos.ts";
import { scheduleSummary, type BoardDigest, type BoardSchedule, type DigestListing } from "../shared/board-digest.ts";

export type Artwork = { brand: string; bridge: string; logos: string[] };
export type Message = { subject: string; text: string; html: string; headers?: Record<string,string>; attachments?: {
  filename: string; content: string; content_id: string; content_type: string;
}[] };

export function verificationMessage(code: string): Message {
  return {
    subject: "Verify your email for Zebby Boards",
    text: "Your Zebby verification code is " + code + ". It expires in 10 minutes. If you didn’t request it, ignore this email.",
    html: '<div style="background:#f8f6f3;padding:32px 20px;font:16px/1.5 Segoe UI,Arial,sans-serif;color:#302c29">' +
      '<div style="max-width:460px;margin:auto"><strong style="color:#a64a34">Zebby</strong>' +
      '<h1 style="font:normal 30px Georgia,serif">Verify your email</h1>Enter this code in Zebby to get new openings from Boards.' +
      '<p style="font-size:32px;letter-spacing:5px;font-weight:bold">' + code + '</p>' +
      '<p style="font-size:13px;color:#675c53">This code expires in 10 minutes. If you didn’t request it, ignore this email.</p></div></div>',
  };
}

// Artwork is packaged with the service. No remote files or client attachments.
export function emailRenderer(art: Artwork) {
  if (!art.brand || !art.bridge || art.logos.length !== catalog.entries.length) throw new Error("Missing email artwork.");
  return (schedule: BoardSchedule, digest: BoardDigest, unsubscribe: string) => digestMessage(schedule, digest, art, unsubscribe);
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
const table = '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">';
const text = (value: string) => value.replace(/\s+/g, " ").trim();
const help = "https://github.com/desigrit/zebby-the-scout/blob/main/docs/boards.md#email-digest";

function digestMessage(schedule: BoardSchedule, digest: BoardDigest, art: Artwork, unsubscribe: string): Message {
  const groups = new Map<string, DigestListing[]>();
  for (const listing of digest.listings) {
    const url = new URL(listing.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Invalid posting link.");
    const name = text(listing.company);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(listing);
  }
  const count = digest.listings.length;
  if (!count) throw new Error("No new openings.");
  const heading = count + (count === 1 ? " new opening" : " new openings");
  const companies = [...groups.keys()];
  const summary = companies.length > 2 ? companies.slice(0,2).join(", ") + " and " + (companies.length-2) + " more"
    : companies.join(" and ");
  const subject = (heading + " at " + summary).slice(0, 180);
  const date = new Date(digest.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const plain = [heading, date];
  const attachments: NonNullable<Message["attachments"]> = [];
  function embed(filename: string, content: string) {
    const cid = filename + "." + digest.id + "@zebbythescout.com";
    attachments.push({ filename, content, content_type: "image/png", content_id: cid });
    return "cid:" + cid;
  }
  const brand = embed("zebby.png", art.brand);
  const bridge = embed("bay.png", art.bridge);
  const rows: string[] = [];
  for (const [name, jobs] of groups) {
    plain.push("", name);
    const logo = companyLogo(name);
    let mark = "";
    if (logo && attachments.length < 42) {
      // Only use packaged artwork selected by the index. No remote image requests.
      const id = Number(logo.src.split("/").pop()!.split(".")[0]);
      const src = embed("mark-" + rows.length + ".png", art.logos[id]);
      if (src) mark = '<img alt="" width="21" height="21" src="' + src + '" style="vertical-align:middle;margin-right:8px">';
    }
    const openings = jobs.map((job, i) => {
      const title = text(job.title) || "View opening";
      const location = text(job.location);
      plain.push(title + (location ? " · " + location : ""), job.url);
      const href = escapeHtml(job.url);
      return '<tr><td style="padding-top:' + (i ? 15 : 0) + 'px;line-height:21px;overflow-wrap:anywhere">' +
        '<a href="' + href + '" style="font-size:15px;font-weight:600;text-decoration:none;color:#302c29">' +
        '<span style="color:#a64a34;float:right;padding-left:8px">&#8599;</span>' + escapeHtml(title) + '</a>' +
        (location ? '<div style="font-size:13px;color:#71675f;line-height:19px;padding-top:3px">' + escapeHtml(location) + '</div>' : "") +
        '</td></tr>';
    }).join("");
    rows.push('<tr><td style="padding:17px 0;' + (rows.length ? 'border-top:1px solid #e8e0da' : '') + '">' + table +
      '<tr><td class="company" valign="top" width="29%" style="font-weight:600;font-size:14px;line-height:21px;padding-right:14px;overflow-wrap:anywhere">' +
      mark + escapeHtml(name) + '</td><td class="jobs" valign="top">' + table + openings + '</table></td></tr></table></td></tr>');
  }
  const frequency = scheduleSummary(schedule);
  plain.push("", frequency, "Manage schedule in Zebby, under Settings > Boards.", "Unsubscribe " + unsubscribe);
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>@media(max-width:540px){.company,.jobs{display:block!important;width:100%!important}.company{padding-bottom:9px}.pad{padding-left:18px!important;padding-right:18px!important}.headline{font-size:26px!important}.art{width:39%!important}.small{font-size:12px!important}.links{display:block!important;float:none!important;margin-top:6px}}</style></head>' +
    '<body style="margin:0;background:#f5f2ee;font:14px Segoe UI,Arial,sans-serif;color:#302c29">' +
    '<div style="display:none;max-height:0;overflow:hidden">' + escapeHtml(digest.listings.slice(0,3).map(job=>text(job.title)).join(" · ")) + '</div>' +
    '<div style="max-width:640px;margin:16px auto;background:#fffefc;border-radius:12px;overflow:hidden">' + table +
    '<tr><td style="background:#f9f1e6">' + table +
    '<tr><td class="pad" style="padding:24px 0 24px 28px"><div style="font-size:18px;font-weight:bold">' +
    '<img width="30" height="30" src="' + brand + '" alt="" style="vertical-align:middle;margin-right:8px">Zebby</div>' +
    '<h1 class="headline" style="margin:16px 0 7px;font:normal 36px/1.12 Georgia,serif;letter-spacing:-1px">' + heading + '</h1>' +
    '<div class="small" style="font-size:13px;line-height:19px;color:#6e645c">' + escapeHtml(date) + '</div></td>' +
    '<td class="art" valign="bottom" width="49%"><img alt="" src="' + bridge + '" width="310" style="display:block;width:100%;height:auto"></td></tr></table></td></tr>' +
    '<tr><td class="pad" style="padding:4px 28px">' + table + rows.join("") + '</table></td></tr>' +
    '<tr><td class="pad" style="background:#f8f6f3;border-top:1px solid #e8e0da;padding:17px 28px;color:#71675f;font-size:12px;line-height:20px">' +
    '<span style="display:inline-block;margin-right:16px">' + escapeHtml(frequency) + '</span>' +
    '<span class="links" style="display:inline-block;white-space:nowrap;float:right"><a href="' + help + '" style="color:#a64a34">Manage schedule</a>' +
    ' &nbsp;·&nbsp; <a href="' + escapeHtml(unsubscribe) + '" style="color:#a64a34">Unsubscribe</a></span></td></tr></table></div></body></html>';
  return { subject, text: plain.join("\n"), html, attachments, headers: {
    "List-Unsubscribe": "<" + unsubscribe + ">",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  } };
}
