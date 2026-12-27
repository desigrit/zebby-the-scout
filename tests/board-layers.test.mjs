import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import sharp from "sharp";
import { boardExtractionInput, validatedBoardExtraction, boardModelContract } from "../shared/boards.ts";
import { openAIAnalysisInput, countOpenAIAnalysisInput } from "../desktop/openai-request.ts";
import { anthropicAnalysisInput, countAnthropicAnalysisInput } from "../desktop/anthropic-request.ts";
import { onlineAnalysis } from "../desktop/online-analysis.ts";
import { creditOutputLimit } from "../shared/online-models.ts";
import { boardRequest } from "../desktop/board-request.ts";

const folder = await mkdtemp(path.join(tmpdir(), "zebby-layers-"));
await build({ stdin: { contents: "export * from './desktop/board-feeds'; export * from './desktop/boards-scan'; export * from './desktop/boards-store'; export * from './desktop/boards-service'; export * from './desktop/ollama';", resolveDir: process.cwd() },
  outfile: path.join(folder, "layers.mjs"), bundle: true, platform: "node", format: "esm", target: "node22" });
const { boardFeed, readBoardFeed, scanBoard, BoardsStore, BoardsService, ollamaSupportsVision } = await import(pathToFileURL(path.join(folder, "layers.mjs")).href);
after(() => rm(folder, { recursive: true, force: true }));
const signal = () => new AbortController().signal;
const motionalUrl = "https://motional.com/open-positions#/?search=Product+Management";
const dashUrl = "https://careersatdoordash.com/job-search/?function=Product%20Management%7C";
const careerJobs = jobs => ({ jobs, meta: { total: jobs.length } });
const motionalJob = (id, title, office = 1) => ({
  id, title, internal_job_id: id, absolute_url: `https://motional.com/open-positions/?gh_jid=${id}#/${id}`,
  offices: [{ id: office }], location: { name: "Boston" }, content: "Build autonomous vehicles",
  metadata: [{ name: "Department (For Website)", value: "Commercialization" }],
});
const dashJob = (id, title, value) => ({
  id, title, internal_job_id: id, absolute_url: `https://job-boards.greenhouse.io/doordashusa/jobs/${id}`,
  location: { name: "New York" }, metadata: [{ name: "Job Family", value }],
});

test("Motional and DoorDash only use their direct feeds for reproducible searches", () => {
  assert.equal(boardFeed(motionalUrl).endpoint, "https://boards-api.greenhouse.io/v1/boards/motional/jobs?content=true");
  assert.equal(boardFeed(dashUrl).endpoint, "https://boards-api.greenhouse.io/v1/boards/doordashusa/jobs");
  for (const url of [motionalUrl + "&unknown=1", motionalUrl + "&location=Bogus", motionalUrl + "&search=Other",
    motionalUrl.replace("#/", "#/123"), motionalUrl.replace("motional.com", "motional.com.example.org"),
    dashUrl + "&department=Other", dashUrl + "&function=Other", dashUrl + "#other",
    dashUrl.replace("Product%20Management", ""), dashUrl.replace(".com/", ".com.example.org/")]) {
    assert.equal(boardFeed(url), null, url);
  }
});

test("Motional filters before grouping offices and searches both job titles and descriptions", async () => {
  const pm = motionalJob(101, "Director of Product Management");
  const jobs = [pm, { ...motionalJob(102, pm.title, 2), internal_job_id: 101 },
    { ...motionalJob(103, "Engineer"), content: "Partner with Product Management." }, motionalJob(104, "Counsel")];
  const read = url => readBoardFeed(boardFeed(url), async () => Response.json(careerJobs(jobs)), signal());
  const result = await read(motionalUrl);
  assert.equal(result.expectedTotal, 2);
  assert.deepEqual(result.candidates.map(c => c.url), ["https://motional.com/open-positions#/101", "https://motional.com/open-positions#/103"]);
  assert.equal(result.candidates[0].department, "Commercialization");
  assert.equal((await read(motionalUrl + "&location=2&department=Commercialization")).candidates[0].url, "https://motional.com/open-positions#/102");
  assert.equal((await read(motionalUrl + "&department=Marketing")).empty, true);
  assert.equal((await read(motionalUrl.replace("Product+Management", "Accounting"))).empty, true);
});

test("DoorDash uses Function metadata, including multiple values and a trailing separator", async () => {
  const jobs = [dashJob(1, "Product lead", "Product Management"), dashJob(2, "Product Manager", "Solutions Architect")];
  const read = url => readBoardFeed(boardFeed(url), async () => Response.json(careerJobs(jobs)), signal());
  const result = await read(dashUrl);
  assert.equal(result.complete, true);
  assert.deepEqual(result.candidates.map(c => c.url), ["https://job-boards.greenhouse.io/doordashusa/jobs/1"]);
  assert.equal((await read(dashUrl + "Solutions%20Architect%7C")).expectedTotal, 2);
  assert.equal((await read(dashUrl.replace("Product%20Management", "Legal"))).empty, true);
});

