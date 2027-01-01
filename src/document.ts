// Prepares the copy of a page that the rendered view shows, so that the
// page's local files load as they would next to it on disk. The file itself is
// never changed.
//
// The view renders the copy through `srcdoc`, which inherits Obsidian's
// Content Security Policy. That policy only allows inline styles, so each
// stylesheet the page links from the vault is copied into a <style> element,
// with its own references made absolute. A <base> at the page's folder lets
// every other reference resolve as it would from the file, and a policy of the
// copy's own keeps Obsidian's resource URLs inside the vault and loads nothing
// from the web.

import {
  cssDeclarationsEnd,
  cssEnd,
  cssImports,
  cssTokens,
  scanReferences,
  scanTokens,
  type CssImport,
  type CssToken,
  type ImportConditions,
} from "./css";
import { READING_STYLE_ID } from "./reading";
import { finish, type Steps, Turns } from "./turns";

/** What the view knows about the page and its vault. */
export interface PageContext {
  /** The page's resource URL, without a query. */
  readonly pageUrl: string;
  /** The vault root's resource URL, ending in a slash. */
  readonly vaultUrl: string;
  /**
   * Reads a vault file's text by its vault path, or returns null if there is
   * none. A file whose read fails is left out, as one that is missing. The
   * text has no byte order mark, as Obsidian's reads give it and as browsers
   * decode a stylesheet: CSS would read one as part of a name, which starts a
   * rule, so a stylesheet's imports after it would not count.
   */
  read(path: string): Promise<string | null>;
  /** Whether a file or folder exists at a vault path. */
  exists?(path: string): boolean;
  /**
   * The vault path of the file that Obsidian's link resolution finds for a
   * link text in this page, or null. With `exists`, it lets references that
   * do not resolve as paths name a file as Obsidian's own links do.
   */
  locate?(linktext: string): string | null;
  /**
   * Whether the host's Chromium applies an import's support conditions. By
   * default, whether its `CSSImportRule` has `supportsText`, which Chromium
   * added with them (`hostImportSupports`).
   */
  readonly importSupports?: boolean;
}

/**
 * Whether this window's Chromium applies the support conditions of an
 * import, `supports()`. Chromium 150 (Obsidian 1.15.1) does, and Chromium 114
 * (Obsidian 1.5.3) does not (`hostConditions`).
 */
function hostImportSupports(): boolean {
  const rule = (window as { CSSImportRule?: { prototype: object } }).CSSImportRule;
  return rule !== undefined && "supportsText" in rule.prototype;
}

/**
 * An import's conditions as the host's Chromium reads them. One that does not
 * apply support conditions reads `supports()` as the start of the media query
 * list: a condition that is never true, whatever is in it, so that the import
 * applies only where the rest of the list matches without it (#151).
 */
function hostConditions(conditions: ImportConditions, context: PageContext): ImportConditions {
  const { layer, supports, media } = conditions;
  if (supports === null || (context.importSupports ?? hostImportSupports())) return conditions;
  return { layer, supports: null, media: `supports(${supports}) ${media ?? ""}`.trimEnd() };
}

/** The deepest chain of stylesheet imports that is followed. */
const MAX_IMPORT_DEPTH = 8;

/**
 * A page's limits on its vault stylesheets (`StylesheetBudget`): how many
 * links and imports of them preparation follows, and how much of their text,
 * in UTF-16 code units, the copy takes in: a stylesheet's file text when it
 * is followed, with what preparing adds to it (`StylesheetBudget.add`), and
 * its prepared text, as copied, for each repeat of the page's own link or
 * import of it that gets that text again. The addresses and tooltips that
 * preparing adds to the page's own markup count too (#184). What else it adds
 * there is not counted, as it is at most about as long as the markup that it
 * is for: what closes a page's own stylesheets, the marks of declared shadow
 * roots, and the tags of `<style>` elements in place of links. The depth limit
 * bounds an import chain, not how many imports each stylesheet has, so without these
 * the work and the copy would grow with that number raised to the depth
 * (#154). Web pages load a median of 7 stylesheets with 68 KB of CSS, and 22
 * with 256 KB at the 90th percentile (HTTP Archive's Web Almanac, 2022).
 * Preparing a copy in Obsidian took 5 to 12 s for 16 million characters of
 * stylesheets, and 0.1 to 0.85 s for 1,000 small ones with ten imports each,
 * but 3 to 8 s for 10,000 of them. Obsidian responds meanwhile (`Turns`), but
 * not while the frame then parses each `<style>` of the copy.
 */
export const STYLESHEET_COUNT_LIMIT = 1_000;
export const STYLESHEET_TEXT_LIMIT = 16_000_000;

/**
 * How much text, in UTF-16 code units, a page's preparation scans and
 * rewrites for stylesheets whose own text, rewritten, then does not fit in
 * the text limit, a page's own `<style>` whose imports would not fit among
 * them, measured as the length that each one's text had reached when
 * preparing it stopped (`StylesheetBudget.refuse`). Each stylesheet's
 * rewriting stops once it passes what remains of this limit and the text
 * limit (`StylesheetBudget.rewriteRoom`), so that it reaches at most that and
 * one rewrite more. The text that closes a stylesheet file is counted in one
 * step, once the file has been scanned, which `take` allows when the file's
 * own text fits. So the last such stylesheet can pass this limit by as much
 * as its own length: a file of 16 million unclosed `{`, closed by as many
 * `}`, spends it alone. Twice the text limit leaves the page's other
 * stylesheets as much again after one that reaches the whole text limit, as
 * one too large to read leaves them the whole limit. Once it is spent, no
 * further stylesheet is copied, also one that would fit. In the unit tests'
 * jsdom stand-in on Windows 11, one stylesheet that reached the limit took
 * 0.3 s with 1,362 URLs and 2.3 to 2.6 s with 190,477, each looked up as a
 * vault path, against 5 to 12 s in Obsidian for 16 million characters of
 * copied stylesheet text (#154, #177).
 */
export const DISCARD_LIMIT = 2 * STYLESHEET_TEXT_LIMIT;

/**
 * Whether a vault file is a stylesheet, by its extension; the copy includes
 * no other file that a page names as one.
 */
function isStylesheetFile(path: string): boolean {
  return /\.css$/i.test(path);
}

/**
 * A stylesheet's text, or null if it cannot be read: a page leaves out a
 * stylesheet that it cannot load, so one that cannot be read is left out too,
 * rather than failing the whole page.
 */
async function readStylesheet(context: PageContext, path: string): Promise<string | null> {
  try {
    return await context.read(path);
  } catch {
    return null;
  }
}

/**
 * A stylesheet prepared for the copy: its text, with its imports replaced
 * (`inlineImports`), and whether it has a `}` outside any block, which a block
 * around it, such as `@media`, would end early.
 */
interface PreparedSheet {
  readonly text: string;
  readonly strayCloser: boolean;
}

/**
 * Text in the block forms of an import's conditions: `@media`, then
 * `@supports`, then `@layer`. The conditions go outside the layer, as CSS
 * Cascade 5 adds an import's layer to the layer order only where its
 * conditions hold: in Obsidian 1.5.3 and 1.15.1, a layer inside `@media`
 * that does not match comes in the order where it is next declared, as an
 * import's layer does, and a layer around `@media` comes where it is (#151).
 */
function blockText(text: string, conditions: ImportConditions): string {
  const { layer, supports, media } = conditions;
  const blocks = [
    media === null ? null : `@media ${media}`,
    supports === null ? null : `@supports (${supports})`,
    layer === null ? null : layer === "" ? "@layer" : `@layer ${layer}`,
  ].filter((block) => block !== null);
  return blocks.map((block) => `${block} {\n`).join("") + text + "\n}".repeat(blocks.length);
}

/**
 * What the copy has in place of an import whose stylesheet it does not take
 * in: one from the web; of a vault file that is missing, cannot be read, is
 * not a `.css` file, imports itself, or lies past the depth or page limits;
 * of one with a `}` outside any block, which would end a block form early;
 * and one with a scope (#151). No such stylesheet loads in the copy
 * (`pagePolicy`), but an import declares its named layer where it is, under its other
 * conditions, whether its stylesheet loads or not (#151, #152). An `@layer`
 * statement does that after other rules too, where an import does not count.
 * An import without a named layer, or with conditions that have no block form
 * (`CssImport`), which never apply, leaves nothing.
 */
function layerDeclaration(conditions: ImportConditions | null): string {
  const layer = conditions?.layer ?? "";
  if (conditions === null || layer === "") return "";
  return blockText(`@layer ${layer};`, { ...conditions, layer: null });
}

/**
 * The vault stylesheets that a page's copy takes in, and what preparing adds
 * to the page's own markup, within the page's limits, which the document and
 * the content of its templates share, in the order they are prepared. Each
 * file is read once, however often the page links or imports it.
 */
class StylesheetBudget {
  private taken = 0;
  private text = 0;
  /** How far preparing has rewritten stylesheets whose text did not fit (`refuse`). */
  private discarded = 0;
  /** How often the limits have kept something out: a stylesheet (`take`), or what `refuse` counts. */
  private refused = 0;
  private readonly reads = new Map<string, Promise<string | null>>();
  private readonly kept = new Map<string, PreparedSheet | null>();
  /** The URLs of stylesheets whose own text, rewritten, did not fit (`refuse`). */
  private readonly unfit = new Set<string>();

  constructor(private readonly context: PageContext) {}

  /** How much more text the copy can take in within the text limit. */
  get room(): number {
    return STYLESHEET_TEXT_LIMIT - this.text;
  }

  /**
   * How long a stylesheet's own text may grow, as it is scanned and
   * rewritten, before preparing it stops (`ownRewrites`): within `room`, and
   * within what remains of `DISCARD_LIMIT`, as the work is discarded if the
   * text does not fit.
   */
  get rewriteRoom(): number {
    return Math.min(this.room, DISCARD_LIMIT - this.discarded);
  }

