// Helpers for driving the plugin's view in Obsidian.

import path from "node:path";
import { browser } from "@wdio/globals";
import { type Color, decodePng } from "./pixels.ts";

export const PLUGIN_ID = "viell-html-page-viewer";
export const VIEW_TYPE = "html-page-viewer";

/** The active tab, to which the other selectors are scoped. */
export const ACTIVE = ".workspace-leaf.mod-active";

/** Whether Obsidian has loaded the plugin. */
export async function isLoaded(): Promise<boolean> {
  return browser.executeObsidian(({ app }, id) => {
    const plugins = (app as unknown as { plugins: { plugins: Record<string, unknown> } }).plugins;
    return id in plugins.plugins;
  }, PLUGIN_ID);
}

/** Opens a vault file in the active tab, reusing its view as Obsidian does. */
export async function openInActiveTab(filePath: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, filePath) => {
    const file = app.vault.getAbstractFileByPath(filePath);
    if (file === null || !("extension" in file)) throw new Error(`No file at ${filePath}`);
    await app.workspace.getLeaf(false).openFile(file as never);
  }, filePath);
}

/** The view type of the active tab. */
export async function activeViewType(): Promise<string | undefined> {
  return browser.executeObsidian(({ app }) =>
    app.workspace.getMostRecentLeaf()?.view.getViewType(),
  );
}

/**
 * Marks the active tab's view object, so that a later {@link isMarkedView}
 * tells whether Obsidian kept the same object.
 */
export async function markActiveView(): Promise<void> {
  await browser.executeObsidian(({ app }) => {
    const view = app.workspace.getMostRecentLeaf()?.view as { e2eMarker?: boolean } | undefined;
    if (view) view.e2eMarker = true;
  });
}

export async function isMarkedView(): Promise<boolean> {
  return browser.executeObsidian(({ app }) => {
    const view = app.workspace.getMostRecentLeaf()?.view as { e2eMarker?: boolean } | undefined;
    return view?.e2eMarker === true;
  });
}

export async function frameSandbox(): Promise<string | null> {
  const frame = await browser.$(`${ACTIVE} iframe.html-page-viewer__frame`);
  await frame.waitForExist();
  return frame.getAttribute("sandbox");
}

export async function clickToolbarButton(text: string): Promise<void> {
  const toolbar = browser.$(`${ACTIVE} .html-page-viewer__toolbar`);
  const button = await toolbar.$(`button=${text}`);
  await button.click();
}

/** Where the run's screenshots and logs go, as wdio.conf.mts says. */
function outputDir(): string {
  const root = path.resolve(import.meta.dirname, "../../..");
  return process.env.E2E_OUTPUT_DIR?.trim() || path.join(root, "test-results", "e2e");
}

export async function saveScreenshot(name: string): Promise<void> {
  const version = browser.getObsidianVersion();
  await browser.saveScreenshot(path.join(outputDir(), "screenshots", `${version}-${name}.png`));
}

/** The vault's folder on disk. */
export async function vaultFolder(): Promise<string> {
  return browser.executeObsidian(
    ({ app }) => (app.vault.adapter as unknown as { basePath: string }).basePath,
  );
}

/** The active tab's frame. */
const FRAME = `${ACTIVE} iframe.html-page-viewer__frame`;

/**
 * Waits until the active tab's frame has loaded its page: the `srcdoc` page
 * has replaced the blank document that the frame starts with, and it has
 * loaded, so every file it asked for has been served or refused.
 */
export async function waitForPage(): Promise<void> {
  await browser.$(FRAME).waitForExist();
  await browser.waitUntil(
    async () =>
      browser.execute((selector) => {
        const frame = document.querySelector<HTMLIFrameElement>(selector);
        const doc = frame?.srcdoc ? frame.contentDocument : null;
        return doc?.URL === "about:srcdoc" && doc.readyState === "complete";
      }, FRAME),
    { timeout: 20_000, timeoutMsg: "the frame's page did not finish loading" },
  );
}

/**
 * Lets the copies that views show from now on load from `origin`, a server of
 * the test's, as well, or no longer with null. Their policy refuses the web
 * (#252), and a file of the vault arrives at once, so an image there that
 * never arrives is how a test keeps a page from loading.
 */
export async function loadFromServer(origin: string | null): Promise<void> {
  await browser.execute((origin) => {
    const state = window as unknown as { e2eSrcdoc?: PropertyDescriptor };
    const own = (state.e2eSrcdoc ??= Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      "srcdoc",
    )!);
    Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
      ...own,
      set(copy: string) {
        own.set!.call(
          this,
          origin === null ? copy : copy.replace("default-src ", `default-src ${origin} `),
        );
      },
    });
  }, origin);
}

/** How many pixels of the active tab's frame show `color`. */
export async function framePixels(color: Color): Promise<number> {
  const frame = await browser.$(`${ACTIVE} iframe.html-page-viewer__frame`);
  const shot = await browser.takeElementScreenshot(await frame.elementId);
  return decodePng(Buffer.from(shot, "base64")).count(color);
}

