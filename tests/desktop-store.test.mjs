import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFile, copyFile, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { escapeText } from "entities";

test("interview types and rejection stages survive older clients and clear on a status change", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "zebby-rejection-stages-"));
  const file = path.join(root, "jobs.sqlite");
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    const activity = [];
    store = new DesktopStore(path.join(root, "profile"), undefined, active => activity.push(active));
    await store.create(file);
    const rejected = { company: "Example", status: "Rejected", matchStrength: 82 };
    const legacy = await store.saveApplication(rejected);
    const [preview] = store.applicationChart();
    assert.deepEqual(Object.keys(preview).sort(), ["appliedDate", "declinedFrom", "interviewType", "matchStrength", "rejectionStage", "status"]);
    assert.equal(preview.status, "Rejected");
    assert.equal(preview.matchStrength, 82);
    assert.deepEqual(activity, [true, false], "reads do not start a write indicator");
    assert.equal(legacy.rejectionStage, null);
    const scheduled = { company: "Example", status: "Interview scheduled" };
    const interview = await store.saveApplication(scheduled);
    assert.equal(interview.interviewType, null);
    for (const interviewType of ["Recruiter screen", "Pre-loop", "Assignment", "Full loop"]) {
      const updated = await store.saveApplication({ ...scheduled, interviewType }, interview.id);
      assert.equal(updated.interviewType, interviewType);
      assert.equal(updated.status, "Interview scheduled");
    }
    assert.equal((await store.saveApplication(scheduled, interview.id)).interviewType, "Full loop");
    const custom = { ...scheduled, interviewType: "Custom", customInterviewType: "  Portfolio review  " };
    const row = await store.saveApplication(custom);
    assert.equal(row.customInterviewType, "Portfolio review");
    assert.equal(store.listApplications().find(item => item.id === interview.id).customInterviewType, null);
    for (const label of [" ", "x".repeat(61), "A\nB"]) {
      await assert.rejects(store.saveApplication({ ...custom, customInterviewType: label }, row.id), /custom interview type/i);
    }
    await store.saveApplication({ ...custom, customInterviewType: "Panel" }, row.id);
    const decline = { company: "Example", status: "Declined" };
    assert.equal((await store.saveApplication(decline, row.id)).declinedFrom, "Custom");
    await store.open(file);
    const again = await store.saveApplication(decline, row.id);
    assert.equal(again.declinedFrom, "Custom");
    assert.equal(again.customInterviewType, "Panel");
    assert.ok(store.applicationChart().some(item => item.status === "Declined" && item.declinedFrom === "Custom"));
    assert.equal((await store.saveApplication({ ...scheduled, interviewType: "Custom" }, row.id)).declinedFrom, null);
    const cleared = await store.saveApplication({ ...scheduled, interviewType: null, customInterviewType: null }, row.id);
    assert.equal(cleared.status, "Interview scheduled");
    assert.equal(cleared.customInterviewType, null);
    assert.equal(cleared.interviewType, null);
    for (const stage of ["Applied", "Heard back", "Assignment", "Offer received"]) {
      await store.saveApplication(stage === "Assignment" ? { ...scheduled, interviewType: stage } : { company: "Example", status: stage }, row.id);
      assert.equal((await store.saveApplication(decline, row.id)).declinedFrom, stage);
    }
    await store.deleteApplication(row.id);
    await assert.rejects(store.saveApplication({ ...scheduled, interviewType: "Unknown" }, interview.id), /interview type/);
    assert.equal(activity.at(-1), false, "rollback releases the write indicator");
    const stages = ["After application", "After recruiter screen", "After pre-loop", "After full loop"];
    const saved = await store.saveApplication({ ...rejected, rejectionStage: stages[0] });
    for (const stage of stages) {
      const updated = await store.saveApplication({ ...saved, rejectionStage: stage }, saved.id);
      assert.equal(updated.status, "Rejected");
      assert.equal(updated.rejectionStage, stage);
      assert.equal(updated.matchStrength, 82);
    }
    assert.equal((await store.saveApplication(rejected, saved.id)).rejectionStage, "After full loop");
    await assert.rejects(store.saveApplication({ ...saved, rejectionStage: "Unknown stage" }, saved.id), /rejection stage/);
    await store.open(file);
    assert.equal(store.listApplications().filter((app) => app.status === "Rejected").length, 2);
    assert.equal(store.listApplications().find((app) => app.id === legacy.id).rejectionStage, null);
    assert.equal(store.listApplications().find((app) => app.id === saved.id).rejectionStage, stages[3]);
    assert.equal(store.listApplications().find((app) => app.id === interview.id).interviewType, "Full loop");
    assert.equal((await store.saveApplication({ ...scheduled, interviewType: null }, interview.id)).interviewType, null);
    await store.saveApplication({ ...scheduled, interviewType: "Pre-loop" }, interview.id);
    assert.equal((await store.saveApplication({ ...saved, rejectionStage: null }, saved.id)).rejectionStage, null);
    await store.saveApplication({ ...saved, rejectionStage: stages[1] }, saved.id);
    store.close();
    const olderClient = new DatabaseSync(file);
    try {
      assert.equal(olderClient.prepare("PRAGMA user_version").get().user_version, 10);
      const update = olderClient.prepare("UPDATE applications SET status = ? WHERE id = ?");
      update.run("Interview scheduled", saved.id);
      update.run("Rejected", saved.id);
      update.run("Offer received", interview.id);
      update.run("Interview scheduled", interview.id);
    } finally { olderClient.close(); }
    await store.open(file);
    assert.equal(store.listApplications().find((app) => app.id === saved.id).rejectionStage, null);
    assert.equal(store.listApplications().find((app) => app.id === interview.id).interviewType, null);
  } finally {
    store?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("recent locations combine saved plans and applications without writing or crossing databases", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "zebby-recent-locations-test-"));
  const file = path.join(root, "applications.sqlite");
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "profile"));
    await store.create(file);
    assert.deepEqual(store.listRecentLocations(), []);
    const application = await store.saveApplication({ company: "Example", locations: "Seattle, WA | Remote; Toronto, ON" });
    const plan = await store.savePlan({ listingUrl: "https://example.org/recent-locations", company: "Example", title: "Product Manager", team: "",
      locations: "London, UK; seattle, wa; Remote", description: "", keywords: [], themes: [], overview: "", currentOverview: "" });
    store.close();
    const fixture = new DatabaseSync(file);
    fixture.prepare("UPDATE applications SET updated_at = ? WHERE id = ?").run("2026-10-14T10:00:00Z", application.id);
    fixture.prepare("UPDATE plans SET updated_at = ? WHERE id = ?").run("2026-10-15T10:00:00Z", plan.id);
    fixture.close();
    const beforeRead = await readFile(file);
    await store.open(file);
    assert.deepEqual(store.listRecentLocations(), ["London, UK", "seattle, wa", "Remote", "Toronto, ON"]);
    assert.deepEqual(await readFile(file), beforeRead, "Reading Recents must not rewrite the source database");
    await store.create(path.join(root, "other.sqlite"));
    assert.deepEqual(store.listRecentLocations(), [], "Another database must not inherit location history");
    for (let index = 0; index < 3; index++) {
      await store.saveApplication({ locations: Array.from({ length: 20 }, (_, location) => `City ${index * 20 + location}`).join("; ") });
    }
    assert.equal(store.listRecentLocations().length, 40, "The suggestion list is bounded");
    await store.open(file);
    assert.deepEqual(store.listRecentLocations(), ["London, UK", "seattle, wa", "Remote", "Toronto, ON"], "Recents survive reopening");
  } finally {
    store?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("saved escaped listings display cleanly without rewriting archived data or resetting scores", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "zebby-job-encoding-test-"));
  const file = path.join(root, "applications.sqlite");
  const listing = "<h2>Responsibilities</h2><ul><li>Build SDKs &amp; REST APIs</li><li>Lead discovery</li></ul><p>Work with René in 東京.</p>";
  const encoded = escapeText(listing);
  const readable = "Responsibilities\n\n• Build SDKs & REST APIs\n• Lead discovery\n\nWork with René in 東京.";
  const personalNotes = "  Recruiter: René 👋\n    Ask about SDKs.\n\n\nJob listing\n";
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "profile"));
    await store.create(file);
    const application = await store.saveApplication({ company: "Example", listingUrl: "https://example.org/job",
      jobDescription: encoded, snapshotText: encoded, snapshotSource: "page", notes: readable });
    assert.equal(application.jobDescription, readable);
    assert.equal(application.snapshotText, readable);
    assert.equal(application.notes, readable, "Equivalent encoded and readable copies must not duplicate the listing in Notes.");
    const analyzedApplication = await store.saveMatchAnalysis(application.id, application.updatedAt, 68, "Relevant platform experience.", encoded);
    const plan = await store.savePlan({ listingUrl: "https://example.org/job", company: "Example", title: "Product Manager",
      team: "", locations: "", description: encoded, snapshotText: encoded, snapshotSource: "page",
      keywords: ["SDKs"], themes: ["Developer experience"], overview: "", currentOverview: "I build useful developer tools." });
    assert.equal(plan.description, readable);
    assert.equal(plan.snapshotText, readable);
    const analyzedPlan = await store.savePlanAnalysis(plan.id, plan.updatedAt, ["SDKs"], ["Developer experience"],
      "I build SDKs and useful developer tools.", "Emphasized SDKs for this role.", 71, [90], [85], "Developer tooling is relevant.");
    store.close();

    // Simulate a record created before this fix, using only this test's database.
    const legacy = new DatabaseSync(file);
    legacy.prepare("UPDATE applications SET job_description = ?, snapshot_text = ?, notes = ? WHERE id = ?")
      .run(encoded, encoded, personalNotes + encoded, application.id);
    legacy.prepare("UPDATE plans SET description = ?, snapshot_text = ? WHERE id = ?").run(encoded, encoded, plan.id);
    legacy.close();
    const beforeRead = await readFile(file);
    await store.open(file);
    const reopenedApplication = store.listApplications()[0];
    const reopenedPlan = store.getPlan(plan.id);
    assert.equal(reopenedApplication.jobDescription, readable);
    assert.equal(reopenedApplication.notes, personalNotes + readable);
    assert.equal(reopenedApplication.snapshotText, readable);
    assert.equal(reopenedApplication.matchStrength, 68);
    assert.equal(reopenedApplication.updatedAt, analyzedApplication.updatedAt);
    assert.equal(reopenedPlan.description, readable);
    assert.equal(reopenedPlan.snapshotText, readable);
    assert.equal(reopenedPlan.matchStrength, 71);
    assert.equal(reopenedPlan.updatedAt, analyzedPlan.updatedAt);
    assert.deepEqual(await readFile(file), beforeRead, "Displaying clean text must not migrate or rewrite the source database.");

    const edited = await store.saveApplication({ ...reopenedApplication, title: "Senior Product Manager" }, application.id);
    assert.equal(edited.matchStrength, 68, "Decoding the same description must not invalidate its existing analysis.");
    assert.equal(edited.matchNotes, analyzedApplication.matchNotes);
    assert.equal(edited.notes, personalNotes + readable);
    assert.equal(edited.snapshotCapturedAt, application.snapshotCapturedAt);
    const editedPlan = await store.savePlan({ ...reopenedPlan, overview: "Edited overview." }, plan.id);
    assert.equal(editedPlan.matchStrength, 71);
    assert.equal(editedPlan.matchNotes, analyzedPlan.matchNotes);
    assert.deepEqual(editedPlan.keywordImportance, [90]);
    store.close();
    const archive = new DatabaseSync(file, { readOnly: true });
    assert.equal(archive.prepare("SELECT snapshot_text FROM applications WHERE id = ?").get(application.id).snapshot_text, encoded);
    assert.equal(archive.prepare("SELECT snapshot_text FROM plans WHERE id = ?").get(plan.id).snapshot_text, encoded);
    assert.equal(archive.prepare("SELECT notes FROM applications WHERE id = ?").get(application.id).notes, personalNotes + encoded,
      "Editing an application must preserve separately saved notes and the original archive.");
    archive.close();

    await store.open(file);
    const savedNotes = await store.saveApplicationNotes(application.id, "Contact: René 👋\n\n" + encoded);
    assert.equal(savedNotes.notes, "Contact: René 👋\n\n" + readable);
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("moving a Plan to Applied preserves its data and analysis, prevents duplicates, and survives reopen", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "zebby-apply-plan-test-"));
  const file = path.join(root, "applications.sqlite");
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "profile"));
    await store.create(file);
    const resume = await store.addResume("My CV.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
    const plan = await store.savePlan({ listingUrl: "https://example.org/roles/pm?job=123&utm_source=email",
      company: "Example", title: "Senior Product Manager", team: "Growth", locations: "Seattle, WA; Remote",
      description: "Responsibilities\n• Lead discovery\n• Shape strategy", snapshotText: "Original posting\n• Lead discovery",
      snapshotSource: "page", currentOverview: "I lead product discovery.", resumeId: resume.id,
      keywords: ["Discovery"], themes: ["Shape strategy"], overview: "" });
    const analyzed = await store.savePlanAnalysis(plan.id, plan.updatedAt, plan.keywords, plan.themes,
      "I lead discovery and product strategy.", "Highlighted strategy.", 84, [92], [88], "Discovery is well supported; analytics is less clear.");
    const [first, retry] = await Promise.all([store.applyPlan(plan.id, analyzed.updatedAt), store.applyPlan(plan.id, analyzed.updatedAt)]);
    assert.equal(first.created, true);
    assert.equal(retry.created, false);
    assert.equal(first.application.id, retry.application.id);
    assert.equal(store.listApplications().length, 1);
    const application = first.application;
    for (const key of ["company", "title", "team", "locations", "listingUrl", "snapshotText", "snapshotCapturedAt",
      "snapshotSource", "resumeId", "matchStrength", "matchNotes", "matchAnalyzedAt"]) assert.deepEqual(application[key], analyzed[key], key);
    assert.equal(application.jobDescription, analyzed.description);
    assert.ok(application.notes.includes(analyzed.description));
    assert.equal(application.notes, analyzed.description, "The edited description is the source of truth; the original archive stays in its own stored field.");
    assert.equal(application.resumeName, resume.filename);
    assert.equal(application.status, "Applied");
    const now = new Date();
    assert.equal(application.appliedDate, new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10));
    assert.deepEqual(store.getPlan(plan.id), analyzed, "Keep keywords, themes, importance, overview and source Plan intact.");
    store.close();
    await store.open(file);
    assert.deepEqual(store.listApplications()[0], application);
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);

    const withNotes = await store.saveApplicationNotes(application.id, "Recruiter notes to keep.");
    const rejected = await store.saveApplication({ ...withNotes, status: "Rejected", appliedDate: "2026-01-12" }, application.id);
    const duplicatePlan = await store.savePlan({ ...analyzed, listingUrl: "https://example.org/roles/pm/?job=123&utm_campaign=test#details" });
    assert.deepEqual(await store.applyPlan(duplicatePlan.id, duplicatePlan.updatedAt), { application: rejected, created: false },
      "A duplicate URL must open the existing record without overwriting status, notes, date or score.");
    await assert.rejects(store.applyPlan(plan.id, "stale-version"), /changed while saving/);
    assert.equal(store.listApplications().length, 1);

    const zeroPlan = await store.savePlan({ ...analyzed, listingUrl: "https://example.org/roles/zero" });
    const zeroScore = await store.savePlanAnalysis(zeroPlan.id, zeroPlan.updatedAt, [], [],
      zeroPlan.currentOverview, "No evidence to add.", 0, [], [], "The resume does not show the required experience.");
    assert.equal((await store.applyPlan(zeroScore.id, zeroScore.updatedAt)).application.matchStrength, 0);
    const changed = await store.savePlan({ ...analyzed, listingUrl: "https://example.org/roles/changed", resumeId: "" }, plan.id);
    const unscored = (await store.applyPlan(changed.id, changed.updatedAt)).application;
    assert.equal(unscored.matchStrength, null, "Changed sources must not reuse a stale match.");
    assert.equal(unscored.matchNotes, "");
    assert.equal(unscored.matchAnalyzedAt, "");
    assert.equal(unscored.resumeId, "", "A resume and analysis are optional.");
    assert.equal(store.listResumes().length, 1, "Transferring a Plan reuses the resume rather than duplicating the file.");
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("desktop SQLite file stores applications, resumes, and plans across reopen", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-desktop-test-"));
  const bundle = path.join(root, "store.mjs");
  const file = path.join(root, "cloud", "applications.sqlite");
  const userData = path.join(root, "computer-a");
  let store;
  try {
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(userData);
    await store.create(file);
    const resume = await store.addResume("PM Resume.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
    const application = await store.saveApplication({ company: "Example Co", title: "Product Manager",
      team: "Growth", locations: "Remote", listingUrl: "https://example.org/jobs/1",
      jobDescription: "Editable summary", snapshotText: "Original job posting from the page.", snapshotSource: "page",
      appliedDate: "2026-09-29", matchStrength: 82, resumeId: resume.id, status: "Applied" });
    const plan = await store.savePlan({ listingUrl: "https://example.org/jobs/2",
      company: "Example Co", title: "Senior PM", team: "", locations: "",
      description: "A detailed job description", snapshotText: "Original plan posting from the page.",
      snapshotSource: "page", currentOverview: "I turn customer insights into product direction.",
      resumeId: resume.id, keywords: ["strategy", "discovery"],
      themes: ["Lead product strategy"], overview: "Ideal candidate overview." });
    assert.equal(store.listApplications()[0].id, application.id);
    assert.equal(application.notes, "Original job posting from the page.");
    const withNotes = await store.saveApplicationNotes(application.id, "Pre-screen: discuss roadmap tradeoffs.\nContact: Hiring manager");
    assert.match(withNotes.notes, /roadmap tradeoffs/);
    assert.equal(store.listPlans()[0].id, plan.id);
    assert.equal(store.listPlans()[0].resumeId, resume.id);
    assert.equal(store.listPlans()[0].currentOverview, "I turn customer insights into product direction.");
    const analyzedPlan = await store.savePlanAnalysis(plan.id, plan.updatedAt,
      ["Customer research", "Product strategy"], ["Lead customer discovery"],
      "I use customer research to guide product strategy.",
      "I brought customer research forward because the role emphasizes discovery.", 84, [], [],
      "Customer discovery and product strategy are well supported. Analytics depth is less clear.");
    assert.equal(analyzedPlan.matchStrength, 84);
    assert.match(analyzedPlan.overviewRationale, /customer research forward/);
    assert.match(analyzedPlan.matchNotes, /Analytics depth/);
    const preservedPlan = await store.savePlan({ ...analyzedPlan, overview: "Edited overview." }, plan.id);
    assert.equal(preservedPlan.matchStrength, 84);
    assert.equal(preservedPlan.overviewRationale, "");
    assert.equal(preservedPlan.matchNotes, analyzedPlan.matchNotes);
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);
    const draft = await store.saveApplication({ company: "", title: "", team: "", locations: "",
      listingUrl: "", jobDescription: "", appliedDate: "", matchStrength: null,
      resumeId: "", status: "Applied" });
    assert.equal(draft.matchStrength, null);
    assert.equal(draft.resumeId, "");
    assert.equal(store.listApplications().length, 2);
    await store.saveMatchAnalysis(application.id, withNotes.updatedAt, 76,
      "Relevant product experience, with one gap in analytics tools.", "A detailed job description");
    assert.equal(store.listApplications().find((item) => item.id === application.id).matchStrength, 76);
    const edited = await store.saveApplication({ ...withNotes, jobDescription: "A different job description",
      matchStrength: 76 }, application.id);
    assert.equal(edited.matchStrength, null);
    assert.equal(edited.matchNotes, "");
    assert.equal(edited.snapshotText, "Original job posting from the page.");
    assert.equal(edited.snapshotSource, "page");
    const editedPlan = await store.savePlan({ ...preservedPlan, description: "A tailored analysis description" }, plan.id);
    assert.equal(editedPlan.snapshotText, "Original plan posting from the page.");
    assert.equal(editedPlan.description, "A tailored analysis description");
    assert.equal(editedPlan.matchStrength, null);
    assert.equal(editedPlan.matchNotes, "");
    assert.equal(store.status.dirty, false);
    assert.deepEqual(await readdir(store.backupsPath).catch(() => []), [], "Ordinary saves do not create recurring backups.");
    const offer = await store.saveApplication({ ...edited, status: "Offer received" }, application.id);
    assert.equal(offer.status, "Offer received");
    assert.equal(offer.notes, edited.notes);
    assert.equal(offer.resumeId, edited.resumeId);
    store.close();

    store = new DesktopStore(path.join(root, "computer-b"));
    await store.open(file);
    assert.equal(store.listApplications()[0].resumeName, "PM Resume.pdf");
    assert.equal(store.listApplications().find((item) => item.id === application.id).status, "Offer received");
    assert.equal(store.listApplications().length, 2);
    assert.equal(store.listPlans()[0].keywords[0], "Customer research");
    assert.equal(store.listPlans()[0].resumeId, resume.id);
    assert.equal(store.listPlans()[0].snapshotText, "Original plan posting from the page.");
    assert.equal(store.listApplications().find((item) => item.id === application.id).snapshotText,
      "Original job posting from the page.");
    assert.match(store.listApplications().find((item) => item.id === application.id).notes, /Hiring manager/);
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);

    const previous = path.join(root, "previous.sqlite");
    await copyFile(file, previous);
    await appendFile(file, Buffer.from("external change"));
    await assert.rejects(store.savePlan({ ...plan, title: "Edited" }, plan.id), /changed outside/);
    assert.equal(store.listPlans()[0].title, "Senior PM");
    await copyFile(previous, file);
    await store.open(file);
    assert.equal((await readFile(file)).subarray(0, 15).toString(), "SQLite format 3");
    const originalBytes = await readFile(file);
    const fresh = path.join(root, "cloud", "second.sqlite");
    await store.create(fresh);
    assert.equal(store.status.filePath, fresh);
    assert.equal(store.listApplications().length, 0);
    assert.equal(store.listPlans().length, 0);
    assert.equal(store.listResumes().length, 0);
    assert.equal(store.getLastCurrentOverview(), "");
    assert.deepEqual(await readFile(file), originalBytes, "Creating a blank database preserves the original.");
    await assert.rejects(store.create(file), /already exists/);
    assert.equal(store.status.filePath, fresh);
    assert.deepEqual(await readFile(file), originalBytes);
    await store.open(file);
    assert.equal(store.listApplications().length, 2);
    assert.equal(store.listPlans()[0].title, "Senior PM");
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("v9 upgrade preserves all records and stores a match explanation with its score", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "zebby-match-notes-test-"));
  const file = path.join(root, "cloud", "applications.sqlite");
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "profile-a"));
    await store.create(file);
    const resume = await store.addResume("CV.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
    const application = await store.saveApplication({ company: "Example", resumeId: resume.id,
      snapshotText: "Original job posting\n• Lead discovery" });
    const noted = await store.saveApplicationNotes(application.id, "Recruiter: Sam. Archived copy deliberately removed.");
    const plan = await store.savePlan({ listingUrl: "https://example.org/job", company: "Example", title: "PM", team: "", locations: "", overview: "",
      currentOverview: "I turn customer insights into useful products.", resumeId: resume.id,
      description: "Responsibilities\n• Lead discovery and delivery", keywords: ["Discovery"], themes: ["Lead discovery"] });
    const priorAnalysis = await store.savePlanAnalysis(plan.id, plan.updatedAt, plan.keywords, plan.themes,
      "I lead discovery to shape useful products.", "Discovery is the main requirement.", 73, [94], [91], "Prior explanation.");
    store.close();
    const legacy = new DatabaseSync(file);
    legacy.exec("ALTER TABLE plans DROP COLUMN match_notes; PRAGMA user_version = 9;");
    legacy.close();
    const originalBytes = await readFile(file);
    store = new DesktopStore(path.join(root, "profile-b"));
    await store.open(file);
    const upgraded = store.getPlan(plan.id);
    assert.deepEqual(upgraded, { ...priorAnalysis, matchNotes: "" });
    assert.deepEqual(store.listApplications()[0], noted, "The Notes migration does not repeat for v9.");
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);
    assert.equal(store.getLastCurrentOverview(), plan.currentOverview);
    const backups = (await readdir(store.backupsPath)).filter((name) => name.includes("before-v10"));
    assert.equal(backups.length, 1);
    assert.deepEqual(await readFile(path.join(store.backupsPath, backups[0])), originalBytes);
    await assert.rejects(store.savePlanAnalysis(plan.id, upgraded.updatedAt, upgraded.keywords, upgraded.themes,
      upgraded.overview, upgraded.overviewRationale, 90, [94], [91], ""), /explanation was incomplete/);
    assert.deepEqual(store.getPlan(plan.id), upgraded, "An incomplete explanation cannot replace the saved analysis.");
    const analyzed = await store.savePlanAnalysis(plan.id, upgraded.updatedAt, upgraded.keywords, upgraded.themes,
      upgraded.overview, upgraded.overviewRationale, 81, [94], [91],
      "Discovery and delivery experience are supported. Leadership scope is less clear.");
    store.close();
    await store.open(file);
    assert.deepEqual(store.getPlan(plan.id), analyzed);
    assert.equal((await readdir(store.backupsPath)).length, 1, "Reopening a current database does not make another backup.");
    const stale = await store.savePlan({ ...analyzed, description: "A revised job description" }, plan.id);
    await assert.rejects(store.savePlanAnalysis(plan.id, analyzed.updatedAt, analyzed.keywords, analyzed.themes,
      analyzed.overview, analyzed.overviewRationale, 88, [94], [91], "A stale explanation."), /changed/);
    assert.equal(store.getPlan(plan.id).matchStrength, null);
    assert.equal(stale.matchNotes, "");
    store.close();
    store = new DesktopStore(path.join(root, "profile-c"));
    await store.open(file);
    assert.deepEqual(store.getPlan(plan.id), stale);
    assert.deepEqual(store.listApplications()[0], noted);
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 2 desktop databases migrate without losing applications or resumes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-migration-test-"));
  const bundle = path.join(root, "store.mjs");
  const file = path.join(root, "legacy.sqlite");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (id TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL,
        team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '', listing_url TEXT NOT NULL,
        applied_date TEXT NOT NULL, match_strength INTEGER NOT NULL CHECK (match_strength BETWEEN 0 AND 100),
        resume_id TEXT NOT NULL REFERENCES resumes(id), status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '', keywords_json TEXT NOT NULL DEFAULT '[]',
        themes_json TEXT NOT NULL DEFAULT '[]', overview TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX applications_date_idx ON applications(applied_date DESC, created_at DESC);
      CREATE INDEX plans_updated_idx ON plans(updated_at DESC);
      PRAGMA user_version = 2;
    `);
    db.prepare("INSERT INTO resumes VALUES (?, ?, ?, ?, ?, ?)").run("resume-1", "Old Resume.pdf",
      "application/pdf", 4, new Uint8Array([37, 80, 68, 70]), "2026-09-01");
    db.prepare("INSERT INTO applications VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      "app-1", "Old Co", "PM", "", "", "https://example.org/old", "2026-09-01",
      80, "resume-1", "Applied", "2026-09-01", "2026-09-01");
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    assert.equal(store.listApplications()[0].company, "Old Co");
    assert.equal(store.listApplications()[0].matchStrength, 80);
    assert.equal(store.listApplications()[0].resumeName, "Old Resume.pdf");
    const migrated = new DatabaseSync(file, { readOnly: true });
    assert.equal(migrated.prepare("PRAGMA user_version").get().user_version, 10);
    migrated.close();
    const blank = await store.saveApplication({});
    assert.equal(blank.resumeId, "");
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 1 desktop databases gain Plan and optional application fields", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v1-test-"));
  const file = path.join(root, "legacy.sqlite");
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (id TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL,
        team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '', listing_url TEXT NOT NULL,
        applied_date TEXT NOT NULL, match_strength INTEGER NOT NULL CHECK (match_strength BETWEEN 0 AND 100),
        resume_id TEXT NOT NULL REFERENCES resumes(id), status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX applications_date_idx ON applications(applied_date DESC, created_at DESC);
      PRAGMA user_version = 1;
    `);
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    const application = await store.saveApplication({});
    assert.equal(application.matchStrength, null);
    assert.deepEqual(store.listPlans(), []);
    const check = new DatabaseSync(file, { readOnly: true });
    assert.equal(check.prepare("PRAGMA user_version").get().user_version, 10);
    check.close();
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 3 descriptions become offline copies during migration", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v3-test-"));
  const file = path.join(root, "legacy.sqlite");
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (id TEXT PRIMARY KEY, company TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '',
        listing_url TEXT NOT NULL DEFAULT '', job_description TEXT NOT NULL DEFAULT '',
        applied_date TEXT NOT NULL DEFAULT '', match_strength INTEGER,
        match_notes TEXT NOT NULL DEFAULT '', match_analyzed_at TEXT NOT NULL DEFAULT '',
        resume_id TEXT REFERENCES resumes(id), status TEXT NOT NULL DEFAULT 'Applied',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '',
        locations TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
        keywords_json TEXT NOT NULL DEFAULT '[]', themes_json TEXT NOT NULL DEFAULT '[]',
        overview TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      PRAGMA user_version = 3;
    `);
    db.prepare("INSERT INTO applications (id, listing_url, job_description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("app-3", "https://example.org/job", "Previous application description", "2026-09-01", "2026-09-02");
    db.prepare("INSERT INTO plans (id, listing_url, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("plan-3", "https://example.org/job", "Previous plan description", "2026-09-01", "2026-09-03");
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    assert.equal(store.listApplications()[0].snapshotText, "Previous application description");
    assert.equal(store.listApplications()[0].notes, "Previous application description");
    assert.equal(store.listApplications()[0].snapshotSource, "saved");
    assert.equal(store.listPlans()[0].snapshotText, "Previous plan description");
    assert.equal(store.listPlans()[0].snapshotSource, "saved");
    const check = new DatabaseSync(file, { readOnly: true });
    assert.equal(check.prepare("PRAGMA user_version").get().user_version, 10);
    check.close();
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 4 desktop databases gain CV inputs and match scores", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v4-test-"));
  const file = path.join(root, "legacy.sqlite");
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (id TEXT PRIMARY KEY, snapshot_text TEXT NOT NULL DEFAULT '');
      CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '',
        locations TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
        snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '',
        snapshot_source TEXT NOT NULL DEFAULT '', keywords_json TEXT NOT NULL DEFAULT '[]',
        themes_json TEXT NOT NULL DEFAULT '[]', overview TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      PRAGMA user_version = 4;
    `);
    db.prepare("INSERT INTO plans (id, listing_url, title, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run("plan-v4", "https://example.org/v4", "Existing role", "Original description", "2026-09-01", "2026-09-01");
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    const plan = store.getPlan("plan-v4");
    assert.equal(plan.title, "Existing role");
    assert.equal(plan.currentOverview, "");
    assert.equal(plan.resumeId, "");
    assert.equal(plan.matchStrength, null);
    const check = new DatabaseSync(file, { readOnly: true });
    try { assert.equal(check.prepare("PRAGMA user_version").get().user_version, 10); }
    finally { check.close(); }
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 5 plans gain a saved overview explanation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v5-test-"));
  const file = path.join(root, "legacy.sqlite");
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (id TEXT PRIMARY KEY, snapshot_text TEXT NOT NULL DEFAULT '');
      CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '',
        locations TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
        snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '',
        snapshot_source TEXT NOT NULL DEFAULT '', current_overview TEXT NOT NULL DEFAULT '',
        resume_id TEXT REFERENCES resumes(id), keywords_json TEXT NOT NULL DEFAULT '[]',
        themes_json TEXT NOT NULL DEFAULT '[]', overview TEXT NOT NULL DEFAULT '',
        match_strength INTEGER CHECK (match_strength BETWEEN 0 AND 100),
        match_analyzed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      PRAGMA user_version = 5;
    `);
    db.prepare("INSERT INTO plans (id, listing_url, current_overview, overview, match_strength, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("plan-v5", "https://example.org/v5", "I plan products.", "I plan products.", 72, "2026-09-01", "2026-09-01");
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    const plan = store.getPlan("plan-v5");
    assert.equal(plan.overviewRationale, "");
    assert.equal(plan.overview, "I plan products.");
    assert.equal(plan.matchStrength, 72);
    const check = new DatabaseSync(file, { readOnly: true });
    try { assert.equal(check.prepare("PRAGMA user_version").get().user_version, 10); }
    finally { check.close(); }
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 6 applications gain editable notes without losing scores", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v6-test-"));
  const file = path.join(root, "legacy.sqlite");
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
        size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE applications (
        id TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL, team TEXT NOT NULL DEFAULT '',
        locations TEXT NOT NULL DEFAULT '', listing_url TEXT NOT NULL DEFAULT '', job_description TEXT NOT NULL DEFAULT '',
        snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '', snapshot_source TEXT NOT NULL DEFAULT '',
        applied_date TEXT NOT NULL DEFAULT '', match_strength INTEGER, match_notes TEXT NOT NULL DEFAULT '',
        match_analyzed_at TEXT NOT NULL DEFAULT '', resume_id TEXT, status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '', current_overview TEXT NOT NULL DEFAULT '', resume_id TEXT,
        keywords_json TEXT NOT NULL DEFAULT '[]', themes_json TEXT NOT NULL DEFAULT '[]',
        overview TEXT NOT NULL DEFAULT '', overview_rationale TEXT NOT NULL DEFAULT '',
        snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '', snapshot_source TEXT NOT NULL DEFAULT '',
        match_strength INTEGER, match_analyzed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      PRAGMA user_version = 6;
    `);
    db.prepare("INSERT INTO applications (id, company, title, match_strength, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("app-v6", "Example Co", "Product Manager", 82, "Applied", "2026-09-01", "2026-09-01");
    db.close();
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "user-data"));
    await store.open(file);
    assert.equal(store.listApplications()[0].notes, "");
    const updated = await store.saveApplicationNotes("app-v6", "Spoke with recruiter.");
    assert.equal(updated.notes, "Spoke with recruiter.");
    assert.equal(updated.matchStrength, 82);
    const inline = await store.saveApplication({ ...updated, originalNotes: updated.notes, notes: "Send references." }, updated.id);
    assert.equal(inline.notes, "Send references.");
    assert.equal(inline.matchStrength, 82);
    await assert.rejects(store.saveApplication({ ...updated, originalNotes: updated.notes, notes: "Stale" }, updated.id),
      /Notes changed/);
    assert.equal((await store.saveApplication({ ...updated, title: "Product Lead" }, updated.id)).notes, inline.notes);
    assert.equal((await store.saveApplication({ ...inline, originalNotes: inline.notes, notes: "" }, updated.id)).notes, "");
    const added = await store.saveApplication({ title: "Designer", jobDescription: "Design tools", originalNotes: "", notes: "Follow up" });
    assert.equal(added.notes, "Follow up");
    assert.equal(added.jobDescription, "Design tools");
    const check = new DatabaseSync(file, { readOnly: true });
    try { assert.equal(check.prepare("PRAGMA user_version").get().user_version, 10); }
    finally { check.close(); }
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("version 7 moves saved listings into Notes once and keeps an untouched upgrade backup", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-v7-test-"));
  const file = path.join(root, "shared.sqlite");
  const bundle = path.join(root, "store.mjs");
  const longListing = "Responsibilities\n\n• Lead customer discovery\n• Shape product strategy\n\n" + "Detailed requirements. ".repeat(3300).trimEnd();
  const oldNotes = "Recruiter: Sam\nPre-screen on Friday.";
  let store;
  try {
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "original-profile"));
    await store.create(file);
    const resume = await store.addResume("CV.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
    const emptyNotes = await store.saveApplication({ company: "Expedia", title: "Senior Product Manager",
      appliedDate: "2026-09-29", resumeId: resume.id, matchStrength: 92,
      snapshotText: longListing, snapshotSource: "page" });
    const existingNotes = await store.saveApplication({ company: "Meta", snapshotText: "Team\n\n• Build platforms",
      snapshotSource: "manual", notes: oldNotes });
    const alreadyIncluded = await store.saveApplication({ snapshotText: "One original posting", notes: "Contact: Pat\nOne original posting" });
    const noCopy = await store.saveApplication({ notes: oldNotes });
    const plan = await store.savePlan({ listingUrl: "https://example.org/plan", company: "", title: "", team: "", locations: "",
      description: "A saved Plan", keywords: [], themes: [], overview: "My overview" });
    store.close();
    const legacy = new DatabaseSync(file);
    legacy.prepare("UPDATE applications SET notes = '' WHERE id = ?").run(emptyNotes.id);
    legacy.prepare("UPDATE applications SET notes = ? WHERE id = ?").run(oldNotes, existingNotes.id);
    legacy.exec(`ALTER TABLE plans DROP COLUMN keyword_importance_json;
      ALTER TABLE plans DROP COLUMN theme_importance_json;
      ALTER TABLE plans DROP COLUMN match_notes;
      DROP TABLE workspace_preferences; PRAGMA user_version = 7;`);
    legacy.close();
    const originalBytes = await readFile(file);

    store = new DesktopStore(path.join(root, "upgrade-profile"));
    await store.open(file);
    const byId = new Map(store.listApplications().map((item) => [item.id, item]));
    assert.deepEqual(byId.get(emptyNotes.id), { ...emptyNotes, notes: longListing });
    assert.deepEqual(byId.get(existingNotes.id), { ...existingNotes, notes: `${oldNotes}\n\nJob listing\n${existingNotes.snapshotText}` });
    assert.deepEqual(byId.get(alreadyIncluded.id), alreadyIncluded);
    assert.deepEqual(byId.get(noCopy.id), noCopy);
    assert.deepEqual(store.getPlan(plan.id), plan);
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);
    const upgrades = (await readdir(store.backupsPath)).filter((name) => name.includes("before-v10"));
    assert.equal(upgrades.length, 1);
    assert.deepEqual(await readFile(path.join(store.backupsPath, upgrades[0])), originalBytes);
    const backupDb = new DatabaseSync(path.join(store.backupsPath, upgrades[0]), { readOnly: true });
    try {
      assert.equal(backupDb.prepare("PRAGMA user_version").get().user_version, 7);
      assert.equal(backupDb.prepare("SELECT notes FROM applications WHERE id = ?").get(emptyNotes.id).notes, "");
    } finally { backupDb.close(); }

    store.close();
    await store.open(file);
    assert.deepEqual(store.listApplications().find((item) => item.id === existingNotes.id), byId.get(existingNotes.id));
    assert.equal((await readdir(store.backupsPath)).filter((name) => name.includes("before-v10")).length, 1);
    const edited = await store.saveApplicationNotes(emptyNotes.id, `${longListing}\n\nRecruiter conversation`);
    assert.ok(edited.notes.length > 20_000);
    assert.equal(edited.snapshotText, longListing);
    assert.equal(edited.matchStrength, 92);
    const cleared = await store.saveApplicationNotes(existingNotes.id, "My new notes");
    assert.equal((await store.saveApplication({ ...cleared, status: "Heard back" }, cleared.id)).notes, "My new notes");
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("new listing captures and analysis-supplied descriptions stay available in Notes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-listing-notes-test-"));
  const bundle = path.join(root, "store.mjs");
  let store;
  try {
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "profile"));
    await store.create(path.join(root, "applications.sqlite"));
    const application = await store.saveApplication({ listingUrl: "https://example.org/job", notes: "Recruiter: Sam" });
    const analyzed = await store.saveMatchAnalysis(application.id, application.updatedAt, 82,
      "Good product strategy fit.", "Responsibilities\n\n• Lead product strategy\n• Talk to customers");
    assert.equal(analyzed.notes, `Recruiter: Sam\n\nJob listing\n${analyzed.snapshotText}`);
    const captured = await store.saveApplication({ ...analyzed, snapshotText: "Original page content", snapshotSource: "page" }, application.id);
    assert.equal(captured.notes, `${analyzed.notes}\n\nJob listing\nOriginal page content`);
    const updated = await store.saveApplication({ ...captured, team: "Growth" }, application.id);
    assert.equal(updated.notes, captured.notes);
    const manual = await store.saveApplication({ jobDescription: "Manually pasted posting\n\n• Build platforms" });
    assert.equal(manual.notes, manual.jobDescription);
    const freshNotes = `${manual.notes}\n\nRecruiter: Sam. Call on Friday.`;
    await store.saveApplicationNotes(manual.id, freshNotes);
    // Saving a previously opened edit form or status control must keep the latest Notes.
    const savedStaleForm = await store.saveApplication({ ...manual, team: "Growth" }, manual.id);
    assert.equal(savedStaleForm.notes, freshNotes);
    assert.equal(savedStaleForm.snapshotText, manual.snapshotText);
    const savedStaleStatus = await store.saveApplication({ ...manual, status: "Heard back" }, manual.id);
    assert.equal(savedStaleStatus.notes, freshNotes);
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("v8 upgrade preserves data and notes, remembers the overview, and keeps job importance independent of match", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pm-tracker-priorities-test-"));
  const file = path.join(root, "cloud", "applications.sqlite");
  let store;
  try {
    const bundle = path.join(root, "store.mjs");
    await build({ entryPoints: [path.resolve("desktop/store.ts")], outfile: bundle,
      bundle: true, platform: "node", format: "esm", target: "node22" });
    const { DesktopStore } = await import(pathToFileURL(bundle).href);
    store = new DesktopStore(path.join(root, "original-profile"));
    await store.create(file);
    const resume = await store.addResume("CV.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
    const application = await store.saveApplication({ company: "Example", snapshotText: "Archived job\n• Lead discovery", resumeId: resume.id });
    const clearedNotes = await store.saveApplicationNotes(application.id, "Recruiter: Sam. I deliberately removed the old listing from these notes.");
    const plan = await store.savePlan({ listingUrl: "https://example.org/job", company: "Example", title: "PM", team: "Growth", locations: "Remote",
      description: "Responsibilities\n• Lead discovery and roadmap", currentOverview: "I turn customer insights into product direction.",
      resumeId: resume.id, keywords: ["Discovery", "Roadmap"], themes: ["Lead customer discovery"], overview: "An existing overview." });
    store.close();
    const legacy = new DatabaseSync(file);
    legacy.exec(`ALTER TABLE plans DROP COLUMN keyword_importance_json;
      ALTER TABLE plans DROP COLUMN theme_importance_json;
      ALTER TABLE plans DROP COLUMN match_notes;
      DROP TABLE workspace_preferences; PRAGMA user_version = 8;`);
    legacy.close();
    const originalBytes = await readFile(file);

    store = new DesktopStore(path.join(root, "computer-a"));
    await store.open(file);
    assert.deepEqual(store.getPlan(plan.id), plan);
    assert.deepEqual(store.listApplications()[0], clearedNotes, "The v7 Notes migration must not run again on v8 data.");
    assert.deepEqual([...store.getResume(resume.id).data], [37, 80, 68, 70]);
    assert.deepEqual(store.getPlan(plan.id).keywordImportance, [null, null]);
    assert.equal(store.getLastCurrentOverview(), plan.currentOverview);
    const backups = (await readdir(store.backupsPath)).filter((name) => name.includes("before-v10"));
    assert.equal(backups.length, 1);
    assert.deepEqual(await readFile(path.join(store.backupsPath, backups[0])), originalBytes);

    const analyzed = await store.savePlanAnalysis(plan.id, plan.updatedAt, plan.keywords, plan.themes,
      "I focus on discovery to shape useful products.", "Discovery is the role's main requirement.", 42, [96, 80], [94],
      "Some discovery evidence is present, but the requested leadership scope is not demonstrated.");
    assert.equal(analyzed.matchStrength, 42);
    assert.deepEqual(analyzed.keywordImportance, [96, 80]);
    const cvChanged = await store.savePlan({ ...analyzed, currentOverview: "I lead product delivery.", resumeId: "" }, plan.id);
    assert.equal(cvChanged.matchStrength, null);
    assert.equal(cvChanged.matchNotes, "");
    assert.deepEqual(cvChanged.keywordImportance, [96, 80], "Job importance is independent of the resume and overview.");
    const edited = await store.savePlan({ ...cvChanged, keywords: ["Roadmap", "New skill", "Discovery"], themes: ["A revised theme"] }, plan.id);
    assert.deepEqual(edited.keywordImportance, [80, null, 96]);
    assert.deepEqual(edited.themeImportance, [null]);
    await assert.rejects(store.savePlanAnalysis(plan.id, plan.updatedAt, ["Bad"], ["Bad"], "Bad", "Bad", 99, [101], [80], "Bad evidence."), /importance/);
    const jobChanged = await store.savePlan({ ...edited, description: "Responsibilities\n• Focus on product delivery" }, plan.id);
    assert.deepEqual(jobChanged.keywordImportance, [null, null, null]);
    const scored = await store.savePlanAnalysis(plan.id, jobChanged.updatedAt, ["Product delivery"], ["Own delivery"], "A supported overview.", "Delivery matters here.", 61, [91], [89],
      "Delivery experience is supported, but ownership at this role's scale is unclear.");

    store.close();
    store = new DesktopStore(path.join(root, "computer-b"));
    await store.open(file);
    assert.deepEqual(store.getPlan(plan.id), scored);
    assert.equal(store.getLastCurrentOverview(), "I lead product delivery.");
    assert.deepEqual(store.listApplications()[0], clearedNotes);
    const blank = await store.savePlan({ ...scored, currentOverview: "" }, plan.id);
    assert.equal(store.getLastCurrentOverview(), "", "An explicitly cleared overview stays cleared.");
    store.close();
    await store.open(file);
    assert.equal(store.getLastCurrentOverview(), "");
    assert.deepEqual(store.getPlan(plan.id).keywordImportance, blank.keywordImportance);
    await store.create(path.join(root, "other.sqlite"));
    assert.equal(store.getLastCurrentOverview(), "", "The default belongs to the selected database only.");
  } finally {
    store?.close();
    if (!path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});
