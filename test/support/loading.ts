/**
 * Sets a page of a jsdom window back to `loading`, as one whose text is still
 * arriving, or to `interactive`, as one that has its text but has not
 * loaded: as the view meets a frame's page in Chromium, long before its
 * images load. jsdom parses and loads a page by itself, a moment after it is
 * made, sooner or later than the view looks (#233), so this waits for that
 * first. The test then moves the page on with `finishParsing` and
 * `finishLoading`.
 */
export async function rewindLoading(
  page: Document,
  readyState: "loading" | "interactive",
): Promise<void> {
  const win = page.defaultView!;
  if (page.readyState !== "complete")
    await new Promise((resolve) => win.addEventListener("load", resolve, { once: true }));
  Object.defineProperty(page, "readyState", { configurable: true, value: readyState });
}

/**
 * Finishes parsing a page that `rewindLoading` set back to `loading`: it
 * fires `DOMContentLoaded`.
 */
export function finishParsing(page: Document): void {
  Object.defineProperty(page, "readyState", { configurable: true, value: "interactive" });
  page.dispatchEvent(new page.defaultView!.Event("DOMContentLoaded", { bubbles: true }));
}

/** Loads a page that `rewindLoading` set back: its window fires `load`. */
export function finishLoading(page: Document): void {
  const win = page.defaultView!;
  Object.defineProperty(page, "readyState", { configurable: true, value: "complete" });
  win.dispatchEvent(new win.Event("load"));
}
