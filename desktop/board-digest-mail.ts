import { readFile } from "node:fs/promises";
import path from "node:path";
import { createTransport } from "nodemailer";
import { companyLogo } from "../lib/company-logos.ts";
import { scheduleSummary, type BoardDigest, type BoardSchedule, type DigestListing } from "../shared/board-digest.ts";

export function smtpOptions(schedule: BoardSchedule, password: string) {
  const { host, port, username } = schedule.smtp;
  return {
    host, port, secure: port === 465, requireTLS: true,
    tls: { minVersion: "TLSv1.2" as const, rejectUnauthorized: true, servername: host },
    auth: { user: username, pass: password }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 45000,
    disableFileAccess: true, disableUrlAccess: true, logger: false as const, debug: false,
  };
}

export async function verifySender(schedule: BoardSchedule, password: string) {
  const transport = createTransport(smtpOptions(schedule, password));
  try { await transport.verify(); }
  catch (error) {
    throw new Error((error as NodeJS.ErrnoException).code === "EAUTH"
      ? "Your mail provider declined sign-in. Check the username and app password."
      : "Couldn’t connect securely. Check the SMTP server and port.");
  } finally { transport.close(); }
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
const table = '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">';
const text = (value: string) => value.replace(/\s+/g, " ").trim();
const help = "https://github.com/desigrit/zebby-the-scout/blob/main/docs/boards.md#email-digest";

export async function digestMessage(schedule: BoardSchedule, digest: BoardDigest, appRoot: string) {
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
  const subhead = date + " · " + digest.checked + (digest.checked === 1 ? " board checked" : " boards checked");
  const plain = [heading, subhead];
  const attachments: { filename: string; content: Buffer; contentType: string; cid: string }[] = [];
  async function embed(filename: string, file: string) {
    const cid = filename + "." + digest.id + "@zebbythescout.com";
    attachments.push({ filename, content: await readFile(file), contentType: filename.endsWith(".png") ? "image/png" : "image/webp", cid });
    return "cid:" + cid;
  }
  const brand = await embed("zebby.png",path.join(appRoot,"digest-brand.png"));
  const bridge = await embed("bay.png",path.join(appRoot,"digest-bridge.png"));
  const rows: string[] = [];
  for (const [name, jobs] of groups) {
    plain.push("", name);
    const logo = companyLogo(name);
    let mark = "";
    if (logo && attachments.length < 42) {
      // Only use packaged artwork selected by the index. No remote image requests.
      const src = await embed("mark-" + rows.length + ".webp", path.join(appRoot,"renderer",logo.src)).catch(() => "");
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
  plain.push("",frequency,"Manage schedule in Zebby, under Settings > Boards.");
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>@media(max-width:540px){.company,.jobs{display:block!important;width:100%!important}.company{padding-bottom:9px}.pad{padding-left:18px!important;padding-right:18px!important}.headline{font-size:26px!important}.art{width:39%!important}.small{font-size:12px!important}}</style></head>' +
    '<body style="margin:0;background:#f5f2ee;font:14px Segoe UI,Arial,sans-serif;color:#302c29">' +
    '<div style="display:none;max-height:0;overflow:hidden">' + escapeHtml(digest.listings.slice(0,3).map(job=>text(job.title)).join(" · ")) + '</div>' +
    '<div style="max-width:640px;margin:16px auto;background:#fffefc;border-radius:12px;overflow:hidden">' + table +
    '<tr><td style="background:#f9f1e6">' + table +
    '<tr><td class="pad" style="padding:24px 0 24px 28px"><div style="font-size:18px;font-weight:bold">' +
    '<img width="30" height="30" src="' + brand + '" alt="" style="vertical-align:middle;margin-right:8px">Zebby</div>' +
    '<h1 class="headline" style="margin:16px 0 7px;font:normal 36px/1.12 Georgia,serif;letter-spacing:-1px">' + heading + '</h1>' +
    '<div class="small" style="font-size:13px;line-height:19px;color:#6e645c">' + escapeHtml(subhead) + '</div></td>' +
    '<td class="art" valign="bottom" width="49%"><img alt="" src="' + bridge + '" width="310" style="display:block;width:100%;height:auto"></td></tr></table></td></tr>' +
    '<tr><td class="pad" style="padding:4px 28px">' + table + rows.join("") + '</table></td></tr>' +
    '<tr><td class="pad" style="background:#f8f6f3;border-top:1px solid #e8e0da;padding:17px 28px;color:#71675f;font-size:12px;line-height:20px">' +
    '<a href="' + help + '" style="float:right;color:#a64a34">Manage schedule</a>' + escapeHtml(frequency) + '</td></tr></table></div></body></html>';
  return { from: { name: "Zebby", address: schedule.smtp.from }, to: [{name:"",address:schedule.email}], subject,
    messageId: "<" + digest.id + "@" + schedule.smtp.from.split("@")[1] + ">",
    text: plain.join("\n"), html, attachments };
}

export async function sendDigest(schedule: BoardSchedule, password: string, digest: BoardDigest, appRoot: string) {
  const message = await digestMessage(schedule, digest, appRoot);
  const transport = createTransport(smtpOptions(schedule,password));
  try { await transport.sendMail(message); }
  finally { transport.close(); }
}
