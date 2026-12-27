import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { onlineAnalysis } from "../desktop/online-analysis.ts";
import { boardListingTitle } from "../shared/board-listing-title.ts";
import { boardLastCheckedLabel } from "../shared/board-last-checked.ts";
import { boardLabel, companyFromUrl } from "../shared/board-label.ts";

test("board labels use the company, meaningful paths and the most specific search", () => {
  for (const [link, label] of [
    ["https://motional.com/open-positions#/?search=Product+Management", "Motional · Open Positions · Search"],
    ["https://jobs.uber.com/en/jobs/?team=Product&subTeam=Product%20Management&countries=United%20States", "Uber · Jobs · Product Management"],
    ["https://slack.com/careers/dept/product", "Slack · Careers · Dept · Product"],
    ["https://explore.jobs.netflix.net/careers?Teams=Product%20Management&Region=ucan&domain=netflix.com&sort_by=relevance", "Netflix · Careers · Product Management"],
    ["https://www.google.com/about/careers/applications/jobs/results/?q=%22Product%20Manager%22&location=United%20States&hl=en", "Google · Careers · Results · Product Manager"],
    ["https://careersatdoordash.com/job-search/?function=Product%20Management%7C", "DoorDash · Job Search · Product Management"],
    ["https://stripe.com/careers/search?query=%22Product+Manager%22&locations=North+America--United+States", "Stripe · Careers · Search · Product Manager"],
    ["https://workday.wd5.myworkdayjobs.com/Workday/?source=Careers_Website&jobFamilyGroup=3745527d2b3049a889f9cec4740ae41c", "Workday · Jobs"],
    ["https://www.lyft.com/careers#openings?category=product", "Lyft · Careers · Product"],
    ["https://job-boards.greenhouse.io/taskrabbit?departments%5B%5D=1758", "Taskrabbit · Jobs"],
    ["https://www.anthropic.com/careers/jobs?team=4002057008&office=4001218008", "Anthropic · Careers"],
    ["https://jobs.apple.com/en-us/search?search=Product+Manager&sort=relevance&page=4", "Apple · Jobs · Search · Product Manager"],
    ["https://www.lifeatcanva.com/en/jobs/?search=&pagesize=20#results", "Canva · Jobs"],
    ["https://example.co.uk/en/careers/AI?utm_source=partner", "Example · Careers · AI"],
  ]) {
    assert.equal(boardLabel(link), label, link);
    assert.equal(companyFromUrl(link), label.split(" · ")[0]);
  }
  assert.equal(boardLabel("https://example.com/%E0%A4"), "Board link");
  assert.equal(companyFromUrl("https://"), "");
});

