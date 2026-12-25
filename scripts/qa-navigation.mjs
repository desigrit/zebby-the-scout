import assert from "node:assert/strict";

export function settingsSections(page) {
  return page.getByRole("navigation", { name: "Settings sections", exact: true });
}

export async function openSettingsSection(page, name) {
  const sections = settingsSections(page);
  const button = sections.getByRole("button", { name, exact: true });
  await button.click();
  assert.equal(await button.getAttribute("aria-current"), "page", `Settings opens ${name}`);
  assert.equal(await sections.locator('[aria-current="page"]').count(), 1);
  const panel = page.locator(".settings-pane:visible");
  assert.equal(await panel.count(), 1, "Only the selected settings are visible");
  assert.equal(await button.getAttribute("aria-controls"), await panel.getAttribute("id"));
}

export async function openPlanTab(page, name) {
  const tab = page.getByRole("tab", { name, exact: true });
  await tab.click();
  assert.equal(await tab.getAttribute("aria-selected"), "true", `Plan opens ${name}`);
  assert.equal(await page.getByRole("tab", { selected: true }).count(), 1);
  await page.getByRole("tabpanel", { name, exact: true }).waitFor();
}