test("a truncated inventory, invalid metadata or foreign posting can never become a successful zero", async () => {
  for (const [url, row] of [[motionalUrl, motionalJob(1, "Counsel")], [dashUrl, dashJob(1, "Sales", "Sales")]]) {
    for (const response of [{ jobs: [], meta: { total: 1 } }, careerJobs([row, row]), careerJobs([{ ...row, metadata: [] }]),
      careerJobs([{ ...row, metadata: [...row.metadata, ...row.metadata] }]),
      careerJobs([{ ...row, absolute_url: "https://unrelated.example/jobs/1" }])]) {
      await assert.rejects(readBoardFeed(boardFeed(url), async () => Response.json(response), signal()));
    }
  }
});

test("Resume check uses fresh inventories, honors instructions and preserves the last complete check on errors", async () => {
  const profile = path.join(folder, "career-recovery"), store = new BoardsStore(profile);
  await store.create(path.join(folder, "Career-recovery.sqlite"));
  const instructions = "Only track Product Manager / Product Management roles";
  const netflixUrl = "https://explore.jobs.netflix.net/careers?Teams=Product%20Management";
  const ids = await store.add([{ company: "Motional", url: motionalUrl, instructions },
    { company: "DoorDash", url: dashUrl, instructions: "" }, { company: "Netflix", url: netflixUrl, instructions: "" }]);
  const roles = [motionalJob(1, "Director of Product Management"), { ...motionalJob(2, "Engineer"), content: "Work with Product Management" }];
  let fail = false, calls = 0, explorations = 0;
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "chatgpt", model: "fixture", thinkingLevel: "low" }),
    changed() {}, reader: () => {
      let feed, netflix;
      return { async open(url) { netflix = url === netflixUrl; feed = boardFeed(url); }, close() {}, next: async () => assert.fail("Unexpected page turn"),
        get thorough() { explorations++; throw new Error("Unexpected visual exploration"); },
        read: async () => {
          if (netflix) {
            if (fail) throw new Error("Incomplete batch");
            return { ...rendered, visualNeeded: false, url: netflixUrl,
              candidates: [{ ...candidate, url: "https://explore.jobs.netflix.net/careers/job/321", title: "Product Manager" }] };
          }
          return readBoardFeed(feed, async () => Response.json(fail ? { jobs: [], meta: { total: 2 } } :
            careerJobs(feed.kind === "motional" ? roles : [dashJob(11, "Manager", "Product Management")])), signal());
        } };
    },
    extract: async (_selection, input) => {
      calls++;
      assert.equal(input.task, "roles"); assert.equal(input.criteria, instructions);
      return { value: { decisions: Object.fromEntries(input.candidates.map(c => [c.id, c.title.includes("Product")])) } };
    } });
  async function check(options) { service.check(ids, options); while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); return ids.map(id => store.get(id)); }
  try {
    const baseline = await check({ resume: true });
    assert.deepEqual(baseline.map(b => [b.error, b.checkedCount, b.totalCount]), [["", 2, 1], ["", 1, 1], ["", 1, 1]]);
    assert.equal(calls, 1);
    fail = true;
    const failed = await check();
    assert.deepEqual(failed.map(b => b.lastCheckId), baseline.map(b => b.lastCheckId));
    assert.ok(failed.every(b => b.error && b.totalCount === 1));
    fail = false; roles.push(motionalJob(3, "Product Management Lead"));
    const recovered = await check({ resume: true });
    assert.deepEqual(recovered.map(b => [b.error, b.totalCount, b.newCount]), [["", 2, 1], ["", 1, 0], ["", 1, 0]]);
    assert.equal(explorations, 0);
  } finally { await service.stop(); await store.close(); }
});
const jpeg = await sharp({ create: { width: 320, height: 240, channels: 3, background: "white" } }).jpeg().toBuffer();
const candidate = { id: "l0", url: "https://example.org/jobs/1", text: "", title: "" };
const visual = { task: "visual", pageUrl: "https://example.org/jobs", pageTitle: "Careers", summary: "1 open job",
  image: { mediaType: "image/jpeg", data: jpeg.toString("base64"), width: 320, height: 240 }, candidates: [candidate], controls: [], atBottom: true, expectedTotal: 1 };
const visualResult = { listings: [{ id: "l0", title: "Senior Product Manager", department: "Product", location: "Seattle" }], nextControlId: "", expectedTotal: 1, empty: false, complete: true };

test("feed selection preserves supported filters and declines unknown filters or fragments", () => {
  for (const url of ["https://job-boards.greenhouse.io/twitch?department=product", "https://jobs.ashbyhq.com/example?department=Product",
    "https://jobs.lever.co/example?level=Senior", "https://jobs.lever.co/example#product", "https://jobs.lever.co/example?source=internal"]) assert.equal(boardFeed(url), null);
  const feed = boardFeed("https://jobs.eu.lever.co/example?team=Product&team=Design&location=Berlin&utm_source=test");
  assert.equal(new URL(feed.endpoint).hostname, "api.eu.lever.co");
  assert.deepEqual(new URL(feed.endpoint).searchParams.getAll("team"), ["Product", "Design"]);
  assert.equal(new URL(feed.endpoint).searchParams.get("location"), "Berlin");
});
test("transient request retries respect server delays, cancellation and a bounded attempt count", async () => {
  let calls = 0; const waits = [];
  const result = await boardRequest(async () => ++calls < 3 ? new Response(null, { status: 429, headers: { "Retry-After": "3" } }) : Response.json({ ok: true }),
    "https://example.org/jobs", {}, signal(), async ms => { waits.push(ms); });
  assert.equal(result.status, 200); assert.equal(calls, 3); assert.deepEqual(waits, [3000, 3000]);
  calls = 0;
  assert.equal((await boardRequest(async () => { calls++; return new Response(null, { status: 429, headers: { "Retry-After": "90" } }); },
    "https://example.org/jobs", {}, signal(), async () => assert.fail("Long waits must be left for a later check"))).status, 429);
  assert.equal(calls, 1);
  const abort = new AbortController();
  await assert.rejects(boardRequest(async () => new Response(null, { status: 503 }), "https://example.org/jobs", {}, abort.signal,
    async () => abort.abort()), /abort/i);
});

