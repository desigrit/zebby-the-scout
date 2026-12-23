import { createHash, randomBytes, randomInt } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { boardEmail, scheduleSchema } from "../shared/board-digest.ts";
import { emailRenderer, verificationMessage, type Artwork, type Message } from "./board-email-template.ts";
import { unsubscribePath } from "./board-unsubscribe.ts";
import { ServiceError } from "./errors.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const opaque = () => randomBytes(32).toString("hex");
const nonce = z.string().regex(/^[a-f0-9]{64}$/);
const requestBody = z.object({ email: boardEmail }).strict();
const verifyBody = requestBody.extend({ challenge: nonce, code: z.string().regex(/^\d{6}$/) });
const label = z.string().trim().max(1024).refine(value => !/[\r\n\0]/.test(value));
const sendBody = z.object({
  schedule: scheduleSchema,
  digest: z.object({
    id: z.string().uuid(), date: z.string().date(), checked: z.number().int().nonnegative().max(10000),
    listings: z.array(z.object({
      company: label, title: label, location: label,
      url: z.string().max(4000).refine(value => {
        if (!/^https:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value)) return false;
        const url = new URL(value);
        return url.hostname.includes(".") && !url.username && !url.password && !url.port;
      }),
    }).strict()).min(1).max(1000),
  }).strict(),
}).strict();
const minute = 60_000, day = 1440 * minute;
const paused = () => new ServiceError("Email delivery is temporarily unavailable. Try again later.", 503);
const limited = () => new ServiceError("Email limit reached. Try again later.", 429);
const invalidCode = () => new ServiceError("Check the code or request a new one.", 400);
const invalidToken = () => new ServiceError("Verify your email again to resume scheduled checks.", 401);

export function resendDelivery(apiKey: string, post = fetch) {
  return async (email: string, message: Message, id: string) => {
    const response = await post("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json",
        "User-Agent": "Zebby/Boards", "Idempotency-Key": id },
      body: JSON.stringify({ from: "Zebby <jobs@updates.zebbythescout.com>", to: [email], ...message }),
    }).catch(() => { throw paused(); });
    if (!response.ok) {
      await response.body?.cancel();
      throw response.status === 429 ? limited() : paused();
    }
    if (!(await response.json() as { id?: string }).id) throw paused();
  };
}

type Options = {
  file: string;
  publicUrl: string;
  art: Artwork;
  now?: () => number;
  deliver: ReturnType<typeof resendDelivery>;
};

