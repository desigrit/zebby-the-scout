import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { openPlanTab, openSettingsSection } from "./qa-navigation.mjs";
import { applications, boardResults, boardState, desktopState, entry, now, plans, resume, schedule, tailoredResume } from "./product-workspace.mjs";

// Run on a hosted Windows runner after desktop:build and Playwright's Chromium install.
assert.equal(process.env.GITHUB_ACTIONS, "true", "Capture on a GitHub Actions runner.");
const renderer = path.resolve("desktop-dist/renderer");
const output = path.resolve("qa-output/product-stills");
const docs = path.join(output, "screenshots"), store = path.join(output, "store");
for (const dir of [docs, store]) await mkdir(dir, { recursive: true });
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const viewport = { width: 1680, height: 1050 }, deviceScaleFactor = 2;
const manifest = { version, sourceRevision: process.env.GITHUB_SHA, viewport, deviceScaleFactor };
const captioned = [
  ["applications", "Track daily applications and hiring stages. Open a role to see the resume you sent, your match score and interview notes."],
  ["plan", "See how your resume fits a job and which keywords matter most for the role."],
  ["plan-edits", "Compare your summary with a suggested edit and open a tailored resume in Word or PDF."],
  ["application-flow-dark", "Follow your applications from the first reply through interviews and offers."],
  ["board-listings", "Check company career pages and compare new openings with the listings you’ve already reviewed."],
  ["settings-boards", "Choose when Zebby checks your boards and where to receive new openings by email."],
  ["settings-chatgpt", "Connect your ChatGPT plan, select a model and review your analysis usage."],
  ["settings-models", "Choose a downloaded model for local analysis and see how much space your models use."],
  ["credit-activity", "Review your analysis history and manage the computers connected to your credits."],
  ["credits", "Choose a Zebby credit pack for online analysis without a personal API key."],
];
const scenes = [
  { name: "startup", startup: true },
  { name: "plan" }, { name: "plan-themes" }, { name: "plan-input" }, { name: "plan-edits" }, { name: "move-to-applied" },
  { name: "applications" }, { name: "application-flow" }, { name: "new-application" },
  { name: "boards" }, { name: "board-listings" },
  { name: "settings-data", section: "Your data" },
  { name: "settings-chatgpt", section: "Analysis" },
  { name: "settings", section: "Analysis", provider: "openai" },
  { name: "settings-server", section: "Analysis", provider: "ollama" },
  { name: "settings-models", section: "Analysis", provider: "builtin" },
  { name: "settings-boards", section: "Boards" },
  { name: "credits", section: "Credits", provider: "credits" },
  { name: "credit-activity", section: "Credits", provider: "credits", funded: true },
];