  /**
   * Takes `length` more characters into the text limit, and returns true,
   * when they fit in `room`; otherwise counts a refusal and takes nothing.
   * Every charge to the text limit comes here: a stylesheet file's text as
   * preparing writes it, closed at its end, with its URLs made absolute or
   * found by name and its imports replaced by what declares their layers
   * (`layerDeclaration`), and what that writing adds to a page's `<style>`
   * whose imports the copy takes in (`ownRewrites`); the blocks of an
   * import's conditions (`inlineImports`); a repeat's prepared text
   * (`sheet`); what serializing the copy adds to stylesheets (`escapes`);
   * and what the page's references made absolute or found by
   * name (`prepareReferences`, `locateCssUrls`, `prepareStyleAttributes`) and
   * its tooltips (`addTooltips`) add to its own markup, as serialized.
   * Callers that build text check `room` as they go, so as to stop early. It
   * only ever adds: what the copy leaves out of a stylesheet's text stays
   * counted, so that the room never grows back.
   */
  add(length: number): boolean {
    if (length > this.room) {
      this.refused++;
      return false;
    }
    this.text += Math.max(0, length);
    return true;
  }

  /**
   * Counts something that the limits kept out of a stylesheet, as `take`
   * counts one it refuses. `discarded` is how long a stylesheet's text had
   * become, scanned and rewritten, when preparing it stopped because it did
   * not fit (`ownRewrites`): that work, done for nothing, takes from
   * `DISCARD_LIMIT`. `url` is such a stylesheet's, which `take` then refuses
   * without preparing it again: the room never grows back, so it would not
   * fit later either.
   */
  refuse(discarded = 0, url?: string): void {
    this.refused++;
    this.discarded += discarded;
    if (url !== undefined) this.unfit.add(url);
  }

  /**
   * The text of a stylesheet at this path and URL to prepare in place of a
   * link or an import of it, or null when the copy does not take it in:
   * when the page has followed as many links and imports as it may, or the
   * stylesheet's text, rewritten, did not fit before (`refuse`), or the file
   * cannot be read, or its text alone does not fit in `rewriteRoom`, which
   * keeps it from being scanned once `DISCARD_LIMIT` is spent. A smaller one
   * after it can still fit, as with the copy limits, while that limit is not
   * spent. It takes nothing from the text limit: `ownRewrites` takes the text
   * as preparing writes it, once that is known to fit. Every call counts, the
   * ones that return null too, a repeat of a remembered refusal among them,
   * and so does a stylesheet whose text the caller then leaves out, so that
   * the count bounds the work, not only the copy. A repeat that `sheet`
   * answers without preparing makes no call.
   */
  async take(path: string, url: string): Promise<string | null> {
    if (this.taken >= STYLESHEET_COUNT_LIMIT) {
      this.refused++;
      return null;
    }
    this.taken++;
    if (this.unfit.has(url)) {
      this.refused++;
      return null;
    }
    let read = this.reads.get(path);
    if (read === undefined) {
      read = readStylesheet(this.context, path);
      this.reads.set(path, read);
    }
    const css = await read;
    if (css === null) return null;
    if (css.length > this.rewriteRoom) {
      this.refused++;
      return null;
    }
    return css;
  }

  /**
   * A stylesheet that the page links, or imports from one of its own `<style>`
   * elements, by its URL: what `prepare` makes of it with `take`, or null when
   * the copy does not take it in. Such a stylesheet is always prepared
   * the same way (`fileSheet`), against its own URL, closed at its end, and
   * with its own file as its only ancestor for the depth and cycle checks, so
   * the result depends only on the URL, unless the limits kept something out
   * of it. A link and an import of the same URL are prepared alike, so they
   * share it.
   *
   * A result that the limits did not touch is kept: a prepared stylesheet, or
   * null for one that cannot be read, which the read cache gives every repeat
   * too. The same key again gets it without preparing it again. It takes
   * nothing from the count, as the page's own links and imports grow only
   * with the page; a prepared stylesheet takes the length of its prepared
   * text, as copied, from the text limit. A page of components that each link
   * the same stylesheet from a shadow root then counts it once (#154). Only
   * these are kept: the imports inside stylesheets are what multiplies.
   */
  async sheet(
    url: string,
    prepare: () => Promise<PreparedSheet | null>,
  ): Promise<PreparedSheet | null> {
    if (!this.kept.has(url)) {
      const refused = this.refused;
      const sheet = await prepare();
      // `prepare` counts everything that the limits keep out of it, so the
      // same count of refusals means that the limits left its result whole.
      if (this.refused === refused) this.kept.set(url, sheet);
      return sheet;
    }
    const kept = this.kept.get(url) ?? null;
    return kept !== null && this.add(kept.text.length) ? kept : null;
  }
}

