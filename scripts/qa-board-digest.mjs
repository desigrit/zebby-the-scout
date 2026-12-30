import assert from "node:assert/strict";
import { openSettingsSection } from "./qa-navigation.mjs";
import path from "node:path";
import { defaultSchedule } from "../shared/board-digest.ts";
import { emailRenderer } from "../credits-service/board-email-template.ts";
import { emailArtwork } from "./build-board-email.mjs";

export async function checkDigestRenderer(page, nav, output) {
  await page.evaluate(initial => {
    const blank = { schedule: initial, verified: false, next: null, error: "", notice: "", running: false };
    let status = blank;
    Object.assign(window.desktop, {
      boardSchedule: async () => status,
      onBoardSchedule: () => () => {},
      requestBoardCode: async email => { if (email !== "reader@example.org") throw new Error("Check the address."); },
      saveBoardSchedule: async (schedule, code) => {
        if (!status.verified && code !== "123456") throw new Error("Check the code.");
        status = { ...blank, schedule, verified: true, next: schedule.enabled ? Date.now() + 86400000 : null };
        return status;
      },
      removeBoardSchedule: async () => { status = blank; return status; },
    });
  }, defaultSchedule);
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsSection(page, "Boards");
  const section = page.locator(".settings-pane:visible");
  await section.getByRole("checkbox", { name: "Automatically try a thorough check", exact: true }).waitFor();
  const toggle = section.getByRole("switch", { name: "Automatically check all boards", exact: true });
  assert.equal(await toggle.isChecked(), false);
  await section.getByRole("button", { name: "About scheduled checks" }).focus();
  await page.getByRole("tooltip").filter({ hasText: "PC must be awake" }).waitFor();
  await page.keyboard.press("Escape");
  await toggle.click();
  assert.equal(await toggle.isChecked(), true);
  const time = section.locator('input[type="time"]');
  assert.equal(await time.inputValue(), "11:00");
  const frequency = section.getByRole("combobox", { name: /Frequency/ });
  assert.equal(await frequency.inputValue(), "weekdays");
  await frequency.selectOption("custom");
  await section.getByRole("button", { name: "Saturday" }).click();
  await section.getByRole("textbox", { name: /Email new openings to/ }).fill("reader@example.org");
  await openSettingsSection(page, "Your data");
  await openSettingsSection(page, "Boards");
  assert.equal(await frequency.inputValue(), "custom");
  assert.equal(await section.getByRole("textbox", { name: /Email new openings to/ }).inputValue(), "reader@example.org");
  await section.getByRole("button", { name: "Send code" }).click();
  const code = section.getByRole("textbox", { name: "Verification code" });
  await code.fill("654321");
  await section.getByRole("button", { name: "Verify and save" }).click();
  await section.getByRole("alert").filter({ hasText: "Check the code." }).waitFor();
  await code.fill("123456");
  if (output) await section.screenshot({ path: path.join(output, "boards-schedule-setup.png") });
  await section.getByRole("button", { name: "Verify and save" }).click();
  await section.getByText(/Next check/).waitFor();
  const saved = await page.evaluate(() => window.desktop.boardSchedule());
  assert.deepEqual(saved.schedule.days, [1,2,3,4,5,6]);
  assert.equal(saved.schedule.email, "reader@example.org");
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
    for (const key of ["boardSchedule","requestBoardCode","onBoardSchedule","saveBoardSchedule","removeBoardSchedule"]) delete window.desktop[key];
  });

  const render = emailRenderer(await emailArtwork());
  const sample = {
    id: "preview", date: "2026-12-21", checked: 14,
    listings: [
      ["Figma", "Product Manager, Design Systems", "San Francisco, CA"],
      ["Figma", "Product Manager, Developer Tools", "Remote, US"],
      ["Lyft", "Product Manager, Core Rider", "San Francisco, CA"],
      ["Reddit", "Product Manager, Developer Ecosystem", "Remote, US"],
    ].map(([company, title, location], i) => ({ company, title, location, url: "https://example.org/job/" + i })),
  };
  const view = await page.context().browser().newPage();
  try {
    const role = {company:"Google - Accessibility, App Store", title:"Learn more about Group Product Manager, Commerce, Shopping Core Quality Lead",
      location:"Toronto, ON", url:"https://example.org/job/5"};
    for (const [width, theme, listings, name] of [
      [720, "light", sample.listings, "720"],
      [375, "dark", sample.listings, "375"],
      [720, "light", [role], "single"],
      [375, "dark", [role], "single-dark"],
      [320, "light", [{...role, location:"Remote"}], "remote"],
    ]) {
      const mail = render({ ...saved.schedule, frequency: "weekdays" }, { ...sample, listings }, "https://example.org/unsubscribe");
      let html = mail.html;
      for (const part of mail.attachments) html = html.replaceAll("cid:" + part.content_id, "data:" + part.content_type + ";base64," + part.content);
      await view.emulateMedia({colorScheme: theme});
      await view.setViewportSize({ width, height: 820 });
      await view.setContent(html);
      assert.equal(await view.locator("a[href^='https://example.org/job/']").count(), listings.length);
      assert.equal(await view.locator(".art").count(), name === "remote" ? 0 : 1);
      assert.equal(await view.locator("h1").innerText(),listings.length === 1 ? role.title.slice("Learn more about ".length) : "4 new openings");
      assert.equal(await view.getByRole("link", { name: "Unsubscribe" }).getAttribute("href"), "https://example.org/unsubscribe");
      assert.equal(await view.locator(".small").innerText(), "Monday, December 21");
      assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)));
      if (output) await view.screenshot({ path: path.join(output, "boards-digest-" + name + ".png"), fullPage: true });
    }
  } finally { await view.close(); }
}