// One service process owns this database. All quota checks and claims happen
// synchronously before the first network await. No message bodies are stored.
export function boardEmailService({ file, publicUrl, art, now = Date.now, deliver }: Options) {
  const compose = emailRenderer(art);
  const endpoint = new URL(unsubscribePath, publicUrl);
  if (endpoint.protocol !== "https:") throw new Error("Email links require HTTPS.");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=3000; " +
    "CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, recipient TEXT, proof TEXT, tries INTEGER, expires INTEGER);" +
    "CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, recipient TEXT, active INTEGER);" +
    "CREATE INDEX IF NOT EXISTS devices_recipient ON devices(recipient);" +
    "CREATE TABLE IF NOT EXISTS unsubscribe_links (proof TEXT PRIMARY KEY, recipient TEXT NOT NULL);" +
    "CREATE TRIGGER IF NOT EXISTS remove_unused_links AFTER DELETE ON devices " +
    "WHEN NOT EXISTS (SELECT 1 FROM devices WHERE recipient=OLD.recipient) BEGIN " +
    "DELETE FROM unsubscribe_links WHERE recipient=OLD.recipient; END;" +
    "CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, recipient TEXT, payload TEXT, created INTEGER, sent INTEGER);" +
    "CREATE TABLE IF NOT EXISTS requests (kind TEXT, recipient TEXT, source TEXT, created INTEGER);" +
    "CREATE INDEX IF NOT EXISTS request_time ON requests(created);");
  function cleanup() {
    const t = now();
    db.prepare("DELETE FROM challenges WHERE expires<=?").run(t);
    db.prepare("DELETE FROM requests WHERE created<?").run(t - 32 * day);
    db.prepare("DELETE FROM deliveries WHERE created<?").run(t - 14 * day);
    db.prepare("DELETE FROM devices WHERE active<?").run(t - 180 * day);
  }
  function reserve(kind: "code" | "digest", recipient: string, ip: string) {
    const t = now(), source = hash(ip);
    const start = new Date(t);
    start.setUTCDate(1);
    start.setUTCHours(0,0,0,0);
    const totals = db.prepare("SELECT sum(created>=?) AS month, sum(created>=?) AS today, " +
      "sum(kind='code' AND created>=?) AS codes, sum(source=? AND kind='code' AND created>=?) AS by_ip, " +
      "sum(recipient=? AND kind=? AND created>=?) AS by_address, " +
      "sum(recipient=? AND kind='code' AND created>?) AS recent FROM requests WHERE created>=?")
      .get(+start, t - t % day, t - t % day, source, t - day, recipient, kind, t - day, recipient, t - minute,
        Math.min(+start, t - day)) as Record<string, number>;
    if (totals.month >= 3000 || totals.today >= 100) throw limited();
    if (kind === "code") {
      if (totals.recent) throw new ServiceError("Wait a minute before requesting another code.", 429);
      if (totals.codes >= 40 || totals.by_ip >= 12 || totals.by_address >= 5) throw limited();
    } else if (totals.by_address >= 12) throw limited();
    db.prepare("INSERT INTO requests VALUES (?,?,?,?)").run(kind, recipient, source, t);
  }
  function unsubscribe(key: string) {
    const link = db.prepare("SELECT recipient FROM unsubscribe_links WHERE proof=?").get(hash(key));
    if (!link) return false;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM challenges WHERE recipient=?").run(link.recipient);
      // The last device also invalidates the links, including after a later opt-in.
      db.prepare("DELETE FROM devices WHERE recipient=?").run(link.recipient);
      db.exec("COMMIT");
      return true;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  async function handle(method: string, path: string, input: unknown, token: string, ip: string) {
    if (method === "GET" && path === "/v1/board-email/status") return { available: true };
    if (method !== "POST") throw new ServiceError("Unknown email request.", 404);
    const t = now();
    if (path === "/v1/board-email/request") {
      const { email } = requestBody.parse(input);
      const recipient = hash(email.toLowerCase());
      reserve("code", recipient, ip);
      const challenge = opaque(), code = randomInt(1_000_000).toString().padStart(6, "0");
      // Unsubscribe must invalidate even a code that is still in transit.
      db.prepare("INSERT INTO challenges VALUES (?,?,?,0,?)")
        .run(hash(challenge), recipient, hash(challenge + code), t + 10 * minute);
      try { await deliver(email, verificationMessage(code), "board-code/" + hash(challenge)); }
      catch (error) {
        db.prepare("DELETE FROM challenges WHERE id=?").run(hash(challenge));
        throw error;
      }
      return { challenge };
    }
    if (path === "/v1/board-email/verify") {
      const { email, challenge, code } = verifyBody.parse(input);
      const recipient = hash(email.toLowerCase()), id = hash(challenge);
      const row = db.prepare("UPDATE challenges SET tries=tries+1 WHERE id=? AND recipient=? AND tries<5 AND expires>? RETURNING proof")
        .get(id, recipient, t);
      if (!row || row.proof !== hash(challenge + code)) throw invalidCode();
      db.prepare("DELETE FROM challenges WHERE id=?").run(id);
      const key = opaque();
      db.prepare("INSERT INTO devices VALUES (?,?,?)").run(hash(key), recipient, t);
      return { token: key };
    }
    if (!nonce.safeParse(token).success) throw invalidToken();
    if (path === "/v1/board-email/remove") {
      db.prepare("DELETE FROM devices WHERE token=?").run(hash(token));
      return { removed: true };
    }
    if (path !== "/v1/board-email/send" && path !== "/v1/board-email/subscription") throw new ServiceError("Unknown email request.", 404);
    const device = db.prepare("SELECT recipient FROM devices WHERE token=? AND active>=?").get(hash(token), t - 180 * day);
    if (!device) throw invalidToken();
    if (path === "/v1/board-email/subscription") return { active: true };
    const { schedule, digest } = sendBody.parse(input);
    const recipient = hash(schedule.email.toLowerCase());
    if (device.recipient !== recipient) throw invalidToken();
    const id = hash(recipient + digest.id), payload = hash(JSON.stringify({ schedule, digest }));
    const previous = db.prepare("SELECT * FROM deliveries WHERE id=?").get(id);
    if (previous) {
      if (previous.sent) return { sent: true };
      if (previous.payload !== payload || t - Number(previous.created) >= day) {
        throw new ServiceError("Delivery could not be confirmed. See Boards for new openings.", 409);
      }
    } else {
      const count = db.prepare("SELECT count(*) AS n FROM deliveries WHERE recipient=? AND created>?").get(recipient, t-day);
      if (Number(count?.n) >= 4) throw limited();
    }
    reserve("digest", recipient, ip);
    db.prepare("INSERT OR IGNORE INTO deliveries VALUES (?,?,?,?,0)").run(id, recipient, payload, t);
    db.prepare("UPDATE devices SET active=? WHERE token=?").run(t, hash(token));
    // A separate, single-purpose key keeps retries identical without exposing
    // the delivery credential, recipient address or any board data in the link.
    const key = hash("boards-unsubscribe/" + token);
    db.prepare("INSERT OR IGNORE INTO unsubscribe_links VALUES (?,?)").run(hash(key), recipient);
    await deliver(schedule.email, compose(schedule, digest, endpoint.href + "?key=" + key), "board-digest/" + id);
    db.prepare("UPDATE deliveries SET sent=1 WHERE id=?").run(id);
    return { sent: true };
  }
  cleanup();
  return { handle, unsubscribe, cleanup, close: () => db.close() };
}