/** Removes a URL's query and fragment. */
export function withoutQuery(url: string): string {
  return url.replace(/[?#].*$/, "");
}

/** An explicit empty fragment counts too: URL.hash is empty for both page and page#. */
export function isPageFragment(url: URL, pageUrl: string): boolean {
  return url.href.includes("#") && withoutQuery(url.href) === withoutQuery(pageUrl);
}

/**
 * Returns the vault path of a URL inside the vault, or null for any other URL.
 * A URL resolves its own dot segments, so a path that has them once decoded
 * came from encoded slashes, and names no vault file.
 */
export function vaultPath(url: string, vaultUrl: string): string | null {
  const plain = withoutQuery(url);
  if (!plain.startsWith(vaultUrl)) return null;
  try {
    const path = decodeURIComponent(plain.slice(vaultUrl.length));
    if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
    return path === "" ? null : path;
  } catch {
    return null;
  }
}

function resolve(reference: string, base: string): string | null {
  try {
    return new URL(reference, base).href;
  } catch {
    return null;
  }
}

/** The resource URL of a vault path. */
export function resourceUrl(path: string, vaultUrl: string): string {
  return vaultUrl + path.split("/").map(encodeURIComponent).join("/");
}

/**
 * The resource URL of the file a reference names as Obsidian's links do, by
 * name or by a partial path, when its URL leads to a vault path where nothing
 * exists; otherwise null, and the reference stays as it is. The reference's
 * fragment is kept, as for an SVG symbol.
 */
export function locatedUrl(
  reference: string,
  absolute: string,
  context: PageContext,
): string | null {
  if (!context.exists || !context.locate) return null;
  const path = vaultPath(absolute, context.vaultUrl);
  if (path === null || context.exists(path)) return null;
  let linktext: string;
  try {
    linktext = decodeURIComponent(withoutQuery(reference)).replace(/^\/+/, "");
  } catch {
    return null;
  }
  const located = linktext === "" ? null : context.locate(linktext);
  if (located === null) return null;
  const hash = reference.indexOf("#");
  return resourceUrl(located, context.vaultUrl) + (hash === -1 ? "" : reference.slice(hash));
}

/** The origin and path of the vault, as a CSP source expression. */
function vaultSource(vaultUrl: string): string {
  // CSP treats a source that ends in a slash as a path prefix, and compares
  // paths after percent-decoding them, so encoding a character that could end
  // or split the source keeps it matching the same URLs.
  return vaultUrl.replace(
    /[^A-Za-z0-9\-._~!$&()*+=:@/%]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

/**
 * The copy's own policy. Browsers enforce it together with Obsidian's, so it
 * can only restrict further. The page's images, media, and fonts load from
 * inside the vault or from the page itself, as `data:` URLs, and nothing loads
 * from the web (#252). An `<iframe>` shows only a document that the page itself
 * holds, as a `data:` URL or in `srcdoc`, which inherits this policy; another
 * HTML file of the vault would be a document without it. The sandbox already
 * runs no scripts, and this refuses them too.
 */
export function pagePolicy(vaultUrl: string): string {
  return [
    `default-src ${vaultSource(vaultUrl)} data:`,
    "style-src 'unsafe-inline'",
    "script-src 'none'",
    "frame-src data:",
    "object-src 'none'",
  ].join("; ");
}

function cssString(value: string): string {
  return `"${value.replace(/["\\\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)}"`;
}

/**
 * A reference to `url` in the form of `token`: a URL token as `url()`, and a
 * string that names a resource (`cssReferences`) as a string, which keeps the
 * function around it as the page has it.
 */
function referenceText(token: CssToken, url: string): string {
  return token.kind === "url" ? `url(${cssString(url)})` : cssString(url);
}

/**
 * How much work resolving a reference counts as, with looking for its file
 * (`Steps`): tens of tokens.
 */
const RESOLVING = 32;

/**
 * Rewrites the spans of the tokens that name resources (`cssReferences`),
 * preserving all other source text.
 */
function* rewriteCssUrls(
  css: string,
  replace: (written: string, token: CssToken) => string,
  tokens: readonly CssToken[],
): Steps<string> {
  let result = "";
  let cursor = 0;
  for (const token of yield* scanReferences(tokens)) {
    yield RESOLVING;
    result += css.slice(cursor, token.start) + replace(css.slice(token.start, token.end), token);
    cursor = token.end;
  }
  return result + css.slice(cursor);
}

/**
 * A reference (`cssReferences`) made absolute against its stylesheet's URL,
 * or `written`, its text, when it does not resolve.
 */
function absoluteUrl(
  written: string,
  token: CssToken,
  sheetUrl: string,
  context?: PageContext,
): string {
  const reference = token.value;
  // An empty reference or a fragment refers to the document, as in SVG filters.
  if (reference === "" || reference.startsWith("#")) return written;
  const absolute = resolve(reference, sheetUrl);
  if (absolute === null) return written;
  return referenceText(token, (context && locatedUrl(reference, absolute, context)) ?? absolute);
}

/**
 * Makes every reference in a stylesheet (`cssReferences`) absolute, against
 * the stylesheet's own URL, with a reference that does not resolve as a path
 * located by name when the context can (`locatedUrl`).
 */
export function absoluteUrls(
  css: string,
  sheetUrl: string,
  context?: PageContext,
  tokens: readonly CssToken[] = cssTokens(css),
): string {
  return finish(
    rewriteCssUrls(css, (written, token) => absoluteUrl(written, token, sheetUrl, context), tokens),
  );
}

/**
 * A reference (`cssReferences`) pointed at the file that `locatedUrl` finds
 * for it by name, or `written`, its text: a reference that resolves as a
 * path, against `baseUrl`, stays as written.
 */
function locatedToken(
  written: string,
  token: CssToken,
  baseUrl: string,
  context: PageContext,
): string {
  const reference = token.value;
  const absolute =
    reference === "" || reference.startsWith("#") ? null : resolve(reference, baseUrl);
  const located = absolute === null ? null : locatedUrl(reference, absolute, context);
  return located === null ? written : referenceText(token, located);
}

/** How much longer the serialized copy is with `to` in place of `from`, or shorter, below zero. */
type Growth = (from: string, to: string) => number;

/** The growth of text that serializing writes as it is, as an HTML `<style>`'s. */
const plainGrowth: Growth = (from, to) => to.length - from.length;

/**
 * How long serializing writes text, with the characters that it writes as
 * references: always `&` and U+00A0, and, as asked for, `<` and `>`, and `"`.
 */
function escapedLength(text: string, { angles, quotes }: Record<"angles" | "quotes", boolean>) {
  let length = text.length;
  for (let i = 0; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case 0x26:
        length += "&amp;".length - 1;
        break;
      case 0xa0:
        length += "&nbsp;".length - 1;
        break;
      case 0x3c:
      case 0x3e:
        if (angles) length += "&lt;".length - 1;
        break;
      case 0x22:
        if (quotes) length += "&quot;".length - 1;
        break;
    }
  }
  return length;
}

/**
 * The most that serializing writes for an attribute's value: Chromium 150
 * writes `<` and `>` as references there, and Chromium 114, in Obsidian 1.5.3,
 * as they are.
 */
function attributeLength(value: string): number {
  return escapedLength(value, { angles: true, quotes: true });
}

/**
 * The growth of an attribute's value whose references are rewritten, in
 * whichever Chromium it grows more: a URL made absolute has `%3C` where it had
 * `<`, which grows more where `<` was written as it is, and a CSS escape of
 * `<` in a `data:` URL or a fragment becomes `<`, which grows more where that
 * is written as a reference.
 */
const attributeGrowth: Growth = (from, to) =>
  Math.max(
    attributeLength(to) - attributeLength(from),
    escapedLength(to, { angles: false, quotes: true }) -
      escapedLength(from, { angles: false, quotes: true }),
  );

/**
 * Replaces only the references in CSS (`cssReferences`) that `locatedUrl`
 * locates by name. What each adds, as `growth` finds it, counts toward the
 * text limit; one past it keeps its text, and shows nothing, as one that
 * names no file (#184).
 */
function locateCssUrls(
  css: string,
  baseUrl: string,
  context: PageContext,
  tokens: readonly CssToken[],
  budget: StylesheetBudget,
  growth: Growth,
): Steps<string> {
  return rewriteCssUrls(
    css,
    (written, token) => {
      const located = locatedToken(written, token, baseUrl, context);
      return located === written || budget.add(growth(written, located)) ? located : written;
    },
    tokens,
  );
}

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";

/** Attributes that hold URLs, on the elements that Chromium reads them on (`urlAttributes`). */
interface UrlAttributes {
  /**
   * The elements of a document or a template's content that may have such
   * attributes, in tree order, with the names of those attributes.
   */
  elements(root: ParentNode): Generator<[Element, readonly string[]]>;
}

/**
 * `UrlAttributes` of these names, by the namespace and the local name of the
 * elements that have them: an SVG `<video>` is an unknown element, which loads
 * nothing. The elements are found by walking the tree, which
 * in jsdom took a fifth of the time of a selector of their names on a page
 * of 100,000 table cells and 50,000 images, and matches an SVG name such as
 * `feImage` in its case. A page names its elements, so they are looked up in
 * maps: an object would give a `<constructor>` its prototype's function.
 */
function urlAttributes(
  byNamespace: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>,
): UrlAttributes {
  const names = new Map(
    Object.entries(byNamespace).map(([namespace, elements]) => [
      namespace,
      new Map(Object.entries(elements)),
    ]),
  );
  return {
    *elements(root) {
      const doc = root.ownerDocument ?? (root as Document);
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const element = node as Element;
        const found = names.get(element.namespaceURI ?? "")?.get(element.localName);
        if (found !== undefined) yield [element, found];
      }
    },
  };
}

/**
 * The HTML elements whose `background` attribute Chromium takes for the URL
 * of their background image: those of HTML's rendering rules, and `<col>` and
 * `<colgroup>`, whose images Obsidian 1.5.3 and 1.15.1 load too (#198).
 */
const BACKGROUND_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  ["body", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "col", "colgroup"].map((name) => [
    name,
    ["background"],
  ]),
);

/**
 * Attributes holding a URL of a resource the page loads. Scripts, and the
 * files that `<iframe>`, `<embed>`, and `<object>` name, never load in the copy
 * (`pagePolicy`), so theirs stay as written.
 */
const RESOURCE_ATTRIBUTES = urlAttributes({
  [HTML_NAMESPACE]: {
    img: ["src", "srcset"],
    source: ["src", "srcset"],
    video: ["src", "poster"],
    audio: ["src"],
    track: ["src"],
    input: ["src"],
    ...BACKGROUND_ATTRIBUTES,
  },
  [SVG_NAMESPACE]: {
    image: ["href", "xlink:href"],
    use: ["href", "xlink:href"],
    feImage: ["href", "xlink:href"],
  },
});

/**
 * HTML's ASCII whitespace, as the inside of a character class: what HTML
 * splits a `rel` or a `srcset` on and strips from either end of a value
 * (#192). JavaScript's `\s` also matches U+00A0 and the other Unicode spaces,
 * which HTML keeps in a value.
 */
const HTML_SPACE = String.raw`\t\n\f\r `;

/** A run of HTML's whitespace (`HTML_SPACE`), on which `rel` is split. */
const HTML_SPACE_RUN = new RegExp(`[${HTML_SPACE}]+`);

/** HTML's whitespace (`HTML_SPACE`) at either end of a value. */
const HTML_SPACE_AT_ENDS = new RegExp(`^[${HTML_SPACE}]+|[${HTML_SPACE}]+$`, "g");

/**
 * A URL in a `srcset`, with the comma and the space before it. A URL itself
 * can contain commas, as a `data:` URL does; a comma that ends it is left for
 * the next URL, which starts after it. HTML splits a `srcset` on its
 * whitespace only (`HTML_SPACE`), so a URL can hold U+00A0 and the other
 * spaces that JavaScript's `\s` also matches (#192).
 */
const SRCSET_URL = new RegExp(
  `(^|,)([${HTML_SPACE}]*)([^${HTML_SPACE},][^${HTML_SPACE}]*?)(?=,?(?:[${HTML_SPACE}]|$))`,
  "g",
);

/**
 * A resource attribute's reference as the copy has it, or `written`, its
 * text, which the copy's `<base>` then resolves. A reference that does not
 * resolve as a path against `base`, the one that it resolves against
 * (`parsedBases`), points at the file that Obsidian's link resolution finds
 * for it (`locatedUrl`). Otherwise, where `base` is not the copy's `<base>`,
 * `baseUrl`, and the two resolve it to different URLs, it is made absolute
 * against `base`, as Chromium resolves it before a later `<base>`. An empty
 * reference names nothing, and one of only a fragment names a part of the
 * document itself, as an SVG `<use>`'s does: an absolute URL of the page
 * would name another document than the copy.
 */
function preparedReference(
  written: string,
  base: string,
  baseUrl: string,
  context: PageContext,
): string {
  const reference = stripSpaces(written);
  if (reference === "" || reference.startsWith("#")) return written;
  const absolute = resolve(reference, base);
  if (absolute === null) return written;
  const located = locatedUrl(reference, absolute, context);
  if (located !== null) return located;
  return base !== baseUrl && absolute !== resolve(reference, baseUrl) ? absolute : written;
}

/**
 * Applies `preparedReference` to each URL of a `srcset`, keeping its
 * descriptors, and the rest as written once that would add more than `room`.
 */
function* preparedSrcset(
  srcset: string,
  base: string,
  baseUrl: string,
  context: PageContext,
  room: number,
): Steps<string> {
  let result = "";
  let cursor = 0;
  let added = 0;
  for (const match of srcset.matchAll(SRCSET_URL)) {
    yield RESOLVING;
    const [whole, comma, space, url] = match;
    const prepared = preparedReference(url, base, baseUrl, context);
    if (prepared === url) continue;
    added += Math.max(0, attributeGrowth(url, prepared));
    if (added > room) break;
    result += `${srcset.slice(cursor, match.index)}${comma}${space}${prepared}`;
    cursor = match.index + whole.length;
  }
  return result + srcset.slice(cursor);
}

/**
 * A link's reference: its `href`, which wins over the legacy `xlink:href`,
 * a reference only on SVG elements, without the ASCII whitespace that
 * Chromium strips from its ends (`stripSpaces`). It keeps U+00A0 and the
 * other spaces of JavaScript's `trim`, which Chromium resolves as part of the
 * URL (#199). Clicks and tooltips read links alike, so that a tooltip names
 * the file that a click opens, also when Obsidian's link resolution finds it
 * by name.
 */
export function linkReference(link: Element): string | null {
  const reference =
    link.getAttribute("href") ??
    (link.namespaceURI === SVG_NAMESPACE ? link.getAttributeNS(XLINK_NAMESPACE, "href") : null);
  return reference === null ? null : stripSpaces(reference);
}

/**
 * What a link's tooltip shows: the vault path of the file that a click opens
 * (see `openVaultPath` in view.ts), or the address of anything else. A link
 * within the page, such as a footnote, and a `javascript:` link show none, as
 * `linkTarget` in links.ts treats them.
 */
function linkTooltip(reference: string, absolute: string, context: PageContext): string | null {
  const url = new URL(absolute);
  if (url.protocol === "javascript:") return null;
  if (isPageFragment(url, context.pageUrl)) return null;
  const opened = locatedUrl(reference, absolute, context) ?? absolute;
  // The vault's own folder has no path to show.
  if (withoutQuery(opened) === withoutQuery(context.vaultUrl)) return null;
  return vaultPath(opened, context.vaultUrl) ?? opened;
}

/** Attributes that give an element in a link a name, which becomes part of the link's. */
const NAMING_ATTRIBUTES = ["aria-label", "aria-labelledby", "alt", "title"];

/** Elements in an SVG link that may give it a name, which `keepsSvgLink` does not compute. */
const NAMING_ELEMENTS = new Set(["title", "use", "foreignObject"]);

/**
 * Whether an SVG link keeps what it has: a title of its own, or content that
 * may name it. Chromium shows an SVG link's `xlink:title`, or else its
 * `<title>` child, as its tooltip, never a `title` attribute, and reads either
 * as the link's name, before the name that its content gives it (SVG-AAM).
 * That name can come from text, from the labels and titles of the elements
 * inside, and from what a `<use>` shows, which is not followed here; any of
 * them keeps the link as it is. HTML, which enters SVG only through a
 * `<foreignObject>`, can name it in ways that its tree does not show here:
 * with a shadow root that it declares, a form control's default label, or
 * CSS generated content. So a `<foreignObject>` inside keeps it too. The
 * link's own `aria-label` or `aria-labelledby` names it before a title does,
 * so a link with one still gets the tooltip.
 */
function keepsSvgLink(link: Element): boolean {
  if (link.hasAttribute("title") || link.hasAttributeNS(XLINK_NAMESPACE, "title")) return true;
  if ((link.textContent ?? "").trim() !== "") return true;
  for (const element of link.querySelectorAll("*")) {
    if (NAMING_ELEMENTS.has(element.localName)) return true;
    if (NAMING_ATTRIBUTES.some((name) => element.hasAttribute(name))) return true;
  }
  return false;
}

/**
 * Gives links and images without a title one (#42). A browser shows a link's
 * address in its status bar, which the viewer's frame does not have, and an
 * image's alt text only when the image does not load. A page's own titles
 * stay. An SVG link gets the tooltip as its `xlink:title`, which Chromium
 * shows, only when nothing inside it may name it (`keepsSvgLink`). What the
 * titles add counts toward the text limit; past it, none is added (#184).
 */
function* addTooltips(
  root: ParentNode,
  baseUrl: string,
  context: PageContext,
  budget: StylesheetBudget,
): Steps<void> {
  const fits = (name: string, title: string) =>
    budget.add(` ${name}=""`.length + attributeLength(title));
  for (const link of root.querySelectorAll("a, area")) {
    yield RESOLVING;
    const svg = link.namespaceURI === SVG_NAMESPACE;
    if (svg ? keepsSvgLink(link) : link.hasAttribute("title")) continue;
    const reference = linkReference(link);
    if (reference === null) continue;
    const absolute = resolve(reference, baseUrl);
    const tooltip = absolute === null ? null : linkTooltip(reference, absolute, context);
    if (tooltip === null || !fits(svg ? "xlink:title" : "title", tooltip)) continue;
    if (svg) link.setAttributeNS(XLINK_NAMESPACE, "xlink:title", tooltip);
    else link.setAttribute("title", tooltip);
  }
  for (const image of root.querySelectorAll("img[alt]")) {
    const alt = image.getAttribute("alt")?.trim() ?? "";
    if (alt !== "" && !image.hasAttribute("title") && fits("title", alt))
      image.setAttribute("title", alt);
  }
}

/**
 * Prepares the resource attributes of a document or a template's content
 * (`preparedReference`): those that do not resolve as paths point at the
 * files that Obsidian's link resolution finds for them, as the previous fork
 * did, and those before a later `<base>` are made absolute against the
 * page's address (`parsedBases`), as Chromium resolves them (#187).
 *
 * In Obsidian 1.5.3 and 1.15.1, Chromium resolves the URL of an image, a
 * picture's source, an SVG `<use>`, and an SVG `<feImage>` as it parses the
 * element, so always before a later `<base>`. It resolves those of image
 * inputs, posters, `background` attributes, media and their sources, text
 * tracks, and SVG `<image>` later, when it lays the element out or starts to
 * load it: against the page's address where the parser waits for a script, or
 * reads on in a longer page, before it reaches the `<base>`, but against the
 * `<base>` in a short page that it reads in one go (TESTING.md's limits). The
 * copy takes the page's address for both. So for such a short page it shows
 * the second kind from the page's folder, where Chromium shows them from the
 * `<base>`'s, as the copy's `<base>` alone did. The `style` attributes are
 * prepared with the stylesheets (`prepareStyleAttributes`).
 *
 * What this adds to the attributes counts toward the text limit (#184). One
 * that would pass it stays as written, so that the copy's `<base>` resolves
 * it: a reference found only by name shows nothing, and one before a later
 * `<base>` shows what the `<base>` makes of it. So do the URLs of a `srcset`
 * from the first that would pass it.
 */
function* prepareReferences(
  root: ParentNode,
  parsedBase: (element: Element) => string,
  baseUrl: string,
  context: PageContext,
  budget: StylesheetBudget,
): Steps<void> {
  for (const [element, names] of RESOURCE_ATTRIBUTES.elements(root)) {
    yield RESOLVING;
    // Found only for an element with such an attribute: most table cells have none.
    let base: string | undefined;
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      base ??= parsedBase(element);
      const prepared =
        name === "srcset"
          ? yield* preparedSrcset(value, base, baseUrl, context, budget.room)
          : preparedReference(value, base, baseUrl, context);
      if (prepared !== value && budget.add(attributeGrowth(value, prepared)))
        element.setAttribute(name, prepared);
    }
  }
}