/** Where a link in the page of the tab that `tab` selects is, once it has stopped moving. */
async function stablePoint(selector: string, tab: string): Promise<{ x: number; y: number }> {
  return browser.executeObsidian(
    async ({ app }, selector, tab) => {
      const frame = document.querySelector<HTMLIFrameElement>(
        `${tab} iframe.html-page-viewer__frame`,
      );
      const target = frame?.contentDocument?.querySelector(selector);
      if (!frame || !target) {
        // Say what the tab shows instead, so that a failure in CI tells a page
        // that has not loaded from a tab that has moved on.
        const view = app.workspace.getMostRecentLeaf()?.view as
          { file?: { path: string } | null; getViewType(): string } | undefined;
        const doc = frame?.contentDocument;
        const page = !frame
          ? "no frame"
          : !doc
            ? "a page it cannot reach"
            : `a page with base ${doc.baseURI} (${doc.readyState})`;
        throw new Error(
          `No ${selector} in the page: the tab shows ${view?.getViewType() ?? "nothing"} ` +
            `${view?.file?.path ?? "without a file"}, with ${page}`,
        );
      }
      target.scrollIntoView({ block: "center" });
      const measure = () => {
        const outer = frame.getBoundingClientRect();
        const inner = target.getBoundingClientRect();
        return {
          x: Math.round(outer.left + inner.left + 4),
          y: Math.round(outer.top + inner.top + inner.height / 2),
        };
      };
      // Text can reflow while fonts load; wait until two measurements agree.
      let point = measure();
      for (let tries = 0; tries < 30; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const next = measure();
        if (next.x === point.x && next.y === point.y) break;
        point = next;
      }
      return point;
    },
    selector,
    tab,
  );
}

/**
 * Clicks a link in the active tab's page, as a user does, with optional
 * modifier keys, or in the page of the tab in Obsidian's main window that
 * `tab` selects. It checks that the click reached the link, and clicks again
 * when the page moved under the pointer.
 */
export async function clickInPage(
  selector: string,
  modifiers: string[] = [],
  tab = ACTIVE,
): Promise<number> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const point = await stablePoint(selector, tab);
    const before = await activeFile();
    await browser.execute(
      (selector, tab) => {
        const frame = document.querySelector<HTMLIFrameElement>(
          `${tab} iframe.html-page-viewer__frame`,
        );
        const state = window as unknown as { e2eHit?: boolean };
        state.e2eHit = false;
        const record = (event: Event) => {
          state.e2eHit ||= (event.target as Element | null)?.closest?.(selector) != null;
        };
        // The window sees the event before the view's listeners on the document,
        // which may replace the frame while the event is still being delivered.
        frame?.contentWindow?.addEventListener("click", record, true);
        frame?.contentWindow?.addEventListener("auxclick", record, true);
      },
      selector,
      tab,
    );
    if (modifiers.length > 0) await browser.action("key").down(modifiers[0]).perform(true);
    await browser.action("pointer").move(point).down().up().perform();
    if (modifiers.length > 0) await browser.action("key").up(modifiers[0]).perform();
    if (await browser.execute(() => (window as unknown as { e2eHit?: boolean }).e2eHit === true))
      return attempt;
    // The listener misses a click that lands on a frame that replaced the one
    // it watches. If the tab has moved on to another file, the click took
    // effect, and clicking again would look for the link in what replaced the
    // page (#77). Otherwise the page is still there, perhaps loading again.
    try {
      await browser.waitUntil(
        async () => {
          const now = await activeFile();
          return now.path !== before.path || now.type !== before.type;
        },
        { timeout: 1000, interval: 100 },
      );
      return attempt;
    } catch {
      await waitForPage();
    }
  }
  throw new Error(`Three clicks at ${selector} missed it`);
}

/**
 * Moves the active tab to a new tab group beside it, with the calls that
 * Obsidian makes when a tab is dropped on another tab group, or to a new
 * window, as the tab's menu does. Either way Obsidian moves the tab's
 * elements, and a frame drops its document and loads its copy again; a
 * source view has none.
 * Given `width`, the tab's view then has that width, in CSS pixels, before the
 * frame lays out its next document, as a tab group of another width gives it.
 */
export async function moveActiveTab(to: "group" | "window", width?: number): Promise<void> {
  await browser.executeObsidian(
    ({ app }, to, width) => {
      const leaf = app.workspace.getMostRecentLeaf()!;
      const frame = leaf.view.containerEl.querySelector<HTMLIFrameElement>("iframe");
      if (frame) {
        frame.dataset.e2eMoved = "";
        if (frame.contentDocument) frame.contentDocument.documentElement.dataset.e2eBefore = "";
      }
      const resize = (): void => {
        if (width !== undefined)
          leaf.view.containerEl
            .querySelector<HTMLElement>(".view-content")
            ?.style.setProperty("width", `${width}px`);
      };
      if (to === "window") {
        app.workspace.moveLeafToPopout(leaf);
        resize();
        return;
      }
      // Not in Obsidian's API types; 1.5.3 and 1.15.1 have them.
      interface Parent {
        children: unknown[];
        removeChild(child: unknown): void;
        insertChild(index: number, child: unknown): void;
        selectTabIndex(index: number): void;
      }
      const moved = leaf as unknown as { parent: Parent; setDimension(size: null): void };
      const split = app.workspace.getLeaf("split", "vertical") as unknown as { parent: Parent };
      moved.parent.removeChild(leaf);
      moved.setDimension(null);
      split.parent.insertChild(-1, leaf);
      split.parent.selectTabIndex(split.parent.children.indexOf(leaf));
      app.workspace.setActiveLeaf(leaf, { focus: true });
      resize();
    },
    to,
    width,
  );
}

/** The active tab's file path and view type. */
export async function activeFile(): Promise<{ path: string | null; type: string | null }> {
  return browser.executeObsidian(({ app }) => {
    const leaf = app.workspace.getMostRecentLeaf();
    const view = leaf?.view as
      { file?: { path: string } | null; getViewType(): string } | undefined;
    return { path: view?.file?.path ?? null, type: view?.getViewType() ?? null };
  });
}