test("recent board checks use elapsed hours across midnight and explicit time zones", () => {
  const now = Date.parse("2026-11-18T08:30:00Z"), hour = 60 * 60 * 1000;
  for (const [age, label] of [[0, "Just now"], [hour - 1, "Just now"], [hour, "1 hour ago"],
    [2 * hour, "2 hours ago"], [24 * hour - 1, "23 hours ago"]]) {
    assert.equal(boardLastCheckedLabel(new Date(now - age).toISOString(), now), label);
  }
  assert.equal(boardLastCheckedLabel("2026-11-17T23:30:00-08:00", now), "1 hour ago");
  const old = new Date(now - 24 * hour);
  assert.equal(boardLastCheckedLabel(old.toISOString(), now),
    old.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
  assert.equal(boardLastCheckedLabel(new Date(now + hour).toISOString(), now), "Just now", "Clock skew never shows negative hours");
  assert.equal(boardLastCheckedLabel("", now), "Never checked");
  assert.equal(boardLastCheckedLabel("invalid", now), "Never checked");
});

test("CTA titles recover from Workday role URLs while meaningful titles stay unchanged", () => {
  const url = "https://salesforce.wd12.myworkdayjobs.com/en-US/Slack/job/Seattle/Senior-Product-Manager--Commerce_JR123";
  assert.equal(boardListingTitle("Apply", url), "Senior Product Manager Commerce");
  assert.equal(boardListingTitle("View job", url + "?source=slack"), "Senior Product Manager Commerce");
  assert.equal(boardListingTitle("Apply", url + "-2"), "Senior Product Manager Commerce");
  assert.equal(boardListingTitle("Senior Product Manager, Commerce", url), "Senior Product Manager, Commerce");
  assert.equal(boardListingTitle("Apply", "https://example.org/jobs/123"), "");
  assert.equal(boardListingTitle("Apply", url.replace(".myworkdayjobs.com", ".myworkdayjobs.com.evil.test")), "");
  assert.equal(boardListingTitle("Apply", url.replace("_JR123", "")), "");
  assert.equal(boardListingTitle("Apply", "not a URL"), "");
  assert.equal(boardListingTitle("Apply Research Scientist", url), "Apply Research Scientist");
});

const root = await mkdtemp(path.join(tmpdir(), "zebby-boards-"));
const bundle = path.join(root, "boards.mjs");
await build({ stdin: { contents: `
  export * from './desktop/boards-store'; export * from './desktop/boards-scan';
  export * from './desktop/boards-service'; export * from './desktop/board-page'; export * from './desktop/netflix-board';
  export * from './lib/board-identity'; export * from './desktop/greenhouse-board';
  export * from './shared/boards';`, resolveDir: process.cwd() },
  outfile: bundle, bundle: true, platform: "node", format: "esm", target: "node22" });
const { BoardsStore, BoardsService, NetflixBoardPages, scanBoard, boardJobIdentity, boardSearchKey, boardUrl,
  boardsCompanionPath, boardModelContract, validatedBoardExtraction, greenhouseBoard, sameGreenhouseSearch, knownListing } = await import(pathToFileURL(bundle).href);
after(async () => { assert.ok(root.startsWith(path.resolve(tmpdir()) + path.sep)); await rm(root, { recursive: true, force: true }); });

async function fixture(work) {
  const folder = await mkdtemp(path.join(root, "case-")), profile = path.join(folder, "profile"), file = path.join(folder, "Boards.sqlite");
  const store = new BoardsStore(profile);
  try { await store.create(file); await work({ store, folder, profile, file }); }
  finally { await store.close(); }
}
const saved = { company: "Uber", url: "https://jobs.uber.com/en/jobs/?team=Product&countries=United+States" };
const jobs = (...ids) => ids.map(id => boardJobIdentity(`https://jobs.uber.com/en/jobs/${id}/`));
const scan = (...ids) => ({ jobs: jobs(...ids).map(job => ({ ...job, matches: true })), pages: 1, provider: "openai", model: "selected-model" });
const complete = (store, id, ...ids) => store.complete(id, store.get(id).revision, store.generation, scan(...ids));

test("digest discoveries belong to the committed check, independent of the unread queue", () => fixture(async ({store}) => {
  const [id] = await store.add([saved]);
  const batch = (...ids) => store.complete(id, 1, store.generation, scan(...ids), true);
  assert.deepEqual(await batch(1,2), []);
  await complete(store, id, 1,2,3);
  assert.deepEqual((await batch(1,2,3,4)).map(job => job.key), jobs(4).map(job=>job.key));
  assert.equal(store.get(id).newCount, 2);
  assert.deepEqual(await batch(3,4), []);
  assert.equal(store.get(id).newCount, 2);
}));

const googleResults = "https://www.google.com/about/careers/applications/jobs/results/";
const googleRole = "100321672476664518-product-manager-ii-google-play-monetization";

test("a saved Canva job keeps its review status when the published feed supplies its posting URL", () => fixture(async ({ store, file }) => {
  const [id] = await store.add([{ company: "Canva", url: "https://www.lifeatcanva.com/en/jobs/?search=&pagesize=20#results" }]);
  await complete(store, id, 1);
  await store.close();
  const site = "https://www.lifeatcanva.com/en/jobs/6000000001633970/business-development-representative", posting = "https://jobs.smartrecruiters.com/Canva/6000000001633970";
  const db = new DatabaseSync(file);
  try {
    db.prepare("UPDATE board_jobs SET identity=?,url=? WHERE board_id=?").run(site, site + "/", id);
    db.prepare("UPDATE board_job_details SET identity=? WHERE board_id=?").run(site, id);
  } finally { db.close(); }
  await store.open(file);
  const stable = boardJobIdentity(posting);
  assert.equal(boardJobIdentity(site).key, stable.key);
  assert.notEqual(boardJobIdentity(posting.replace("/Canva/", "/Elsewhere/")).key, stable.key);
  await store.complete(id, 1, store.generation, { ...scan(), jobs: [{ ...stable, matches: true, title: "Business Development Representative" }] });
  const board = store.get(id);
  assert.equal(board.newCount, 0); assert.equal(board.checkedCount, 1);
  assert.equal(store.listings(id, board.lastCheckId, "existing").listings[0].url, posting);
}));

test("Google job identity follows the full numeric ID while board searches retain their filters", () => {
  const url = googleResults + googleRole, job = boardJobIdentity(url);
  assert.equal(job.url, url);
  assert.deepEqual(boardJobIdentity(googleResults + "jobs/results/jobs/results/" + googleRole + "?q=Product&location=US&hl=en&page=3"), job);
  assert.equal(boardJobIdentity(googleResults + "100321672476664518-new-title#apply").key, job.key);
  assert.notEqual(boardJobIdentity(googleResults + "100321672476664519-new-title").key, job.key);
  assert.notEqual(boardSearchKey(googleResults + "?q=Product"), boardSearchKey(googleResults + "?q=Design"));
  for (const other of [googleResults + "?q=Product", url + "/apply", url.replace("www.google.com", "jobs.example.org")]) {
    assert.notEqual(boardJobIdentity(other).key, job.key);
  }
});

test("opening and importing pre-fix Google boards repairs saved links and merges duplicates without new alerts", () => fixture(async ({ store, file, folder }) => {
  const [id] = await store.add([{ company: "Google", url: googleResults + "?q=Product" }]);
  await complete(store, id, 1);
  await complete(store, id, 1, 2, 3, 4);
  const check = store.get(id).lastCheckId;
  await store.close();
  const correct = googleResults + googleRole, adjacent = googleResults + "100321672476664519-product-design";
  const legacyUrls = [googleResults + "jobs/results/" + googleRole + "?q=Product&page=3", correct + "?page=2", adjacent + "?hl=en"];
  const titles = ["Product Manager", "Product Manager II, Google Play Monetization", "Product Design"];
  const db = new DatabaseSync(file);
  try {
    for (const [index, url] of legacyUrls.entries()) {
      const old = jobs(index + 1)[0].key;
      db.prepare("UPDATE board_jobs SET identity=?,url=? WHERE identity=?").run(url, url, old);
      db.prepare("UPDATE board_job_details SET identity=?,title=?,location='United States' WHERE identity=?").run(url, titles[index], old);
    }
  } finally { db.close(); }
  function verify(saved) {
    assert.equal(saved.get(id).totalCount, 3);
    assert.equal(saved.get(id).checkedCount, 3);
    assert.equal(saved.get(id).newCount, 2);
    const [existing] = saved.listings(id, check, "existing").listings;
    assert.equal(existing.url, correct); assert.equal(existing.title, titles[1]); assert.equal(existing.location, "United States");
    assert.deepEqual(new Set(saved.listings(id, check, "new").listings.map(item => item.url)), new Set([adjacent, jobs(4)[0].url]));
    assert.ok(saved.knownMatches(id, 1).has(boardJobIdentity(correct).key));
  }
  const imported = new BoardsStore(path.join(folder, "import-profile"));
  try {
    await imported.create(path.join(folder, "import.sqlite")); await imported.importHistory(file); verify(imported);
  } finally { await imported.close(); }
  await store.open(file); verify(store);
  await store.reviewed(id, check);
  const replay = scan(4);
  for (const url of legacyUrls) replay.jobs.push({ key: url, url, matches: true });
  await store.complete(id, 1, store.generation, replay);
  await store.close(); await store.open(file);
  assert.equal(store.get(id).totalCount, 3); assert.equal(store.get(id).newCount, 0);
  assert.equal(store.listings(id, store.get(id).lastCheckId, "existing").total, 3);
}));

test("the first check is a baseline, discoveries accumulate, and reviews use the displayed watermark", () => fixture(async ({ store }) => {
  const [id] = await store.add([saved]);
  await complete(store, id, 1, 2); assert.equal(store.get(id).newCount, 0);
  await complete(store, id, 3, 2, 1); const displayed = store.get(id).lastCheckId;
  assert.equal(store.get(id).newCount, 1);
  await complete(store, id, 1, 2, 3); assert.equal(store.get(id).newCount, 1);
  await complete(store, id, 2, 4); assert.equal(store.get(id).newCount, 2, "A disappeared but unreviewed listing still needs review");
  await store.reviewed(id, displayed); assert.equal(store.get(id).newCount, 1, "A stale review cannot acknowledge later discoveries");
  await store.reviewed(id, store.get(id).lastCheckId); assert.equal(store.get(id).newCount, 0);
  await complete(store, id, 4, 3, 2, 1); assert.equal(store.get(id).newCount, 0, "Reappearance and ordering do not create new jobs");
}));

test("a failed scan preserves the last successful count and timestamp", () => fixture(async ({ store }) => {
  const [id] = await store.add([saved]); await complete(store, id, 1); await complete(store, id, 1, 2);
  const before = store.get(id);
  await store.failed(id, before.revision, store.generation, "Pagination unavailable");
  const result = store.get(id);
  assert.equal(result.lastCheckedAt, before.lastCheckedAt); assert.equal(result.lastCheckId, before.lastCheckId);
  assert.equal(result.newCount, 1); assert.equal(result.error, "Pagination unavailable");
}));

test("renaming preserves history, changing filters creates a new baseline, and stale checks are rejected", () => fixture(async ({ store }) => {
  const [id] = await store.add([saved]); await complete(store, id, 1); await complete(store, id, 1, 2);
  const before = store.get(id), generation = store.generation;
  await store.update(id, { ...saved, company: "Uber Product" }); assert.equal(store.get(id).newCount, 1);
  await store.update(id, { ...saved, url: saved.url + "&city=Seattle" });
  assert.equal(store.get(id).lastCheckedAt, ""); assert.equal(store.get(id).newCount, 0);
  await assert.rejects(store.complete(id, before.revision, generation, scan(1, 2, 3)), /changed/);
  await assert.rejects(store.reviewed(id, before.lastCheckId), /Refresh/);
  await complete(store, id, 5, 6); assert.equal(store.get(id).newCount, 0);
  await store.remove(id); assert.deepEqual(store.list(), []);
}));

test("duplicate links roll back the entire add, with no partial records", () => fixture(async ({ store }) => {
  await assert.rejects(store.add([saved, { ...saved, url: "https://jobs.uber.com/en/jobs?countries=United+States&team=Product" }]), /already saved/);
  assert.equal(store.list().length, 0); assert.equal(store.status.dirty, false);
}));

test("old Boards files keep their baseline and unread history when tracking instructions are introduced", () => fixture(async ({ store, file }) => {
  const [id] = await store.add([saved]);
  await complete(store, id, 1); await complete(store, id, 1, 2);
  await store.close();
  const original = new DatabaseSync(file);
  original.exec("ALTER TABLE boards DROP COLUMN instructions; ALTER TABLE board_jobs DROP COLUMN matches; PRAGMA user_version=1;");
  original.close();
  const bytes = await readFile(file);
  await store.open(file);
  const board = store.get(id);
  assert.equal(board.instructions, ""); assert.equal(board.newCount, 1); assert.equal(board.totalCount, 2);
  assert.deepEqual(await readFile(file), bytes, "Opening alone leaves the shared file intact");
  await complete(store, id, 1, 2, 3);
  await store.close(); await store.open(file); assert.equal(store.get(id).newCount, 2);
}));

test("one link can have distinct instructions, and changing or clearing them starts a fresh baseline", () => fixture(async ({ store }) => {
  const instructions = "Look for Senior or Principal Product Manager roles only.";
  const [all, senior] = await store.add([saved, { ...saved, instructions }]);
  await complete(store, senior, 1); await complete(store, senior, 1, 2);
  await assert.rejects(store.add([{ ...saved, instructions: "  " + instructions + " " }]), /already saved/);
  await assert.rejects(store.update(senior, { ...saved, instructions: "" }), /already saved/);
  await store.update(senior, { ...saved, company: "Product roles" }); assert.equal(store.get(senior).newCount, 1);
  assert.equal(store.get(senior).instructions, instructions);
  const before = store.get(senior);
  await store.update(senior, { ...saved, instructions: "Look under the Product heading." });
  assert.equal(store.get(senior).newCount, 0); assert.equal(store.get(senior).lastCheckedAt, "");
  await assert.rejects(store.complete(senior, before.revision, store.generation, scan(3)), /changed/);
  assert.equal(store.knownMatches(senior, store.get(senior).revision).size, 0);
  await store.remove(all); await store.update(senior, { ...saved, instructions: "" });
  assert.equal(store.get(senior).instructions, ""); assert.equal(store.get(senior).revision, before.revision + 2);
}));

test("Boards cannot open or modify an Applications database", () => fixture(async ({ store, folder }) => {
  const file = path.join(folder, "Applications.sqlite"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE applications (id TEXT); PRAGMA user_version=10;"); db.close();
  const before = await readFile(file);
  await assert.rejects(store.open(file), /separate file/); assert.deepEqual(await readFile(file), before);
  await assert.rejects(store.create(file), { code: "EEXIST" }); assert.deepEqual(await readFile(file), before);
}));

test("cloud saves preserve file identity and reopen the same job history", () => fixture(async ({ store, file }) => {
  const original = await stat(file, { bigint: true }), [id] = await store.add([saved]);
  await complete(store, id, 1); await complete(store, id, 1, 2);
  assert.equal((await stat(file, { bigint: true })).ino, original.ino);
  const before = await readFile(file); await store.close(); await store.open(file);
  assert.deepEqual(await readFile(file), before); assert.equal(store.get(id).newCount, 1);
}));

test("a locked OneDrive file recovers pending local work across restart", () => fixture(async ({ store, profile, file }) => {
  const observer = new DatabaseSync(file), before = await readFile(file);
  observer.exec("BEGIN; SELECT * FROM boards;");
  try {
    await assert.rejects(store.add([saved]), /Retry save/);
    assert.equal(store.status.dirty, true); assert.equal(store.list().length, 1);
    assert.deepEqual(await readFile(file), before);
  } finally { observer.exec("ROLLBACK"); observer.close(); }
  await store.close();
  const reopened = new BoardsStore(profile);
  try {
    assert.equal(await reopened.recoverOnStartup(), true); assert.equal(reopened.status.dirty, true);
    assert.equal(reopened.list()[0].company, "Uber"); await reopened.retrySave();
    assert.equal(reopened.status.dirty, false);
    const savedDb = new DatabaseSync(file, { readOnly: true });
    try { assert.equal(savedDb.prepare("SELECT COUNT(*) AS n FROM boards").get().n, 1); } finally { savedDb.close(); }
  } finally { await reopened.close(); }
}));

test("an external writer cannot be overwritten, and pending work can be recovered separately", () => fixture(async ({ store, folder, file }) => {
  const observer = new DatabaseSync(file); observer.exec("BEGIN; SELECT * FROM boards;");
  try { await assert.rejects(store.add([saved]), /Retry save/); }
  finally { observer.exec("ROLLBACK"); }
  observer.exec("INSERT INTO boards(id,company,url,search_key,created_at) VALUES('other','External','https://example.org/jobs','external','now');"); observer.close();
  const external = await readFile(file);
  await assert.rejects(store.retrySave(), /changed outside/); assert.deepEqual(await readFile(file), external);
  const recovery = path.join(folder, "Recovered.sqlite"); await store.saveRecoveryCopy(recovery); await store.open(recovery);
  assert.equal(store.list()[0].company, "Uber"); assert.deepEqual(await readFile(file), external);
}));

test("a crash after successful publication clears the stale recovery marker without a conflict", () => fixture(async ({ store, profile, file }) => {
  const oldHash = createHash("sha256").update(await readFile(file)).digest("hex"); await store.add([saved]); await store.close();
  const working = path.join(profile, (await readdir(profile)).find(name => /^boards-[a-f0-9]{64}\.sqlite$/.test(name)));
  await writeFile(path.join(profile, "boards-pending.json"), JSON.stringify({ target: file, working, hash: oldHash }));
  assert.equal(await store.recoverOnStartup(), true); assert.equal(store.status.dirty, false); assert.equal(store.list().length, 1);
}));

test("a missing cloud file is not recreated by a write", () => fixture(async ({ store, file }) => {
  await rename(file, file + ".moved"); await assert.rejects(store.add([saved]), /find your Boards file/);
  await assert.rejects(stat(file), { code: "ENOENT" }); assert.equal(store.list().length, 0);
}));

test("identities preserve filter semantics but ignore known job slugs and tracking", () => {
  assert.notEqual(boardSearchKey(saved.url), boardSearchKey(saved.url + "&city=Seattle"));
  assert.notEqual(boardSearchKey("https://example.org/jobs#remote"), boardSearchKey("https://example.org/jobs#office"));
  assert.equal(boardJobIdentity("https://www.metacareers.com/profile/job_details/123/?utm_source=one").key,
    boardJobIdentity("https://metacareers.com/jobs/job_details/123/").key);
  assert.equal(boardJobIdentity("https://salesforce.wd12.myworkdayjobs.com/en-US/Slack/job/Seattle/Old-title_JR123").key,
    boardJobIdentity("https://salesforce.wd12.myworkdayjobs.com/Slack/job/NY/New-title_JR123").key);
  assert.notEqual(boardJobIdentity("https://example.org/job?id=1").key, boardJobIdentity("https://example.org/job?id=2").key);
  assert.equal(boardJobIdentity("https://example.org/job?id=1&utm_source=one").key, boardJobIdentity("https://example.org/job?id=1").key);
  for (const url of ["http://example.org", "https://localhost", "https://site.internal", "https://user:pass@example.org", "https://example.org:4433"]) assert.throws(() => boardUrl(url));
});

const page = (ids, overrides = {}) => ({ url: saved.url, title: "Product jobs", summary: "Jobs", candidates: ids.map((id, i) => ({ id: "l" + i, url: jobs(id)[0].url, text: "Product role" })),
  controls: [], expectedTotal: null, pageNumber: null, pageCount: null, empty: false, loading: false, blocked: false, atBottom: true, scrollY: 0, height: 900, ...overrides });
function readerFor(pages) {
  let index = 0;
  return { closed: false, opens: 0, clicks: [], async open() { this.opens++; }, async read() { return pages[index]; },
    async next(id) { this.clicks.push(id); index = Math.min(index + 1, pages.length - 1); }, close() { this.closed = true; } };
}
const allLinks = async input => ({ listingIds: input.candidates.map(candidate => candidate.id), nextControlId: "" });
const run = (reader, extract = allLinks, overrides = {}) => scanBoard({ url: saved.url, reader, extract, signal: new AbortController().signal,
  provider: "openai", model: "selected-model", progress() {}, ...overrides });
const next = { id: "c0", text: "Go to next page", context: "", disabled: false };

const netflixUrl = "https://explore.jobs.netflix.net/careers?Teams=Product%20Management&Region=ucan&domain=netflix.com&sort_by=relevance";
const netflixFilters = { Teams: ["Product Management"], Region: ["ucan"] };
const netflixBatch = (ids, count, query = netflixFilters) => ({ domain: "netflix.com", query, count,
  positions: ids.map(id => ({ id, canonicalPositionUrl: "https://explore.jobs.netflix.net/careers/job/" + id,
    name: "Role " + id, department: "Product Management", locations: ["Los Gatos"], isPrivate: false })) });
function scanNetflix(batches, options = {}) {
  const url = options.url || netflixUrl, requests = [];
  const pages = new NetflixBoardPages(new URL(url), async (input, init) => {
    const request = new URL(input);
    assert.equal(request.origin + request.pathname, "https://explore.jobs.netflix.net/api/apply/v2/jobs");
    assert.deepEqual(request.searchParams.getAll("Teams"), ["Product Management"]);
    assert.deepEqual(request.searchParams.getAll("Region"), ["ucan"]);
    assert.equal(request.searchParams.get("sort_by"), "relevance");
    assert.equal(request.searchParams.has("pid"), false);
    assert.equal(init.redirect, "error");
    const payload = batches[requests.length];
    requests.push(Number(request.searchParams.get("start")));
    return Response.json(payload);
  }, new AbortController().signal);
  const reader = { open: async () => {}, read: () => pages.read(), next: id => pages.next(id), close: () => {} };
  return { requests, scan: () => run(reader, options.extract || (() => assert.fail("Unexpected AI call")), { url, instructions: options.instructions }) };
}

test("Netflix collects every filtered position before classifying tracking instructions", async () => {
  const search = scanNetflix([netflixBatch([100, 101], 3), netflixBatch([102], 3)], {
    url: netflixUrl + "&pid=101", instructions: "Track Role 102",
    extract: async input => {
      assert.equal(input.task, "roles"); assert.deepEqual(search.requests, [0, 2]);
      assert.deepEqual(input.candidates.map(role => role.title), ["Role 100", "Role 101", "Role 102"]);
      assert.ok(input.candidates.every(role => role.department === "Product Management" && role.text.includes("Los Gatos")));
      return { decisions: Object.fromEntries(input.candidates.map(role => [role.id, role.title === "Role 102"])) };
    },
  });
  const result = await search.scan();
  assert.equal(result.pages, 2);
  assert.deepEqual(result.jobs.map(job => job.matches), [false, false, true]);
  assert.equal(result.jobs[2].key, "https://explore.jobs.netflix.net/careers/job/102");
});

test("Netflix rejects dropped filters, changing totals, repeated IDs, partial and invalid batches", async () => {
  const first = netflixBatch([100], 2);
  const cases = [
    [[{ ...first, query: { Region: ["ucan"] } }], /Teams filter/],
    [[first, netflixBatch([101], 2, { ...netflixFilters, Region: [] })], /Region filter/],
    [[first, netflixBatch([101], 3)], /count changed/],
    [[first, netflixBatch([100], 2)], /repeated/],
    [[first, netflixBatch([], 2)], /incomplete batch/],
    [[netflixBatch([100, 100], 2)], /could be verified/],
    [[{ ...first, positions: [{ ...first.positions[0], canonicalPositionUrl: "https://example.org/job/100" }] }], /job ID/],
    [[{ ...first, positions: [] , count: "0" }], /incomplete results/],
  ];
  for (const [batches, error] of cases) await assert.rejects(scanNetflix(batches).scan(), error);
  assert.deepEqual((await scanNetflix([netflixBatch([], 0)]).scan()).jobs, []);
});

test("instructions run after coverage checks and only matching new vacancies enter the unread count", () => fixture(async ({ store, file }) => {
  const instructions = "Look for Senior or Principal Product Manager roles only.";
  const [id] = await store.add([{ ...saved, instructions }]);
  const observed = [
    { key: 1, title: "Product Manager", department: "Product" },
    { key: 2, title: "Product Designer", department: "Design" },
    { key: 3, title: "Senior Product Manager", department: "Product" },
    { key: 4, title: "Principal Product Marketing Manager", department: "Marketing" },
  ];
  const classified = [];
  const check = async (count, expectedTotal = count, invalid = false) => {
    const board = store.get(id), candidates = observed.slice(0, count).map(({ key, title, department }) =>
      ({ id: "l" + key, url: jobs(key)[0].url, text: title, title, department }));
    const result = await run(readerFor([page([], { candidates, expectedTotal })]), async input => {
      if (input.task !== "roles") return allLinks(input);
      assert.equal(input.criteria, instructions);
      assert.ok(input.candidates.every(item => item.title && item.department));
      classified.push(input.candidates.map(item => item.title));
      if (invalid) return { decisions: {} };
      return { decisions: Object.fromEntries(input.candidates.map(item => [item.id, item.title === "Senior Product Manager"])) };
    }, { instructions, knownMatches: store.knownMatches(id, board.revision) });
    await store.complete(id, board.revision, store.generation, result);
  };
  await check(2); assert.equal(store.get(id).totalCount, 0); assert.ok(store.get(id).lastCheckedAt);
  await check(4); assert.equal(store.get(id).newCount, 1); assert.equal(store.get(id).totalCount, 1);
  assert.deepEqual(classified, [["Product Manager", "Product Designer"], ["Senior Product Manager", "Principal Product Marketing Manager"]]);
  await store.close(); await store.open(file); await check(4);
  assert.equal(classified.length, 2, "Previously excluded roles are not reconsidered or charged again");
  const last = store.get(id).lastCheckId;
  await assert.rejects(check(4, 5), /could be verified/);
  observed.push({ key: 5, title: "Untitled role", department: "Product" });
  await assert.rejects(check(5, 5, true), /classify every role/);
  assert.equal(store.get(id).lastCheckId, last); assert.equal(store.get(id).newCount, 1);
}));

test("a role decision must account for each observed ID exactly once", () => {
  const input = { task: "roles", criteria: "Look for product roles", candidates: [{ id: "l1" }, { id: "l2" }] };
  for (const decisions of [{}, { l1: true }, { l1: true, l2: true, l3: false }, { l1: true, invented: false }]) {
    assert.throws(() => validatedBoardExtraction({ decisions }, input), /classify every role/);
  }
  assert.throws(() => validatedBoardExtraction({ decisions: { l1: "false", l2: true } }, input));
  assert.deepEqual(validatedBoardExtraction({ decisions: { l1: false, l2: false } }, input).decisions, { l1: false, l2: false });
});

test("a named heading constrains vacancies while compound instructions can span teams", async () => {
  const url = "https://www.figma.com/careers/#job-openings";
  const candidates = ["Design", "Product", "Marketing"].map((department, index) => ({
    id: "l" + index, url: "https://boards.greenhouse.io/figma/jobs/" + (index + 1), department,
    title: ["Product Designer", "Product Manager", "Product Marketing Manager"][index], text: department,
  }));
  const review = async instructions => {
    const seen = [];
    const result = await run(readerFor([page([], { url, candidates, expectedTotal: 3 })]), async input => {
      assert.equal(input.task, "roles"); assert.equal(input.criteria, instructions);
      seen.push(...input.candidates.map(item => item.department));
      return { decisions: Object.fromEntries(input.candidates.map(item => [item.id, true])) };
    }, { url, instructions });
    return { seen, matches: result.jobs.filter(job => job.matches).length };
  };
  assert.deepEqual(await review("When looking for new openings here, look under the Product heading for product manager roles."),
    { seen: ["Product"], matches: 1 });
  for (const criteria of ["Track roles across Product and Design.", "Look for Senior or Principal Product Manager roles only.",
    "Look under the Product heading for managers, or include any designer.", "Look under a different heading for managers."]) {
    assert.deepEqual(await review(criteria), { seen: ["Design", "Product", "Marketing"], matches: 3 });
  }
});

test("scanner walks every page, deduplicates IDs, and sends listing links rather than job descriptions", async () => {
  const reader = readerFor([page([1, 2], { controls: [next], pageNumber: 1, pageCount: 2, expectedTotal: 3 }), page([2, 3], { pageNumber: 2, pageCount: 2, expectedTotal: 3 })]);
  const inputs = [], result = await run(reader, async input => { inputs.push(input); return allLinks(input); });
  assert.equal(result.pages, 2); assert.equal(result.jobs.length, 3); assert.deepEqual(reader.clicks, ["c0"]); assert.equal(reader.closed, true);
  assert.equal(inputs[0].task, "listings"); assert.equal(inputs[0].expectedListingCount, 2);
  assert.equal(inputs[1].expectedListingCount, 2, "Each page is verified before following its controls");
});

test("partial, skipped, repeated, blocked-model, and unverified empty scans cannot become baselines", async () => {
  for (const pages of [
    [page([1], { expectedTotal: 2 })], [page([])],
    [page([1], { pageNumber: 1, pageCount: 2 })],
    [page([1], { controls: [next] }), page([1])],
    [page([1], { pageNumber: 1, pageCount: 3, controls: [next] }), page([2], { pageNumber: 3, pageCount: 3 })],
  ]) { const reader = readerFor(pages); await assert.rejects(run(reader)); assert.equal(reader.closed, true); }
  await assert.rejects(run(readerFor([page([1, 2])]), async () => ({ listingIds: ["invented"], nextControlId: "" })), /selected model/);
  assert.equal((await run(readerFor([page([], { empty: true, expectedTotal: 0 })]))).jobs.length, 0);
});

test("an AI navigation omission does not truncate an unfamiliar board", async () => {
  const reader = readerFor([page([1], { url: "https://example.org/jobs", controls: [next] })]);
  await assert.rejects(run(reader, input => input.task === "inventory" ? { decisions: Object.fromEntries(input.candidates.map(item => [item.id, "listing"])) } : allLinks(input),
    { url: "https://example.org/jobs" }), /every results page/);
});

test("invalid model output retries once and cancellation never creates a result", async () => {
  let attempts = 0;
  const result = await run(readerFor([page([1])]), async input => {
    if (!attempts++) throw new Error("Invalid structured response"); return allLinks(input);
  }); assert.equal(result.jobs.length, 1); assert.equal(attempts, 2);
  const controller = new AbortController(); controller.abort(); const reader = readerFor([page([1])]);
  await assert.rejects(run(reader, allLinks, { signal: controller.signal })); assert.equal(reader.closed, true);
  assert.throws(() => validatedBoardExtraction({ listingIds: ["l0", "l0"], nextControlId: "" },
    { task: "listings", candidates: [{ id: "l0" }], controls: [], expectedListingCount: null }));
});

test("coordinator deduplicates concurrent checks and reuses validated extractions without another charge", () => fixture(async ({ store, profile }) => {
  const [id] = await store.add([saved]); let calls = 0, acknowledgements = 0, runs = 0;
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "credits", model: "selected-model", thinkingLevel: "low" }),
    reader: () => { runs++; return readerFor([page([1])]); }, changed() {},
    extract: async (_selection, input) => { calls++; return { value: await allLinks(input), acknowledge: async () => { acknowledgements++; } }; } });
  service.check([id]); service.check([id]); assert.throws(() => service.assertIdle(), /Finish or cancel/);
  while (service.busy) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(runs, 1); assert.equal(calls, 1); assert.equal(acknowledgements, 1); assert.equal(store.get(id).totalCount, 1);
  service.check([id]); while (service.busy) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(runs, 2); assert.equal(calls, 1); assert.equal(store.get(id).newCount, 0);
  await service.stop();
}));