const canvaUrl = "https://www.lifeatcanva.com/en/jobs/?search=&pagesize=20#results";
const canvaJob = (id, name, specialty) => ({ id: String(id), name, visibility: "PUBLIC", company: { identifier: "Canva" },
  location: { fullLocation: "Sydney, Australia" }, customField: [{ fieldLabel: "Specialty", valueLabel: specialty }] });

test("Canva honors presentation parameters without widening a filtered board", () => {
  for (const address of [canvaUrl, "https://lifeatcanva.com/en/jobs/", canvaUrl.replace("search=", "page=2&search=%20")]) {
    assert.equal(boardFeed(address)?.kind, "canva");
  }
  for (const address of [canvaUrl.replace("search=", "search=Design"), canvaUrl.replace("search=", "team=Design&search="),
    canvaUrl.replace("#results", "#results?location=US"), canvaUrl.replace(".com/", ".com.example.org/"), canvaUrl.replace("/en/", "/de/"),
    canvaUrl.replace("/jobs/", "/jobs/123/designer/")]) assert.equal(boardFeed(address), null);
});

test("Canva checks all pages and rejects missing, shifted, repeated or foreign postings", async () => {
  const feed = boardFeed(canvaUrl), sales = canvaJob(101, "Sales lead", "Sales"), pm = canvaJob(102, "Product lead", "Product Management");
  const first = { offset: 0, totalFound: 2, content: [sales] }, second = { offset: 1, totalFound: 2, content: [pm] };
  const read = (a, b) => readBoardFeed(feed, async address => {
    const url = new URL(address);
    assert.equal(url.origin + url.pathname, "https://api.smartrecruiters.com/v1/companies/Canva/postings");
    const offset = url.searchParams.get("offset"); assert.ok(offset === "0" || offset === "1");
    return Response.json(offset === "0" ? a : b);
  }, signal());
  const page = await read(first, second);
  assert.deepEqual(page.candidates.map(job => [job.title, job.department]), [["Sales lead", "Sales"], ["Product lead", "Product Management"]]);
  assert.equal(page.candidates[1].url, "https://jobs.smartrecruiters.com/Canva/102");
  assert.equal(page.complete, true);
  assert.equal((await read({ offset: 0, totalFound: 0, content: [] })).empty, true);
  for (const bad of [{ ...second, content: [] }, { ...second, offset: 0 }, { ...second, totalFound: 3 },
    { ...second, content: [sales] }, { ...second, content: [pm, sales] },
    { ...second, content: [{ ...pm, company: { identifier: "AnotherCo" } }] }]) await assert.rejects(read(first, bad));
});