async function prepare(page, scene) {
  const state = desktopState(version, scene);
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(({ state, boardState, boardResults, schedule }) => {
    const subscribe = () => () => {};
    const snapshot = async () => structuredClone(state);
    window.desktop = {
      state: snapshot, confirmUpdateLoaded: async () => true,
      onDatabaseChanged: subscribe, onNavigate: subscribe, onLocalModelsChanged: subscribe, onUpdatesChanged: subscribe,
      onCreditsChanged: subscribe, onChatGPTChanged: subscribe, onAnalysisProgress: subscribe, onBoardsChanged: subscribe,
      onBoardSchedule: subscribe, boardSchedule: async () => schedule, boardsState: async () => boardState,
      boardListings: async (id, checkId, filter, offset) => {
        if (id !== boardState.boards[0].id) throw new Error("Unexpected board");
        const listings = boardResults.filter(item => item.unread === (filter === "new"));
        return { checkId, total: listings.length, offset, listings };
      },
      refreshCredits: snapshot, refreshCreditAccess: snapshot, warmCreditsService: async () => {},
      listOllamaModels: async () => [state.ollamaModel],
      ollamaThinkingCapability: async () => ({
        known: true, defaultValue: "on", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }],
      }),
    };
  }, { state, boardState, boardResults, schedule });
  const records = [...applications];
  const selected = { ...plans[0], ...(scene.name === "plan-edits" && { tailoredResume }) };
  const errors = [];
  page.on("pageerror", error => { console.error(error.stack); errors.push(error.stack); });
  await page.route("**/*", async route => {
    const request = route.request(), { origin, pathname } = new URL(request.url());
    if (origin !== "http://localhost") {
      errors.push("Unexpected origin " + origin);
      return route.abort();
    }
    if (!pathname.startsWith("/api/")) {
      const file = path.resolve(renderer, "." + (pathname === "/" ? "/index.html" : pathname));
      if (!file.startsWith(renderer + path.sep)) return route.abort();
      return route.fulfill({ path: file });
    }
    let json;
    if (pathname === "/api/plans") json = { plans: [selected, ...plans.slice(1)], lastCurrentOverview: selected.currentOverview };
    else if (pathname === "/api/resumes") json = { resumes: [resume] };
    else if (pathname === "/api/application-chart") json = { rows: records };
    else if (pathname === "/api/applications") json = { applications: records };
    else if (pathname === "/api/locations/recent") json = { locations: ["Seattle, WA", "New York, NY"] };
    else if (pathname === "/api/job-posting") json = { details: entry, text: entry.description };
    else if (pathname === "/api/plans/" + selected.id + "/apply" && request.method() === "POST") {
      const application = { ...selected, id: "applied", jobDescription: selected.description,
        notes: "", status: "Applied", resumeName: resume.filename, appliedDate: now.slice(0, 10), updatedAt: now };
      records.unshift(application);
      json = { application, created: true };
    } else {
      errors.push("Unexpected request " + pathname);
      return route.abort();
    }
    return route.fulfill({ json });
  });
  await page.goto("http://localhost/");
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const visit = name => nav.getByRole("button", { name, exact: true }).click();
  const button = name => page.getByRole("button", { name, exact: true });
  if (scene.startup) {
    await button("Create database").waitFor();
  } else if (scene.section) {
    await visit("Settings");
    await openSettingsSection(page, scene.section);
    if (scene.name === "settings-data") await page.getByText(boardState.filename, { exact: true }).waitFor();
    if (scene.name === "settings-chatgpt") {
      await page.locator(".chatgpt-usage-toggle").click();
      await page.locator(".chatgpt-job-total").nth(1).waitFor();
    }
    if (scene.name === "settings-server") {
      await button("Test connection").click();
      await page.getByText("Connected", { exact: true }).waitFor();
    }
    if (scene.name === "settings-models") await page.locator(".local-model-library > summary").click();
    if (scene.name === "settings-boards") {
      await page.getByText(/Next check/).waitFor();
      await page.locator(".board-reader-settings summary").click();
    }
    if (scene.name === "credits") await page.getByRole("radio", { name: /\$20\b/ }).check();
    if (scene.name === "credit-activity") {
      await button("Manage credits").click();
      await page.locator(".credit-activity-day").nth(83).waitFor();
    }
  } else if (scene.name === "boards" || scene.name === "board-listings") {
    await visit("Boards");
    await page.locator(".board-row").nth(boardState.boards.length - 1).waitFor();
    if (scene.name === "board-listings") {
      await button("3 new listings").click();
      await page.locator(".board-listing-link").nth(boardResults.length - 1).waitFor();
    }
  } else if (["applications", "application-flow", "new-application"].includes(scene.name)) {
    await visit("Applications");
    await page.locator(".activity-day.has-applications").first().waitFor();
    if (scene.name === "applications") {
      await page.locator(".application-row-select").nth(1).click();
      await page.locator(".inspector-notes").waitFor();
    } else if (scene.name === "application-flow") {
      await button("Close details").click();
      await button("Switch to application flow").click();
      await page.getByRole("img", { name: "Applied, " + applications.length, exact: true }).waitFor();
    } else {
      await button("Add application").click();
      await page.getByLabel("Job listing link", { exact: true }).fill(entry.listingUrl);
      await button("Fill from link").click();
      await page.getByText("Details added", { exact: true }).waitFor({ state: "attached" });
      await page.locator(".focus-application .resume-field select").selectOption(resume.id);
      await page.getByLabel("Match strength", { exact: true }).fill("87");
      await button("Show notes").click();
      await page.locator("#entry-notes-input").fill("Ask about the team’s research on how families choose what to watch together.");
      assert.equal(await page.locator("#entry-description").inputValue(), entry.description);
    }
  } else {
    await page.locator(".recommendations-keywords input").first().waitFor();
    if (scene.name === "plan-input") await openPlanTab(page, "Job & resume");
    if (scene.name === "plan-themes") await button("Themes").click();
    if (scene.name === "plan-edits") {
      await openPlanTab(page, "Resume edits");
      await page.locator(".tailored-resume-file").nth(1).waitFor();
    }
    if (scene.name === "move-to-applied") {
      await button("Move to Applied").click();
      await page.getByText("Moved to Applied.", { exact: true }).waitFor();
      await page.locator(".application-row.selected").getByText(selected.title, { exact: true }).waitFor();
      await page.locator(".inspector-why summary").click();
    }
  }
  await page.mouse.move(1, 1);
  const issues = await page.evaluate(async () => {
    document.activeElement?.blur();
    window.getSelection()?.removeAllRanges();
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
      .map(a => a.finished.catch(() => {})));
    await Promise.all([...document.images].filter(image => image.getBoundingClientRect().top < innerHeight)
      .map(image => image.decode()));
    const alerts = [...document.querySelectorAll('[role="alert"],.duplicate-warning,.company-initial')]
      .filter(element => element.checkVisibility() && element.getBoundingClientRect().top < innerHeight);
    const overflow = [...document.querySelectorAll(".desktop-workspace,.application-row,.board-row,.settings-layout,.plan-list,.plan-document-scroll")]
      .filter(el => el.scrollWidth > el.clientWidth + 1);
    return [...alerts.map(el => el.innerText), ...overflow.map(el => el.className + " overflows")];
  });
  assert.deepEqual([...errors, ...issues], []);
  assert.equal(await page.locator("html").getAttribute("data-theme"), scene.appearance);
}