test("Check all overlaps two hiring sites, keeps shared feeds serial and never overlaps model calls", () => fixture(async ({ store, profile }) => {
  const inputs = [saved,
    { company: "First", url: "https://jobs.ashbyhq.com/first" },
    { company: "Second", url: "https://jobs.ashbyhq.com/second" },
    { company: "Other", url: "https://other.example.org/careers" }];
  await store.add(inputs);
  let reads = 0, maxReads = 0, requests = 0, maxRequests = 0, shared = 0, maxShared = 0;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const service = new BoardsService(store, {
    profile, selection: () => ({ provider: "chatgpt", model: "test", thinkingLevel: "high" }), changed() {},
    reader: () => {
      let index;
      return { async open(url) { index = inputs.findIndex(row => row.url === url); },
        async read() {
          const hosted = index === 1 || index === 2;
          if (hosted) maxShared = Math.max(maxShared, ++shared);
          maxReads = Math.max(maxReads, ++reads);
          await wait(30);
          reads--; if (hosted) shared--;
          return page([index + 1], { expectedTotal: 1 });
        }, close() {}, next: assert.fail };
    },
    extract: async (_selection, input) => {
      maxRequests = Math.max(maxRequests, ++requests);
      await wait(25); requests--;
      return { value: await allLinks(input) };
    },
  });
  const digest = await service.scheduledCheck();
  assert.equal(digest.checked, 4);
  assert.equal(maxReads, 2); assert.equal(maxShared, 1); assert.equal(maxRequests, 1);
  assert.equal(service.busy, false);
}));