test("a Canva retry saves zero PM matches and discovers a future PM without resetting the baseline", async () => {
  const profile = path.join(folder, "canva-history"), store = new BoardsStore(profile);
  await store.create(path.join(folder, "Canva.sqlite"));
  const instructions = "Only track Product Management roles, if available.";
  const [id] = await store.add([{ company: "Canva", url: canvaUrl, instructions }]);
  const sales = canvaJob(101, "Sales lead", "Sales"), pm = canvaJob(102, "Product lead", "Product Management");
  let content = [sales], totalFound = 1;
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "chatgpt", model: "fixture", thinkingLevel: "low" }),
    changed() {}, reader: () => ({ async open() {}, close() {}, next: async () => assert.fail("Unexpected continuation"),
      read: () => readBoardFeed(boardFeed(canvaUrl), async url => Response.json({ offset: Number(new URL(url).searchParams.get("offset")),
        totalFound, content: new URL(url).searchParams.get("offset") === "0" ? content : [] }), signal()) }),
    extract: async (_selection, input) => {
      assert.equal(input.task, "roles"); assert.equal(input.criteria, instructions);
      return { value: { decisions: Object.fromEntries(input.candidates.map(job => [job.id, job.department === "Product Management"])) } };
    } });
  async function check(options) { service.check([id], options); while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); return store.get(id); }
  try {
    const zero = await check({ resume: true });
    assert.equal(zero.error, ""); assert.ok(zero.lastCheckId); assert.equal(zero.totalCount, 0); assert.equal(zero.checkedCount, 1);
    content = [sales, pm]; totalFound = 2;
    const next = await check(); assert.equal(next.error, ""); assert.equal(next.totalCount, 1); assert.equal(next.newCount, 1);
    content = [];
    const incomplete = await check(); assert.ok(incomplete.error); assert.equal(incomplete.lastCheckId, next.lastCheckId); assert.equal(incomplete.totalCount, 1);
  } finally { await service.stop(); await store.close(); }
});
test("Greenhouse verifies the entire feed and keeps location postings distinct", async () => {
  const feed = boardFeed("https://job-boards.greenhouse.io/twitch"), data = { meta: { total: 3 }, jobs: [
    { id: 1, internal_job_id: 9, title: "Product Manager", location: { name: "Seattle" } },
    { id: 2, internal_job_id: 9, title: "Product Manager", location: { name: "New York" } },
    { id: 3, internal_job_id: null, title: "Join our talent community" }] };
  const page = await readBoardFeed(feed, async () => Response.json(data), signal());
  assert.equal(page.complete, true); assert.equal(page.expectedTotal, 2); assert.equal(page.layer, "structured");
  assert.deepEqual(page.candidates.map(job => job.location), ["Seattle", "New York"]);
  await assert.rejects(readBoardFeed(feed, async () => Response.json({ ...data, meta: { total: 4 } }), signal()), /incomplete/);
  await assert.rejects(readBoardFeed(feed, async () => Response.json({ ...data, jobs: [data.jobs[0], data.jobs[0], data.jobs[2]] }), signal()), /incomplete/);
});
test("Lever collects short batches through an explicit empty end and rejects dropped filters or repeated IDs", async () => {
  const feed = boardFeed("https://jobs.lever.co/example?team=Product"), requests = [];
  const job = index => ({ id: "11111111-1111-4111-8111-" + String(index).padStart(12, "0"), text: "Product Manager", categories: { team: "Product", location: "Seattle" },
    hostedUrl: "https://jobs.lever.co/example/11111111-1111-4111-8111-" + String(index).padStart(12, "0") });
  const page = await readBoardFeed(feed, async url => { const skip = Number(new URL(url).searchParams.get("skip")); requests.push(skip); return Response.json(skip < 2 ? [job(skip + 1)] : []); }, signal());
  assert.deepEqual(requests, [0, 1, 2]); assert.equal(page.expectedTotal, 2);
  await assert.rejects(readBoardFeed(feed, async () => Response.json([job(1)]), signal()), /repeated/);
  await assert.rejects(readBoardFeed(feed, async () => Response.json([{ ...job(1), categories: { team: "Engineering" } }]), signal()), /filters/);
});
test("Unfiltered employer links use the published board without dropping filters", () => {
  const applied = "https://www.appliedintuition.com/careers";
  const avride = "https://www.avride.ai/careers";
  assert.equal(boardFeed(applied + "#jobs-list").endpoint, boardFeed("https://jobs.ashbyhq.com/applied").endpoint);
  assert.equal(boardFeed(avride + "/?utm_source=blog").endpoint, boardFeed("https://job-boards.greenhouse.io/avride").endpoint);
  for (const url of [applied + "?team=Software#jobs-list", applied + "#jobs-list?region=US", avride + "#engineering",
    avride + "?department=Hardware", applied + "/role", "https://avride.ai.example.net/careers"]) assert.equal(boardFeed(url), null);
});

test("A title filter finds every published match without model calls, and compound preferences still use AI", async () => {
  const url = "https://www.appliedintuition.com/careers#jobs-list", feed = boardFeed(url);
  const titles = ["Senior Product Manager", "Hardware Product Manager", "Product Management Lead", "Engineer"];
  const jobs = titles.map((title, id) => ({ title, jobUrl: "https://jobs.ashbyhq.com/applied/11111111-1111-4111-8111-11111111111" + id, isListed: true }));
  const page = await readBoardFeed(feed, async () => Response.json({ apiVersion: "1", jobs }), signal());
  const calls = [];
  const check = async instructions => (await scanBoard({ url, instructions, provider: "chatgpt", model: "fixture", signal: signal(), progress() {},
    reader: { async open() {}, read: async () => page, close() {}, next: assert.fail },
    extract: async input => {
      assert.equal(input.task, "roles"); calls.push(input.criteria);
      return { decisions: Object.fromEntries(input.candidates.map(c => [c.id, true])) };
    } })).jobs.filter(job => job.matches).map(job => job.title);
  assert.deepEqual(await check("Only track roles with Product Manager in the title"), titles.slice(0, 2));
  assert.deepEqual(await check('Only track roles with "product manager" in the role title (any level).'), titles.slice(0, 2));
  assert.deepEqual(await check("Only track roles with Product Manager in the title or Product Management in the job title."), titles.slice(0, 3));
  assert.equal(calls.length, 0);
  const complex = ["Only track roles with Product Manager in the title, except Senior", "Only track Product Management roles", "Only track roles with Product Manager and Seattle in the title"];
  for (const text of complex) await check(text);
  assert.deepEqual(calls, complex);
});

test("Ashby excludes unlisted jobs and rejects foreign posting URLs", async () => {
  const feed = boardFeed("https://jobs.ashbyhq.com/example");
  const job = { title: "Product Manager", jobUrl: "https://jobs.ashbyhq.com/example/11111111-1111-4111-8111-111111111111", isListed: true };
  const read = jobs => readBoardFeed(feed, async () => Response.json({ apiVersion: "1", jobs }), signal());
  assert.equal((await read([job, { ...job, isListed: false }])).expectedTotal, 1);
  await assert.rejects(read([{ ...job, jobUrl: job.jobUrl.replace("/example/", "/another/") }]), /outside/);
});

