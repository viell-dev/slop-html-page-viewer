import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/dom";
import { DEFAULT_SETTINGS, readSettings } from "../src/settings";
import { button, frame, Harness, sandboxTokens } from "./support/harness";
import type { PluginSettingTab } from "./support/obsidian";

const PAGE = "<!doctype html><title>Report</title><p>Quarterly figures</p>";

/** The settings tab's toggle for the setting named `name`. */
function toggle(tab: PluginSettingTab, name: string): HTMLInputElement {
  const setting = [...tab.containerEl.querySelectorAll(".setting-item")].find(
    (item) => item.querySelector(".setting-item-name")?.textContent === name,
  );
  const input = setting?.querySelector<HTMLInputElement>("input[type=checkbox]");
  assert.ok(input, `a toggle named ${name}`);
  return input;
}

/** Turns a toggle over as a click does, which fires its change event. */
function flip(input: HTMLInputElement): void {
  input.click();
}

describe("readSettings", () => {
  it("keeps today's behavior for a vault without saved settings", () => {
    assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
    assert.deepEqual(readSettings(undefined), DEFAULT_SETTINGS);
    assert.deepEqual(DEFAULT_SETTINGS, {
      themeOn: true,
      wrapSource: true,
      extensions: ["html", "htm"],
    });
  });

  it("reads saved values, and takes the default for one that is missing or of the wrong type", () => {
    assert.deepEqual(readSettings({ themeOn: false, wrapSource: false }), {
      themeOn: false,
      wrapSource: false,
      extensions: ["html", "htm"],
    });
    assert.deepEqual(readSettings({ themeOn: 0, wrapSource: "no" }), DEFAULT_SETTINGS);
    assert.deepEqual(readSettings({ themeOn: false, extra: 1 }), {
      ...DEFAULT_SETTINGS,
      themeOn: false,
    });
    assert.deepEqual(readSettings("not an object"), DEFAULT_SETTINGS);
  });
});

describe("settings in the view", () => {
  it("ignores settings saved for scripts, which pages no longer run (#252)", async () => {
    const saved = { scriptsOn: true, copyLocalFiles: true };
    assert.deepEqual(readSettings(saved), DEFAULT_SETTINGS);
    const harness = await Harness.load(saved);
    const view = harness.newView();
    harness.open(view, "page.html", PAGE);
    assert.deepEqual(sandboxTokens(frame(view)!), ["allow-same-origin"]);
    // The next change of a setting saves only those that there are.
    await (
      harness.plugin as unknown as { updateSettings(change: object): Promise<void> }
    ).updateSettings({ wrapSource: false });
    assert.deepEqual(harness.plugin.saves.at(-1), { ...DEFAULT_SETTINGS, wrapSource: false });
  });

  it("starts new tabs with the theme off when the settings say so, unless the tab chose otherwise", async () => {
    const harness = await Harness.load({ themeOn: false });
    const view = harness.newView();
    harness.open(view, "page.html", PAGE);
    assert.equal(button(view, "Theme OFF").getAttribute("aria-pressed"), "false");

    button(view, "Theme OFF").click();
    const next = harness.newView(view.leaf);
    harness.open(next, "page.html", PAGE);
    assert.equal(button(next, "Theme ON").getAttribute("aria-pressed"), "true");
  });
});

describe("settings tab", () => {
  it("shows the settings and saves a change, which applies to what opens next", async () => {
    const harness = await Harness.load();
    const [tab] = harness.plugin.settingTabs;
    assert.ok(tab, "the plugin adds a settings tab");
    // Obsidian shows the tab in its settings window; a checkbox outside a
    // document fires no change event.
    document.body.append(tab.containerEl);
    tab.display();
    const theme = toggle(tab, "Theme in new tabs");
    assert.equal(theme.checked, true);

    const open = harness.newView();
    harness.open(open, "open.html", PAGE);
    flip(theme);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(harness.plugin.saves.at(-1), {
      themeOn: false,
      wrapSource: true,
      extensions: ["html", "htm"],
    });

    // The open tab keeps what it shows; a new tab follows the settings.
    assert.ok(button(open, "Theme ON"));
    const fresh = harness.newView();
    harness.open(fresh, "fresh.html", PAGE);
    assert.ok(button(fresh, "Theme OFF"));

    tab.display();
    assert.equal(toggle(tab, "Theme in new tabs").checked, false);
    assert.deepEqual(
      [...tab.containerEl.querySelectorAll(".setting-item-name")].map((name) => name.textContent),
      ["Theme in new tabs", "Wrap long lines in the source view", "File extensions"],
      "display() replaces what it showed",
    );
    tab.containerEl.remove();
  });
});

describe("wrapping in the source view", () => {
  it("wraps long lines by default, and follows the setting at once in an open view", async () => {
    const harness = await Harness.load();
    const view = harness.newView();
    harness.open(view, "page.html", PAGE);
    button(view, "Source").click();
    const source = (): HTMLElement | null =>
      view.contentEl.querySelector(".html-page-viewer__source");
    assert.equal(source()?.classList.contains("is-wrapped"), true);

    const [tab] = harness.plugin.settingTabs;
    document.body.append(tab.containerEl);
    tab.display();
    flip(toggle(tab, "Wrap long lines in the source view"));
    assert.equal(source()?.classList.contains("is-wrapped"), false);
    tab.containerEl.remove();
  });

  it("starts unwrapped when the settings say so", async () => {
    const harness = await Harness.load({ wrapSource: false });
    const view = harness.newView();
    harness.open(view, "page.html", PAGE);
    button(view, "Source").click();
    assert.equal(
      view.contentEl.querySelector(".html-page-viewer__source")?.classList.contains("is-wrapped"),
      false,
    );
  });
});