/**
 * The page's base URL as Chromium computes it, and the `<base>` that sets it:
 * the first HTML `<base>` with an `href` in the document's tree, resolved
 * against the page's address. Chromium ignores a `<base>` in SVG or MathML,
 * which is an element of theirs, and one whose URL is a `data:` or
 * `javascript:` URL, which then leaves the page's address as the base, as
 * one whose `href` does not resolve does here (#185). A later `<base>` never
 * applies. The content of templates is not in the document's tree.
 */
function documentBase(
  tree: DocumentFragment,
  pageUrl: string,
): { url: string; element: Element | null } {
  const element = [...tree.querySelectorAll("base[href]")].find(
    (base) => base.namespaceURI === HTML_NAMESPACE,
  );
  const url = element === undefined ? null : resolve(element.getAttribute("href") ?? "", pageUrl);
  if (element === undefined || url === null || /^(?:data|javascript):/.test(url))
    return { url: pageUrl, element: null };
  return { url, element };
}

/**
 * Which base URL each element of the page resolves what it names against,
 * as Chromium parses it: its stylesheets (#185), a `<style>`'s text and
 * imports, a stylesheet link's `href`, and a `style` attribute, and its
 * resource attributes (#187, `prepareReferences`). Chromium resolves them as
 * it parses each element, or soon after, against the base URL that applies
 * then, and keeps what it resolved when a `<base>` comes later. So those that
 * it parses before the page's `<base>` resolve against the page's own
 * address: the elements before it in the document's tree order, its
 * ancestors among them, and those in the declarative shadow roots of
 * templates before it, also nested ones. The others, and the content of any
 * other template, which only a script can put in the page, resolve against
 * the document's base URL, as a script that runs once the page is parsed puts
 * them there. Links, which resolve when they are followed, resolve against
 * the document's base URL too.
 */
function parsedBases(
  tree: DocumentFragment,
  found: readonly HTMLTemplateElement[],
  base: Element | null,
  pageUrl: string,
  baseUrl: string,
): (element: Element) => string {
  if (base === null || baseUrl === pageUrl) return () => baseUrl;
  // What comes before the <base> in tree order is taken for what the parser
  // made before it. That holds apart from what the parser moves or completes
  // later: the foster parenting of a table puts a <base> inside one before
  // the table, which it made first, and a second <body> tag's attributes go
  // on the first <body>, after the <base> before them (TESTING.md's limits).
  const before = new Set<Node>();
  const walker = tree.ownerDocument.createTreeWalker(tree, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node !== null && node !== base; node = walker.nextNode())
    before.add(node);
  const owners = new Map<Node, HTMLTemplateElement>(
    found.map((template) => [template.content, template]),
  );
  // Whether each template's content is parsed before the <base>, found once
  // for all of its elements.
  const contents = new Map<Node, boolean>();
  const parsedBefore = (element: Element): boolean => {
    const root = element.getRootNode();
    if (root === tree) return before.has(element);
    let known = contents.get(root);
    if (known === undefined) {
      const owner = owners.get(root);
      known = owner !== undefined && declaresShadowRoot(owner) && parsedBefore(owner);
      contents.set(root, known);
    }
    return known;
  };
  return (element) => (parsedBefore(element) ? pageUrl : baseUrl);
}

/**
 * A `style` attribute's tokens, as CSS reads its declarations: closed at its
 * end, as CSS closes them (`cssDeclarationsEnd`), so that a string or a
 * `url(` that the end leaves open names its file there, as in Chromium
 * (#194). The closers only follow the attribute's text, so that each token
 * keeps its place, and the last one's span can reach past the text. The copy
 * keeps the attribute's text, in which a rewrite of that token replaces it to
 * the end: the rewritten reference is closed, and CSS closes the rest in the
 * frame as here. So a custom property that the end leaves open keeps its
 * text, as it does not in a closed `<style>` (`closedSheet`).
 */
function declarationTokens(css: string): CssToken[] {
  const tokens = cssTokens(css);
  const closers = cssDeclarationsEnd(css, tokens);
  return closers === "" ? tokens : cssTokens(css + closers);
}