test("scheduled Check all waits for the batch and leaves previous discoveries unread", () => fixture(async ({ store, profile }) => {
  const [id] = await store.add([saved]);
  let jobs = [1];
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "credits", model: "chosen", thinkingLevel: "low" }),
    reader: () => readerFor([page(jobs)]), changed() {},
    extract: async (_selection, input) => ({ value: await allLinks(input) }) });
  assert.deepEqual(await service.scheduledCheck(), { checked: 1, total: 1, listings: [] });
  jobs = [1, 2];
  const first = await service.scheduledCheck();
  assert.equal(first.listings.length, 1);
  assert.equal(first.listings[0].company, saved.company);
  jobs = [1, 2, 3];
  const second = await service.scheduledCheck();
  assert.equal(second.listings.length, 1);
  assert.notEqual(second.listings[0].url, first.listings[0].url);
  assert.equal(store.get(id).newCount, 2);
  await service.stop();
}));

test("only an explicit ChatGPT Check all groups its eligible boards and cached requests", () => fixture(async ({ store, profile }) => {
  const ids = await store.add([saved, { company: "Second board", url: saved.url + "&department=Design" }]);
  const events = [], groups = [], contexts = [];
  let provider = "chatgpt";
  const service = new BoardsService(store, { profile, selection: () => ({ provider, model: "chosen", thinkingLevel: "high" }),
    reader: () => readerFor([page([1])]), changed() {},
    createUsageBatch: (_selection, count) => {
      const id = "group-" + groups.length; groups.push({ id, count });
      return { id, start: async () => { events.push("start"); }, finish: async result => { events.push(result); } };
    },
    extract: async (_selected, input, _signal, _source, context) => { contexts.push(context); return { value: await allLinks(input) }; },
    acknowledgeCached: async (_selected, _input, _source, context) => { contexts.push(context); },
  });
  const wait = async () => { while (service.busy) await new Promise(resolve => setTimeout(resolve, 5)); await service.stop(); };
  service.check(); service.check(); await wait();
  assert.deepEqual(groups, [{ id: "group-0", count: 2 }]); assert.deepEqual(events, ["start", "completed"]);
  assert.deepEqual(new Set(contexts.map(item => item.boardId)), new Set(ids));
  assert.ok(contexts.every(item => item.batchId === "group-0"));
  contexts.length = 0; service.check([ids[0]]); await wait();
  assert.equal(contexts.length, 1); assert.equal(contexts[0].batchId, undefined);
  service.check(); for (const id of ids) service.cancel(id); await wait();
  assert.deepEqual(events.slice(-2), ["start", "cancelled"]);
  provider = "openai"; service.check(); await wait();
  assert.equal(groups.length, 2);
}));

