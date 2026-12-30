// Native Electron verification, isolated from the user's profile and database.
import assert from "node:assert/strict";
import { openPlanTab, openSettingsSection } from "./qa-navigation.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { _electron } from "playwright-core";
import sharp from "sharp";

const repo = path.resolve(".");
const output = path.resolve(process.env.ZEBBY_QA_OUTPUT || "work/ember-implementation/round-1");
const profile = path.join(output, `profile-${Date.now()}`);
const dbPath = path.join(profile, "cloud", "Sample applications.sqlite");
await mkdir(path.dirname(dbPath), { recursive: true });
await mkdir(path.join(output, "captures"), { recursive: true });
await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: path.join(output, "store.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22" });
const { DesktopStore } = await import(pathToFileURL(path.join(output, "store.mjs")));
const description = "Senior Product Manager, Growth Platform\n\nAbout the team\nWe build tools that help customers get more value from their first week.\n\nResponsibilities\n• Own the product strategy and roadmap for onboarding and activation.\n• Partner with engineering, design and analytics to test hypotheses.\n• Turn customer research into measurable outcomes.\n• Communicate priorities and tradeoffs to executive stakeholders.\n\nExperience\n• Cross-functional discovery and delivery.\n• Experimentation, product analytics, prioritization and clear writing.\n\nThis is synthetic QA data.";
const keywords = ["Product strategy", "Customer discovery", "Roadmap prioritization", "Experimentation", "Activation", "Product analytics", "Cross-functional leadership", "Stakeholder alignment", "Onboarding", "Customer empathy", "Outcome measurement", "Executive communication"];
const themes = ["Turn customer insights into product strategy", "Lead cross-functional discovery and delivery", "Prioritize outcomes with evidence and clear tradeoffs", "Improve activation through experimentation", "Measure and communicate business impact", "Align teams through clear executive communication"];
function pdf(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let data = "%PDF-1.4\n"; const offsets = [];
  for (const [i, item] of objects.entries()) { offsets.push(Buffer.byteLength(data)); data += `${i + 1} 0 obj\n${item}\nendobj\n`; }
  const xref = Buffer.byteLength(data);
  data += `xref\n0 6\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(data);
}
const store = new DesktopStore(profile); await store.create(dbPath);
const resume = await store.addResume("Alex Morgan - Enterprise AI Product Management and Leadership - October 2026.pdf", "application/pdf",
  pdf("Product strategy, customer discovery, roadmap, leadership and activation experiments"));
const companies = ["Northstar Labs", "Fieldwork", "Juniper", "Orbit", "Mosaic", "Northstar Labs"];
const titles = ["Senior Product Manager", "Product Manager", "Director of Product Management", "Principal Product Manager, AI Experiences and Enterprise Platform", "Product Manager, Developer Experience"];
const statuses = ["Applied", "Heard back", "Interview scheduled", "Rejected"];
for (let i = 0; i < 36; i++) {
  const date = new Date(); date.setDate(date.getDate() - Math.floor(i / 2));
  const application = await store.saveApplication({ company: companies[i % 6], title: titles[i % 5], team: "Growth and Activation",
    locations: i % 3 ? "Seattle, WA" : "Seattle, WA; Bellevue, WA; New York, NY; San Francisco, CA; Remote",
    listingUrl: `https://example.org/jobs/qa-${i}`, jobDescription: description, notes: "Recruiter: Sam\nAsk about the first 90 days.",
    snapshotText: description, snapshotSource: "page", appliedDate: date.toLocaleDateString("en-CA"),
    matchStrength: 78 + i % 17, resumeId: resume.id, status: statuses[i % 4] });
  await store.saveMatchAnalysis(application.id, application.updatedAt, application.matchStrength,
    "Strong product strategy and discovery evidence. The resume shows less direct evidence of quantified activation outcomes. This is an estimate, not a hiring prediction.", description);
}
for (let i = 0; i < 13; i++) {
  const plan = await store.savePlan({ listingUrl: `https://example.org/jobs/plan-${i}`, company: companies[i % 6], title: titles[i % 5], team: "Growth",
    locations: "Seattle, WA; Bellevue, WA; Remote", description, snapshotText: description, snapshotSource: "page",
    currentOverview: "I help teams find customer needs and turn them into useful products. I bring clear priorities, thoughtful collaboration, and a practical approach to product strategy.",
    resumeId: resume.id, keywords, themes, overview: "I help teams turn customer insight into product strategy and measurable growth. I bring clear priorities, thoughtful collaboration, and a practical approach to activation." });
  await store.savePlanAnalysis(plan.id, plan.updatedAt, keywords, themes, plan.overview,
    "A light revision brings customer insight and activation forward while preserving the short, direct style.", 86,
    keywords.map((_, j) => 99 - j * 2), themes.map((_, j) => 98 - j * 3), "Product strategy and discovery are well demonstrated. Quantified activation results would strengthen the resume.");
}
store.close();
await writeFile(path.join(profile, "settings.json"), JSON.stringify({ databasePath: dbPath, analysisProvider: "ollama",
  ollamaUrl: "http://localhost:11434", ollamaModel: "qwen3.8:27b", appearance: "light", sidebarCollapsed: false }));
