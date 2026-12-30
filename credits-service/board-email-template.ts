import catalog from "../public/company-logos/index.json" with { type: "json" };
import cities from "./cities/catalog.json" with { type: "json" };
import { firstCity } from "./cities/match.ts";
import { companyLogo } from "../lib/company-logos.ts";
import { scheduleSummary, type BoardDigest, type BoardSchedule, type DigestListing } from "../shared/board-digest.ts";

export type Artwork = { brand: string; cities: Record<string, string>; logos: string[] };
export type Message = { subject: string; text: string; html: string; headers?: Record<string,string>; attachments?: {
  filename: string; content: string; content_id: string; content_type: string;
}[] };

export function verificationMessage(code: string): Message {
  return {
    subject: "Verify your email for Zebby Boards",
    text: "Your Zebby verification code is " + code + ". It expires in 10 minutes. If you didn’t request it, ignore this email.",
    html: '<div style="background:#f8f6f3;padding:32px 20px;font:16px/1.5 Segoe UI,Arial,sans-serif;color:#302c29">' +
      '<div style="max-width:460px;margin:auto"><strong style="color:#a64a34">Zebby</strong>' +
      '<h1 style="font:700 28px/1.2 Segoe UI,Arial,sans-serif">Verify your email</h1>Enter this code in Zebby to get new openings from Boards.' +
      '<p style="font-size:32px;letter-spacing:5px;font-weight:bold">' + code + '</p>' +
      '<p style="font-size:13px;color:#675c53">This code expires in 10 minutes. If you didn’t request it, ignore this email.</p></div></div>',
  };
}