/**
 * A `style` attribute's declarations, with their tokens
 * (`declarationTokens`), with their references made absolute against `base`,
 * or found by name (`absoluteUrl`), and the length that this adds to the
 * serialized copy, or null once that passes `room`, where the work stops.
 */
function* absoluteDeclarations(
  css: string,
  tokens: readonly CssToken[],
  base: string,
  context: PageContext,
  room: number,
): Steps<{ text: string; added: number } | null> {
  let text = "";
  let cursor = 0;
  let added = 0;
  for (const token of yield* scanReferences(tokens)) {
    yield RESOLVING;
    const written = css.slice(token.start, token.end);
    const rewrite = absoluteUrl(written, token, base, context);
    added += Math.max(0, attributeGrowth(written, rewrite));
    if (added > room) return null;
    text += css.slice(cursor, token.start) + rewrite;
    cursor = token.end;
  }
  return { text: text + css.slice(cursor), added };
}

/**
 * Prepares the `style` attributes of a document or a template's content. One
 * that resolves against the copy's `<base>` (`parsedBases`) keeps its
 * references as written, apart from those found by name. Any other gets them
 * absolute against its own base; when that would not fit in the text limit,
 * it keeps its references as written, apart from those found by name, which
 * the copy's `<base>` then resolves. What either adds counts toward the limit.
 */
function* prepareStyleAttributes(
  root: ParentNode,
  parsedBase: (element: Element) => string,
  baseUrl: string,
  context: PageContext,
  budget: StylesheetBudget,
): Steps<void> {
  for (const element of root.querySelectorAll("[style]")) {
    yield RESOLVING;
    const style = element.getAttribute("style") ?? "";
    const base = parsedBase(element);
    const tokens = declarationTokens(style);
    let replaced: string | null = null;
    if (base !== baseUrl) {
      const absolute = yield* absoluteDeclarations(style, tokens, base, context, budget.room);
      if (absolute !== null && budget.add(absolute.added)) replaced = absolute.text;
    }
    if (replaced === null && context.exists && context.locate)
      replaced = yield* locateCssUrls(style, base, context, tokens, budget, attributeGrowth);
    if (replaced !== null && replaced !== style) element.setAttribute("style", replaced);
  }
}

/**
 * A stylesheet's text closed at its end, with its tokens, and whether it has a
 * `}` outside any block (`cssEnd`). CSS ends each stylesheet on its own,
 * closing what is still open there, such as a block, a string, or an import
 * without its `;`. Closed, the text holds whole tokens that read as CSS reads
 * them there: an unquoted URL at its end is a URL, and its last import counts.
 * Put in an importing stylesheet, it ends where a rule may start, so it leaves
 * the text after its import as the page has it. In a `<style>` of its own,
 * CSS parses the same rules from it, apart from an empty one for a selector
 * left without its block. A custom property left open at the end is the
 * exception: Chromium keeps its value as text, closers and all, and puts that
 * text where the property is used, so a use with more text after it can
 * compute differently, as with `--x: (1px + 2px` in `calc(var(--x) * 2)`.
 */
function* closedSheet(css: string): Steps<{
  text: string;
  tokens: CssToken[];
  strayCloser: boolean;
  markers: CssToken[];
}> {
  const tokens = yield* scanTokens(css);
  const { closers, strayCloser, markers } = cssEnd(css, tokens);
  if (closers === "") return { text: css, tokens, strayCloser, markers };
  const text = css + closers;
  // The markers keep their places: the closers only follow the text.
  return { text, tokens: yield* scanTokens(text), strayCloser, markers };
}

/**
 * Returns what the copy has for a stylesheet: its text, closed at its end
 * (`closedSheet`), with its imports of vault stylesheets replaced by their
 * text, within the limits of a page of its own (`StylesheetBudget`), its
 * other imports by what declares their layers (`layerDeclaration`), and every
 * reference made absolute. Its own text takes nothing from the text limit, as
 * a page's `<style>` takes nothing, but what making its URLs absolute adds
 * does, as for a stylesheet file. Past the limit, it keeps its closed text,
 * with only the references found by name replaced, as a page's `<style>`
 * does. The plugin prepares stylesheets only through `preparePage`; the tests
 * and `scripts/css-benchmark.mjs` use this to check and time a stylesheet's
 * preparation without a page around it.
 */
export async function inlineStylesheet(
  css: string,
  sheetUrl: string,
  context: PageContext,
): Promise<string> {
  const budget = new StylesheetBudget(context);
  const turns = new Turns();
  const { text, tokens } = await turns.run(closedSheet(css));
  const sheet = await inlineImports(text, sheetUrl, context, budget, turns, {
    seen: new Set(),
    tokens,
    own: { length: 0, absolute: true },
  });
  return (
    sheet?.text ??
    (await turns.run(locateCssUrls(text, sheetUrl, context, tokens, budget, plainGrowth)))
  );
}

/**
 * A vault stylesheet that a link or an import names, prepared for the copy and
 * closed at its end (`closedSheet`), or null when the copy does not take it in:
 * a link then stays, and an import leaves only what declares its layer
 * (`layerDeclaration`). Its markers become spaces, so that it reads the same in a block of an
 * import's conditions (#152). `seen` holds the stylesheets that import it, and
 * is empty for the page's own links and the imports of its own `<style>`
 * elements.
 *
 * It is also null when its text as preparing writes it, closed and rewritten,
 * would not fit in the text limit (`ownRewrites`): with its URLs left
 * relative, which would resolve against the page instead, its images and
 * fonts would not load. Such a stylesheet takes nothing from the text limit, as one too large does. The
 * length that scanning and rewriting it reached takes from `DISCARD_LIMIT`
 * instead, and its URL is remembered, so that the work is bounded: a repeat
 * of the URL is refused without preparing it (`StylesheetBudget.take`), and
 * another URL of the same file, such as one with a query, is prepared only
 * within what remains of that limit (`StylesheetBudget.rewriteRoom`).
 */
async function fileSheet(
  path: string,
  sheetUrl: string,
  context: PageContext,
  seen: ReadonlySet<string>,
  budget: StylesheetBudget,
  turns: Turns,
): Promise<PreparedSheet | null> {
  await turns.step(RESOLVING);
  const read = await budget.take(path, sheetUrl);
  if (read === null) return null;
  const sheet = await turns.run(closedSheet(read));
  const inner = await inlineImports(sheet.text, sheetUrl, context, budget, turns, {
    seen: new Set([...seen, path]),
    tokens: sheet.tokens,
    markers: sheet.markers,
    own: { length: sheet.text.length, absolute: true, url: sheetUrl },
  });
  if (inner === null) return null;
  return { ...inner, strayCloser: sheet.strayCloser || inner.strayCloser };
}

/** Whether an import has no conditions: its stylesheet's text goes in the importing one as it is. */
function unconditional({ layer, supports, media }: ImportConditions): boolean {
  return layer === null && supports === null && media === null;
}

/** An import rule of a stylesheet, and the stylesheet that it names. */
interface ImportEntry {
  readonly match: CssImport;
  /** Its conditions as the host reads them (`hostConditions`), or null for ones with no block form. */
  readonly conditions: ImportConditions | null;
  /** Its stylesheet's URL and vault path, or null for one outside the vault. */
  readonly file: { readonly url: string; readonly path: string } | null;
  /** What the copy has in its place without its stylesheet (`layerDeclaration`). */
  readonly declaration: string;
}

/**
 * An import rule, with its reference made absolute against its stylesheet's
 * URL, or located by name (`locatedUrl`).
 */
function importEntry(match: CssImport, sheetUrl: string, context: PageContext): ImportEntry {
  const absolute = resolve(match.reference, sheetUrl);
  const url =
    absolute === null ? null : (locatedUrl(match.reference, absolute, context) ?? absolute);
  const path = url === null ? null : vaultPath(url, context.vaultUrl);
  const conditions = match.conditions && hostConditions(match.conditions, context);
  return {
    match,
    conditions,
    file: url === null || path === null ? null : { url, path },
    declaration: layerDeclaration(conditions),
  };
}