test("personal keys send Boards decisions directly to the selected online provider", async () => {
  const input = { task: "roles", criteria: "Product managers only", candidates: [{ id: "l0", url: saved.url, text: "Product Manager" }] };
  const decisions = { decisions: { l0: true } };
  for (const [provider, model] of [["openai", "gpt-6-luna"], ["anthropic", "claude-haiku-5-5"]]) {
    const isOpenAI = provider === "openai";
    let request;
    const result = await onlineAnalysis({ ...boardModelContract(input), kind: "board_extract", model, key: "test-personal-key",
      thinkingLevel: "low", input, fetcher: async (url, options) => {
        request = { url: String(url), headers: options.headers, json: JSON.parse(options.body) };
        const text = JSON.stringify(decisions);
        return Response.json(isOpenAI ? { status: "completed", output: [{ content: [{ type: "output_text", text }] }] }
          : { stop_reason: "end_turn", content: [{ type: "text", text }] });
      } });
    assert.equal(new URL(request.url).hostname, isOpenAI ? "api.openai.com" : "api.anthropic.com");
    assert.equal(isOpenAI ? request.headers.Authorization : request.headers["x-api-key"], isOpenAI ? "Bearer test-personal-key" : "test-personal-key");
    assert.equal(request.json.model, model); assert.match(JSON.stringify(request.json), /Product managers only/);
    assert.deepEqual(validatedBoardExtraction(result.result, input), decisions);
  }
});