const lyftUrl = "https://www.lyft.com/careers#openings?category=product";
const lyftJob = (id, category = "Product", location = "New York, NY", title = "Senior Product Manager") => ({
  id, internal_job_id: 90, title, location: { name: location }, departments: [{ name: "Rider Experience" }],
  absolute_url: `https://app.careerpuck.com/job-board/lyft/job/${id}?gh_jid=${id}`,
  metadata: [{ name: "Career Site Category", value: category, value_type: "single_select" }],
});
const lyftData = jobs => ({ meta: { total: jobs.length }, jobs });

test("Lyft preserves query and fragment filters without accepting unknown or conflicting scope", () => {
  for (const url of [lyftUrl, "https://www.lyft.com/careers?category=product#openings",
    "https://www.lyft.com/careers?location=new%2520york%252C%2520ny#openings?category=product&search=senior",
    "https://www.lyft.com/careers#openings", "https://www.lyft.com/careers?utm_source=example"]) {
    const feed = boardFeed(url);
    assert.equal(feed.kind, "lyft"); assert.equal(feed.url, url);
    assert.equal(feed.endpoint, "https://api.greenhouse.io/v1/boards/lyft/jobs?content=true");
  }
  for (const suffix of ["?department=product", "#other?category=product", "#openings?level=senior",
    "?category=design#openings?category=product", "?category=product&category=design", "?category=", "?search=%25broken"]) {
    assert.equal(boardFeed("https://www.lyft.com/careers" + suffix), null);
  }
  assert.equal(boardFeed("https://www.lyft.com/careers/early-talent?category=product"), null);
  assert.equal(boardFeed("https://www.lyft.com.example.org/careers?category=product"), null);
});

test("Lyft uses the published career category, preserves posting locations and applies every saved filter", async () => {
  const data = lyftData([lyftJob(1), lyftJob(2, "Product", "Toronto, Canada", "Staff Product Manager"), lyftJob(3, "Design")]);
  const read = url => readBoardFeed(boardFeed(url), async () => Response.json(data), signal());
  const page = await read(lyftUrl);
  assert.equal(page.layer, "structured"); assert.equal(page.complete, true); assert.equal(page.expectedTotal, 2);
  assert.deepEqual(page.candidates.map(job => job.department), ["Product", "Product"]);
  assert.deepEqual(page.candidates.map(job => job.location), ["New York, NY", "Toronto, Canada"]);
  assert.deepEqual(await read("https://www.lyft.com/careers?category=product#openings"), { ...page, url: "https://www.lyft.com/careers?category=product#openings" });
  const filtered = await read("https://www.lyft.com/careers?location=new%2520york%252C%2520ny#openings?category=product&search=senior");
  assert.equal(filtered.expectedTotal, 1); assert.equal(filtered.candidates[0].url, data.jobs[0].absolute_url);
  const empty = await read(lyftUrl + "&search=not-a-listed-title");
  assert.equal(empty.expectedTotal, 0); assert.equal(empty.empty, true); assert.equal(empty.complete, true);
});

test("Lyft rejects incomplete inventories, missing metadata and invalid job links before filtering", async () => {
  const product = lyftJob(1), other = lyftJob(2, "Design"), data = lyftData([product, other]);
  const read = input => readBoardFeed(boardFeed(lyftUrl), async () => Response.json(input), signal());
  for (const invalid of [
    { ...data, meta: { total: 3 } }, lyftData([product, product]),
    lyftData([product, { ...other, metadata: [] }]),
    lyftData([product, { ...other, metadata: [...other.metadata, ...other.metadata] }]),
    lyftData([product, { ...other, metadata: [{ name: "Career Site Category", value: ["Design"] }] }]),
    lyftData([product, { ...other, absolute_url: "https://app.careerpuck.com/job-board/another/job/2?gh_jid=2" }]),
    lyftData([product, { ...other, absolute_url: other.absolute_url.replace("gh_jid=2", "gh_jid=3") }]),
    lyftData([product, { ...other, absolute_url: other.absolute_url + "&redirect=https://example.org" }]),
  ]) await assert.rejects(read(invalid));
  const empty = await read(lyftData([])); assert.equal(empty.complete, true); assert.equal(empty.expectedTotal, 0);
  assert.equal((await read(lyftData([{ ...product, metadata: [{ name: "Career Site Category", value: null }] }]))).expectedTotal, 0);
});

test("Lyft first scans need no AI, failures preserve history, and retries on the saved board discover each posting once", async () => {
  const profile = path.join(folder, "lyft-history"), store = new BoardsStore(profile);
  await store.create(path.join(folder, "Lyft.sqlite"));
  const [id] = await store.add([{ company: "Lyft", url: lyftUrl }]);
  let data = lyftData([lyftJob(1)]);
  const service = new BoardsService(store, { profile,
    selection: () => ({ provider: "chatgpt", model: "selected-model", thinkingLevel: "off", account: "fixture-account" }), changed() {},
    reader: () => ({ open: async () => {}, close() {}, next: async () => assert.fail("The verified feed has one complete page"),
      read: () => readBoardFeed(boardFeed(lyftUrl), async () => Response.json(data), signal()) }),
    extract: async () => assert.fail("Blank instructions must not require an AI call"),
  });
  const check = async () => { service.check([id]); while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); return store.get(id); };
  try {
    for (let cold = 0; cold < 3; cold++) {
      const saved = await check(); assert.equal(saved.error, ""); assert.equal(saved.checkedCount, 1); assert.equal(saved.newCount, 0);
    }
    const baseline = store.get(id);
    data = { meta: { total: 2 }, jobs: [lyftJob(1)] };
    const failed = await check(); assert.match(failed.error, /incomplete/); assert.equal(failed.lastCheckId, baseline.lastCheckId);
    assert.equal(failed.lastCheckedAt, baseline.lastCheckedAt); assert.equal(failed.newCount, 0);
    data = lyftData([lyftJob(1), lyftJob(2)]);
    const retried = await check(); assert.equal(retried.error, ""); assert.equal(retried.checkedCount, 2); assert.equal(retried.newCount, 1);
    assert.equal((await check()).newCount, 1);
    assert.equal(store.listings(id, store.get(id).lastCheckId, "new").listings[0].url, lyftJob(2).absolute_url);
  } finally { await service.stop(); await store.close(); }
});