/** A span of a stylesheet's own text, from `start` to `end`, and the text that the copy puts there. */
interface Rewrite {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** How a stylesheet's own text counts toward the text limit, and how its URLs change (`ownRewrites`). */
interface OwnText {
  /**
   * How much of the text limit its own text takes, as closed (`closedSheet`):
   * a stylesheet file's length, or 0 for a page's `<style>`, whose text is
   * the page's own.
   */
  readonly length: number;
  /**
   * Whether its URLs are made absolute against its URL, as a stylesheet
   * file's must be in a `<style>` of the page, or keep their text, apart from
   * those found by name: the copy's `<base>` resolves a page's `<style>` as
   * the page does.
   */
  readonly absolute: boolean;
  /** A stylesheet file's URL, which a refusal remembers (`StylesheetBudget.refuse`). */
  readonly url?: string;
}

/**
 * What rewriting makes of a stylesheet's own text: what stands in for each of
 * its import rules without its stylesheet (`importEntry`), and each of its
 * other URLs made absolute against its URL (`absoluteUrl`), or, without
 * `own.absolute`, pointed at a file found by name (`locatedToken`). Its own
 * text, with what this adds to it, takes from the text limit
 * (`StylesheetBudget.add`). A reference found by name in a page's `<style>`
 * that would not fit keeps its text, as it does without imports
 * (`locateCssUrls`).
 *
 * Null when that would not fit, once it passes `StylesheetBudget.rewriteRoom`,
 * where the work stops. The refusal counts, with the length that the text had
 * reached, and remembers a stylesheet file's URL (`StylesheetBudget.refuse`).
 * A rewrite that shortens its text, as one without the spaces around a
 * reference does, gives nothing back, as the text limit never does. Each
 * rewrite is made once, and the copy uses the text that was measured.
 */
function* ownRewrites(
  css: string,
  sheetUrl: string,
  context: PageContext,
  tokens: readonly CssToken[],
  own: OwnText,
  budget: StylesheetBudget,
): Steps<{ imports: ImportEntry[]; rewrites: Rewrite[] } | null> {
  const room = budget.rewriteRoom;
  /** How long the text is so far as the copy would have it, which is discarded if it does not fit. */
  let added = own.length;
  const refuse = () => {
    budget.refuse(added, own.url);
    return null;
  };
  if (added > room) return refuse();
  const imports: ImportEntry[] = [];
  for (const match of cssImports(css, tokens)) {
    yield RESOLVING;
    const entry = importEntry(match, sheetUrl, context);
    added += Math.max(0, entry.declaration.length - (match.end - match.start));
    if (added > room) return refuse();
    imports.push(entry);
  }
  // Imports and URLs share the same scan; never rescan each intervening segment.
  const rewrites: Rewrite[] = [];
  let next = 0;
  for (const token of yield* scanReferences(tokens)) {
    yield RESOLVING;
    // A URL inside an import rule, as in `@import url(...)`, is part of the
    // rule's replacement. Rules and tokens both come in order.
    while (next < imports.length && imports[next].match.end <= token.start) next++;
    if (next < imports.length && imports[next].match.start <= token.start) continue;
    const written = css.slice(token.start, token.end);
    if (!own.absolute) {
      const text = locatedToken(written, token, sheetUrl, context);
      const grown = Math.max(0, text.length - written.length);
      if (text === written || added + grown > room) continue;
      added += grown;
      rewrites.push({ start: token.start, end: token.end, text });
      continue;
    }
    const text = absoluteUrl(written, token, sheetUrl, context);
    added += Math.max(0, text.length - written.length);
    if (added > room) return refuse();
    rewrites.push({ start: token.start, end: token.end, text });
  }
  return budget.add(added) ? { imports, rewrites } : refuse();
}

/** A stylesheet's own text as `inlineImports` prepares it, beside the text itself. */
interface SheetText {
  /** The stylesheet's own file and those that import it; empty for a page's own `<style>`. */
  readonly seen: ReadonlySet<string>;
  /** Its tokens (`cssTokens`). */
  readonly tokens: readonly CssToken[];
  /** Its `<!--` and `-->` between rules (`CssEnd`), which become spaces: a stylesheet file's. */
  readonly markers?: readonly CssToken[];
  readonly own: OwnText;
}

/**
 * A stylesheet (`PreparedSheet`) with its imports of vault stylesheets
 * replaced by their text, in the block forms of their conditions
 * (`blockText`), its other imports by what declares their layers
 * (`layerDeclaration`), and its URLs rewritten (`ownRewrites`); its markers
 * become spaces. It has a `}` outside any block also when an imported
 * stylesheet put in it without a block around it has one.
 *
 * Its own text, rewritten, takes from the text limit before the stylesheets
 * that it imports do (`ownRewrites`). When that would not fit, it is null.
 */
async function inlineImports(
  css: string,
  sheetUrl: string,
  context: PageContext,
  budget: StylesheetBudget,
  turns: Turns,
  { seen, tokens, markers = [], own }: SheetText,
): Promise<PreparedSheet | null> {
  const rewritten = await turns.run(ownRewrites(css, sheetUrl, context, tokens, own, budget));
  if (rewritten === null) return null;
  let strayCloser = false;
  const rewrites: Rewrite[] = rewritten.rewrites;
  if (markers.length > 0) {
    for (const { start, end } of markers) rewrites.push({ start, end, text: " " });
    rewrites.sort((a, b) => a.start - b.start);
  }
  let cursor = 0;
  let next = 0;
  let text = "";
  /** Adds the stylesheet's own text from the cursor to `to`, rewritten, and moves the cursor there. */
  const addOwn = (to: number): void => {
    for (; next < rewrites.length && rewrites[next].start < to; next++) {
      const { start, end, text: rewrite } = rewrites[next];
      text += css.slice(cursor, start) + rewrite;
      cursor = end;
    }
    text += css.slice(cursor, to);
    cursor = to;
  };

  for (const { match, conditions, file, declaration } of rewritten.imports) {
    addOwn(match.start);
    cursor = match.end;
    let sheet: PreparedSheet | null = null;
    if (
      conditions !== null &&
      file !== null &&
      isStylesheetFile(file.path) &&
      !seen.has(file.path) &&
      seen.size < MAX_IMPORT_DEPTH
    ) {
      const prepare = () => fileSheet(file.path, file.url, context, seen, budget, turns);
      // An import in a page's own <style> is prepared the same way each time,
      // as a link of the same URL is.
      sheet = seen.size === 0 ? await budget.sheet(file.url, prepare) : await prepare();
    }
    if (sheet !== null && conditions !== null) {
      if (unconditional(conditions)) {
        text += sheet.text;
        strayCloser ||= sheet.strayCloser;
        continue;
      }
      // A stray "}" would end the blocks early, and the blocks' own "}" would
      // then take the importing sheet's next rule.
      if (!sheet.strayCloser && budget.add(blockText("", conditions).length)) {
        text += blockText(sheet.text, conditions);
        continue;
      }
    }
    text += declaration;
  }
  addOwn(css.length);
  return { text, strayCloser };
}

/**
 * Stylesheet text that is safe inside a <style> element: the copy is
 * serialized and parsed again, and `</style` would end the element there.
 * `<\/style` is the same text to CSS.
 */
export function styleElementText(css: string): string {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

/**
 * How much longer than this stylesheet the serialized copy of it is, in a
 * `<style>` of this namespace: what keeps `</style` in its text there
 * (`styleElementText`), and, in an SVG one, which is serialized as any other
 * element, its character references (#183).
 */
function escapes(css: string, namespace: string | null): number {
  const written = styleElementText(css);
  const length =
    namespace === HTML_NAMESPACE
      ? written.length
      : escapedLength(written, { angles: true, quotes: false });
  return length - css.length;
}

/** Text with its ASCII capitals in lowercase, for ASCII case-insensitive comparison. */
function asciiLowercase(text: string): string {
  return text.replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase());
}

/**
 * Whether a `<style>` element's `type` names CSS, which Chromium applies:
 * absent or empty, or exactly `text/css` in any ASCII case, without
 * parameters or spaces around it (#147). Other types keep a stylesheet
 * language or a template in the page.
 *
 * Chromium 150 (Obsidian 1.15.1) reads an SVG `<style>`'s type as an HTML
 * one's, but Chromium 114 (Obsidian 1.5.3) applies an SVG one only with a
 * lowercase `text/css`. There, an SVG `<style>` with the type in other case
 * is prepared though it applies nothing either way.
 */
function isCssStyle(style: Element): boolean {
  const type = style.getAttribute("type");
  return type === null || type === "" || asciiLowercase(type) === "text/css";
}

/**
 * Whether a `<style>` element's text is a stylesheet: an HTML one, or an SVG
 * one, which SVG processes as HTML's, of a CSS type (`isCssStyle`). MathML has
 * no `<style>`, so one there is an unknown element, which Chromium applies
 * nothing from.
 */
function isStylesheetStyle(style: Element): boolean {
  return (
    (style.namespaceURI === HTML_NAMESPACE || style.namespaceURI === SVG_NAMESPACE) &&
    isCssStyle(style)
  );
}

/**
 * The titled stylesheets that apply in a template's content, whose titles do
 * not decide (`inStylesheetSet`).
 */
const EVERY_SET = Symbol("every stylesheet set");

/**
 * Which titled stylesheets of a part of the page apply (`inStylesheetSet`):
 * in the document, those of its preferred set, by the set's name
 * (`preferredSet`), or none, null, when nothing names one; in a template's
 * content, every one, `EVERY_SET`.
 */
type StylesheetSet = string | null | typeof EVERY_SET;

/**
 * The `<style>` elements whose text is a stylesheet that Chromium applies
 * (`isStylesheetStyle`), in a document only those of the stylesheet set that
 * applies (`inStylesheetSet`). The others stay as the page has them.
 */
function styleElements(root: ParentNode, preferred: StylesheetSet): Element[] {
  return [...root.querySelectorAll("style")].filter(
    (style) => isStylesheetStyle(style) && inStylesheetSet(style, preferred),
  );
}

/**
 * A link's link types, in ASCII lowercase, as HTML reads `rel`: split on
 * ASCII whitespace only (#192). JavaScript's whitespace, `\s`, also matches
 * U+00A0 and other spaces, which HTML takes for part of a type: `stylesheet`,
 * U+00A0, and `x` make one type, and no stylesheet link, which headless
 * Chrome 158 and Obsidian 1.5.3 and 1.15.1 load nothing for. Chromium 114, in
 * Obsidian 1.5.3, also takes a tab, a form feed, or a carriage return for
 * part of a type, where 1.15.1 splits on them (TESTING.md's limits). The
 * parser keeps a carriage return only from a character reference.
 */
function linkTypes(link: Element): string[] {
  return asciiLowercase(link.getAttribute("rel") ?? "").split(HTML_SPACE_RUN);
}

/**
 * Whether a stylesheet's title and link types let it apply (#169), as
 * Chromium applies stylesheet sets. In a document, `preferred` is the name of
 * the preferred set (`preferredSet`), or null when nothing names one: an
 * untitled stylesheet applies, and a titled one only with that name, also an
 * `alternate stylesheet` link, but an untitled alternate one never does. In a
 * shadow root, Chromium applies every stylesheet, whatever its title, but an
 * alternate link; so does the content of a template, for which `preferred` is
 * `EVERY_SET`, as the content of most templates goes in shadow roots.
 * Headless Chrome 158 and Obsidian 1.5.3 and 1.15.1 apply them so.
 */
function inStylesheetSet(element: Element, preferred: StylesheetSet): boolean {
  const alternate = element.localName === "link" && linkTypes(element).includes("alternate");
  const title = element.getAttribute("title") ?? "";
  if (preferred === EVERY_SET || title === "") return !alternate;
  return title === preferred;
}

/**
 * Removes the ASCII whitespace that HTML strips from either end of a value,
 * as Chromium strips it from a URL attribute's. `trim` would also remove
 * U+00A0 and the other spaces of JavaScript's `\s`, which such a URL holds,
 * escaped (#192). Resolving the URL strips the C0 controls left around it.
 */
function stripSpaces(value: string): string {
  return value.replace(HTML_SPACE_AT_ENDS, "");
}

/**
 * The name of a document's preferred stylesheet set (#169), as Chromium
 * finds it while it parses the page: the first, in tree order, of the
 * content of a `<meta http-equiv="Default-Style">` that is not empty, and the
 * title of a `<style>` (`isStylesheetStyle`) or of a stylesheet link that is
 * not an alternate one (`isStylesheetLink`), whose `href` is not blank and
 * resolves to a URL against the link's base (`parsedBase`), as `http://[x`
 * does not, and which has a title. Such a link names the set before it
 * loads, so also when its stylesheet is missing, or when the copy leaves it a
 * link that Obsidian's policy refuses. A later one, also a `<meta>`, changes
 * nothing, and none in a shadow root or a template names one. Null when
 * nothing names a set: then only untitled stylesheets apply. Titles compare
 * exactly, their case and spaces included.
 */
function preferredSet(
  tree: DocumentFragment,
  parsedBase: (element: Element) => string,
): string | null {
  for (const element of tree.querySelectorAll("meta, style, link")) {
    let name = "";
    if (element.localName === "meta") {
      const equiv = element.getAttribute("http-equiv");
      if (
        element.namespaceURI === HTML_NAMESPACE &&
        asciiLowercase(equiv ?? "") === "default-style"
      )
        name = element.getAttribute("content") ?? "";
    } else if (element.localName === "style") {
      if (isStylesheetStyle(element)) name = element.getAttribute("title") ?? "";
    } else if (isStylesheetLink(element) && !linkTypes(element).includes("alternate")) {
      const href = stripSpaces(element.getAttribute("href") ?? "");
      if (href !== "" && resolve(href, parsedBase(element)) !== null)
        name = element.getAttribute("title") ?? "";
    }
    if (name !== "") return name;
  }
  return null;
}

/** A `<style>` element's own text nodes, in order. */
function styleTextNodes(style: Element): Text[] {
  return [...style.childNodes].filter((node): node is Text => node.nodeType === Node.TEXT_NODE);
}

/**
 * A `<style>` element's stylesheet: its child text content, the text of its
 * own text nodes, which is all that HTML applies. The text of an SVG
 * `<style>`'s child elements is not part of it, but the text on either side
 * of one is, joined, as if the element were not there.
 */
function styleText(style: Element): string {
  return styleTextNodes(style)
    .map((node) => node.data)
    .join("");
}

/**
 * Gives a `<style>` element a new stylesheet, escaped with `styleElementText`,
 * keeping the child elements that an SVG one can have: the first of its own
 * text nodes gets the whole text, and the others are removed. A rewritten URL
 * or import can span a child element, as its text joins across it, so the
 * text is not split again.
 */
function setStyleText(style: Element, css: string): void {
  const [first, ...rest] = styleTextNodes(style);
  const text = styleElementText(css);
  if (first === undefined) style.prepend(text);
  else first.data = text;
  for (const node of rest) node.remove();
}

/**
 * Whether a UTF-16 code unit is whitespace that Chromium trims around a link
 * type's essence: ASCII whitespace with U+000B, and the characters of
 * Unicode's whitespace bidirectional class, U+1680, U+2000 to U+200A, U+2028,
 * U+205F, and U+3000, as headless Chrome 158 trims them; U+0085, U+00A0,
 * U+180E, U+200B, U+2029, U+202F, and U+FEFF are not. In Obsidian 1.5.3 and
 * 1.15.1, a link loads with each of U+000B, U+1680, U+2003, U+2028, and
 * U+3000 around `text/css`, but not with U+00A0, U+180E, U+2029, or U+202F
 * (#147).
 */
function isLinkTypeSpace(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x205f ||
    code === 0x3000
  );
}