test("a low wallet stops the remaining paid batches and retries reuse completed work", () => fixture(async ({ store, profile }) => {
  const [id] = await store.add([saved]);
  const ids = Array.from({ length: 45 }, (_, index) => index + 1);
  const dispatches = [];
  let funded = false;
  const service = new BoardsService(store, {
    profile, selection: () => ({ provider: "credits", model: "selected-model", thinkingLevel: "low" }),
    reader: () => readerFor([page(ids, { expectedTotal: ids.length })]), changed() {},
    extract: async (_selected, input) => {
      dispatches.push(input.candidates.length);
      if (!funded && input.candidates.length < 40) throw Object.assign(new Error("Top up to continue."), { status: 402 });
      return { value: await allLinks(input) };
    },
  });
  const wait = async () => { while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); };
  await complete(store, id, 1);
  const baseline = store.get(id);
  service.check([id]); await wait();
  assert.deepEqual(dispatches, [40, 5]); assert.match(store.get(id).error, /Insufficient Zebby credits/);
  assert.equal(store.get(id).lastCheckId, baseline.lastCheckId);
  funded = true; service.check([id]); await wait();
  assert.deepEqual(dispatches, [40, 5, 5]); assert.equal(store.get(id).newCount, 44);
  await service.stop();
}));

test("paired workspaces adopt or import history, and never recreate a missing companion", () => fixture(async ({ store, file, folder }) => {
  const [id] = await store.add([{ ...saved, instructions: "Product managers only." }]);
  const rev = store.get(id).revision;
  await store.complete(id, rev, store.generation, { jobs: [], pages: 1, provider: "fixture", model: "" });
  await store.complete(id, rev, store.generation, { jobs: [{ key: "p1", url: "https://example.org/jobs/p1", matches: true }], pages: 1, provider: "fixture", model: "" });
  const original = store.get(id);
  const applications = path.join(folder, "My.Search.db");
  const paired = boardsCompanionPath(applications);
  assert.equal(paired, path.join(folder, "My.Search-boards.sqlite"));
  await store.close(); await rename(file, paired);
  await store.openCompanion(applications);
  assert.deepEqual(store.get(id), original);
  const other = path.join(folder, "Other.sqlite");
  await store.openCompanion(other);
  assert.deepEqual(store.list(), []);
  const sourceBytes = await readFile(paired);
  await store.importHistory(paired);
  assert.deepEqual(store.get(id), original);
  assert.deepEqual(await readFile(paired), sourceBytes);
  await assert.rejects(store.importHistory(paired), /empty companion/);
  await rename(paired, file);
  await assert.rejects(store.openCompanion(applications), /find your Boards file/);
  assert.equal(store.status.fileMissing, true);
  assert.deepEqual(store.list(), []); assert.equal(store.status.filePath, "");
  await assert.rejects(stat(paired), { code: "ENOENT" });
  const recovered = path.join(folder, "Recovered.sqlite");
  await store.saveRecoveryCopy(recovered);
  await rename(file, paired); await store.openCompanion(applications);
  assert.deepEqual(store.get(id), original);
  const invalid = path.join(folder, "Invalid-boards.sqlite");
  await writeFile(invalid, "other data");
  await assert.rejects(store.openCompanion(path.join(folder, "Invalid.sqlite")));
  assert.deepEqual(store.list(), []); assert.equal(await readFile(invalid, "utf8"), "other data");
}));