let app;
const captures = [], checks = [], errors = [];
try {
  app = await _electron.launch({ executablePath: path.resolve("node_modules/electron/dist/electron.exe"),
    args: [repo, "--disable-features=CalculateNativeWinOcclusion", "--disable-renderer-backgrounding", "--disable-gpu"], cwd: repo,
    env: { ...process.env, PM_TRACKER_TEST_USER_DATA: profile, PM_TRACKER_TEST_HIDE_WINDOW: "1" } });
  const page = await app.firstWindow(); page.setDefaultTimeout(5000);
  // Keep the compositor drawing without placing a visible window or taking focus.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setOpacity(0); win.setSkipTaskbar(true); win.setFocusable(false); win.showInactive();
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const nav = page.getByRole("navigation", { name: "Workspace" });
  await page.getByRole("main", { name: "Plan", exact: true }).waitFor();
  await app.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
  await app.evaluate(() => {
    const original = globalThis.fetch;
    globalThis.__emberQA = { pending: new Map(), aborted: 0, calls: [] };
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.startsWith("https://api.github.com/")) return Response.json([]);
      if (target.endsWith("/api/tags")) return Response.json({ models: [{ name: "qwen3.8:27b" }, { name: "qwen3:8b" }] });
      if (target.endsWith("/api/show")) return Response.json({ thinking: { values: [false, true], default: false } });
      const openai = target === "https://api.openai.com/v1/responses";
      if (target.endsWith("/api/chat") || openai) {
        const body = JSON.parse(options.body), qa = globalThis.__emberQA;
        const format = openai ? body.text.format.schema : body.format;
        const isPlan = format.required.includes("keywords");
        const key = crypto.randomUUID();
        qa.calls.push({ provider: openai ? "openai" : "ollama", model: body.model, bytes: options.body.length });
        options.signal.throwIfAborted();
        await new Promise((resolve, reject) => {
          qa.pending.set(key, resolve);
          options.signal.addEventListener("abort", () => { qa.aborted++; qa.pending.delete(key); reject(options.signal.reason); }, { once: true });
        });
        qa.pending.delete(key);
        const result = isPlan ? {
          keywords: ["Strategy", "Discovery", "Roadmap", "Experimentation", "Activation", "Analytics"].map((text, i) => ({ text, importance: 98 - i * 3 })),
          themes: ["Lead discovery", "Shape strategy", "Prioritize outcomes", "Run activation experiments", "Communicate tradeoffs"].map((text, i) => ({ text, importance: 98 - i * 3 })),
          score: 85, explanation: "Strategy and discovery fit well. Add quantified activation evidence if supported.",
          overview: "I help teams turn customer insight into product strategy and measurable growth.", overviewRationale: "Light revision to foreground customer insight and growth." }
          : { score: 85, explanation: "Strategy and discovery fit well. Add quantified activation evidence if supported." };
        return Response.json(openai ? { status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(result) }] }],
          usage: { input_tokens: 20000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 20000 }, output_tokens: 6000 } }
          : { done: true, message: { content: JSON.stringify(result) } });
      }
      return original(url, options);
    };
  });
  await page.evaluate(({ description }) => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__emberCopied = text; } }, configurable: true });
    const original = window.fetch;
    window.fetch = (url, options) => String(url).startsWith("/api/job-posting")
      ? Promise.resolve(Response.json({ details: { company: "Northstar Labs", title: "Senior Product Manager", team: "Growth", locations: "Seattle, WA; Remote" }, text: description }))
      : original(url, options);
  }, { description });
  async function pending() { return app.evaluate(() => globalThis.__emberQA.pending.size); }
  async function waitForRequest() { for (let i = 0; i < 100 && !(await pending()); i++) await page.waitForTimeout(50); assert.equal(await pending(), 1); }
  const finish = () => app.evaluate(() => { for (const resolve of globalThis.__emberQA.pending.values()) resolve(); });
  async function api(pathname) { return page.evaluate(async (url) => (await fetch(url)).json(), pathname); }
  async function bounds(width, height = 850) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setBounds(size), { width, height });
    await page.waitForTimeout(100);
    await page.evaluate(async () => {
      await Promise.all(document.getAnimations().filter((animation) =>
        animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined)));
    });
  }
  async function theme(value) {
    if (await page.getByRole("radiogroup", { name: "Appearance" }).count()) {
      await page.getByRole("radio", { name: value === "dark" ? "Dark" : "Light", exact: true }).check();
    } else await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, value);
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, value);
  }
  async function capture(name) {
    if (process.env.ZEBBY_QA_CHECKS_ONLY === "1") return;
    if (process.env.ZEBBY_QA_RECAPTURE && !process.env.ZEBBY_QA_RECAPTURE.split(",").includes(name)) return;
    await page.mouse.move(10, 10);
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom + 0.001), zoom);
    await page.waitForTimeout(150);
    await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), zoom);
    await page.waitForTimeout(450);
    await page.waitForTimeout(80);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const geometry = await page.evaluate(() => {
      const rect = (element) => { const b = element.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
      const selectors = [".desktop-workspace", ".plan-document-scroll", ".application-list", ".application-inspector", ".focus-fields"];
      const modal = document.querySelector("dialog.focus-window:modal");
      return { viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        backdrop: modal ? getComputedStyle(modal, "::backdrop").backgroundColor : null,
        navigation: [...document.querySelectorAll(".sidebar-nav button")].map((e) => ({ label: e.getAttribute("aria-label"), selected: e.getAttribute("aria-current"), background: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color, opacity: Number(getComputedStyle(e).opacity), canvas: getComputedStyle(document.querySelector(".desktop-sidebar")).backgroundColor, ...rect(e) })),
        regions: selectors.flatMap((selector) => [...document.querySelectorAll(selector)].map((e) => ({ selector, ...rect(e), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, scrollHeight: e.scrollHeight, clientHeight: e.clientHeight }))),
        controls: [...document.querySelectorAll("button,input,select,textarea,summary")].map((e) => ({ name: e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.innerText, ...rect(e) })) };
    });
    const file = path.join(output, "captures", `${name}.png`);
    const png = Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
      const capture = await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      return capture.toPNG().toString("base64");
    }), "base64");
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const selected = geometry.navigation.find((item) => item.selected === "page");
    const px = Math.floor((selected.x + 3) * geometry.viewport.dpr), py = Math.floor((selected.y + selected.h / 2) * geometry.viewport.dpr);
    const offset = (py * info.width + px) * info.channels;
    const color = selected.background.match(/\d+/g).map(Number), canvas = selected.canvas.match(/\d+/g).map(Number);
    const backdrop = geometry.backdrop?.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
    const alpha = backdrop[3] ?? 1;
    const expected = color.slice(0, 3).map((value, index) => {
      const pixel = Math.round(value * selected.opacity + canvas[index] * (1 - selected.opacity));
      return Math.round(backdrop[index] * alpha + pixel * (1 - alpha));
    });
    assert.ok([...data.subarray(offset, offset + 3)].every((value, index) => Math.abs(value - expected[index]) <= 1), `${name}: navigation pixels agree with selected DOM state`);
    await writeFile(file, png);
    captures.push({ name, file, ...geometry });
    for (const region of geometry.regions) assert.ok(region.scrollWidth <= region.clientWidth + 2, `${name}: horizontal overflow in ${region.selector}`);
    for (const region of geometry.regions.filter((item) => item.selector === ".application-list")) {
      assert.ok(region.clientHeight >= 100, `${name}: application list retains usable height`);
    }
  }
  async function assertRowMetrics(label) {
    const geometry = await page.locator(".application-row").evaluateAll((rows) => rows.slice(0, 4).map((row) => {
      const metrics = row.querySelector(".application-row-metrics"), date = metrics.firstElementChild, match = metrics.lastElementChild;
      const summary = row.querySelector(".application-row-summary"), main = row.querySelector(".application-row-main");
      const controls = [main, date, match, summary.querySelector(".status-select"), summary.querySelector(".row-actions")];
      const boxes = controls.map((element) => element.getBoundingClientRect());
      const stacked = boxes[0].bottom <= boxes[1].top;
      const aligned = stacked ? controls.slice(1) : controls;
      const alignedBoxes = stacked ? boxes.slice(1) : boxes;
      const gaps = alignedBoxes.slice(1).map((box, index) => box.left - alignedBoxes[index].right);
      const mid = alignedBoxes[0].top + alignedBoxes[0].height / 2;
      const buttons = [...summary.querySelectorAll(".row-actions > button")];
      const meta = main.querySelector(".application-row-meta").getBoundingClientRect();
      const heading = main.querySelector(".application-row-select").getBoundingClientRect();
      const location = main.querySelector(".role-context")?.getBoundingClientRect(), listing = main.querySelector(".listing-link")?.getBoundingClientRect();
      const expanded = row.querySelector(".application-row-locations:not([hidden])")?.getBoundingClientRect();
      const multiple = main.querySelector(".location-summary .location-caption");
      return { dateFirst: date.tagName === "TIME", matchSecond: match.classList.contains("match-control"), gaps,
        lineOffset: Math.max(...[...aligned, ...buttons].map((element) => { const b = element.getBoundingClientRect(); return Math.abs(b.top + b.height / 2 - mid); })),
        stacked, titleWidth: boxes[0].width / summary.clientWidth,
        actionCount: buttons.length, twoRows: heading.bottom < meta.top && (stacked || heading.height < 26),
        metadataOffset: location && listing ? Math.abs(location.top + location.height / 2 - listing.top - listing.height / 2) : 0,
        metadataBelow: meta.top > heading.bottom, expandedBelow: !expanded || expanded.top > summary.getBoundingClientRect().bottom,
        multipleReadable: !multiple || row.closest(".application-list").clientWidth > 800 ||
          (getComputedStyle(multiple.previousElementSibling).display === "none" && multiple.scrollWidth <= multiple.clientWidth),
        multipleBounds: multiple && { width: multiple.clientWidth, content: multiple.scrollWidth, prefix: getComputedStyle(multiple.previousElementSibling).display, main: main.clientWidth },
        width: summary.clientWidth, overflow: row.scrollWidth > row.clientWidth };
    }));
    assert.ok(geometry.length, `${label}: rows available`);
    for (const row of geometry) {
      assert.equal(row.dateFirst && row.matchSecond, true);
      assert.ok(row.gaps.every((gap) => gap >= 7), `${label}: separated groups ${JSON.stringify(row)}`);
      if (!row.stacked) assert.ok(Math.max(...row.gaps) - Math.min(...row.gaps) <= 1, `${label}: evenly separated groups ${JSON.stringify(row)}`);
      else assert.ok(row.titleWidth > .9, `${label}: compact rows give the role identity the full width`);
      if (row.width >= 850) assert.ok(row.gaps[1] > 64, `${label}: date/match separation exceeds the rejected footer`);
      assert.ok(row.lineOffset <= 1, `${label}: date, match, status and all actions vertically center on the two-line job block`);
      assert.equal(row.actionCount, 3); assert.equal(row.twoRows && row.metadataBelow && row.expandedBelow, true);
      assert.equal(row.multipleReadable, true, `${label}: compact Multiple caption stays readable ${JSON.stringify(row)}`);
      assert.ok(row.metadataOffset <= 1, `${label}: location and listing share the second line ${JSON.stringify(row)}`); assert.equal(row.overflow, false);
    }
  }
  await bounds(1550);
  const sidebarMotion = await page.evaluate(async () => {
    const shell = document.querySelector(".desktop-shell"), sidebar = document.querySelector(".desktop-sidebar");
    const sample = () => ({ width: sidebar.getBoundingClientRect().width,
      titleWidth: document.querySelector(".titlebar-sidebar").getBoundingClientRect().width,
      iconX: sidebar.querySelector(".brand-mark").getBoundingClientRect().left,
      labelOpacity: Number(getComputedStyle(sidebar.querySelector(".nav-label")).opacity) });
    const frames = [sample()];
    document.querySelector(".sidebar-toggle").click();
    const start = performance.now();
    while (performance.now() - start < 400) { await new Promise(requestAnimationFrame); frames.push(sample()); }
    return { frames, collapsed: shell.classList.contains("sidebar-collapsed") };
  });
  assert.equal(sidebarMotion.collapsed, true);
  assert.equal(sidebarMotion.frames[0].width, 210);
  assert.equal(sidebarMotion.frames.at(-1).width, 96);
  assert.ok(sidebarMotion.frames.filter((frame) => frame.width > 96 && frame.width < 210).length >= 3, "Sidebar has intermediate widths");
  assert.ok(sidebarMotion.frames.every((frame) => Math.abs(frame.titleWidth - frame.width) < 1), "Title rail follows sidebar");
  assert.ok(sidebarMotion.frames.some((frame) => frame.labelOpacity > 0 && frame.labelOpacity < 1), "Labels fade during collapse");
  assert.ok(sidebarMotion.frames.slice(1).every((frame, index) => Math.abs(frame.iconX - sidebarMotion.frames[index].iconX) < 3), "Zebra stays anchored during collapse");
  await capture("plan-sidebar-collapsed");
  await page.getByRole("button", { name: "Expand navigation", exact: true }).click(); await bounds(1550);
  const inset = await page.locator(".desktop-sidebar").evaluate((element) => {
    const icon = element.querySelector(".brand-mark").getBoundingClientRect(), box = element.getBoundingClientRect();
    return { top: icon.top - box.top, left: icon.left - box.left };
  });
  assert.deepEqual(inset, { top: 26, left: 26 });
  checks.push("Equal zebra insets and a continuous sidebar transition with anchored icon and fading labels");
  await page.getByRole("tab", { name: "Match", selected: true, exact: true }).waitFor();
  assert.equal(await page.locator(".plan-item").count(), 13);
  for (const name of ["Recent", "Earlier"]) await page.getByRole("heading", { name, exact: true }).waitFor();
  await capture("plan-light-top");
  await openPlanTab(page, "Job & resume");
  await capture("plan-light-job");
  assert.equal(await page.locator(".plan-inputs").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length), 2);
  assert.equal(await page.getByRole("button", { name: "Analyze", exact: true }).evaluate((e) => e.getBoundingClientRect().bottom < innerHeight), true);
  assert.equal(await page.getByRole("button", { name: "Save plan", exact: true }).evaluate((e) => e.getBoundingClientRect().bottom < innerHeight), true);
  const input = page.getByRole("textbox", { name: "Current summary", exact: true });
  const initial = await input.inputValue();
  await input.focus(); await page.keyboard.press("End"); await page.keyboard.type("!"); await page.keyboard.press("Control+z");
  assert.equal(await input.inputValue(), initial); checks.push("Native editing Undo preserves the controlled overview");
  await page.keyboard.press("Control+f");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.command), "search");
  const searchPlans = page.getByRole("textbox", { name: "Search plans", exact: true });
  await searchPlans.fill("fieldwork");
  assert.equal(await page.locator(".plan-item").count(), 2);
  assert.deepEqual(await page.locator(".plan-item strong").allTextContents(), ["Fieldwork", "Fieldwork"]);
  await searchPlans.press("Escape");
  assert.equal(await page.locator(".plan-item").count(), 13);
  const beforePlan = JSON.stringify((await api("/api/plans")).plans[0]);
  await page.getByRole("button", { name: "Analyze", exact: true }).click(); await waitForRequest();
  assert.equal(await input.isDisabled(), true);
  await openPlanTab(page, "Match");
  assert.equal(await page.getByRole("button", { name: "Copy keyword 1", exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "Cancel", exact: true }).isEnabled(), true);
  await openPlanTab(page, "Job & resume");
  assert.equal(await nav.getByRole("button", { name: "Settings", exact: true }).isDisabled(), false);
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Analysis in progress", exact: true }).waitFor();
  assert.equal(await input.isDisabled(), true);
  assert.equal(await app.evaluate(() => globalThis.__emberQA.aborted), 0);
  await capture("plan-analysis-running");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("status", { name: "Analyzing role" }).waitFor({ state: "hidden" });
  await openPlanTab(page, "Job & resume");
  await page.getByRole("button", { name: "Analyze", exact: true }).waitFor();
  assert.equal(await input.isDisabled(), false);
  assert.equal(await page.getByText("Analysis cancelled.", { exact: true }).count(), 0);
  assert.equal(JSON.stringify((await api("/api/plans")).plans[0]), beforePlan);
  assert.equal(await app.evaluate(() => globalThis.__emberQA.aborted), 1); checks.push("Plan cancellation aborts Ollama and leaves the full saved record unchanged");
  await openPlanTab(page, "Match");
  await page.locator(".analysis-section").evaluate((e) => {
    const scroll = e.closest(".plan-document-scroll");
    scroll.scrollTop += e.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
  });
  await capture("plan-light-results");
  assert.equal(await page.locator(".analysis-grid").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length), 1);
  assert.equal(await page.locator(".analysis-grid .recommendations").count(), 1);
  async function assertPlanExplanationWidth(label) {
    await openPlanTab(page, "Resume edits");
    assert.equal(await page.getByText("Analysis details", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Create tailored resume", exact: true }).count(), 1);
    assert.equal(await page.locator(".tailored-resume-section").evaluate(element => element.scrollWidth > element.clientWidth), false);
    const measurements = await page.locator(".overview-rationale p").evaluateAll((paragraphs) => paragraphs.map((paragraph) => ({
      width: paragraph.getBoundingClientRect().width,
      available: paragraph.parentElement.getBoundingClientRect().width,
      overflow: paragraph.scrollWidth > paragraph.clientWidth,
    })));
    assert.equal(measurements.length, 1);
    assert.ok(measurements.every(({ width, available, overflow }) => Math.abs(width - available) <= 1 && !overflow), `${label}: ${JSON.stringify(measurements)}`);
    await page.locator(".plan-document-scroll").evaluate((element) => element.scrollTo(0, element.scrollHeight));
  }
  await assertPlanExplanationWidth("Wide Plan footer"); await capture("plan-footer-light");
  await theme("dark"); await capture("plan-footer-dark"); await theme("light");
  await openPlanTab(page, "Match");
  await page.locator(".analysis-section").evaluate((element) => {
    const scroll = element.closest(".plan-document-scroll");
    scroll.scrollTop += element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
  });
  await theme("dark"); await capture("plan-dark-results"); await theme("light");
  assert.equal(await page.getByRole("button", { name: "Copy ATS keywords", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Copy resume themes", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Copy keyword 1", exact: true }).click();
  assert.equal(await page.evaluate(() => window.__emberCopied), keywords[0]);
  await page.getByRole("button", { name: "Themes", exact: true }).click();
  assert.equal(await page.locator(".recommendations-keywords").count(), 0);
  assert.equal(await page.locator(".recommendations-themes .recommendation-row").count(), themes.length);
  await page.getByRole("button", { name: "Copy theme 1", exact: true }).click();
  assert.equal(await page.evaluate(() => window.__emberCopied), themes[0]); checks.push("Individual keyword/theme copy uses only the current item (clipboard mocked)");
  await theme("dark");
  await page.locator(".plan-document-scroll").evaluate((e) => e.scrollTo(0, 0)); await capture("plan-dark-top"); await theme("light");
  await nav.getByRole("button", { name: "Applications", exact: true }).click();
  await page.locator(".application-row").first().waitFor();
  await capture("applications-light");
  await assertRowMetrics("Wide inspector open");
  const row = page.locator(".application-row").first();
  const selector = row.locator(".application-row-select");
  const pane = page.getByRole("complementary", { name: "Selected role details", exact: true });
  const why = pane.locator(".inspector-why");
  assert.equal(await why.evaluate((element) => element.open), false);
  await why.locator("summary").click(); assert.equal(await why.evaluate((element) => element.open), true);
  await why.locator("summary").press("Enter"); assert.equal(await why.evaluate((element) => element.open), false);
  const openWidth = await page.locator(".application-list").evaluate((element) => element.clientWidth);
  await pane.getByRole("button", { name: "Close details", exact: true }).click();
  assert.equal(await pane.count(), 0);
  assert.equal(await selector.getAttribute("aria-expanded"), "false");
  assert.equal(await selector.evaluate((element) => element === document.activeElement), true);
  assert.ok(await page.locator(".application-list").evaluate((element) => element.clientWidth) > openWidth + 300);
  await assertRowMetrics("Inspector closed");
  await capture("applications-pane-closed");
  const blankPositions = [
    () => ({ x: 8, y: 8 }),
    (box) => ({ x: box.width / 2, y: box.height - 8 }),
    (box) => ({ x: box.width - 8, y: box.height / 2 }),
  ];
  for (const position of blankPositions) {
    await row.click({ position: position(await row.boundingBox()) });
    await pane.waitFor();
    assert.equal(await selector.getAttribute("aria-expanded"), "true");
    await pane.getByRole("button", { name: "Close details", exact: true }).click();
  }
  await selector.press("Enter"); await pane.waitFor();
  assert.equal(await why.evaluate((element) => element.open), false);
  await capture("applications-pane-reopened");
  await why.locator("summary").click();
  const second = page.locator(".application-row").nth(1), secondBox = await second.boundingBox();
  await second.click({ position: { x: secondBox.width / 2, y: secondBox.height - 8 } });
  assert.equal(await pane.getByRole("heading", { level: 3 }).innerText(), await second.locator(".role-heading strong").innerText());
  assert.equal(await why.evaluate((element) => element.open), false);
  checks.push("Score explanation starts collapsed, toggles with mouse/Enter, and resets for another job or reopened pane");
  await pane.getByRole("button", { name: "Close details", exact: true }).click();
  await second.getByRole("button", { name: /^Notes for/ }).click();
  await page.getByRole("dialog", { name: "Notes", exact: true }).waitFor();
  assert.equal(await pane.count(), 0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await selector.click(); await pane.waitFor();
  checks.push("Blank row regions select roles; close releases width/restores focus; same/other roles reopen; Notes stays independent");
  await second.getByRole("button", { name: /^Show all \d+ locations$/ }).click();
  await assertRowMetrics("Expanded locations"); await capture("applications-locations-expanded");
  await second.getByRole("button", { name: "Hide extra locations", exact: true }).click();
  checks.push("Two-line job details; date, match, status and actions vertically centered with evenly distributed gaps");
  const appBefore = (await api("/api/applications")).applications[0];
  const refresh = row.getByRole("button", { name: /^Refresh match/ });
  const statusPicker = row.getByRole("button", { name: /^Status for / });
  await refresh.click(); await waitForRequest();
  assert.equal(await statusPicker.isDisabled(), true);
  assert.equal(await row.getByRole("button", { name: /^Edit / }).isDisabled(), true);
  await assertRowMetrics("Match analysis running");
  await capture("application-analysis-running");
  await row.getByRole("button", { name: /^Cancel match analysis/ }).click();
  await refresh.waitFor();
  assert.equal(await statusPicker.isDisabled(), false);
  assert.equal(await page.getByText("Analysis cancelled.", { exact: true }).count(), 0);
  assert.equal(JSON.stringify((await api("/api/applications")).applications.find((a) => a.id === appBefore.id)), JSON.stringify(appBefore));
  checks.push("Application cancellation protects row controls and keeps prior analysis");
  await statusPicker.focus(); await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
  const focus = await statusPicker.evaluate((e) => ({ width: getComputedStyle(e).outlineWidth, style: getComputedStyle(e).outlineStyle }));
  assert.deepEqual(focus, { width: "2px", style: "solid" });
  await capture("applications-status-focus");
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await nav.getByRole("button", { name: "Applications", exact: true }).click();
  await row.waitFor(); await theme("dark"); await capture("applications-dark"); await theme("light");
  for (const width of [1260, 1000, 851, 850, 790]) {
    await bounds(width, 760); await assertRowMetrics(`Window ${width}`); await capture(`applications-${width}`);
    await nav.getByRole("button", { name: "Plan", exact: true }).click();
    await page.getByRole("tab", { name: "Match", selected: true, exact: true }).waitFor();
    await capture(`plan-${width}`);
    if (width === 790) {
      await page.locator(".analysis-section").evaluate((element) => {
        const scroll = element.closest(".plan-document-scroll");
        scroll.scrollTop += element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
      });
      await capture("plan-790-results");
      await assertPlanExplanationWidth("Narrow Plan footer"); await capture("plan-footer-790");
    }
    await nav.getByRole("button", { name: "Applications", exact: true }).click();
  }
  checks.push("Plan rationale and tailored resume controls fit wide and narrow document layouts");
  await page.getByRole("button", { name: "Collapse navigation" }).click(); await capture("applications-790-collapsed");
  await page.getByRole("button", { name: "Expand navigation" }).click();
  await selector.click();
  const inlineDetails = row.locator(".application-inline-details");
  await inlineDetails.locator(".inspector-heading").waitFor({ state: "visible" });
  assert.equal(await inlineDetails.locator(".inspector-why").evaluate((element) => element.open), false);
  assert.equal(await inlineDetails.getByRole("heading", { level: 3 }).innerText(), await row.locator(".role-heading strong").innerText());
  assert.equal(await inlineDetails.locator(".inspector-heading p").innerText(), await row.locator(".role-company").innerText());
  assert.equal(await inlineDetails.locator(".inspector-heading h3").evaluate((element) => element.scrollWidth <= element.clientWidth && getComputedStyle(element).whiteSpace !== "nowrap"), true);
  await capture("applications-790-expanded-details");
  await inlineDetails.getByRole("button", { name: "Close details", exact: true }).click();
  assert.equal(await inlineDetails.count(), 0);
  assert.equal(await selector.getAttribute("aria-expanded"), "false");
  assert.equal(await selector.evaluate((element) => element === document.activeElement), true);
  await selector.press("Enter"); await inlineDetails.waitFor({ state: "visible" });
  checks.push("Compact details show the full role and company; Close restores focus and Enter reopens");
  await bounds(1550);
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsSection(page, "Analysis");
  await capture("settings-ollama-light");
  await openSettingsSection(page, "Preferences");
  await page.getByRole("radiogroup", { name: "Appearance" }).waitFor(); await capture("settings-appearance-light");
  const accents = page.getByRole("radiogroup", { name: "Theme", exact: true });
  assert.equal(await accents.getByRole("radio", { name: "Ember" }).isChecked(), true);
  await accents.getByRole("radio", { name: "Pine" }).check();
  await page.waitForFunction(() => document.documentElement.dataset.accent === "pine");
  await page.waitForFunction(async () => (await window.desktop.state()).accentColor === "pine");
  assert.equal(JSON.parse(await readFile(path.join(profile, "settings.json"), "utf8")).accentColor, "pine");
  await assert.rejects(page.evaluate(() => window.desktop.setAccentColor("unknown")), /Choose a theme/);
  assert.equal(await page.evaluate(async () => (await window.desktop.state()).accentColor), "pine");
  await accents.getByRole("radio", { name: "Ember" }).check();
  await page.waitForFunction(() => document.documentElement.dataset.accent === "ember");
  checks.push("Existing profiles start in Ember, selecting an accent persists it, and an invalid selection preserves it");
  await theme("dark");
  await openSettingsSection(page, "Analysis"); await capture("settings-ollama-dark");
  await openSettingsSection(page, "Preferences"); await theme("light");
  await openSettingsSection(page, "Analysis");
  await page.getByRole("combobox", { name: "Analyze with", exact: true }).selectOption("openai");
  await capture("settings-openai-setup");
  await page.getByRole("textbox", { name: "API key", exact: true }).fill("sk-zebby-fixture");
  await page.getByRole("textbox", { name: "API key", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Change key", exact: true }).waitFor();
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await openPlanTab(page, "Job & resume");
  const beforeOpenai = JSON.stringify((await api("/api/plans")).plans[0]);
  await page.getByRole("button", { name: "Analyze", exact: true }).click(); await waitForRequest();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Analyze", exact: true }).waitFor();
  assert.equal(await input.isDisabled(), false);
  assert.equal(await page.getByText("Analysis cancelled.", { exact: true }).count(), 0);
  assert.equal(JSON.stringify((await api("/api/plans")).plans[0]), beforeOpenai); checks.push("Plan cancellation also aborts OpenAI");
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      const response = await original(url, options);
      if (/\/api\/plans\/[^/]+\/analyze$/.test(String(url))) {
        window.__heldAnalysisSignal = options.signal;
        window.__heldAnalysisId = new Headers(options.headers).get("X-Zebby-Analysis-ID");
        window.__analysisResponseHeld = true;
        await new Promise((resolve) => { window.__deliverAnalysis = resolve; });
      }
      return response;
    };
  });
  await page.getByRole("button", { name: "Analyze", exact: true }).click(); await waitForRequest(); await finish();
  await page.waitForFunction(() => window.__analysisResponseHeld === true);
  assert.equal((await api("/api/plans")).plans[0].matchStrength, 85);
  await page.waitForFunction(() => document.querySelector(".plan-analysis-progress")?.dataset.stage === "saving");
  assert.equal(await page.getByRole("button", { name: "Cancel", exact: true }).isDisabled(), true);
  assert.equal(await page.evaluate(() => window.desktop.cancelAnalysis(window.__heldAnalysisId)), false);
  assert.equal(await page.evaluate(() => window.__heldAnalysisSignal.aborted), false);
  assert.equal(await page.getByRole("status", { name: "Analyzing role" }).count(), 1);
  assert.equal(await page.getByText("Analysis cancelled.", { exact: true }).count(), 0);
  await page.evaluate(() => window.__deliverAnalysis());
  checks.push("Cancel after persistence keeps response delivery and UI consistent");
  await page.getByRole("status").filter({ hasText: /^Saved$/ }).waitFor();
  assert.equal((await api("/api/plans")).plans[0].matchStrength, 85); checks.push("Successful analysis still saves all structured results");
  const planToApply = (await api("/api/plans")).plans[0];
  const appliedBefore = (await api("/api/applications")).applications.length;
  const moveAnalysisRequests = [], recordMoveRequest = request => {
    if (/\/analyze$/.test(new URL(request.url()).pathname)) moveAnalysisRequests.push(request.url());
  };
  page.on("request", recordMoveRequest);
  await page.getByRole("button", { name: "Move to Applied", exact: true }).click();
  await page.getByText("Moved to Applied.", { exact: true }).waitFor();
  const movedApplication = (await api("/api/applications")).applications.find(item => item.listingUrl === planToApply.listingUrl);
  assert.equal(movedApplication.matchStrength, 85);
  assert.equal(movedApplication.matchNotes, planToApply.matchNotes);
  assert.equal(movedApplication.resumeId, planToApply.resumeId);
  assert.equal(movedApplication.status, "Applied");
  await page.locator(".application-row.selected").getByText(planToApply.title, { exact: true }).waitFor();
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Move to Applied", exact: true }).click();
  await page.getByText("This job is already in Applications.", { exact: true }).waitFor();
  assert.equal((await api("/api/applications")).applications.length, appliedBefore + 1);
  assert.deepEqual(moveAnalysisRequests, []);
  assert.deepEqual((await api("/api/plans")).plans.find(item => item.id === planToApply.id), planToApply);
  page.off("request", recordMoveRequest);
  checks.push("Move to Applied reuses the saved score, preserves the Plan and resume, and prevents duplicate applications without analysis");
  // Restore the original synthetic fixture before the existing filter/count checks.
  await page.evaluate(async (id) => {
    const response = await fetch(`/api/applications/${id}`, { method: "DELETE" });
    if (!response.ok) throw new Error("Could not remove the synthetic transferred application.");
  }, movedApplication.id);
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsSection(page, "Analysis");
  await page.getByRole("combobox", { name: "Analyze with", exact: true }).selectOption("builtin");
  await capture("settings-local-setup");
  await bounds(790, 760); await capture("settings-790");
  await bounds(1550);
  for (const zoom of [1.25, 1.5, 2]) {
    await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(value), zoom);
    await capture(`settings-zoom-${zoom}`);
    await nav.getByRole("button", { name: "Applications", exact: true }).click(); await capture(`applications-zoom-${zoom}`);
    if (zoom === 2) {
      const list = page.locator(".application-list");
      assert.ok(await list.evaluate((e) => e.clientHeight >= 200));
      const role = page.locator(".application-row-select").first();
      await role.scrollIntoViewIfNeeded(); await role.focus();
      // Focus can start a native scroll after the layout changes at high zoom.
      // Wait for that scroll to settle before checking the same visible bounds.
      await page.waitForFunction(() => {
        const element = document.querySelector(".application-row-select");
        const b = element?.getBoundingClientRect();
        const titlebar = document.querySelector(".desktop-titlebar")?.getBoundingClientRect();
        return b && titlebar && b.top >= titlebar.bottom - 1 && b.bottom <= innerHeight + 1;
      });
      await page.keyboard.press("Enter");
      await page.locator(".application-inline-details").first().waitFor();
      await assertRowMetrics("200 percent scaling with inline details");
      await page.evaluate(() => {
        const root = document.querySelector(".desktop-workspace"), layout = document.querySelector(".applications-layout");
        root.scrollTop += layout.getBoundingClientRect().top - root.getBoundingClientRect().top - 16;
        document.querySelector(".application-list").scrollTop = 0;
      });
      await capture("applications-zoom-2-scrolled");
      checks.push("High-scaling role list stays scrollable and keyboard reachable");
    }
    await nav.getByRole("button", { name: "Plan", exact: true }).click(); await capture(`plan-zoom-${zoom}`);
    if (zoom === 2) {
      await page.locator(".recommendations-keywords").evaluate((element) => {
        const scroll = element.closest(".plan-document-scroll");
        scroll.scrollTop += element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
      });
      assert.equal(await page.getByRole("button", { name: "Copy keyword 1", exact: true }).evaluate((element) => {
        const box = element.getBoundingClientRect(), scroll = element.closest(".plan-document-scroll").getBoundingClientRect();
        return box.top >= scroll.top && box.bottom <= scroll.bottom;
      }), true);
      await capture("plan-zoom-2-results");
    }
    await nav.getByRole("button", { name: "Settings", exact: true }).click();
    await openSettingsSection(page, "Analysis");
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  // Hold Chromium's snapshot callback to exercise an immediate keyboard action
  // while navigation still displays Settings. It must target Applications.
  await page.evaluate(() => {
    const original = document.startViewTransition.bind(document);
    let release;
    const waiting = new Promise((resolve) => { release = resolve; });
    document.startViewTransition = (update) => original(async () => { await waiting; await update(); });
    window.__emberReleaseTab = () => { document.startViewTransition = original; release(); };
  });
  await nav.getByRole("button", { name: "Applications", exact: true }).click();
  await page.keyboard.press("Control+n"); await page.locator(".editor").waitFor();
  await page.evaluate(() => window.__emberReleaseTab());
  assert.match(await page.locator('.desktop-sidebar button[aria-current="page"]').innerText(), /Applications/);
  checks.push("Immediate New shortcut during navigation opens the destination form, never the previous page's action");
  await page.locator("dialog.focus-application:modal .editor").waitFor();
  assert.equal(await page.locator(".application-overview").count(), 1);
  assert.equal(await page.locator(".application-description").isVisible(), true);
  assert.equal(await page.locator(".focus-application .editor input").first().getAttribute("aria-label"), "Job listing link");
  assert.equal(await page.getByRole("button", { name: /Save & add another/ }).count(), 0);
  await page.locator("#listing-url").focus();
  assert.equal(await page.locator("#listing-url").evaluate(input => getComputedStyle(input).outlineStyle), "none");
  await capture("new-application-full-form");
  assert.equal(await page.getByRole("button", { name: "Save application", exact: true }).evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight), true);
  for (const label of ["Job listing link", "Company", "Job title", "Team", "Date applied", "Match strength", "Job description"]) {
    assert.ok(await page.getByLabel(label, { exact: label !== "Job description" }).count(), `${label} stays in the full form`);
  }
  await page.getByLabel("Date applied", { exact: true }).fill("");
  await page.keyboard.press("Control+s"); await page.getByRole("status").filter({ hasText: /^Saved$/ }).waitFor();
  assert.equal((await api("/api/applications")).applications.length, appliedBefore + 1); checks.push("New and Save shortcuts, and saving a blank optional application");
  const blank = page.locator(".application-row").filter({ has: page.getByRole("button", { name: "View details for untitled role at unknown company", exact: true }) });
  assert.equal(await blank.locator(".application-applied-date").getAttribute("datetime"), null);
  assert.match(await blank.locator(".application-applied-date").innerText(), /Not set/);
  assert.match(await blank.locator(".application-row-metrics .match-control").innerText(), /Not analyzed/);
  await page.keyboard.press("Control+f"); assert.equal(await page.evaluate(() => document.activeElement.dataset.command), "search");
  await page.getByRole("textbox", { name: "Search applications", exact: true }).fill("Northstar");
  assert.match(await page.locator(".section-toolbar p").innerText(), /12 of 37/); checks.push("Search and filtered counts");
  async function locationKeyboard(label) {
    const editor = page.locator(".location-editor"), add = editor.getByRole("button", { name: "Add location", exact: true });
    await add.click();
    const input = editor.getByRole("combobox", { name: "New location", exact: true });
    for (const location of ["Portland, OR", "Austin, TX"]) {
      assert.equal(await input.evaluate((element) => document.activeElement === element), true);
      await input.fill(location); await input.press("Enter");
      assert.equal(await editor.locator(".location-chip").filter({ hasText: location }).count(), 1);
      assert.equal(await add.evaluate((element) => document.activeElement === element), true);
      assert.equal(await add.evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(248, 232, 225)");
      assert.equal(await page.locator(".desktop-titlebar").evaluate((element) => element.getBoundingClientRect().top), 0, "Focus keeps titlebar anchored");
      assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop), 0, "Outer window does not scroll");
      if (location === "Austin, TX") await capture(`${label}-location-next`);
      await page.keyboard.press("Enter");
    }
    await input.press("Enter"); assert.equal(await input.isVisible(), true);
    await input.press("Escape"); assert.equal(await add.evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press("Enter");
    await editor.getByRole("button", { name: "Cancel adding location", exact: true }).click();
    assert.equal(await add.evaluate((element) => document.activeElement === element), true);
    checks.push(`${label}: Enter adds repeated locations and keeps plus selected; blank Enter and cancellation keep focus`);
  }
  await bounds(1550); await theme("light");
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await openPlanTab(page, "Job & resume");
  await locationKeyboard("plan");
  // Only the isolated fixture draft is discarded, never the user's database.
  page.once("dialog", (dialog) => dialog.accept());
  await nav.getByRole("button", { name: "Applications", exact: true }).click();
  await page.getByRole("button", { name: "Add application", exact: true }).click();
  await locationKeyboard("application");
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, "manifest.json"), JSON.stringify({ captures, checks, errors,
    inference: await app.evaluate(() => ({ aborted: globalThis.__emberQA.aborted, calls: globalThis.__emberQA.calls })),
    scope: "Hidden native Windows Electron. Synthetic data, mocked provider outputs. No real database or model downloads used." }, null, 2));
  console.log(JSON.stringify({ checks: checks.length, captures: captures.length, errors }));
} catch (error) {
  if (app) {
    const page = await app.firstWindow();
    await page.screenshot({ path: path.join(output, "failure.png") }).catch(() => {});
    await writeFile(path.join(output, "failure-layout.json"), JSON.stringify(await page.evaluate(() => ({
      viewport: { width: innerWidth, height: innerHeight },
      shellAncestors: ["html", "body", "#root", ".desktop-shell"].map((selector) => {
        const element = document.querySelector(selector), style = getComputedStyle(element);
        return { selector, scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
          overflow: style.overflow, position: style.position, scrollBehavior: style.scrollBehavior, rect: element.getBoundingClientRect().toJSON() };
      }),
      regions: [".desktop-titlebar", ".desktop-workspace", ".application-list", ".application-row-select"].map((selector) => {
        const element = document.querySelector(selector);
        return { selector, rect: element?.getBoundingClientRect().toJSON(), scrollTop: element?.scrollTop };
      }),
    })).catch(() => ({})), null, 2));
  }
  await writeFile(path.join(output, "failure.json"), JSON.stringify({ error: String(error.stack), captures, checks, errors }, null, 2));
  throw error;
} finally { await app?.close(); }
