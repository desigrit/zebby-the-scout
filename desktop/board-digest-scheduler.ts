import { createHash, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { defaultSchedule, localDate, nextBoardCheck, scheduleSchema, scheduledDays,
  type BoardDigest, type BoardSchedule, type DigestListing, type ScheduleStatus } from "../shared/board-digest.ts";
import { writeProfileSettings } from "./settings-persistence.ts";

type Delivery = { digest: BoardDigest; attempts: number; retryAt: number };
type RecordFile = { schedule: BoardSchedule; credential: string; configuredAt: number; lastRun: string;
  pending: Delivery[]; notice: string; error: string };
export type DigestDependencies = {
  profile: string;
  protect(value: string): string;
  reveal(value: string): string;
  ready(): boolean;
  check(): Promise<{ checked: number; total: number; listings: DigestListing[] }>;
  verify(schedule: BoardSchedule, password: string): Promise<void>;
  send(credential: string, schedule: BoardSchedule, digest: BoardDigest): Promise<void>;
  changed(): void;
  now?(): Date;
};
const blank = (): RecordFile => ({ schedule: defaultSchedule, credential: "", configuredAt: 0, lastRun: "", pending: [], notice: "", error: "" });
const minute = 60_000;

export function uniqueOpenings(listings: DigestListing[]) {
  const seen = new Set<string>();
  return listings.filter(job => {
    let url: URL;
    try { url = new URL(job.url); } catch { return false; }
    if (url.protocol !== "https:" || url.username || url.password || url.port || job.url.length > 4000) return false;
    for (const key of [...url.searchParams.keys()]) if (/^(?:utm_|gh_src$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    if (seen.has(url.href)) return false;
    seen.add(url.href);
    return true;
  });
}

// Each profile has a private encrypted schedule for each Boards file. Neither
// the email address nor delivery credentials travel with a synced database.
export class BoardDigestScheduler {
  private file = "";
  private record = blank();
  private task?: Promise<void>;
  private revision = 0;
  private saving = false;
  private stopped = false;
  private writes: Promise<void> = Promise.resolve();
  private deps: DigestDependencies;
  constructor(deps: DigestDependencies) { this.deps = deps; }
  private now() { return this.deps.now?.() ?? new Date(); }
  get enabled() { return this.record.schedule.enabled; }
  get status(): ScheduleStatus {
    const { schedule, credential, lastRun, notice, error } = this.record;
    return { schedule, verified: Boolean(credential), next: nextBoardCheck(schedule, this.now(), lastRun),
      running: Boolean(this.task), notice, error };
  }

  async open(workspace: string) {
    const version = ++this.revision;
    this.file = "";
    this.record = blank();
    if (!workspace) return;
    const name = createHash("sha256").update(process.platform === "win32" ? workspace.toLowerCase() : workspace).digest("hex");
    const file = path.join(this.deps.profile, "board-digest-" + name + ".json");
    this.file = file;
    try {
      await this.writes;
      const parsed: RecordFile = JSON.parse(this.deps.reveal(await readFile(file, "utf8")));
      if (version !== this.revision) return;
      if (!scheduleSchema.safeParse(parsed.schedule).success || !parsed.credential || !Array.isArray(parsed.pending)) throw new Error();
      this.record = parsed;
    } catch (error) {
      if (version === this.revision && (error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.record.error = "Couldn’t open the saved schedule. Set it up again on this computer.";
      }
    }
  }

  private async save(value: RecordFile, revision: number) {
    if (revision !== this.revision || !this.file) return;
    const encrypted = this.deps.protect(JSON.stringify(value)), file = this.file;
    const write = this.writes.then(() => writeProfileSettings(file, encrypted));
    this.writes = write.catch(() => {});
    await write;
    if (this.revision === revision) this.record = value;
  }

  async configure(input: unknown, credential?: string) {
    if (!this.file) throw new Error("Open a Boards file first.");
    if (this.saving) throw new Error("Wait for the schedule to finish saving.");
    const parsed = scheduleSchema.safeParse(input);
    if (!parsed.success) throw new Error("Check your email address, time and days.");
    const schedule = parsed.data;
    const same = schedule.email === this.record.schedule.email;
    const sameServer = JSON.stringify(schedule.smtp) === JSON.stringify(this.record.schedule.smtp);
    const key = credential || (sameServer && this.record.credential);
    if (!key || typeof key !== "string" || key.length > 2048 || /[\r\n\0]/.test(key)) throw new Error("Enter your outgoing mail password.");
    if (this.task && schedule.enabled) throw new Error("Wait for the current check to finish.");
    this.saving = true;
    const workspace = this.revision;
    try {
      if (credential) await this.deps.verify(schedule, key);
      if (this.stopped || workspace !== this.revision) throw new Error("The Boards file changed. Try again.");
      await this.save({ ...this.record, schedule, credential: key, configuredAt: this.now().getTime(),
        pending: same && schedule.enabled ? this.record.pending : [], error: "", notice: "" }, ++this.revision);
    } finally { this.saving = false; this.deps.changed(); }
    return this.status;
  }

  async remove() {
    if (this.saving || !this.file) throw new Error("Wait for your Boards settings to load.");
    this.saving = true;
    const revision = ++this.revision, file = this.file;
    try {
      await this.writes;
      await rm(file, { force: true });
      if (revision === this.revision) this.record = blank();
      return this.status;
    } finally { this.saving = false; this.deps.changed(); }
  }

  tick() {
    if (this.task || this.saving || this.stopped || !this.enabled || !this.file) return this.task;
    const { schedule, lastRun, configuredAt, pending } = this.record;
    const now = this.now(), day = localDate(now);
    const [hour, minuteOfHour] = schedule.time.split(":").map(Number);
    const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minuteOfHour).getTime();
    const elapsed = now.getTime() - due;
    const run = day !== lastRun && scheduledDays(schedule).includes(now.getDay()) && configuredAt <= due
      && elapsed >= 0 && elapsed < 5 * minute && this.deps.ready();
    if (!run && !pending.some(entry => entry.retryAt <= now.getTime())) return;
    const revision = this.revision;
    this.task = this.process(revision, run ? day : "").catch(() => {
      if (this.revision === revision) this.record.error = "Couldn’t save the automatic check. Check your local storage.";
    }).finally(() => { this.task = undefined; this.deps.changed(); });
    this.deps.changed();
    return this.task;
  }

  private async process(revision: number, day: string) {
    const current = () => this.revision === revision && !this.stopped;
    if (day) {
      // Claim the local date before any provider work, even if Zebby restarts.
      await this.save({ ...this.record, lastRun: day, notice: "", error: "" }, revision);
      if (!current()) return;
      if (!this.deps.ready()) {
        await this.save({ ...this.record, lastRun: "" }, revision);
        return;
      }
      let result;
      try { result = await this.deps.check(); }
      catch {
        await this.save({ ...this.record, error: "Automatic check failed. Try Check all in Boards." }, revision);
        return;
      }
      if (this.revision !== revision) return;
      const listings = uniqueOpenings(result.listings);
      const pending = this.record.pending.filter(entry => this.now().getTime() - Date.parse(entry.digest.date + "T00:00:00") < 7 * 86400000);
      if (listings.length) pending.push({ digest: { id: randomUUID(), date: day, checked: result.checked, listings }, retryAt: 0, attempts: 0 });
      await this.save({ ...this.record, pending,
        notice: !result.total ? "Add a board to start automatic checks." : !listings.length && result.checked ? "No new openings at the last check." : "",
        error: result.checked < result.total ? "Some boards couldn’t be checked. See Boards for details." : "" }, revision);
    }
    for (const entry of this.record.pending) {
      if (!current() || entry.retryAt > this.now().getTime()) continue;
      try {
        await this.deps.send(this.record.credential, this.record.schedule, entry.digest);
      } catch {
        if (this.revision !== revision) return;
        const attempts = entry.attempts + 1;
        const retryAt = this.now().getTime() + Math.min(360, 5 * 2 ** Math.min(attempts - 1, 7)) * minute;
        await this.save({ ...this.record, pending: this.record.pending.map(item => item === entry ? { ...item, attempts, retryAt } : item),
          error: "Couldn’t deliver your email. Zebby will retry automatically." }, revision);
        return;
      }
      if (this.revision !== revision) return;
      const count = entry.digest.listings.length;
      await this.save({ ...this.record, pending: this.record.pending.filter(item => item !== entry),
        error: entry.attempts ? "" : this.record.error, notice: "Emailed " + count + (count === 1 ? " new opening." : " new openings.") }, revision);
    }
  }
  async stop() { this.stopped = true; await this.task; await this.writes; }
}