test("a failed receipt acknowledgement resumes from the saved extraction without another charge", () => fixture(async ({ store, profile }) => {
  const [id] = await store.add([saved]); let calls = 0, recovered = 0, source;
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "credits", model: "selected-model", thinkingLevel: "low" }),
    reader: () => readerFor([page([1])]), changed() {},
    extract: async (_selection, input, _signal, sourceId) => { calls++; source = sourceId;
      return { value: await allLinks(input), acknowledge: async () => { throw new Error("Receipt save interrupted"); } }; },
    acknowledgeCached: async (_selection, _input, sourceId) => { assert.equal(sourceId, source); recovered++; } });
  service.check([id]); while (service.busy) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 1); assert.equal(recovered, 1); assert.equal(store.get(id).totalCount, 1); assert.equal(store.get(id).error, "");
  await service.stop();
}));


test("starting fresh preserves cached history, instructions and unread jobs in a separate saved file", () => fixture(async ({ store, folder }) => {
  const applications = path.join(folder, "Product Applications.sqlite"), paired = boardsCompanionPath(applications);
  await writeFile(applications, "Applications are unchanged");
  await store.openCompanion(applications);
  const [id] = await store.add([{ ...saved, instructions: "Principal Product Managers only." }]);
  await complete(store, id, 1); await complete(store, id, 1, 2);
  const history = store.get(id), original = await readFile(paired);
  await rename(paired, paired + ".moved");
  await assert.rejects(store.openCompanion(applications), /find your Boards file/);
  await store.createMissingCompanion(applications);
  assert.equal(store.status.filePath, paired); assert.equal(store.status.fileMissing, false);
  assert.equal(store.status.dirty, false); assert.deepEqual(store.list(), []);
  const archive = store.status.savedCopyPath;
  assert.equal(path.dirname(archive), folder); assert.notEqual(archive, paired);
  assert.ok(path.basename(archive).startsWith("Product Applications-boards-saved-"));
  const archived = await readFile(archive);
  await store.importHistory(archive);
  assert.deepEqual(store.get(id), history);
  assert.deepEqual(await readFile(archive), archived);
  assert.deepEqual(await readFile(paired + ".moved"), original);
  assert.equal(await readFile(applications, "utf8"), "Applications are unchanged");
}));

test("creation opens a restored companion and rejects an unrelated or already open workspace", () => fixture(async ({ store, folder }) => {
  const applications = path.join(folder, "Applications.db"), paired = boardsCompanionPath(applications);
  await store.openCompanion(applications); const [id] = await store.add([saved]);
  await rename(paired, paired + ".moved");
  await assert.rejects(store.openCompanion(applications));
  await assert.rejects(store.createMissingCompanion(path.join(folder, "Other.db")), /Retry opening/);
  await rename(paired + ".moved", paired);
  const original = await readFile(paired);
  await store.createMissingCompanion(applications);
  assert.equal(store.get(id).company, saved.company); assert.equal(store.status.savedCopyPath, "");
  assert.deepEqual(await readFile(paired), original);
  await assert.rejects(store.createMissingCompanion(applications), /Retry opening/);
  await store.openCompanion(path.join(folder, "Other.db"));
  assert.deepEqual(store.list(), []); assert.equal(store.status.fileMissing, false); assert.equal(store.status.savedCopyPath, "");
}));