/**
 * Whether a link's `type` names CSS, which Chromium loads a stylesheet link
 * for: absent, or a MIME type whose essence, the text before its first `;`
 * with the whitespace around it trimmed (`isLinkTypeSpace`), is empty or
 * ASCII case-insensitively `text/css`. Parameters and spaces count, unlike on
 * a `<style>`. The type is the page's, of any length, so the trim scans each
 * end once: a regular expression that tried a run of spaces from each of its
 * positions would take quadratic time on a long run inside the essence.
 */
function isCssLink(link: Element): boolean {
  const type = link.getAttribute("type");
  if (type === null) return true;
  const semicolon = type.indexOf(";");
  let end = semicolon === -1 ? type.length : semicolon;
  let start = 0;
  while (start < end && isLinkTypeSpace(type.charCodeAt(start))) start++;
  while (end > start && isLinkTypeSpace(type.charCodeAt(end - 1))) end--;
  const essence = type.slice(start, end);
  return essence === "" || asciiLowercase(essence) === "text/css";
}

/**
 * Whether an element is a stylesheet link that Chromium loads. Only HTML has
 * `<link>`: inside SVG or MathML, the HTML parser makes one an element of
 * theirs, which loads nothing. An HTML `<style>` put in its place would be
 * parsed as theirs when the copy is parsed again, with its text read as
 * markup. A `disabled` link, or one of another type (`isCssLink`), loads
 * nothing either, and stays as the page has it. Whether an
 * `alternate stylesheet` link applies depends on its title
 * (`inStylesheetSet`).
 */
function isStylesheetLink(element: Element): element is HTMLLinkElement {
  return (
    element.namespaceURI === HTML_NAMESPACE &&
    linkTypes(element).includes("stylesheet") &&
    element.hasAttribute("href") &&
    !element.hasAttribute("disabled") &&
    isCssLink(element)
  );
}

/**
 * The stylesheet links that Chromium applies (`isStylesheetLink`), in a
 * document only those of the stylesheet set that applies (`inStylesheetSet`).
 * The others stay as the page has them, and are not read.
 */
function stylesheetLinks(root: ParentNode, preferred: StylesheetSet): HTMLLinkElement[] {
  return [...root.querySelectorAll("link")].filter(
    (link) => isStylesheetLink(link) && inStylesheetSet(link, preferred),
  );
}

/**
 * Replaces a document's or a template content's stylesheet links to `.css`
 * files in the vault with their text, and inlines the imports of its
 * `<style>` elements, as Obsidian's policy allows only inline styles. Only
 * the `<style>` and `<link>` elements that Chromium applies are prepared
 * (`styleElements`, `stylesheetLinks`), each closed at its end as CSS closes
 * it. Links past the page's limits stay as they are, and imports leave only
 * what declares their layers (`layerDeclaration`). Then come
 * its `style` attributes (`prepareStyleAttributes`). Each element's
 * stylesheet resolves against its own base (`PageRoot.parsedBase`), and
 * `baseUrl` is the copy's `<base>`.
 */
async function inlineStylesheets(
  { node: root, parsedBase, preferred }: PageRoot,
  baseUrl: string,
  context: PageContext,
  budget: StylesheetBudget,
  turns: Turns,
): Promise<void> {
  // The <style> elements that links become have their imports inlined
  // already. Preparing them again would take their imports from the page's
  // limits again, with the import depth and cycle checks restarted.
  const originalStyles = styleElements(root, preferred);
  for (const link of stylesheetLinks(root, preferred)) {
    const href = link.getAttribute("href") ?? "";
    const resolved = resolve(href, parsedBase(link));
    const sheetUrl = (resolved && locatedUrl(href, resolved, context)) ?? resolved;
    const path = sheetUrl === null ? null : vaultPath(sheetUrl, context.vaultUrl);
    if (sheetUrl === null || path === null || !isStylesheetFile(path)) continue;
    const sheet = await budget.sheet(sheetUrl, () =>
      fileSheet(path, sheetUrl, context, new Set(), budget, turns),
    );
    if (sheet === null) continue;
    if (!budget.add(escapes(sheet.text, HTML_NAMESPACE))) continue;
    link.replaceWith(styleFor(link, sheet.text));
  }

  for (const style of originalStyles) {
    const own = styleText(style);
    // Closed as a stylesheet file is, so that its last import and URL read as
    // CSS reads them there. The copy keeps the closed text.
    const { text: css, tokens } = await turns.run(closedSheet(own));
    // Its own text is the page's, which the text limit does not count. Where
    // the copy's <base> resolves it as the page does, its URLs keep their
    // text, apart from those found by name, as without imports. Where it does
    // not, because the page's <base> comes after it (#185), its URLs are made
    // absolute against its own base, and what that adds counts, as for a
    // stylesheet file.
    // When that would not fit, its imports and URLs all stay as written.
    const base = parsedBase(style);
    const absolute = base !== baseUrl;
    const inlined =
      absolute || cssImports(css, tokens).length > 0
        ? await inlineImports(css, base, context, budget, turns, {
            seen: new Set(),
            tokens,
            own: { length: 0, absolute },
          })
        : null;
    const prepared =
      inlined?.text ??
      (await turns.run(locateCssUrls(css, base, context, tokens, budget, plainGrowth)));
    // What serializing the page's own text adds is not preparing's. A <style>
    // whose prepared text would not fit, serialized, keeps its own.
    const written = escapes(own, style.namespaceURI);
    if (!budget.add(escapes(prepared, style.namespaceURI) - written)) continue;
    // Escaped before comparing, so that a style whose text needs only the escape is written too.
    const text = styleElementText(prepared);
    if (text !== own) setStyleText(style, text);
  }
  await turns.run(prepareStyleAttributes(root, parsedBase, baseUrl, context, budget));
}

/**
 * The `<style>` for a link's stylesheet, with the link's attributes that
 * decide how the stylesheet applies: `media`, and `title`, which keeps it in
 * its set of alternative stylesheets. A link's `type` may have parameters,
 * which would keep a `<style>` from applying (`isCssStyle`).
 */
