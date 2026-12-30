import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { App } from "electron";

export const loginFlag = "--zebby-login";
export const keepsRunning = (preference?: boolean) => preference !== false;

type LoginApp = Pick<App, "getLoginItemSettings" | "setLoginItemSettings">;
type StartupCommand = "get" | "enable" | "disable";

async function runStartupTask(command: StartupCommand) {
  const result = await promisify(execFile)(path.join(process.resourcesPath, "ZebbyStartup.exe"), [command],
    { windowsHide: true, timeout: 10_000 });
  return result.stdout.trim();
}

// The operating system owns this setting. A saved preference can become stale
// as soon as someone changes Startup Apps or Login Items outside Zebby.
export async function loginStartup(application: LoginApp, platform: NodeJS.Platform, store: boolean,
  requested?: boolean, runTask: (command: StartupCommand) => Promise<string> = runStartupTask) {
  if (requested !== undefined && typeof requested !== "boolean") throw new Error("Choose a valid startup setting.");
  if (store) {
    const state = await runTask(requested === undefined ? "get" : requested ? "enable" : "disable")
      .catch(() => { throw new Error("Check Zebby in Windows Settings > Apps > Startup."); });
    if (!["Enabled", "EnabledByPolicy", "Disabled", "DisabledByPolicy", "DisabledByUser"].includes(state))
      throw new Error("Windows could not read the startup setting.");
    const actual = state === "Enabled" || state === "EnabledByPolicy";
    if (requested !== undefined && actual !== requested)
      throw new Error(state.endsWith("ByPolicy") ? "Your organization controls this setting." : "Turn on Zebby in Windows Settings > Apps > Startup.");
    return actual;
  }
  if (platform === "darwin") {
    if (requested !== undefined) application.setLoginItemSettings({ openAtLogin: requested });
    const { openAtLogin, status } = application.getLoginItemSettings();
    const actual = openAtLogin && status !== "requires-approval";
    if (requested !== undefined && actual !== requested)
      throw new Error("Check Zebby in System Settings > General > Login Items.");
    return actual;
  }
  if (platform !== "win32") throw new Error("Starting at sign-in is unavailable on this system.");
  const options = { path: process.execPath, args: [loginFlag] };
  // Electron's openAtLogin only checks the default app ID. Named entries are
  // in launchItems, already filtered by executable and OS Startup approval.
  const namedEntry = () => application.getLoginItemSettings(options).launchItems
    .find(item => item.name === "Zebby" && item.scope === "user");
  if (requested !== undefined) {
    if (requested && namedEntry()?.enabled === false) throw new Error("Turn on Zebby in Windows Settings > Apps > Startup.");
    application.setLoginItemSettings({ ...options, name: "Zebby", openAtLogin: requested, enabled: true });
  }
  const actual = namedEntry()?.enabled === true;
  if (requested !== undefined && requested !== actual) throw new Error("Check Zebby in Windows Settings > Apps > Startup.");
  return actual;
}