// Artwork is packaged with the service. No remote files or client attachments.
export function emailRenderer(art: Artwork) {
  if (!art.brand || cities.some(city => !art.cities[city.id]) || art.logos.length !== catalog.entries.length) throw new Error("Missing email artwork.");
  return (schedule: BoardSchedule, digest: BoardDigest, unsubscribe: string) => digestMessage(schedule, digest, art, unsubscribe);
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
const table = '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">';
const text = (value: string) => value.replace(/\s+/g, " ").trim();
const help = "https://github.com/desigrit/zebby-the-scout/blob/main/docs/boards.md#email-digest";

const head = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><style>' +
  ':root{color-scheme:light dark}a:focus-visible{outline:2px solid currentColor;outline-offset:3px}' +
  '@media(max-width:540px){.pad{padding-left:18px!important;padding-right:18px!important}.start{padding-left:18px!important}' +
  '.headline{font-size:24px!important}.art{width:40%!important}.small{font-size:12px!important}' +
  '.links{display:block!important;float:none!important;margin-top:5px}.button{padding:12px 13px!important}}' +
  '@media(prefers-color-scheme:dark){.paper{background:#252220!important}.ink{color:#fbf6ef!important}' +
  '.muted{color:#c7bcb2!important}.rule{border-color:#494440!important}.accent{color:#ffaf90!important}' +
  '.button{background:#ffaf90!important;color:#301c13!important}}</style></head>' +
  '<body style="margin:0;font:14px/1.5 Segoe UI,-apple-system,BlinkMacSystemFont,Arial,sans-serif">';

const headline = '<h1 class="headline" style="margin:0;font-size:32px;font-weight:700;line-height:1.18;letter-spacing:-.032em;text-wrap:pretty">';
const divider = "border-top:1px solid #e6dfd8;";
const titleOf = (job: DigestListing) => text(job.title).replace(/^learn more about (?=\S)/i, "") || "View opening";

function employer(job: DigestListing) {
  const label = text(job.company);
  const [prefix, ...rest] = label.split(" - ");
  // Users often qualify several searches at the same company with a board name.
  if (rest.length && !companyLogo(label) && companyLogo(prefix)) return { name: prefix, alias: rest.join(" - ") };
  return { name: label, alias: "" };
}

function digestMessage(schedule: BoardSchedule, digest: BoardDigest, art: Artwork, unsubscribe: string): Message {
  const count = digest.listings.length;
  if (!count) throw new Error("No new openings.");
  const jobs = digest.listings.map(job => {
    const url = new URL(job.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Invalid posting link.");
    return { ...employer(job), title: titleOf(job), location: text(job.location), href: escapeHtml(job.url), url: job.url };
  });
  const heading = count + (count === 1 ? " new opening" : " new openings");
  const companies = [...new Set(jobs.map(job => job.name).filter(Boolean))];
  const summary = companies.length > 2 ? companies.slice(0,2).join(", ") + " and " + (companies.length-2) + " more"
    : companies.join(" and ");
  const subject = (heading + (summary ? " at " + summary : "")).slice(0, 180);
  const date = new Date(digest.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const plain = [heading, date];
  const attachments: NonNullable<Message["attachments"]> = [];
  function embed(filename: string, content: string) {
    const cid = filename + "." + digest.id + "@zebbythescout.com";
    attachments.push({ filename, content, content_type: "image/png", content_id: cid });
    return "cid:" + cid;
  }
  const brand = embed("zebby.png", art.brand);
  const city = firstCity(digest.listings);
  const single = count === 1;
  const width = single ? 220 : 164;
  const scene = city ? '<td class="art" valign="bottom" align="right" width="' + width + '">' +
    '<img alt="" src="' + embed("city-" + city + ".png", art.cities[city]) + '" width="' + width +
    '" style="display:block;width:100%;max-width:' + width + 'px;height:auto"></td>' : "";

  const marks = new Map<string,string>();
  function identity({name, alias, location}: typeof jobs[number]) {
    const logo = companyLogo(name);
    if (logo && !marks.has(logo.src) && attachments.length < 42) {
      const id = Number(logo.src.split("/").pop()!.split(".")[0]);
      marks.set(logo.src, embed("mark-" + id + ".png", art.logos[id]));
    }
    const src = logo && marks.get(logo.src);
    const label = [name, alias, location].filter(Boolean).map(escapeHtml).join(" · ");
    return label ? '<div class="muted" style="font-size:' + (single ? 15 : 13) + 'px;color:#6e625a;line-height:1.5;margin-top:' +
      (single ? 16 : 5) + 'px">' + (src ? '<img alt="" width="21" height="21" src="' + src +
      '" style="vertical-align:middle;margin-right:8px">' : "") + label + '</div>' : "";
  }

  const first = jobs[0];
  const opening = single
    ? '<tr><td class="pad" style="padding:28px 32px 0">' + headline + escapeHtml(first.title) + '</h1>' +
      identity(first) + '</td></tr><tr><td>' + table +
      '<tr><td class="start" valign="bottom" style="padding:24px 0 30px 32px">' +
      '<a class="button" href="' + first.href + '" style="display:inline-block;border-radius:8px;padding:12px 18px;' +
      'font-size:14px;line-height:20px;font-weight:600;text-decoration:none;color:#fff;background:#a13f27">' +
      'View opening&nbsp; &#8599;</a></td>' + scene + '</tr></table></td></tr>'
    : '<tr><td>' + table + '<tr><td class="start" valign="bottom" style="padding:25px 8px 23px 32px">' +
      headline + heading + '</h1></td>' + scene + '</tr></table></td></tr>' +
      jobs.map(job => '<tr><td class="pad rule" style="' + divider + 'padding:18px 32px">' +
        '<a class="ink" href="' + job.href + '" style="display:block;font-size:17px;font-weight:600;line-height:1.35;' +
        'letter-spacing:-.015em;text-decoration:none;color:#2e2926"><span class="accent" style="color:#a13f27;float:right;' +
        'padding-left:10px">&#8599;</span>' + escapeHtml(job.title) + '</a>' + identity(job) + '</td></tr>').join("");

  const frequency = scheduleSummary(schedule);
  for (const job of jobs) plain.push("", job.title, [job.name, job.alias, job.location].filter(Boolean).join(" · "), job.url);
  plain.push("", frequency, "Manage schedule in Zebby, under Settings > Boards.", "Unsubscribe " + unsubscribe);
  const html = head + '<div style="display:none;max-height:0;overflow:hidden">' +
    escapeHtml(jobs.slice(0,3).map(job => job.title).join(" · ")) + '</div>' +
    '<!--[if mso]><table align="center" width="600" role="presentation"><tr><td><![endif]-->' +
    '<div class="paper rule ink" style="max-width:598px;margin:16px auto;background:#fffefc;border:1px solid #e6dfd8;' +
    'border-radius:14px;color:#2e2926;overflow:hidden;overflow-wrap:anywhere;word-break:break-word">' + table +
    '<tr><td class="pad" style="padding:26px 32px 0">' + table +
    '<tr><td style="font-size:19px;font-weight:700;letter-spacing:-.03em;white-space:nowrap">' +
    '<img width="31" height="31" src="' + brand + '" alt="" style="vertical-align:middle;margin-right:8px;border-radius:50%">Zebby</td>' +
    '<td class="muted" align="right" style="font-size:13px;line-height:1.4;color:#6e625a;padding-left:10px">' +
    '<div class="small">' + escapeHtml(date) + '</div></td></tr></table></td></tr>' +
    opening + '<tr><td class="pad muted rule" style="' + divider + 'padding:17px 32px;color:#6e625a;font-size:12px;line-height:20px">' +
    '<span style="display:inline-block;margin-right:16px">' + escapeHtml(frequency) + '</span>' +
    '<span class="links" style="display:inline-block;float:right"><a class="accent" href="' + help + '" style="color:#a13f27">Manage schedule</a>' +
    ' &nbsp;·&nbsp; <a class="accent" href="' + escapeHtml(unsubscribe) + '" style="color:#a13f27">Unsubscribe</a></span>' +
    '</td></tr></table></div><!--[if mso]></td></tr></table><![endif]--></body></html>';
  return { subject, text: plain.join("\n"), html, attachments, headers: {
    "List-Unsubscribe": "<" + unsubscribe + ">",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  } };
}
