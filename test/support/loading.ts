/**
 * Has a page of a jsdom window read as one that has its text but has not
 * loaded, as the view sees a frame's page in Chromium long before its images
 * load. jsdom loads a page by itself, a moment after it is made, sooner or
 * later than the view looks (#233), so this waits for that, and the test
 * fires the page's `load` when it chooses.
 */
export async function stillLoading(page: Document): Promise<void> {
  const win = page.defaultView!;
  if (page.readyState !== "complete")
    await new Promise((resolve) => win.addEventListener("load", resolve, { once: true }));
  Object.defineProperty(page, "readyState", { configurable: true, value: "interactive" });
}

/** Fires the `load` of a page that `stillLoading` held back. */
export function finishLoading(page: Document): void {
  const win = page.defaultView!;
  Object.defineProperty(page, "readyState", { configurable: true, value: "complete" });
  win.dispatchEvent(new win.Event("load"));
}
