import assert from "node:assert/strict";
import { openSettingsSection } from "./qa-navigation.mjs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function checkBoardsRenderer(page, nav) {
  const originalClock = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date("2026-11-18T20:00:00Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const output = path.resolve(".impeccable/review"); await mkdir(output, { recursive: true });
  await page.evaluate(() => {
    let state = { filePath: "OneDrive/Work-boards.sqlite", filename: "Work-boards.sqlite", dirty: false, error: "", boards: [], progress: [] };
    const listeners = new Set(), publish = () => { for (const listener of listeners) listener(structuredClone(state)); };
    window.boardsQA = { get: () => state, set: change => { state = { ...state, ...change }; publish(); }, checks: [], reviews: [], removals: [], listingCalls: [], failedAdd: false };
    Object.assign(window.desktop, {
      boardsState: async () => structuredClone(state), onBoardsChanged: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      addBoards: async inputs => {
        if (window.boardsQA.failedAdd) throw new Error("This board link is already saved.");
        const added = inputs.map((input, index) => ({ ...input, id: String(state.boards.length + index), revision: 1, lastCheckedAt: "", lastCheckId: 0, newCount: 0, totalCount: 0, error: "", createdAt: "2026-11-04T12:00:00Z" }));
        state.boards.push(...added);
        state.progress = added.map(board => ({ boardId: board.id, requestId: board.id, phase: "queued", message: "Waiting to check" }));
        publish(); return state;
      },
      updateBoard: async (id, input) => { Object.assign(state.boards.find(board => board.id === id), input); publish(); return state; },
      removeBoard: async id => {
        window.boardsQA.removals.push(id);
        if (window.boardsQA.deferRemove) await new Promise(resolve => { window.boardsQA.finishRemove = resolve; });
        if (window.boardsQA.removeError) throw new Error("The board could not be removed. Try again.");
        state.boards = state.boards.filter(board => board.id !== id); publish(); return state;
      },
      checkBoards: async (ids, options) => { window.boardsQA.options = options; window.boardsQA.checks.push(ids || state.boards.map(board => board.id));
        state.progress = (ids || state.boards.map(board => board.id)).map(boardId => ({ boardId, requestId: boardId, phase: "reading", message: "Reading page 2" })); publish(); return state; },
      cancelBoardCheck: async id => { state.progress = state.progress.filter(entry => entry.boardId !== id); publish(); return true; },
      configureBoardReader: async settings => { state.readerSettings = settings; publish(); return state; },
      boardRunPreview: async id => ({ summary: state.runs.find(run => run.boardId === id), listings: Array.from({ length: 12 }, (_, index) => ({
        id: String(index), title: "Senior Product Manager, Commerce " + (index + 1), department: "Product", location: "Seattle, WA", url: "https://example.org/jobs/" + index, text: "Product" })) }),
      markBoardReviewed: async (id, through) => {
        window.boardsQA.reviews.push({ id, through });
        if (window.boardsQA.deferReview) await new Promise(resolve => { window.boardsQA.finishReview = resolve; });
        if (window.boardsQA.reviewError) throw new Error("The review could not be saved. Try again.");
        state.boards.find(board => board.id === id).newCount = 0; publish(); return state;
      },
      boardListings: async (id, checkId, filter, offset = 0) => {
        window.boardsQA.listingCalls.push({ id, filter, offset });
        if (window.boardsQA.listingError) throw new Error("The saved listings could not be opened. Try again.");
        const board = state.boards.find(item => item.id === id), count = filter === "new" ? board.newCount
          : filter === "existing" ? Math.max(0, board.totalCount - board.newCount) : filter === "matches" ? board.totalCount : 59;
        const start = offset + (filter === "existing" ? board.newCount : 0);
        return { checkId, total: count, offset, listings: Array.from({ length: Math.min(50, Math.max(0, count - offset)) }, (_, i) => ({
          key: String(start + i), url: start + i === 0 ? "https://salesforce.wd12.myworkdayjobs.com/en-US/Slack/job/Seattle/Senior-Product-Manager--Slack_JR123" : "https://example.org/jobs/" + (start + i),
          title: start + i === 0 ? "Apply" : i < 3 ? "Senior Product Manager, Commerce" : "Sr. Product Manager, Premium Content Experience",
          department: "Community Growth", location: ["San Francisco, CA", "Seattle, WA", "Irvine, CA", "Los Angeles, CA", "New York City"][i % 5],
          matches: filter === "new" || i < 7, current: true, unread: filter === "new" })) };
      },
      retryBoardsSave: async () => { state.dirty = false; state.error = ""; publish(); return state; },
      saveBoardsRecovery: async () => { state.dirty = false; state.error = ""; publish(); return state; },
    });
  });
  async function capture(name) {
    await page.evaluate(async () => { await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))); });
    assert.equal(await page.locator(".desktop-workspace").evaluate(element => element.scrollWidth > element.clientWidth), false, name + " has no horizontal overflow");
    if (process.env.ZEBBY_CAPTURE_BOARDS === "1") await page.screenshot({ path: path.join(output, name + ".png") });
  }
  await nav.getByRole("button", { name: "Boards", exact: true }).click();
  await page.locator(".boards-title").getByText("BETA", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Add your first boards" }).click();
  const links = page.getByRole("textbox", { name: "Board links", exact: true });
  await links.fill("https://slack.com/careers/dept/product\nhttps://jobs.uber.com/en/jobs/?team=Product&countries=United+States\nhttps://www.metacareers.com/jobsearch/?q=Product%20Manager");
  const instructions = page.getByRole("textbox", { name: "Tracking instructions (optional)" });
  const seniorRoles = "Look for Senior or Principal Product Manager roles only.";
  await instructions.fill(seniorRoles);
  await page.getByText("These instructions apply to each link above.", { exact: false }).waitFor();
  await capture("boards-add");
  const pasted = await links.inputValue();
  page.once("dialog", dialog => dialog.dismiss()); await page.getByRole("button", { name: "Add boards", exact: true }).click();
  assert.equal(await links.inputValue(), pasted, "Add boards preserves an existing draft when cancelled");
  page.once("dialog", dialog => dialog.dismiss()); await page.keyboard.press("Control+n");
  assert.equal(await links.inputValue(), pasted, "Ctrl+N preserves an existing draft when cancelled");
  page.once("dialog", dialog => dialog.dismiss()); await nav.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await links.isVisible(), true, "Cancelling navigation preserves the board draft");
  await page.evaluate(() => { window.boardsQA.failedAdd = true; }); await page.getByRole("button", { name: "Add and check" }).click();
  await page.getByRole("alert").filter({ hasText: "already saved" }).waitFor(); assert.ok((await links.inputValue()).includes("slack.com"));
  assert.equal(await instructions.inputValue(), seniorRoles);
  await page.evaluate(() => { window.boardsQA.failedAdd = false; }); await page.getByRole("button", { name: "Add and check" }).click();
  await page.locator(".board-row").nth(2).waitFor(); assert.equal(await page.locator(".board-row").count(), 3);
  assert.equal(await page.locator(".board-row").getByText("Custom instructions", { exact: true }).count(), 3);
  assert.equal(await page.locator(".board-row").getByText(seniorRoles, { exact: true }).count(), 0);
  assert.equal(await page.getByText("Indexing", { exact: true }).count(), 3, "Queued first scans show Indexing");
  assert.equal(await page.locator(".board-match-total").count(), 0, "Unfinished first scans never show a misleading zero");
  await capture("boards-indexing");
  const third = page.getByRole("article", { name: "Meta", exact: true });
  await third.getByRole("button", { name: "Stop check" }).click();
  await third.getByText("Not indexed", { exact: true }).waitFor();
  await third.getByRole("button", { name: "Check for updates" }).click();
  await third.getByText("Indexing", { exact: true }).waitFor();
  await page.evaluate(() => window.boardsQA.set({ progress: [], boards: window.boardsQA.get().boards.map((board, index) => ({ ...board,
    instructions: index === 0 ? board.instructions : "",
    lastCheckedAt: "2026-11-04T16:30:00Z", lastCheckId: 10 + index, totalCount: 20, newCount: index === 0 ? 4 : 0,
    error: index === 2 ? "The board's results did not finish loading. The last successful check is unchanged." : "" })) }));
  const first = page.getByRole("article", { name: "Slack", exact: true }); await first.getByRole("button", { name: "4 new listings", exact: true }).waitFor();

  const savedTimeBoards = await page.evaluate(() => structuredClone(window.boardsQA.get().boards));
  const checkNow = Date.parse("2026-11-18T20:00:00Z");
  await page.clock.setFixedTime(checkNow);
  await page.evaluate(now => {
    window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => ({ ...board,
      lastCheckedAt: new Date(now - [59 * 60_000, 8 * 3_600_000, 48 * 3_600_000][index]).toISOString() })) });
    window.dispatchEvent(new Event("focus"));
  }, checkNow);
  await first.getByText("Just now", { exact: true }).waitFor();
  await page.getByRole("article", { name: "Uber", exact: true }).getByText("8 hours ago", { exact: true }).waitFor();
  assert.equal(await third.locator(".board-date time").textContent(),
    await page.evaluate(now => new Date(now - 48 * 3_600_000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }), checkNow));
  assert.equal(await first.locator(".board-date time").getAttribute("title"),
    await page.evaluate(now => new Date(now - 59 * 60_000).toLocaleString(), checkNow), "Hover retains the exact local timestamp");
  await capture("boards-relative-time-light");
  await page.setViewportSize({ width: 790, height: 620 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await capture("boards-relative-time-compact-dark");
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.clock.setFixedTime(checkNow + 2 * 60_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await first.getByText("1 hour ago", { exact: true }).waitFor();
  await page.clock.setFixedTime(checkNow + 24 * 3_600_000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const previousDate = await page.evaluate(now => new Date(now - 59 * 60_000)
    .toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }), checkNow);
  await first.getByText(previousDate, { exact: true }).waitFor();
  await page.clock.setFixedTime(checkNow);
  await page.evaluate(boards => { window.boardsQA.set({ boards }); window.dispatchEvent(new Event("focus")); }, savedTimeBoards);
  assert.equal(await page.locator(".board-match-total").count(), 3, "Every board shows coverage, including boards without instructions");
  await first.getByRole("button", { name: "Edit Slack board" }).click();
  assert.equal(await instructions.inputValue(), seniorRoles);
  await instructions.fill("Look under the Product heading for product manager roles.");
  await page.getByText("Changing the link or instructions starts a new baseline on the next check.").waitFor();
  const company = page.getByRole("textbox", { name: "Company name (optional)" });
  await company.fill("Slack Product"); page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Edit Uber board" }).click();
  assert.equal(await company.inputValue(), "Slack Product", "Editing another row cannot silently replace a draft");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await first.getByText("Custom instructions", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.boardsQA.get().boards[0].instructions), seniorRoles, "Cancel preserves the full saved instructions");
  await first.getByRole("button", { name: "20 listings checked", exact: true }).waitFor();
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, totalCount: 7, checkedCount: 59 } : board) }));
  await first.getByRole("button", { name: "7 listings checked", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^View (listings|matches)$/ }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "59 listings checked", exact: false }).count(), 0, "Only matching listings contribute to the visible count");
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, totalCount: 0 } : board) }));
  await first.getByRole("button", { name: "0 matching roles", exact: true }).waitFor();
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, totalCount: 7 } : board) }));
  assert.equal(await page.locator(".board-check-error").count(), 0);
  const incomplete = third.getByRole("button", { name: "Check incomplete", exact: true });
  const tip = page.getByRole("tooltip"), errorMessage = "The board's results did not finish loading. The last successful check is unchanged.";
  const rowHeight = await third.evaluate(element => element.getBoundingClientRect().height);
  assert.equal(await tip.count(), 0, "Error details stay hidden until requested");
  await incomplete.hover(); await tip.getByText(errorMessage, { exact: true }).waitFor();
  assert.equal(await third.evaluate(element => element.getBoundingClientRect().height), rowHeight, "Error disclosure never expands the row");
  await tip.hover(); await page.waitForTimeout(180); assert.equal(await tip.isVisible(), true, "The pointer can move into the tooltip");
  await capture("boards-tooltip-light");
  await page.keyboard.press("Escape"); await tip.waitFor({ state: "hidden" });
  await incomplete.focus(); await tip.waitFor();
  assert.equal(await incomplete.getAttribute("aria-describedby"), await tip.getAttribute("id"));
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await capture("boards-tooltip-dark");
  await page.keyboard.press("Escape"); await tip.waitFor({ state: "hidden" });
  assert.equal(await incomplete.evaluate(node => node === document.activeElement), true, "Escape keeps focus on the status");
  await page.setViewportSize({ width: 790, height: 620 });
  await incomplete.click(); await tip.waitFor();
  const box = await tip.boundingBox(); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 790 && box.y + box.height <= 620);
  await capture("boards-tooltip-compact-dark");
  assert.equal(await tip.isVisible(), true, "The tooltip remains open after focus scrolls its row into view");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await capture("boards-tooltip-compact-light");
  assert.equal(await tip.isVisible(), true);
  await page.keyboard.press("Escape"); await page.setViewportSize({ width: 1550, height: 850 });
  assert.equal(await first.locator(".board-identity a").innerText(), "Slack · Careers · Dept · Product");
  assert.equal(await first.locator(".board-identity a").getAttribute("title"), "https://slack.com/careers/dept/product");
  assert.equal(await first.locator(".board-identity a").getAttribute("href"), "https://slack.com/careers/dept/product");
  await first.getByRole("button", { name: "4 new listings", exact: true }).click();
  const listingSection = first.getByRole("region", { name: "Slack listings", exact: true });
  const newSection = listingSection.getByRole("region", { name: "New listings", exact: true });
  const existingSection = listingSection.getByRole("region", { name: "Existing listings checked", exact: true });
  await listingSection.getByRole("link", { name: "Senior Product Manager Slack", exact: true }).waitFor();
  assert.equal(await newSection.locator(".board-listing-items li").count(), 4);
  assert.equal(await existingSection.locator(".board-listing-items li").count(), 3);
  const hrefs = await listingSection.getByRole("link").evaluateAll(links => links.map(link => link.href));
  assert.equal(new Set(hrefs).size, 7, "New listings are not duplicated among existing listings");
  assert.equal(await listingSection.getByText("Apply", { exact: true }).count(), 0, "Previously saved CTA labels recover their Workday role name");
  assert.deepEqual(await listingSection.getByRole("heading").allTextContents(), ["New listings", "Existing listings checked"]);
  assert.equal(await listingSection.locator(".board-listings-pagination").count(), 0, "Single-page results need no range footer");
  assert.equal(await listingSection.getByRole("button", { name: /^(All checked|Matches|New)$/ }).count(), 0);
  assert.equal(await listingSection.evaluate(node => node === document.activeElement), true);
  await first.getByRole("button", { name: "7 listings checked", exact: true }).click();
  await listingSection.waitFor({ state: "hidden" });
  await first.locator(".board-date").click();
  await listingSection.waitFor();
  await first.locator(".board-date").click();
  await listingSection.waitFor({ state: "hidden" });
  await first.getByRole("button", { name: "7 listings checked", exact: true }).click();
  assert.equal(await first.getByRole("button", { name: "4 new listings", exact: true }).getAttribute("aria-expanded"), "true");
  assert.equal(await first.getByRole("button", { name: "7 listings checked", exact: true }).getAttribute("aria-controls"), await listingSection.getAttribute("id"));
  await page.context().route("https://example.org/jobs/**", route => route.fulfill({ contentType: "text/html", body: "<title>Job listing</title>" }));
  await page.context().route("https://salesforce.wd12.myworkdayjobs.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>Job listing</title>" }));
  const existingLink = existingSection.getByRole("link").first();
  const [clickedListing] = await Promise.all([page.waitForEvent("popup"), existingLink.locator(".board-listing-meta").click()]);
  await clickedListing.waitForLoadState("domcontentloaded");
  assert.equal(clickedListing.url(), await existingLink.getAttribute("href"), "Clicking metadata opens the listing URL");
  await clickedListing.close(); await page.bringToFront();
  const newLink = newSection.getByRole("link").first(); await newLink.focus();
  const [keyboardListing] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("Enter")]);
  await keyboardListing.waitForLoadState("domcontentloaded");
  assert.equal(keyboardListing.url(), await newLink.getAttribute("href"), "Keyboard activation opens a new listing");
  await keyboardListing.close(); await page.bringToFront();
  await page.waitForFunction(() => document.visibilityState === "visible");
  const wideListing = await existingLink.evaluate(link => {
    const title = link.querySelector(".board-listing-title").getBoundingClientRect(), meta = link.querySelector(".board-listing-meta").getBoundingClientRect();
    return { titleTop: title.top, titleBottom: title.bottom, metaTop: meta.top, metaLeft: meta.left, titleRight: title.right,
      border: getComputedStyle(link.parentElement).borderBottomWidth };
  });
  assert.ok(wideListing.metaTop >= wideListing.titleTop && wideListing.metaTop < wideListing.titleBottom && wideListing.metaLeft > wideListing.titleRight,
    "Wide listings keep role and metadata on one line");
  assert.equal(wideListing.border, "0px", "Expanded listings have no individual divider lines");
  await capture("boards-listings-light");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await capture("boards-listings-dark");
  await page.setViewportSize({ width: 790, height: 620 }); await capture("boards-listings-compact-dark");
  await page.setViewportSize({ width: 620, height: 620 });
  const compactListing = await existingLink.evaluate(link => ({
    titleBottom: link.querySelector(".board-listing-title").getBoundingClientRect().bottom,
    metaTop: link.querySelector(".board-listing-meta").getBoundingClientRect().top,
  }));
  assert.ok(compactListing.metaTop >= compactListing.titleBottom, "Compact listings wrap metadata below the role");
  await capture("boards-listings-narrow-dark");
  await page.setViewportSize({ width: 790, height: 620 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await capture("boards-listings-compact-light");
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, newCount: 59, totalCount: 120 } : board) }));
  await listingSection.getByText("1-50 of 59", { exact: true }).waitFor();
  await newSection.getByRole("button", { name: "Next", exact: true }).click();
  await listingSection.getByText("51-59 of 59", { exact: true }).waitFor();
  assert.equal(await newSection.getByRole("button", { name: "Next", exact: true }).isEnabled(), false);
  await existingSection.getByText("1-50 of 61", { exact: true }).waitFor();
  await existingSection.getByRole("button", { name: "Next", exact: true }).click();
  await existingSection.getByText("51-61 of 61", { exact: true }).waitFor();
  await newSection.getByText("51-59 of 59", { exact: true }).waitFor();
  await page.evaluate(() => { window.boardsQA.listingError = true;
    window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, newCount: 4, totalCount: 7 } : board) }); });
  await newSection.getByRole("alert").waitFor(); await capture("boards-listings-error");
  await page.evaluate(() => { window.boardsQA.listingError = false; });
  await newSection.getByRole("button", { name: "Retry", exact: true }).click();
  await existingSection.getByRole("button", { name: "Retry", exact: true }).click();
  await listingSection.getByRole("link", { name: "Senior Product Manager Slack", exact: true }).waitFor();
  await listingSection.getByRole("button", { name: "Close listings", exact: true }).click();
  assert.equal(await first.getByRole("button", { name: "7 listings checked", exact: true }).evaluate(node => node === document.activeElement), true);
  assert.ok((await page.evaluate(() => window.boardsQA.listingCalls)).every(call => ["new", "existing"].includes(call.filter)), "Inspection never requests unmatched listings");
  const baselineBoard = page.getByRole("article", { name: "Uber", exact: true });
  const baselineTrigger = baselineBoard.getByRole("button", { name: "20 listings checked", exact: true });
  await baselineTrigger.focus(); await page.keyboard.press("Enter");
  const baselineListings = baselineBoard.getByRole("region", { name: "Uber listings", exact: true });
  await baselineListings.getByText("No new listings.", { exact: true }).waitFor();
  assert.equal(await baselineListings.getByRole("link").count(), 20, "A baseline with no discoveries can still be inspected");
  await page.keyboard.press("Escape"); await baselineListings.waitFor({ state: "hidden" });
  assert.equal(await baselineTrigger.evaluate(node => node === document.activeElement), true);
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, totalCount: 20, checkedCount: undefined } : board) }));
  await capture("boards-desktop-light"); await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await capture("boards-desktop-dark"); await page.setViewportSize({ width: 790, height: 620 }); await capture("boards-compact-dark");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await capture("boards-compact-light");
  await page.setViewportSize({ width: 1550, height: 850 });
  for (const platform of ["win32", "darwin"]) {
    await page.evaluate(platform => { window.modelQA.setDatabase({ platform }); }, platform);
    await nav.getByRole("button", { name: "Boards", exact: true }).click();
    await first.waitFor();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await capture("boards-" + platform + "-" + theme);
    }
  }
  await page.evaluate(() => { window.modelQA.setDatabase({ platform: "win32" }); document.documentElement.dataset.theme = "light"; });
  await nav.getByRole("button", { name: "Boards", exact: true }).click();
  await first.getByRole("button", { name: "4 new listings", exact: true }).click(); await listingSection.waitFor();
  const review = first.getByRole("button", { name: "Mark as reviewed", exact: true });
  await review.hover(); await tip.waitFor();
  assert.equal(await tip.textContent(), "Mark as reviewed");
  const reviewBox = await review.boundingBox(), reviewTip = await tip.boundingBox();
  assert.ok(reviewTip.y + reviewTip.height < reviewBox.y, "The review tooltip appears above its icon");
  const discoveryBox = await first.locator(".board-discoveries").boundingBox();
  assert.ok(Math.abs(reviewBox.y - discoveryBox.y) < 6 && reviewBox.x > discoveryBox.x, "The review icon sits beside the discovery link");
  await capture("boards-polish-review-tooltip");
  await page.keyboard.press("Escape"); await tip.waitFor({ state: "hidden" });
  await page.evaluate(() => { window.boardsQA.deferReview = true; window.boardsQA.reviewError = true; });
  await review.click(); await first.locator('.board-review-action[aria-busy="true"] .spin').waitFor();
  assert.equal(await review.isEnabled(), false, "Repeated clicks cannot submit duplicate reviews");
  assert.equal(await first.getByRole("button", { name: "4 new listings", exact: true }).isVisible(), true, "Counts stay visible until the save succeeds");
  await capture("boards-polish-review-saving");
  await page.evaluate(() => window.boardsQA.finishReview());
  await page.getByRole("alert").filter({ hasText: "The review could not be saved" }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.board-review-action')?.disabled);
  assert.equal(await first.getByRole("button", { name: "4 new listings", exact: true }).isVisible(), true);
  assert.equal(await listingSection.isVisible(), true, "A failed review preserves the expanded listings");
  await page.evaluate(() => { window.boardsQA.reviewError = false; });
  await review.click(); await first.locator('.board-review-action[aria-busy="true"] .spin').waitFor();
  await page.evaluate(() => {
    window.boardsQA.sawReviewExit = false;
    document.addEventListener("animationstart", event => { if (event.animationName === "board-review-done") window.boardsQA.sawReviewExit = true; });
    window.boardsQA.finishReview();
  });
  await page.waitForFunction(() => window.boardsQA.sawReviewExit);
  await review.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.boardsQA.reviews), [{ id: "0", through: 10 }, { id: "0", through: 10 }]); await first.getByText("No new", { exact: true }).waitFor();
  await listingSection.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.id === "board-check-0");
  await capture("boards-polish-reviewed");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => { window.boardsQA.deferReview = false; window.boardsQA.sawReviewExit = false;
    window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => index === 0 ? { ...board, newCount: 1 } : board) }); });
  await review.click(); await review.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.boardsQA.sawReviewExit), false, "Reduced motion skips the exit animation");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await first.getByRole("button", { name: "Check for updates" }).click(); await first.getByText("Reading page 2").waitFor();
  assert.equal(await first.locator(".board-match-total").count(), 0, "Current progress replaces the old count during a recheck");
  assert.equal(await first.locator(".board-update-summary > :nth-child(2)").textContent(), "Reading page 2");
  assert.equal(await first.getByRole("button", { name: "Edit Slack board" }).isEnabled(), false); await capture("boards-checking");
  await first.getByRole("button", { name: "Stop check" }).click(); await first.getByRole("button", { name: "Check for updates" }).waitFor();
  await first.getByRole("button", { name: "20 listings checked", exact: true }).waitFor();
  await first.getByRole("button", { name: "Check for updates" }).click();
  await page.evaluate(() => window.boardsQA.set({ progress: [], boards: window.boardsQA.get().boards.map((board, index) => ({ ...board,
    totalCount: [19, 1, 0][index], newCount: [2, 1, 0][index], error: "", lastCheckId: 20 + index, lastCheckedAt: "2026-11-05T16:30:00Z" })) }));
  await first.getByRole("button", { name: "2 new listings", exact: true }).waitFor(); await first.getByRole("button", { name: "19 listings checked", exact: true }).waitFor();
  const second = page.getByRole("article", { name: "Uber", exact: true });
  await second.getByRole("button", { name: "1 new listing", exact: true }).waitFor(); await second.getByRole("button", { name: "1 listing checked", exact: true }).waitFor();
  await third.getByRole("button", { name: "0 listings checked", exact: true }).waitFor();
  assert.equal(await third.getByRole("button", { name: /new listings?/ }).count(), 0, "Zero matches never show a discovery link");
  await third.getByRole("button", { name: "0 listings checked", exact: true }).click();
  const emptyListings = third.getByRole("region", { name: "Meta listings", exact: true });
  await emptyListings.getByText("No existing listings checked.", { exact: true }).waitFor();
  assert.equal(await emptyListings.getByRole("link").count(), 0);
  await emptyListings.getByRole("button", { name: "Close listings" }).click();
  await capture("boards-updated-counts");
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => ({ ...board,
    error: index === 0 || index === 2 ? "This careers website is temporarily unavailable. Try again later. Your last successful check is unchanged." : "",
    ...(index === 2 ? { lastCheckedAt: "", lastCheckId: 0 } : {}) })) }));
  await first.getByRole("button", { name: "2 new listings", exact: true }).waitFor();
  await first.getByRole("button", { name: "Check incomplete", exact: true }).waitFor();
  await first.getByRole("button", { name: "19 listings checked", exact: true }).waitFor();
  await third.getByRole("button", { name: "Check incomplete", exact: true }).waitFor();
  assert.equal(await third.locator(".board-match-total").count(), 0, "A failed first check has no successful count");
  await capture("boards-error-with-new");
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => ({ ...board, error: "", lastCheckId: 20 + index, lastCheckedAt: "2026-11-05T16:30:00Z" })) }));
  await page.evaluate(() => window.boardsQA.set({ dirty: true, error: "Boards changes are saved on this computer. Use Retry save when OneDrive is ready." }));
  await page.locator(".boards-save-pending").waitFor();
  assert.equal(await first.getByRole("button", { name: "Check for updates" }).isEnabled(), false); await capture("boards-recovery");
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await page.locator(".boards-save-pending").waitFor({ state: "hidden" });
  assert.equal(await first.getByRole("button", { name: "Check for updates" }).isEnabled(), true);
  await page.getByRole("button", { name: "Check all", exact: true }).click(); assert.equal((await page.evaluate(() => window.boardsQA.get().progress)).length, 3);
  await page.getByRole("button", { name: "Stop all", exact: true }).click();
  await page.getByRole("button", { name: "Check all", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.boardsQA.get().progress.length), 0);
  const savedBoards = await page.evaluate(() => structuredClone(window.boardsQA.get().boards));
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => ({ ...board,
    newCount: 0, error: "", instructions: index === 0
      ? "Only track Product Manager or Senior Product Manager roles. Ignore Principal, Staff, Director, Sr Manager and Group roles. ".repeat(10).trim()
      : index === 2 ? "Look under the Product heading for product manager roles." : "" })) }));
  await third.locator(".board-instructions-indicator svg").waitFor();
  assert.equal(await page.locator(".board-instructions-indicator svg").count(), 2, "Only boards with instructions have a pencil");
  for (const width of [1550, 1325, 1050, 790]) {
    await page.setViewportSize({ width, height: width === 790 ? 620 : 850 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.querySelector(".desktop-workspace").scrollTop = 0; }, theme);
      await capture("boards-instructions-" + width + "-" + theme);
      const heights = await page.locator(".board-row").evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height));
      assert.ok(Math.max(...heights) - Math.min(...heights) < 1, "Instruction length does not change row height");
      const pencil = await first.locator(".board-instructions-indicator").evaluate(node => ({
        text: node.title, diameter: node.querySelector("svg").getBoundingClientRect().width,
        background: getComputedStyle(node).backgroundColor,
      }));
      assert.ok(pencil.text.startsWith("Only track Product Manager"));
      assert.ok(pencil.diameter > 0 && pencil.diameter <= 16);
      assert.equal(pencil.background, "rgba(0, 0, 0, 0)");
    }
  }
  await page.evaluate(() => window.boardsQA.set({ boards: window.boardsQA.get().boards.map((board, index) => ({ ...board, newCount: index === 0 ? 2 : 0 })),
    progress: [{ boardId: "1", requestId: "1", phase: "reading", message: "Finding the job results" }, { boardId: "2", requestId: "2", phase: "queued", message: "Waiting to check" }] }));
  for (const width of [1550, 1325, 1050, 790]) {
    await page.setViewportSize({ width, height: width === 790 ? 620 : 850 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.querySelector(".desktop-workspace").scrollTop = 0; }, theme);
      await capture("boards-polish-mixed-" + width + "-" + theme);
    }
  }
  await page.evaluate(() => window.boardsQA.set({ progress: [] }));
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await first.getByRole("button", { name: "Edit Slack board" }).click();
  await page.locator(".boards-list .boards-editor").waitFor();
  assert.equal(await first.count(), 0, "The editor replaces its board row");
  await capture("boards-instructions-edit");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.evaluate(boards => window.boardsQA.set({ boards }), savedBoards);
  await page.evaluate(() => window.boardsQA.set({ runs: [{ boardId: "0", status: "paused", found: 12, modelCalls: 60,
    message: "The check reached its reading limit. Resume to continue.", updatedAt: "2026-11-07T12:00:00Z", canResume: true, criteriaPending: true }] }));
  await first.getByRole("button", { name: "Resume check", exact: true }).waitFor();
  await first.getByRole("button", { name: "12 found so far", exact: true }).click();
  await page.getByRole("region", { name: "Slack partial results", exact: true }).getByText("Tracking instructions will be applied", { exact: false }).waitFor();
  assert.equal(await first.locator(".board-partial-listings li").count(), 12);
  for (const width of [1325, 790]) {
    await page.setViewportSize({ width, height: 850 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.querySelector(".desktop-workspace").scrollTop = 0; }, theme);
      await capture("boards-thorough-partial-" + width + "-" + theme);
    }
  }
  await first.getByRole("button", { name: "Close partial results", exact: true }).click();
  await first.getByRole("button", { name: "Resume check", exact: true }).click();
  assert.equal((await page.evaluate(() => window.boardsQA.options)).resume, true);
  await page.evaluate(() => window.boardsQA.set({ progress: [], runs: [] }));
  await first.getByRole("button", { name: "Edit Slack board", exact: true }).click();
  await page.getByRole("button", { name: "Thorough recheck", exact: true }).click();
  assert.equal((await page.evaluate(() => window.boardsQA.options)).thorough, true);
  await page.evaluate(() => window.boardsQA.set({ progress: [] }));
  const beforeRemoval = await page.evaluate(() => structuredClone(window.boardsQA.get().boards));
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; document.querySelector(".desktop-workspace").scrollTop = 0; });
  const removeSlack = first.getByRole("button", { name: "Remove Slack board", exact: true });
  const removeDialog = page.getByRole("dialog", { name: "Remove Slack?", exact: true });
  await removeSlack.click(); await removeDialog.waitFor();
  assert.deepEqual(await page.evaluate(() => window.boardsQA.removals), [], "Opening confirmation does not remove anything");
  assert.equal(await removeDialog.getByRole("button", { name: "Cancel", exact: true }).evaluate(node => node === document.activeElement), true);
  const anchor = await removeSlack.boundingBox(), bubble = await removeDialog.boundingBox();
  assert.ok(Math.abs(bubble.x + bubble.width - anchor.x - anchor.width) < 2 && bubble.y >= anchor.y + anchor.height && bubble.y - anchor.y - anchor.height < 12,
    "Confirmation is anchored beside the clicked X");
  await capture("boards-remove-light");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await capture("boards-remove-dark");
  await removeDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await removeDialog.waitFor({ state: "hidden" });
  assert.equal(await removeSlack.evaluate(node => node === document.activeElement), true, "Cancel restores focus to the X");
  await page.keyboard.press("Enter"); await removeDialog.waitFor(); await page.keyboard.press("Escape");
  await removeDialog.waitFor({ state: "hidden" });
  assert.equal(await removeSlack.evaluate(node => node === document.activeElement), true, "Escape restores focus to the X");
  await removeSlack.click(); await removeDialog.waitFor(); await page.locator(".boards-title").click();
  await removeDialog.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.boardsQA.removals), [], "Cancel, Escape and outside clicks never delete a board");
  await removeSlack.click(); await removeDialog.waitFor();
  await removeDialog.getByRole("button", { name: "Remove", exact: true }).focus(); await page.keyboard.press("Tab");
  await removeDialog.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 790, height: 400 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await removeSlack.click(); await removeDialog.waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const smallAnchor = await removeSlack.boundingBox(), smallBubble = await removeDialog.boundingBox();
  assert.ok(smallBubble.y >= 12 && smallBubble.y + smallBubble.height <= 388 && smallBubble.x >= 12 && smallBubble.x + smallBubble.width <= 778,
    "The confirmation stays inside a small window");
  if (smallAnchor.y + smallAnchor.height + 8 + smallBubble.height <= 388) {
    assert.ok(smallBubble.y >= smallAnchor.y + smallAnchor.height && smallBubble.y - smallAnchor.y - smallAnchor.height <= 12,
      "The confirmation stays beside the X when there is room below it");
  } else if (smallAnchor.y - smallBubble.height - 8 >= 12) {
    assert.ok(smallBubble.y + smallBubble.height <= smallAnchor.y && smallAnchor.y - smallBubble.y - smallBubble.height <= 12,
      "The confirmation flips above the X when the lower edge has too little room");
  }
  await capture("boards-remove-compact");
  await removeDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => { window.boardsQA.deferRemove = true; window.boardsQA.removeError = true; });
  await removeSlack.click(); await removeDialog.getByRole("button", { name: "Remove", exact: true }).click();
  await removeDialog.getByRole("button", { name: "Removing", exact: true }).waitFor();
  assert.equal(await removeDialog.getByRole("button", { name: "Removing", exact: true }).getAttribute("aria-disabled"), "true");
  await removeDialog.getByRole("button", { name: "Removing", exact: true }).click({ force: true });
  assert.deepEqual(await page.evaluate(() => window.boardsQA.removals), ["0"], "Removal submits once while pending");
  await page.evaluate(() => window.boardsQA.finishRemove());
  await page.getByRole("alert").filter({ hasText: "The board could not be removed" }).waitFor();
  await removeDialog.getByRole("button", { name: "Remove", exact: true }).waitFor();
  assert.equal(await first.isVisible(), true, "A failed removal preserves the board and allows retry");
  await page.evaluate(() => { window.boardsQA.deferRemove = false; window.boardsQA.removeError = false; });
  await removeDialog.getByRole("button", { name: "Remove", exact: true }).click();
  await first.waitFor({ state: "hidden" }); await removeDialog.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.boardsQA.get().boards.map(board => board.id)), ["1", "2"], "Only the confirmed board is removed");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Remove Uber board");
  await page.evaluate(boards => window.boardsQA.set({ boards }), beforeRemoval);
  await page.setViewportSize({ width: 1325, height: 850 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  const syncHint = page.getByText("Quit Zebby and let both files sync before switching computers.", { exact: true });
  await page.getByRole("heading", { name: "Your data", exact: true }).waitFor();
  await page.getByText("Work-boards.sqlite", { exact: true }).waitFor();
  assert.equal(await syncHint.count(), 0);
  await capture("boards-settings-spacing");
  const automatic = page.getByRole("checkbox", { name: "Automatically try a thorough check", exact: true });
  assert.equal(await automatic.isVisible(), false);
  await openSettingsSection(page, "Boards");
  assert.equal(await page.getByRole("button", { name: "Open database", exact: true }).isVisible(), false);
  assert.equal(await automatic.isChecked(), true);
  await automatic.press("Space");
  assert.equal(await automatic.isChecked(), false);
  assert.equal((await page.evaluate(() => window.boardsQA.get().readerSettings)).automaticThorough, false);
  await page.getByText("Automatically try a thorough check", { exact: true }).click();
  assert.equal(await automatic.isChecked(), true);
  await page.getByText("Reading limits", { exact: true }).click();
  await page.getByRole("combobox", { name: "Time per attempt", exact: true }).selectOption("30");
  await page.getByRole("combobox", { name: "Model requests per attempt", exact: true }).selectOption("120");
  assert.equal((await page.evaluate(() => window.boardsQA.get().readerSettings)).modelCalls, 120);
  await openSettingsSection(page, "Your data");
  await openSettingsSection(page, "Boards");
  assert.equal(await page.getByRole("combobox", { name: "Time per attempt", exact: true }).inputValue(), "30");
  assert.equal(await page.getByRole("combobox", { name: "Model requests per attempt", exact: true }).inputValue(), "120");
  for (const width of [1325, 790]) {
    await page.setViewportSize({ width, height: 850 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.locator(".board-reader-settings").scrollIntoViewIfNeeded(); await capture("boards-thorough-settings-" + width + "-" + theme);
    }
  }
  await page.setViewportSize({ width: 1550, height: 850 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("main", { name: "Plan", exact: true }).waitFor();
  await nav.getByRole("button", { name: "Boards", exact: true }).click();
  await first.getByRole("button", { name: "Slack", exact: true }).click();
  await listingSection.getByRole("link", { name: "Senior Product Manager Slack", exact: true }).waitFor();
  assert.equal(await listingSection.getByRole("button", { name: /^Plan / }).count(), 0);
  await first.locator(".board-date time").click();
  await listingSection.waitFor({ state: "hidden" });
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("main", { name: "Plan", exact: true }).waitFor();
  await page.clock.setFixedTime(originalClock);
}