test("a companion restored during creation is opened without overwriting its bytes", () => fixture(async ({ store, folder }) => {
  const applications = path.join(folder, "Search.sqlite"), paired = boardsCompanionPath(applications);
  await store.openCompanion(applications); const [id] = await store.add([saved]);
  const original = await readFile(paired);
  await rename(paired, paired + ".moved"); await assert.rejects(store.openCompanion(applications));
  const copy = fs.copyFile;
  const replacement = mock.method(fs, "copyFile", async (source, destination, flags) => {
    if (destination === paired && path.basename(source).startsWith("boards-new-")) await copy(paired + ".moved", paired);
    return copy(source, destination, flags);
  });
  syncBuiltinESMExports();
  try { await store.createMissingCompanion(applications); }
  finally { replacement.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(store.get(id).company, saved.company);
  assert.equal(store.status.fileMissing, false); assert.deepEqual(await readFile(paired), original);
}));

test("an archive failure leaves the cached history and missing companion untouched", () => fixture(async ({ store, folder, profile }) => {
  const applications = path.join(folder, "Search.sqlite"), paired = boardsCompanionPath(applications);
  await store.openCompanion(applications); await store.add([saved]);
  await rename(paired, paired + ".moved"); await assert.rejects(store.openCompanion(applications));
  const working = path.join(profile, "boards-" + createHash("sha256").update(process.platform === "win32" ? paired.toLowerCase() : paired).digest("hex") + ".sqlite");
  const before = await readFile(working), copy = fs.copyFile;
  const replacement = mock.method(fs, "copyFile", async (source, destination, flags) => {
    if (path.basename(destination).includes("-saved-")) throw Object.assign(new Error("Folder unavailable"), { code: "EACCES" });
    return copy(source, destination, flags);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(store.createMissingCompanion(applications), { code: "EACCES" }); }
  finally { replacement.mock.restore(); syncBuiltinESMExports(); }
  await assert.rejects(stat(paired), { code: "ENOENT" });
  assert.deepEqual(await readFile(working), before); assert.equal(store.status.fileMissing, true);
}));

test("new-file creation cannot discard a pending save or replace a damaged existing file", () => fixture(async ({ store, folder, profile }) => {
  const applications = path.join(folder, "Search.sqlite"), paired = boardsCompanionPath(applications);
  await store.openCompanion(applications);
  const observer = new DatabaseSync(paired);
  observer.exec("BEGIN; SELECT * FROM boards;");
  try { await assert.rejects(store.add([saved]), /Retry save/); }
  finally { observer.exec("ROLLBACK"); observer.close(); }
  await rename(paired, paired + ".moved");
  await assert.rejects(store.retrySave(), /find your Boards file/);
  const marker = await readFile(path.join(profile, "boards-pending.json"));
  await assert.rejects(store.createMissingCompanion(applications), /pending Boards changes/);
  assert.deepEqual(await readFile(path.join(profile, "boards-pending.json")), marker);
  assert.equal(store.list().length, 1); await assert.rejects(stat(paired), { code: "ENOENT" });
  const recovered = path.join(folder, "Recovered.sqlite"); await store.saveRecoveryCopy(recovered);
  await writeFile(paired, "Not a Boards database");
  await assert.rejects(store.openCompanion(applications));
  assert.equal(store.status.fileMissing, false);
  await assert.rejects(store.createMissingCompanion(applications), /Retry opening/);
  assert.equal(await readFile(paired, "utf8"), "Not a Boards database");
}));


test("Greenhouse identifies the board company and preserves every embedded search filter", () => {
  const source = "https://boards.greenhouse.io/embed/job_board?for=twitch&department=product";
  assert.equal(greenhouseBoard(new URL(source)), "twitch");
  assert.equal(greenhouseBoard(new URL("https://job-boards.greenhouse.io/twitch")), "twitch");
  assert.ok(sameGreenhouseSearch("https://job-boards.greenhouse.io/embed/job_board?department=product&for=twitch&page=2&validityToken=refreshed", source));
  for (const url of [
    "https://job-boards.greenhouse.io/embed/job_board?for=twitch",
    source.replace("twitch", "another-company"),
    source + "&office=seattle",
    source + "&for=another-company",
    source.replace("https:", "http:"),
    source.replace("boards.greenhouse.io", "boards.greenhouse.io.example.com"),
    source.replace("boards.greenhouse.io", "user@boards.greenhouse.io"),
    source.replace("job_board", "job_app"),
  ]) assert.equal(sameGreenhouseSearch(url, source), false, url);
  assert.equal(knownListing("https://job-boards.greenhouse.io/twitch/jobs/8686796002", source), true);
  assert.equal(knownListing("https://job-boards.greenhouse.io/other/jobs/8686796002", source), false);
  assert.equal(knownListing("https://my.greenhouse.io/users/sign_in", source), false);
  assert.notEqual(boardJobIdentity("https://job-boards.greenhouse.io/twitch/jobs/8686796002").key,
    boardJobIdentity("https://job-boards.greenhouse.io/twitch/jobs/8843932002").key);
});

test("embedded Greenhouse coverage precedes instructions and incomplete retries preserve saved history", () => fixture(async ({ store }) => {
  const url = "https://careers.twitch.com/en/careers";
  const instructions = "Only track Product Manager, Sr. Product Manager, Senior Product Manager, Staff Product Manager and Principal Product Manager roles.";
  const embedded = "https://job-boards.greenhouse.io/embed/job_board?for=twitch";
  const [id] = await store.add([{ company: "Twitch", url, instructions }]);
  const posting = (id, title) => ({ id: "l" + id, url: "https://job-boards.greenhouse.io/twitch/jobs/" + id,
    title, department: "Community Growth", text: title });
  const matches = [posting(1, "Senior Product Manager, Commerce San Francisco"),
    posting(2, "Senior Product Manager, Commerce Seattle"), posting(3, "Senior Product Manager, Commerce Irvine"),
    ...[4, 5, 6, 7].map(id => posting(id, "Sr. Product Manager, Premium Content Experience Location " + id))];
  const others = [posting(8, "Product Operations Manager"), posting(9, "Product Engineering Manager")];
  const added = posting(10, "Principal Product Manager");
  let roleCalls = 0;
  const check = async (extra = false, incomplete = false) => {
    const inventory = [...matches, ...others, ...(extra ? [added] : [])];
    const pages = [page([], { url: embedded, candidates: inventory.slice(0, 4), expectedTotal: inventory.length,
      controls: incomplete ? [] : [{ ...next, text: "Next page" }] }),
    page([], { url: embedded + "&page=2", candidates: inventory.slice(4), expectedTotal: inventory.length })];
    const reader = readerFor(pages), before = store.get(id);
    try {
      const result = await run(reader, async input => {
        roleCalls++;
        assert.equal(input.task, "roles");
        assert.equal(input.criteria, instructions);
        assert.equal(reader.clicks.length, 1, "The last page must load before any role classification");
        return { decisions: Object.fromEntries(input.candidates.map(job => [job.id, /\bProduct Manager\b/.test(job.title)])) };
      }, { url, instructions, knownMatches: store.knownMatches(id, before.revision) });
      await store.complete(id, before.revision, store.generation, result);
    } catch (error) {
      await store.failed(id, before.revision, store.generation, error.message);
      throw error;
    }
  };
  await check(); assert.equal(store.get(id).totalCount, 7); assert.equal(store.get(id).newCount, 0);
  const baseline = store.get(id).lastCheckId, calls = roleCalls;
  await assert.rejects(check(true, true), /Only 4 of 10/);
  assert.equal(roleCalls, calls, "An incomplete inventory must not reach AI");
  assert.equal(store.get(id).lastCheckId, baseline); assert.equal(store.get(id).totalCount, 7);
  await check(true); assert.equal(store.get(id).totalCount, 8); assert.equal(store.get(id).newCount, 1);
  await check(true); assert.equal(store.get(id).newCount, 1); assert.equal(roleCalls, calls + 1, "Retry reuses saved role decisions");
}));


test("existing inspection shows current matching roles separately from unread discoveries across checks and reopening", () => fixture(async ({ store, file }) => {
  const [id] = await store.add([saved]);
  const baseline = Array.from({ length: 61 }, (_, index) => index + 1);
  await complete(store, id, ...baseline);
  let check = store.get(id).lastCheckId;
  assert.equal(store.listings(id, check, "new").total, 0);
  assert.equal(store.listings(id, check, "existing").total, 61);
  assert.equal(store.listings(id, check, "existing").listings.length, 50);
  assert.equal(store.listings(id, check, "existing", 50).listings.length, 11);
  const next = scan(2, 3, 100);
  next.jobs.push({ ...jobs(101)[0], matches: false });
  await store.complete(id, 1, store.generation, next);
  check = store.get(id).lastCheckId;
  assert.equal(store.listings(id, check, "existing").total, 2);
  assert.equal(store.listings(id, check, "new").total, 1);
  const existing = store.listings(id, check, "existing").listings;
  assert.ok(existing.every(row => row.current && row.matches && !row.unread));
  assert.ok(existing.every(row => !store.listings(id, check, "new").listings.some(item => item.key === row.key)));
  await store.failed(id, 1, store.generation, "Incomplete check");
  assert.deepEqual(store.listings(id, check, "existing").listings, existing);
  await store.close(); await store.open(file);
  assert.deepEqual(store.listings(id, check, "existing").listings, existing);
  await complete(store, id, 2, 3);
  check = store.get(id).lastCheckId;
  assert.equal(store.listings(id, check, "new").listings[0].current, false, "Withdrawn unread roles remain reviewable");
  assert.equal(store.listings(id, check, "existing").total, 2);
  await store.reviewed(id, check);
  assert.equal(store.listings(id, check, "new").total, 0);
  assert.equal(store.listings(id, check, "existing").total, 2, "Reviewed withdrawn roles do not appear as currently checked");
  await complete(store, id, 2, 3, 102);
  check = store.get(id).lastCheckId;
  await store.reviewed(id, check);
  assert.equal(store.listings(id, check, "existing").total, 3, "Reviewing current discoveries moves them into the existing section");
  assert.throws(() => store.listings(id, check - 1, "existing"), /newer check/);
  assert.throws(() => store.listings(id, check, "existing", -1), /completed board check/);
}));
