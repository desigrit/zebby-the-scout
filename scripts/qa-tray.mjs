import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "playwright-core";
import { openSettingsSection } from "./qa-navigation.mjs";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("This test runs on isolated GitHub runners.");
const profile = await mkdtemp(path.join(tmpdir(), "zebby-tray-"));
const env = { ...process.env, PM_TRACKER_TEST_USER_DATA: profile };
delete env.ELECTRON_RUN_AS_NODE;
const launch = (...flags) => _electron.launch({ args: [process.cwd(), ...flags], env, timeout: 60_000 });
let instance;
const reopen = () => instance.evaluate(({ app }) => { app.emit("second-instance", {}, []); });
const closeWindow = () => instance.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
const metrics = () => instance.evaluate(({ app, BrowserWindow }) => {
  const processes = app.getAppMetrics();
  const mib = field => Math.round(processes.reduce((total, info) => total + (info.memory[field] || 0), 0) / 1024);
  return { windows: BrowserWindow.getAllWindows().length, renderers: processes.filter(info => info.type === "Tab").length,
    workingSetMiB: mib("workingSetSize"), privateMiB: mib("privateBytes") };
});
const setting = page => page.getByRole("switch", { name: "Keep Zebby running in the system tray when I close it", exact: true });
async function preferences(page) {
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsSection(page, "Preferences");
  await setting(page).waitFor();
}
async function toggle(page, value) {
  await setting(page).click();
  await page.locator('.startup-options button:first-of-type:enabled[aria-checked="' + value + '"]').waitFor();
  assert.equal(JSON.parse(await readFile(path.join(profile, "settings.json"), "utf8")).keepInTray, value);
}

try {
  instance = await launch();
  let page = await instance.firstWindow();
  await preferences(page);
  assert.equal(await setting(page).isChecked(), true);
  if (process.platform === "win32") {
    // Exercise the actual registry-backed API on a disposable runner.
    assert.equal(await page.evaluate(() => window.desktop.loginStartup()), false);
    try {
      assert.equal(await page.evaluate(() => window.desktop.loginStartup(true)), true);
      assert.equal(await page.evaluate(() => window.desktop.loginStartup()), true);
    } finally {
      assert.equal(await page.evaluate(() => window.desktop.loginStartup(false)), false);
    }
  }
  // Capture the actual menu supplied to Electron when re-enabling the tray.
  await instance.evaluate(({ Tray }) => {
    const original = Tray.prototype.setContextMenu;
    Tray.prototype.setContextMenu = function (menu) {
      globalThis.testTrayMenu = menu;
      return original.call(this, menu);
    };
  });
  await toggle(page, false);
  await toggle(page, true);
  const menu = await instance.evaluate(() => globalThis.testTrayMenu.items.filter(item => item.type !== "separator")
    .map(item => [item.label, item.enabled]));
  assert.deepEqual(menu, [["Open Zebby", true], ["Check all boards", false], ["Quit Zebby", true]]);
  // Preserve an open editor, including typed text, across a close and an immediate reopen.
  await page.evaluate(() => {
    const dialog = document.body.appendChild(document.createElement("dialog"));
    dialog.id = "qa-draft";
    dialog.appendChild(document.createElement("input")).value = "Still editing";
    dialog.showModal();
  });
  await closeWindow();
  await delay(1600);
  assert.equal(await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()), false);
  await reopen();
  assert.equal(await page.locator("#qa-draft input").inputValue(), "Still editing");
  await page.evaluate(() => document.querySelector("#qa-draft").remove());
  const foreground = await metrics();
  const closed = page.waitForEvent("close", { timeout: 15_000 });
  await closeWindow();
  await closed;
  await delay(1700);
  const background = await metrics();
  console.log("Tray memory (process totals)", JSON.stringify({ foreground, background }));
  assert.ok(foreground.renderers > 0);
  assert.equal(background.windows, 0);
  assert.equal(background.renderers, 0);
  const restored = instance.waitForEvent("window");
  await instance.evaluate(() => { globalThis.testTrayMenu.items[0].click(); });
  page = await restored;
  await setting(page).waitFor();
  assert.equal(await setting(page).isChecked(), true);
  const quit = instance.waitForEvent("close");
  await instance.evaluate(() => { setTimeout(() => globalThis.testTrayMenu.items.at(-1).click(), 100); });
  await quit;
  instance = undefined;

  instance = await launch("--zebby-login");
  await delay(2200);
  const atLogin = await metrics();
  console.log("Sign-in memory", JSON.stringify(atLogin));
  assert.equal(atLogin.windows, 0);
  assert.equal(atLogin.renderers, 0);
  await reopen();
  page = await instance.firstWindow();
  await preferences(page);
  await toggle(page, false);
  const exited = instance.waitForEvent("close");
  await closeWindow();
  await exited;
  instance = undefined;

  instance = await launch("--zebby-login");
  page = await instance.firstWindow();
  await preferences(page);
  assert.equal(await setting(page).isChecked(), false);
  console.log("Tray defaults, menu, draft, release, reopen, quit, sign-in and opt-out passed.");
} finally {
  if (instance) await instance.close().catch(() => {});
}