test("Lyft applies tracking instructions only after the complete filtered inventory is verified", async () => {
  const page = await readBoardFeed(boardFeed(lyftUrl), async () => Response.json(lyftData([
    lyftJob(1), lyftJob(2, "Product", "Toronto, Canada", "Staff Product Manager"), lyftJob(3, "Design"),
  ])), signal());
  const tasks = [];
  const result = await scanBoard({ url: lyftUrl, signal: signal(), provider: "chatgpt", model: "selected-model", instructions: "Senior Product Manager only", progress() {},
    reader: { open: async () => {}, close() {}, read: async () => page, next: async () => assert.fail("Unexpected pagination") },
    extract: async input => {
      tasks.push(input.task); assert.equal(input.task, "roles"); assert.equal(input.candidates.length, 2);
      return { decisions: Object.fromEntries(input.candidates.map(job => [job.id, job.title === "Senior Product Manager"])) };
    },
  });
  assert.deepEqual(tasks, ["roles"]); assert.equal(result.jobs.length, 2); assert.equal(result.jobs.filter(job => job.matches).length, 1);
});
test("visual input validates real image dimensions and observed output IDs", () => {
  assert.equal(boardExtractionInput.parse(visual).task, "visual");
  for (const image of [{ ...visual.image, width: 900 }, { ...visual.image, mediaType: "image/png" }, { ...visual.image, data: "a".repeat(40) }]) {
    assert.equal(boardExtractionInput.safeParse({ ...visual, image }).success, false);
  }
  assert.deepEqual(validatedBoardExtraction(visualResult, visual), visualResult);
  for (const value of [{ ...visualResult, complete: false }, { ...visualResult, listings: [{ ...visualResult.listings[0], id: "invented" }] },
    { ...visualResult, nextControlId: "c9" }, { ...visualResult, empty: true }, { ...visualResult, expectedTotal: 2 }]) assert.throws(() => validatedBoardExtraction(value, visual));
  const inventory = { task: "inventory", pageUrl: visual.pageUrl, pageTitle: "Careers", candidates: [candidate] };
  assert.throws(() => validatedBoardExtraction({ decisions: {} }, inventory), /every observed link/);
  assert.deepEqual(validatedBoardExtraction({ decisions: { l0: "uncertain" } }, inventory).decisions, { l0: "uncertain" });
});
test("counting and generation use identical image inputs for both personal-key providers", async () => {
  for (const model of ["gpt-6-luna", "claude-haiku-5-5"]) {
    const contract = boardModelContract(visual), options = { model, key: "test", input: visual, ...contract, thinkingLevel: model.startsWith("gpt") ? "off" : "low", signal: signal() };
    const openai = model.startsWith("gpt"), request = openai ? openAIAnalysisInput(options) : anthropicAnalysisInput(options);
    const content = openai ? request.input[0].content : request.messages[0].content;
    assert.equal(content.filter(item => item.type.includes("image")).length, 1);
    assert.ok(!JSON.stringify(content.filter(item => item.type.includes("text"))).includes(visual.image.data));
    let counted;
    await (openai ? countOpenAIAnalysisInput : countAnthropicAnalysisInput)({ ...options, fetcher: async (_url, init) => {
      counted = JSON.parse(init.body); return Response.json({ input_tokens: 1200 }); } });
    let generated;
    await onlineAnalysis({ ...options, kind: "board_extract", fetcher: async (_url, init) => {
      generated = JSON.parse(init.body);
      return Response.json(openai ? { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(visualResult) }] }], usage: { input_tokens: 1200, output_tokens: 100 } }
        : { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(visualResult) }], usage: { input_tokens: 1200, output_tokens: 100 } });
    } });
    assert.deepEqual(openai ? generated.input : generated.messages, openai ? counted.input : counted.messages);
    assert.ok((generated.max_output_tokens || generated.max_tokens) >= 8192);
  }
  assert.ok(creditOutputLimit("board_extract", "off", true) >= 8192);
});

