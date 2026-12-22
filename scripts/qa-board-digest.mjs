import assert from "node:assert/strict";
import path from "node:path";
import { defaultSchedule } from "../shared/board-digest.ts";
import { digestMessage } from "../desktop/board-digest-mail.ts";

export async function checkDigestRenderer(page, nav, output) {
  await page.evaluate(initial => {
    const blank = { schedule: initial, verified: false, next: null, error: "", notice: "", running: false };
    let status = blank;
    Object.assign(window.desktop, {
      boardSchedule: async () => status,
      onBoardSchedule: () => () => {},
      saveBoardSchedule: async (schedule, password) => {
        if (!status.verified && password !== "fixture") throw new Error("Check the app password.");
        status = { ...blank, schedule, verified: true, next: schedule.enabled ? Date.now() + 86400000 : null };
        return status;
      },
      removeBoardSchedule: async () => { status = blank; return status; },
    });
  }, defaultSchedule);
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  const section = page.locator('section[aria-labelledby="digest-heading"]');
  const toggle = section.getByRole("switch");
  await section.getByRole("button", { name: "About scheduled checks" }).focus();
  await page.getByRole("tooltip").filter({ hasText: "PC must be awake" }).waitFor();
  await page.keyboard.press("Escape");
  await toggle.click();
  const time = section.locator('input[type="time"]');
  assert.equal(await time.inputValue(), "11:00");
  const frequency = section.getByRole("combobox", { name: /Frequency/ });
  assert.equal(await frequency.inputValue(), "weekdays");
  await frequency.selectOption("custom");
  await section.getByRole("button", { name: "Saturday" }).click();
  await section.getByRole("textbox", { name: /Email new openings to/ }).fill("reader@example.org");
  await section.getByRole("combobox", { name: /Send with/ }).selectOption("smtp.gmail.com");
  await section.locator('input[type="password"]').fill("fixture");
  if (output) await section.screenshot({ path: path.join(output, "boards-schedule-setup.png") });
  await section.getByRole("button", { name: "Verify and save" }).click();
  await section.getByText("Sending from reader@example.org", { exact: false }).waitFor();
  const saved = await page.evaluate(() => window.desktop.boardSchedule());
  assert.deepEqual(saved.schedule.days, [1,2,3,4,5,6]);
  assert.equal(saved.schedule.smtp.port, 465);
  assert.equal(await section.locator('input[type="password"]').count(), 0);
  await frequency.selectOption("weekdays");
  await section.getByRole("button", { name: "Save schedule" }).click();
  await section.getByText(/Next check/).waitFor();
  if (output) await section.screenshot({ path: path.join(output, "boards-schedule.png") });
  await toggle.click();
  await section.getByRole("button", { name: "Remove schedule" }).click();
  await section.getByRole("button", { name: "Remove", exact: true }).click();
  await section.getByText(/Paused/).waitFor({ state: "hidden" });
  assert.equal((await page.evaluate(() => window.desktop.boardSchedule())).verified, false);
  await nav.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("main", { name: "Plan", exact: true }).waitFor();
  await page.evaluate(() => {
    for (const key of ["boardSchedule","onBoardSchedule","saveBoardSchedule","removeBoardSchedule"]) delete window.desktop[key];
  });

  const mail = await digestMessage({ ...saved.schedule, frequency: "weekdays" }, {
    id: "preview", date: "2026-12-21", checked: 14,
    listings: [
      ["Figma", "Product Manager, Design Systems", "San Francisco, CA"],
      ["Figma", "Product Manager, Developer Tools", "Remote, US"],
      ["Stripe", "Product Manager, Billing", "Seattle, WA"],
      ["Google", "Product Manager, Search", "Mountain View, CA"],
    ].map(([company, title, location], i) => ({ company, title, location, url: "https://example.org/job/" + i })),
  }, path.resolve("desktop-dist"));
  let html = mail.html;
  for (const part of mail.attachments) html = html.replace("cid:" + part.cid, "data:" + part.contentType + ";base64," + part.content.toString("base64"));
  const view = await page.context().browser().newPage();
  try {
    for (const width of [720, 375]) {
      await view.setViewportSize({ width, height: 820 });
      await view.setContent(html);
      assert.equal(await view.locator("a[href^='https://example.org/job/']").count(), 4);
      assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)));
      if (output) await view.screenshot({ path: path.join(output, "boards-digest-" + width + ".png"), fullPage: true });
    }
  } finally { await view.close(); }
}