const screenshots = [];
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const appearance of ["light", "dark"]) {
    for (const scene of scenes) {
      const name = scene.name + (appearance === "dark" ? "-dark" : "");
      const page = await browser.newPage({ viewport, deviceScaleFactor, reducedMotion: "reduce",
        timezoneId: "America/Los_Angeles", locale: "en-US", colorScheme: appearance });
      page.setDefaultTimeout(8000);
      try {
        console.log("Capturing", name);
        await prepare(page, { ...scene, appearance });
        const buffer = await page.screenshot({ animations: "disabled", caret: "hide" });
        const { data, info: { width, height } } = await sharp(buffer).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
        assert.deepEqual([width, height], [viewport.width * deviceScaleFactor, viewport.height * deviceScaleFactor]);
        const file = name + ".png";
        await writeFile(path.join(docs, file), data);
        const sha256 = createHash("sha256").update(data).digest("hex");
        screenshots.push({ file, width, height, bytes: data.length, sha256 });
      } catch (error) {
        failures.push(name);
        console.error(name, error, (await page.locator("body").innerText()).slice(0, 1200));
        await page.screenshot({ path: path.join(output, "debug-" + name + ".png") });
      } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
assert.deepEqual(failures, []);
await writeFile(path.join(docs, "capture-manifest.json"), JSON.stringify({ ...manifest, screenshots }, null, 2) + "\n");
const listing = [];
for (const [index, [name, caption]] of captioned.entries()) {
  const source = screenshots.find(item => item.file === name + ".png");
  const file = String(index + 1).padStart(2, "0") + "-" + source.file;
  await writeFile(path.join(store, file), await readFile(path.join(docs, source.file)));
  listing.push({ ...source, file, caption });
}
await writeFile(path.join(store, "capture-manifest.json"), JSON.stringify({ ...manifest, screenshots: listing }, null, 2) + "\n");
await writeFile(path.join(store, "captions-en-US.txt"), listing.map(({ file, caption }) => file + "\n" + caption + "\n").join("\n"));