test("visual coverage rejects omitted continuation before charging or caching without double-counting previous pages", () => {
  const input = { ...visual, expectedTotal: 2, controls: [{ id: "c0", text: "", context: "", disabled: false }],
    coverage: { verifiedCount: 0, alreadyVerifiedIds: [], hasNextPage: false } };
  const result = { ...visualResult, expectedTotal: 2 };
  assert.throws(() => validatedBoardExtraction(result, input), /next page/);
  assert.equal(validatedBoardExtraction({ ...result, nextControlId: "c0" }, input).nextControlId, "c0");
  assert.equal(validatedBoardExtraction(result, { ...input, coverage: { ...input.coverage, verifiedCount: 1 } }).listings.length, 1);
  assert.throws(() => validatedBoardExtraction(result, { ...input, coverage: { ...input.coverage, verifiedCount: 1, alreadyVerifiedIds: ["l0"] } }), /next page/);
  assert.equal(validatedBoardExtraction(result, { ...input, coverage: { ...input.coverage, hasNextPage: true } }).complete, true);
  assert.equal(boardExtractionInput.safeParse({ ...input, coverage: { ...input.coverage, alreadyVerifiedIds: ["invented"] } }).success, false);
});
test("Ollama visual support is explicit and does not switch providers", async () => {
  for (const capabilities of [["completion", "vision"], ["completion"]]) assert.equal(
    await ollamaSupportsVision("http://localhost:11434", "selected", signal(), async () => Response.json({ capabilities })), capabilities.includes("vision"));
});

const rendered = { url: visual.pageUrl, title: "Careers", summary: "1 open job", candidates: [candidate], controls: [], expectedTotal: 1,
  pageNumber: 1, pageCount: 1, empty: false, blocked: false, loading: false, atBottom: true, scrollY: 0, height: 900, visualNeeded: true };
const options = reader => ({ url: visual.pageUrl, reader, signal: signal(), provider: "openai", model: "gpt-6-luna", instructions: "Senior Product Manager only", progress() {} });
function reader(input = visual) { return { closed: false, open: async () => {}, read: async () => rendered, next: async () => assert.fail("No next page"),
  async *visual() { yield input; }, close() { this.closed = true; } }; }
test("a non-job graphic link does not force vision after the complete inventory matches the stated total", async () => {
  const jump = { id: "l1", url: visual.pageUrl + "#CareerSearch", title: "", text: "" };
  const listing = { ...candidate, title: "Senior Product Manager", text: "Product, Full-time" };
  const tasks = [], source = reader();
  source.read = async () => ({ ...rendered, candidates: [listing, jump], visualNeeded: false, visualCandidateUrls: [jump.url] });
  const result = await scanBoard({ ...options(source), extract: async input => {
    tasks.push(input.task);
    if (input.task === "inventory") return { decisions: { l0: "listing", l1: "other" } };
    assert.equal(input.task, "roles"); assert.equal(input.candidates.length, 1);
    return { decisions: { l0: true } };
  } });
  assert.equal(result.jobs.length, 1); assert.equal(result.jobs[0].matches, true);
  assert.deepEqual(tasks, ["inventory", "roles"]); assert.equal(source.closed, true);
});

test("graphic links still require vision without a corroborating total or a complete classification", async () => {
  const jump = { id: "l1", url: visual.pageUrl + "#CareerSearch", title: "", text: "" };
  for (const change of [{ expectedTotal: null }, { expectedTotal: 2 }, { decision: "uncertain" },
    { decision: "listing", expectedTotal: 2 }, { visualNeeded: true }]) {
    const source = reader();
    source.read = async () => ({ ...rendered, visualNeeded: false, candidates: [candidate, jump], visualCandidateUrls: [jump.url], ...change });
    await assert.rejects(scanBoard({ ...options(source), canUseVision: async () => false,
      extract: async input => {
        assert.equal(input.task, "inventory");
        return { decisions: { l0: "listing", l1: change.decision || "other" } };
      },
    }), /vision-capable/);
    assert.equal(source.closed, true);
  }
});