function styleFor(link: Element, css: string): Element {
  const style = link.ownerDocument.createElementNS(HTML_NAMESPACE, "style");
  for (const name of ["media", "title"]) {
    const value = link.getAttribute(name);
    if (value !== null) style.setAttribute(name, value);
  }
  setStyleText(style, css);
  return style;
}

export interface PageOptions {
  /** A stylesheet for pages without styles of their own (see reading.ts). */
  readonly readingStyle?: string;
  /**
   * Whether the copy is no longer wanted, as when its view has closed:
   * preparing it then ends with a `StoppedError`, at its next turn or before
   * it reads another file.
   */
  readonly stopped?: () => boolean;
}

export interface PreparedPage {
  /** The serialized copy. */
  readonly html: string;
  /** Whether the page has styles of its own, which the reading style leaves alone. */
  readonly ownStyles: boolean;
  /**
   * Whether preparing made the copy's root inert, which the view then removes.
   * A page whose root is inert itself stays as it is.
   */
  readonly madeInert: boolean;
}

/**
 * The HTML templates in a document or a template's content, including those
 * in their own content: a shadow root declared inside another one is there.
 */
function templates(root: ParentNode, found: HTMLTemplateElement[] = []): HTMLTemplateElement[] {
  for (const template of root.querySelectorAll("template")) {
    // An SVG or MathML element of that name has no content.
    if (template.namespaceURI !== HTML_NAMESPACE) continue;
    // Added one at a time: a page can hold more templates than a call can
    // take arguments.
    found.push(template);
    templates(template.content, found);
  }
  return found;
}

/**
 * The comment that a copy with open shadow roots has just before each
 * template that declares one. Parsing the copy for the frame attaches the
 * template's content to its host and leaves the template out, so that only
 * the comment shows where among the host's own content the source has the
 * shadow root's tags. A declaration that the host does not attach stays a
 * template, just after its mark. Comments match no selector, and the page has
 * no scripts to see them.
 */
export const SHADOW_ROOT_MARK = "html-page-viewer: shadow root";

/**
 * The names of the attribute that declares a template's content a shadow
 * root. `shadowroot` is the earlier name, which the Chromium in older
 * Obsidian installers still reads and newer ones ignore.
 */
const SHADOW_ROOT_ATTRIBUTES = ["shadowrootmode", "shadowroot"];

/**
 * Whether an element is an HTML template that declares a shadow root, by
 * either name of the attribute, which a host may attach.
 */
export function declaresShadowRoot(element: Element): boolean {
  if (element.localName !== "template" || element.namespaceURI !== HTML_NAMESPACE) return false;
  return SHADOW_ROOT_ATTRIBUTES.some((name) =>
    /^(open|closed)$/i.test(element.getAttribute(name) ?? ""),
  );
}

/**
 * Adds a space to each of the page's own comments that has the text of
 * `SHADOW_ROOT_MARK`, so that only the copy's marks have it. Content without
 * elements, which preparation skips, has no host among whose children a
 * comment could be taken for a mark.
 */
function changeMarkComments(roots: readonly ParentNode[]): void {
  for (const root of roots) {
    const doc = root.ownerDocument ?? (root as Document);
    const comments = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    for (let node = comments.nextNode(); node !== null; node = comments.nextNode()) {
      const comment = node as Comment;
      if (comment.data === SHADOW_ROOT_MARK) comment.data += " ";
    }
  }
}

/**
 * Turns the page's closed declarative shadow roots into open ones, and marks
 * each declaration with `SHADOW_ROOT_MARK`. Parsing the copy for the frame
 * attaches them, while preparing it leaves them as templates.
 */
function openShadowRoots(found: readonly HTMLTemplateElement[]): void {
  for (const template of found) {
    if (!declaresShadowRoot(template)) continue;
    for (const name of SHADOW_ROOT_ATTRIBUTES) {
      if (/^closed$/i.test(template.getAttribute(name) ?? "")) template.setAttribute(name, "open");
    }
    template.before(template.ownerDocument.createComment(SHADOW_ROOT_MARK));
  }
}

/**
 * Keeps the line feed that starts the text of a `<pre>`, `<textarea>`, or
 * `<listing>`, as where an empty line follows its tag. HTML's parser drops one
 * line feed after such a tag, and serializing adds none, so without another
 * one the frame's parse of the copy would drop the text's own (#148).
 */
function keepFirstLineFeeds(root: ParentNode): void {
  for (const element of root.querySelectorAll("pre, textarea, listing")) {
    if (element.namespaceURI !== HTML_NAMESPACE) continue;
    const first = element.firstChild;
    if (first?.nodeType !== Node.TEXT_NODE) continue;
    const text = first as Text;
    if (text.data.startsWith("\n")) text.data = `\n${text.data}`;
  }
}

/**
 * Whether a page has a stylesheet of its own that Chromium applies: a <style>
 * or a stylesheet link, as preparation finds them, of the stylesheet set that
 * applies (`preferredSet`). A page whose only ones do not apply shows as it
 * would without them.
 */
function hasOwnStyles(tree: DocumentFragment, preferred: string | null): boolean {
  return styleElements(tree, preferred).length > 0 || stylesheetLinks(tree, preferred).length > 0;
}

/**
 * A part of the page that is prepared as a whole: the document, or the
 * content of a template, with what decides how its stylesheets apply.
 */
interface PageRoot {
  readonly node: ParentNode;
  /**
   * The base URL that each of its elements resolves what it names against as
   * it is parsed (`parsedBases`).
   */
  readonly parsedBase: (element: Element) => string;
  /**
   * The document's preferred stylesheet set (`preferredSet`), or `EVERY_SET`
   * for a template's content, where titles do not decide which stylesheets
   * apply (`inStylesheetSet`).
   */
  readonly preferred: StylesheetSet;
}

/**
 * Prepares the copy of a page that the rendered view shows. The work on its
 * references and stylesheets gives the window turns (`Turns`); what Chromium
 * does as a whole, parsing the page and serializing the copy, does not.
 */
export async function preparePage(
  html: string,
  context: PageContext,
  options: PageOptions = {},
): Promise<PreparedPage> {
  const turns = new Turns(options.stopped);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const { doctype, documentElement: root, head } = doc;
  // The page's tree is prepared outside its document. In one, also in one
  // that nothing shows, Chromium parses the stylesheet of a <style> that is
  // put there, at once: over a second for 15 million characters, for nothing,
  // as the frame parses the copy again (#158).
  const tree = doc.createDocumentFragment();
  tree.append(root);

  // The page's base URL, which the copy's <base> gives every reference that
  // resolves once the page is parsed. The page's own <base>, if any, is
  // resolved against the file's location, as a browser opening the file
  // would.
  const base = documentBase(tree, context.pageUrl);
  const baseUrl = base.url;

  // A template's content is outside the document's tree, and the shadow roots
  // that a page declares come from templates, so each template's content is
  // prepared as the document is. Their references resolve against the
  // document's base, as the frame resolves them. Content without elements has
  // nothing to prepare.
  const found = templates(tree);
  // The stylesheets and resource attributes that Chromium parses before a
  // <base> resolve against the page's address instead.
  const parsedBase = parsedBases(tree, found, base.element, context.pageUrl, baseUrl);
  // Which of the document's titled stylesheets apply, as preparing leaves its
  // titles and the elements that name its set where they are. Nothing above
  // changes the document.
  const preferred = preferredSet(tree, parsedBase);
  const ownStyles = hasOwnStyles(tree, preferred);
  const roots: PageRoot[] = [{ node: tree, parsedBase, preferred }];
  for (const { content } of found)
    if (content.firstElementChild !== null)
      roots.push({ node: content, parsedBase, preferred: EVERY_SET });
  // The roots share the page's stylesheet limits, in their order.
  const budget = new StylesheetBudget(context);
  for (const part of roots) {
    await turns.run(prepareReferences(part.node, part.parsedBase, baseUrl, context, budget));
    await turns.run(addTooltips(part.node, baseUrl, context, budget));
    await inlineStylesheets(part, baseUrl, context, budget, turns);
  }

  // What the policy below does not govern: a refresh would navigate the frame
  // away from the copy, and hints have Chromium look up the servers that the
  // page names, or connect to them (#252). Chromium acts on a <meta> only in
  // the document's tree, not in a shadow root. What the page's frames hold is
  // not prepared, so their own hints stay (SECURITY.md).
  for (const meta of tree.querySelectorAll("meta[http-equiv]")) {
    const pragma = meta.getAttribute("http-equiv")?.trim().toLowerCase();
    if (pragma === "refresh" || pragma === "x-dns-prefetch-control") meta.remove();
  }
  for (const { node } of roots) {
    for (const link of node.querySelectorAll("link[href]"))
      if (linkTypes(link).some((type) => type === "dns-prefetch" || type === "preconnect"))
        link.removeAttribute("href");
  }
  for (const { node } of roots) keepFirstLineFeeds(node);
  // A comment's text is in the source as it is, so only a page whose source
  // has the mark's text can have a comment with it.
  if (html.includes(SHADOW_ROOT_MARK)) changeMarkComments(roots.map(({ node }) => node));
  openShadowRoots(found);
  const madeInert = !root.hasAttribute("inert");
  if (madeInert) root.setAttribute("inert", "");

  const policy = doc.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", pagePolicy(context.vaultUrl));
  const copyBase = doc.createElement("base");
  copyBase.setAttribute("href", baseUrl);
  head.prepend(policy, copyBase);

  if (!ownStyles && options.readingStyle !== undefined) {
    const reading = doc.createElement("style");
    reading.id = READING_STYLE_ID;
    reading.textContent = styleElementText(options.readingStyle);
    copyBase.after(reading);
  }

  const start = doctype === null ? "" : `${new XMLSerializer().serializeToString(doctype)}\n`;
  return { html: start + root.outerHTML, ownStyles, madeInert };
}