test("visual fallback enriches verified links before applying criteria, while incomplete or unsupported reads preserve history", async () => {
  const store = new BoardsStore(path.join(folder, "profile")); await store.create(path.join(folder, "Boards.sqlite"));
  const [id] = await store.add([{ company: "Example", url: visual.pageUrl, instructions: "Senior Product Manager only" }]);
  const tasks = [], extract = async input => {
    tasks.push(input.task);
    if (input.task === "inventory") return { decisions: { l0: "uncertain" } };
    if (input.task === "visual") return visualResult;
    assert.equal(input.task, "roles"); assert.equal(input.candidates[0].title, "Senior Product Manager");
    return { decisions: { l0: true } };
  };
  try {
    const result = await scanBoard({ ...options(reader()), extract });
    assert.deepEqual(tasks, ["inventory", "visual", "roles"]);
    await store.complete(id, 1, store.generation, result);
    const before = store.get(id); assert.equal(before.newCount, 0); assert.equal(before.checkedCount, 1);
    assert.equal(store.listings(id, before.lastCheckId).listings[0].title, "Senior Product Manager");
    await assert.rejects(scanBoard({ ...options(reader()), canUseVision: async () => false, extract }), /vision-capable/);
    await assert.rejects(scanBoard({ ...options(reader({ ...visual, atBottom: false })), extract }), /every part/);
    await assert.rejects(scanBoard({ ...options(reader()), extract: input => input.task === "visual" ? { ...visualResult, complete: false } : extract(input) }), /visual read/);
    assert.equal(store.get(id).lastCheckId, before.lastCheckId);
  } finally { await store.close(); }
});
test("inspection pagination and unread history survive failed checks, and stale check IDs are rejected", async () => {
  const store = new BoardsStore(path.join(folder, "inspection")); await store.create(path.join(folder, "Inspection.sqlite"));
  const [id] = await store.add([{ company: "Example", url: visual.pageUrl }]);
  const jobs = Array.from({ length: 61 }, (_, index) => ({ key: "job:" + index, url: "https://example.org/jobs/" + index, title: "Role " + String(index).padStart(3, "0"), matches: index % 2 === 0 }));
  const save = list => store.complete(id, 1, store.generation, { jobs: list, pages: 1, provider: "local", model: "test" });
  try {
    await save(jobs.slice(0, 1)); const baseline = store.get(id).lastCheckId; await save(jobs); const check = store.get(id).lastCheckId;
    assert.equal(store.listings(id, check, "all").listings.length, 50); assert.equal(store.listings(id, check, "all", 50).listings.length, 11);
    assert.equal(store.listings(id, check, "matches").total, 31); assert.equal(store.listings(id, check, "new").total, 30);
    assert.throws(() => store.listings(id, baseline), /newer check/);
    await store.failed(id, 1, store.generation, "Incomplete read"); assert.equal(store.listings(id, check, "all").total, 61);
    await save(jobs.slice(0, 1)); const newer = store.get(id).lastCheckId;
    assert.ok(store.listings(id, newer, "new").listings.every(job => !job.current));
    await store.reviewed(id, newer); assert.equal(store.listings(id, newer, "new").total, 0);
  } finally { await store.close(); }
});
test("insufficient funds during visual reading preserve the baseline and reuse completed paid viewports on retry", async () => {
  const profile = path.join(folder, "paid-visual"), store = new BoardsStore(profile);
  await store.create(path.join(folder, "Paid.sqlite"));
  const [id] = await store.add([{ company: "Example", url: visual.pageUrl }]);
  const second = { ...candidate, id: "l1", url: "https://example.org/jobs/2" };
  let funded = false; const paid = [];
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "credits", model: "gpt-6-luna", thinkingLevel: "off" }), changed() {},
    reader: () => ({ open: async () => {}, read: async () => ({ ...rendered, expectedTotal: 2, candidates: [candidate, second] }), close() {}, next: async () => {},
      async *visual() { yield { ...visual, expectedTotal: 2, atBottom: false }; yield { ...visual, expectedTotal: 2, candidates: [second] }; } }),
    extract: async (_selected, input) => {
      if (input.task === "inventory") return { value: { decisions: { l0: "uncertain", l1: "uncertain" } } };
      paid.push(input.candidates[0].id);
      if (!funded && input.candidates[0].id === "l1") throw Object.assign(new Error("Top up"), { status: 402 });
      return { value: { ...visualResult, expectedTotal: 2, listings: [{ ...visualResult.listings[0], id: input.candidates[0].id }] } };
    },
  });
  const wait = async () => { while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); };
  try {
    service.check([id]); await wait(); assert.equal(store.get(id).lastCheckId, 0); assert.match(store.get(id).error, /Insufficient/);
    funded = true; service.check([id]); await wait();
    assert.deepEqual(paid, ["l0", "l1", "l1"]); assert.equal(store.get(id).checkedCount, 2); assert.equal(store.get(id).newCount, 0);
  } finally { await service.stop(); await store.close(); }
});

test("a skipped visual next button is retried instead of becoming a permanently cached incomplete scan", async () => {
  const profile = path.join(folder, "visual-continuation"), store = new BoardsStore(profile);
  await store.create(path.join(folder, "Continuation.sqlite"));
  const [id] = await store.add([{ company: "Example", url: visual.pageUrl }]);
  const next = { id: "c0", text: "", context: "", disabled: false };
  let calls = 0;
  const service = new BoardsService(store, { profile, selection: () => ({ provider: "credits", model: "gpt-6-luna", thinkingLevel: "off" }), changed() {},
    reader: () => {
      let page = 1;
      const current = () => ({ ...candidate, url: "https://example.org/jobs/" + page });
      return { open: async () => {}, close() {}, next: async () => { page++; },
        read: async () => ({ ...rendered, expectedTotal: 2, pageNumber: page, pageCount: 2, candidates: [current()], controls: page === 1 ? [next] : [] }),
        async *visual() { yield { ...visual, expectedTotal: 2, candidates: [current()], controls: page === 1 ? [next] : [] }; } };
    },
    extract: async (_selected, input) => {
      if (input.task === "inventory") return { value: { decisions: { l0: "uncertain" } } };
      if (input.task === "navigation") return { value: { listingIds: [], nextControlId: "" } };
      calls++;
      return { value: { ...visualResult, expectedTotal: 2, nextControlId: calls > 1 && input.candidates[0].url.endsWith("/1") ? "c0" : "" } };
    },
  });
  const wait = async () => { while (service.busy) await new Promise(resolve => setTimeout(resolve, 10)); };
  try {
    service.check([id]); await wait();
    assert.equal(store.get(id).error, ""); assert.equal(store.get(id).checkedCount, 2); assert.equal(calls, 3);
    service.check([id]); await wait();
    assert.equal(store.get(id).error, ""); assert.equal(calls, 3, "Only verified visual batches should be reused");
  } finally { await service.stop(); await store.close(); }
});
