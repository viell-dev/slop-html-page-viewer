# HTML Page Viewer (viell)

[![CI](https://github.com/viell-dev/slop-html-page-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/viell-dev/slop-html-page-viewer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

A personal fork of [HTML Page Viewer](https://github.com/viggomeesters/obsidian-html-page-viewer),
the Obsidian plugin by Viggo Meesters that opens HTML files in a vault, for reading saved web pages
and other local HTML in Obsidian.

The fork is not in Obsidian's community plugin directory. It is built for its owner's vaults; its
[releases](https://github.com/viell-dev/slop-html-page-viewer/releases) are for installing by hand,
and anyone may use it under the license.

This guide describes **0.7.0**, the latest full release, on **Linux desktop**. See
[troubleshooting](#troubleshooting) for help and [the security model](#security-model) for what a
page can access.

## Install

1. Download `viell-html-page-viewer-<version>.zip` from the newest
   [release](https://github.com/viell-dev/slop-html-page-viewer/releases/latest).
2. Unzip it into your vault's `.obsidian/plugins/` folder, so that
   `.obsidian/plugins/viell-html-page-viewer/` holds `main.js`, `manifest.json`, and `styles.css`.
3. In **Settings → Community plugins**, turn off upstream's HTML Page Viewer if it is installed,
   and turn on **HTML Page Viewer (viell)**; if it is not listed yet, reload the list of installed
   plugins.

To build it from a checkout instead, with Node.js 24 and npm, run `npm ci` and `npm run build`, and
copy the same three files from the checkout's root.

**Compatibility.** The fork supports Linux desktop with Obsidian 1.5.0 or later. Each change is
tested in Obsidian 1.5.3, the oldest public release that this allows, and in the latest release.
Windows is a development host with extra build and unit-test coverage; Linux Obsidian also runs
in Docker there. Windows Obsidian is not a supported target. macOS and mobile are out of scope,
and the plugin is marked desktop-only. Wider platform support can be reconsidered if the fork
moves beyond personal use.

**Update.** Install the newer release the same way, replacing the three files, then turn the
plugin off and on again in **Settings → Community plugins**, or restart Obsidian. Its settings are
kept. To go back to an earlier version, install that release the same way.

**Remove.** Uninstall the plugin in **Settings → Community plugins**. That deletes its folder,
`.obsidian/plugins/viell-html-page-viewer/`, with its settings, the only file it writes; turning it
off instead keeps them. It never changes the pages it opens.

## Try a saved page

In a test vault, create a `Saved` folder. Download the synthetic
[Example article.html](test/e2e/vaults/pages/Saved/Example%20article.html) and its
[figure.png](test/e2e/vaults/pages/Saved/2026-01-15/figure.png) (use GitHub's **Download raw
file**), and arrange them like this:

```text
Saved/
  Example article.html
  2026-01-15/
    figure.png
```

In Obsidian's file list, expand **Saved** and click **Example article.html**. With the default
settings, the rendered view shows an **Example article** heading, a green square with its caption, a
small table, and text in Obsidian's theme. The image loads from the folder beside the page. The
example's links to another saved page and a note need those files too; they are not needed to view
this page and image.

Use **Source** to read the HTML or **Split** to see it beside the preview. Neither view edits the
file. Pages never run scripts and show nothing from the web; see [Limits](#limits).

## What it does

- Opens `.html` and `.htm` files in their own Obsidian view, as a rendered preview by default, and
  the files of any other extension that its settings list, which it shows as HTML too.
- Shows a page with its local files: images and stylesheets in the vault load as they would next to
  the file on disk, also inside shadow DOM, which pages saved with their web components can contain.
  A reference that does not resolve as a path finds its file as Obsidian's own links do, by name or
  by a partial path.

  The viewer finds a page's files only where browsers read them. Its stylesheets are an HTML or SVG
  `<style>` element's own text and a stylesheet `<link>` in HTML; the elements inside an SVG
  `<style>`, a MathML `<style>`, and a `<link>` inside SVG or MathML stay as the page has them. A
  stylesheet names files only with its `url()`s, the strings in its `image-set()`s, and its imports,
  and only the imports at its start count, after nothing but `@charset`, `@supports-condition`
  rules, other imports, and `@layer` statements before the first import. Text inside other CSS
  strings and comments, such as `content: "url(icon.png)"`, stays as the page has it.

  The viewer reads only the `<style>` and `<link>` elements that Chromium applies, and leaves the
  others as the page has them, reading and copying nothing for them. A `<style>` applies with no
  `type`, an empty one, or `text/css` in any case, without parameters or spaces. A link applies
  unless it has a `disabled` attribute, with no `type`, or one whose part before any `;`, trimmed of
  spaces, is empty or `text/css` in any case, such as `TEXT/CSS ; charset=utf-8`. Other types, such
  as `text/x-scss`, keep another stylesheet language in the page for its scripts. A page whose only
  stylesheets are such elements shows as a page without styles of its own
  ([#147](https://github.com/viell-dev/slop-html-page-viewer/issues/147)).

  It also reads only the titled stylesheets that Chromium applies. In the page itself, an untitled
  `<style>` or stylesheet link applies, and a titled one only with the title of the preferred set:
  the first title of a `<style>` or a stylesheet link, or the content of a
  `<meta http-equiv="Default-Style">` before it. A link names the set also when its file is missing,
  but not with a blank or invalid `href`. An `alternate stylesheet` link never names it, and applies
  only with its title. In shadow DOM, titles do not matter, and no alternate link applies. The
  others stay as the page has them, and nothing is read or copied for them
  ([#169](https://github.com/viell-dev/slop-html-page-viewer/issues/169)).

  A link is a stylesheet link only when a space, tab, line feed, form feed, or carriage return
  separates `stylesheet` from the other words of its `rel`, as HTML splits it. With a no-break space
  or another space between them, the words are one, browsers load nothing, and the viewer reads
  nothing for it. A URL attribute keeps such a space at its start or end, and a `srcset` one inside
  a URL, as browsers read them. Obsidian 1.5.3 splits `rel` only at spaces and line feeds, so there
  a link with a tab, a form feed, or a carriage return written as `&#13;` in its `rel` applies in
  the viewer but not in a browser
  ([#192](https://github.com/viell-dev/slop-html-page-viewer/issues/192)).

  Each of the page's stylesheets, its own and imported ones, ends where CSS ends it: an import
  without its `;` at the end of a `<style>` or a linked stylesheet counts, and an unquoted URL at
  the end of a linked stylesheet is that stylesheet's, resolved from its folder
  ([#155](https://github.com/viell-dev/slop-html-page-viewer/issues/155)).

  A `style` attribute ends where CSS ends it too: a `url(`, or a string in `image-set()` or
  `-webkit-image-set()`, that its end leaves open, as in `style='background-image: url("icon.png'`,
  names its file, which browsers load; another string left open there names nothing. Before a later
  `<base>`, such a reference resolves from the page's folder, and a name that does not resolve as a
  path is found by name. The attribute keeps its text, apart from such a reference
  ([#194](https://github.com/viell-dev/slop-html-page-viewer/issues/194)).

  A string in `image-set()` or `-webkit-image-set()`, as in
  `image-set("icon.png" 1x, "icon@2x.png" 2x)`, names a file as a `url()` does: in a linked or
  imported stylesheet, it resolves from that stylesheet's folder, and a name that does not resolve
  as a path is found by name. What making it absolute adds counts toward the page's limits on
  stylesheets, as for a `url()`. Other strings, such as those of `type()`, `format()`, and
  `local()`, name nothing ([#179](https://github.com/viell-dev/slop-html-page-viewer/issues/179)).

  The page's stylesheets resolve as Chromium resolves them while it reads the page, against the base
  that applies where each stands. A `<style>`, with its imports, a stylesheet link, and a `style`
  attribute before the page's `<base>`, such as one at the end of its `<head>`, resolve against the
  page's own folder, also in shadow DOM before the `<base>`; the others resolve against the
  `<base>`. The viewer makes the URLs of those before it absolute, and what that adds counts toward
  the page's limits on stylesheets; past them, such a stylesheet keeps its URLs as written, which
  then resolve against the `<base>`. A `<base>` that Chromium ignores, one inside SVG and one with a
  `data:` or `javascript:` URL, does not move the page's files
  ([#185](https://github.com/viell-dev/slop-html-page-viewer/issues/185)).

  The page's other references before its `<base>` resolve against its own folder too: images, also
  those of a `srcset` and a `<picture>`, image inputs, video posters, video and audio and their
  sources, text tracks, and SVG `<use>` and `<image>`, also in shadow DOM. The viewer makes their
  URLs absolute against the page's own address. Chromium resolves image inputs, posters, media,
  their sources, text tracks, and SVG `<image>` a moment after it reads them, so in a browser they
  come from the page's folder in a longer page or one with a script before the `<base>`, but from
  the `<base>`'s folder in a short page; see [Limits](#limits). What making these URLs absolute adds
  to the copy counts toward the page's text limit
  ([#187](https://github.com/viell-dev/slop-html-page-viewer/issues/187)).

  The same holds for the `background` attributes of the `<body>` and of tables, their columns, row
  groups, rows, and cells, and SVG `<feImage>`. A name of theirs that does not resolve as a path is
  found by name. Chromium resolves an `<feImage>` before the `<base>` in every page, and a
  `background` attribute as it does an image input
  ([#198](https://github.com/viell-dev/slop-html-page-viewer/issues/198)).

- Shows pages without styles of their own in Obsidian's theme, light or dark: its colors and fonts,
  and its line width while **Readable line length** is on. The **Theme** button shows a page as a
  browser would instead.
- Follows links as Obsidian does: web links open outside Obsidian, in the default browser, links to
  other HTML pages open them in the viewer, links to notes and other vault files open them as
  Obsidian opens a file, and links within the page scroll to their target. Following HTML and SVG
  links (including legacy `xlink:href`) is supported, also in shadow DOM, which pages saved with
  their web components can contain.

  A link to a vault file opens as a link in a note in the page's tab does: in that tab, or with
  Ctrl-click or a middle click in a new tab beside it, also while a tab in another tab group or
  window is the active one. A link in a pinned tab opens where one in a pinned note does. In a
  sidebar, a link opens in the sidebar's tab, and Ctrl-click or a middle click opens a new tab in
  the main area.

  Hovering an HTML link shows where it leads, and hovering an image shows its alt text, also inside
  shadow DOM, unless the page gives them titles of its own. So does hovering an SVG link that
  nothing inside names. An SVG link with text, a labelled or titled shape, a `<use>` icon, or HTML
  content in a `<foreignObject>` inside shows none: Chromium reads an SVG link's tooltip as its name
  for assistive technology, in place of the name that its content gives it, so the viewer leaves
  that name.

- Renders the page in a sandboxed frame. Pages never run scripts, and load nothing from the web: a
  page shows the vault's files and what the page itself holds, such as `data:` images; an image, a
  font, a stylesheet, media, or a frame that it names on the web does not show, and Obsidian
  contacts no server for it. Links to the web still open outside Obsidian
  ([#252](https://github.com/viell-dev/slop-html-page-viewer/issues/252)).

- Shows the source with HTML syntax highlighting, in the colors that Obsidian's theme gives code,
  and line numbers, wrapping long lines.
- Shows the source and the page side by side in its **Split** view, one above the other in a narrow
  pane. The two sides scroll in step, for a page that scrolls as a whole, also where the page's
  content is inside shadow DOM.
- Finds text in the source and in the rendered page: the toolbar's search button, Ctrl+F while the
  viewer has focus, or the **Find in page** command opens a find bar, which highlights every match,
  up to 10,000, and moves between them with Enter and Shift+Enter; Escape closes it, and closing
  keeps the query. In the split view, it finds in the source, which the page follows.

  In the page, find searches the text that Obsidian paints, also in the page's shadow roots and
  slots. A match stays within a paragraph or another block, and within one shadow root. Find leaves
  out text that the page hides, such as with `display: none`, `visibility: hidden`, or zero opacity,
  and fallback content and SVG resources that Obsidian never paints. It finds painted SVG text, also
  directly in `foreignObject`, and a closed select's chosen option, which it cannot highlight;
  multiple selects, list boxes, and option `label` attributes are not searched.

- Keeps a tab's **Theme** and **Rendered**, **Source**, or **Split** choice for the next page it
  shows, also after a note in between. A new tab starts rendered.
- When its tab moves to another tab group or window, a page keeps the theme and line width that it
  shows and, for a page that scrolls as a whole, its place, and the split view's two sides stay in
  step there. The place is the part of the page at the window's top, so it holds where the page
  wraps differently in its new pane. The **Source** view shows the line that was at its top, as its
  long lines wrap in the new pane
  ([#189](https://github.com/viell-dev/slop-html-page-viewer/issues/189)).

  A tab that moves while another tab of its tab group shows, as from its tab header's menu, keeps
  its place in the same way, and so does a hidden tab whose tab group Obsidian lays out anew, as for
  **Split down** in the tab in front of it. A page whose scrolling had not been at rest for a tenth
  of a second when the tab hid shows where it rested before that scroll; after **Split down**, the
  split view's source then shows where it was scrolled, apart from the page
  ([#186](https://github.com/viell-dev/slop-html-page-viewer/issues/186)).

  After a move, the split view's side that was scrolled last leads, as when Obsidian shows a hidden
  tab again. Where that was the source, it keeps the line that was at its top and the page follows
  it ([#195](https://github.com/viell-dev/slop-html-page-viewer/issues/195)).

- A page that scrolls as a whole also keeps its place when Obsidian shows its tab again after hiding
  it, as after another tab of its tab group or a collapsed sidebar. In the split view, both sides go
  back where they were and stay in step, also where the source's long lines wrap. The **Source**
  view, and the parts of a page that scroll by themselves, keep their place there too
  ([#178](https://github.com/viell-dev/slop-html-page-viewer/issues/178)).

  Where the pane changed width while the tab was hidden, as when a sidebar opened or closed
  meanwhile, the page shows the part that was at its top, and the **Source** view and the split
  view's source the line that was at their top, as they wrap now. So does a page that had shown only
  for a moment, as while stepping through a tab group's tabs, however soon its tab shows again. A
  page that was still scrolling when the tab hid, or stopped less than a tenth of a second before,
  goes back as far down as it was, which can show another part there
  ([#182](https://github.com/viell-dev/slop-html-page-viewer/issues/182)).

  A source, unlike a page, keeps its line also where its tab hid or moved within a tenth of a second
  of a scroll; one made in the same instant as the hide or the move is not kept.

- Has settings for **Theme in new tabs**, on by default; **Wrap long lines in the source view**, on
  by default; and **File extensions**, `html, htm` by default. On Obsidian 1.13 and later, these
  settings also appear in the global settings search.
- Never writes to the files it opens.

Planned changes are tracked as [issues](https://github.com/viell-dev/slop-html-page-viewer/issues).

### Limits

- **Nothing from the web shows**: no image, font, media, or stylesheet, Google Fonts among them. A
  page that was saved without its images shows their alt text in their place; the original page,
  where it is still there, shows them in a browser. Pages in frames do not show either, also ones
  from the vault, apart from what the page itself holds, as in a `srcdoc` attribute or a `data:` URL
  ([#252](https://github.com/viell-dev/slop-html-page-viewer/issues/252)).
- **A page that needs its scripts to show its content** does not show it, as pages never run
  scripts. Open such a page in a browser.
- **A local stylesheet applies only from a file whose name ends in `.css`.** Obsidian's own security
  policy allows a page only inline styles, so the viewer copies each linked stylesheet from the
  vault into the page it shows.
- **Some imports of vault stylesheets do not apply.** The viewer copies a page's imports of
  stylesheets in the vault into the page, but not these, which the page does not load either:
  - imports with a scope, such as `@import "card.css" scope(.card);`, which Obsidian's Chromium does
    not apply either;
  - imports after a rule that browsers drop as invalid, such as an unknown at-rule, which browsers
    still apply: telling which rules are valid would take a CSS parser;
  - an import into a cascade layer, or with media or support conditions, of a stylesheet that has a
    `}` outside any block: in the block that the viewer puts around such imports, that `}` would end
    the block early.

  Imports into cascade layers, such as `@import "base.css" layer;`, are copied into `@layer` blocks,
  which take the places in the layer order that the imports give, and imports with support
  conditions into `@supports` blocks where Obsidian's Chromium applies such imports. Obsidian
  1.5.3's Chromium 114 reads support conditions as a media condition that is never true, and so does
  the viewer there. An import whose stylesheet is empty, missing, or not copied still declares its
  layer where the import is, as in browsers
  ([#151](https://github.com/viell-dev/slop-html-page-viewer/issues/151)).

- **Copying an import can change what CSS reads in the stylesheets.** The viewer puts an imported
  stylesheet's text where its import was. Its `@namespace` rule then applies to the importing
  stylesheet's later rules too, and after another imported stylesheet's rules, it does not apply at
  all. `<!--` and `-->` between an imported stylesheet's rules become spaces, as they would
  otherwise keep a rule inside a block from applying. An import that the viewer does not copy leaves
  only the declaration of its layer, if it has a named one, which counts after copied rules and
  inside blocks too, so that the layers keep their order. What the viewer adds for conditions counts
  toward the page's 16 million characters of stylesheets, below; past them, the import's stylesheet
  is left out ([#152](https://github.com/viell-dev/slop-html-page-viewer/issues/152)).

- **A page with very many or very large stylesheets shows only some of its styles.** For each page,
  also its shadow DOM, the viewer follows at most 1,000 links and imports of vault stylesheets, up
  to eight imports deep, and copies at most 16 million characters of the stylesheets' text. Each
  link and import that it follows counts, also when its stylesheet is missing, too large, or then
  left out. A repeated link of a stylesheet in the page, or import of it in one of the page's own
  `<style>` elements, gets what the first link or import of it got, once the limits have left that
  whole, and is not followed again: a repeat of a stylesheet copied whole counts only the text that
  it adds to the copy, with its imports in it and its URLs made absolute, and a repeat of one that
  is missing or cannot be read counts nothing. So a page of components that each link the same
  stylesheet shows whole. The stylesheets of the links and imports past either limit are left out. A
  smaller stylesheet after one too large for what remains is still copied
  ([#154](https://github.com/viell-dev/slop-html-page-viewer/issues/154)).

  A stylesheet's text counts as preparing writes it into the page: closed where CSS ends it, with
  its URLs made absolute against its own address or pointed at the file found by name, and with the
  characters that take more room as HTML, `&`, `<`, and `>` in an SVG `<style>`
  ([#183](https://github.com/viell-dev/slop-html-page-viewer/issues/183)). A page's own `<style>`
  counts nothing: it keeps its URLs as written, which the copy's `<base>` resolves as the page does,
  apart from those found by name. Only for one before the page's `<base>`, and a `style` attribute
  there, whose URLs are made absolute instead, what that adds counts
  ([#185](https://github.com/viell-dev/slop-html-page-viewer/issues/185)). A stylesheet whose text,
  so rewritten, would not fit is left out, as one too large is, takes nothing from the limit, and
  its imports are not followed: with its URLs as written, they would resolve against the page, and
  its images and fonts would not load. A repeat of its link or import is left out without being
  prepared again. What preparing such stylesheets wrote before it stopped counts toward a limit of
  its own, of 32 million characters for each page, and the viewer copies a stylesheet only within
  what remains of both: once that limit is spent, it prepares no further stylesheet, also one that
  would fit, and only repeats those that it has copied whole. So what it rewrites of stylesheets
  that it then leaves out stays within that limit, apart from the text that closes the last of them,
  which counts at once and can be as long as that stylesheet
  ([#177](https://github.com/viell-dev/slop-html-page-viewer/issues/177)).

  What the viewer adds to the page's own markup counts toward the same 16 million characters: the
  addresses of files that it finds by name, those that it makes absolute before a page's `<base>`,
  and the tooltips of links and images. Past the limit, a reference stays as the page has it, so
  that one found only by name shows nothing, and no tooltip is added. Without it, a short page could
  make a copy hundreds of times as long. An ordinary page stays far below it: 500 images found by
  name add about 50,000 characters
  ([#184](https://github.com/viell-dev/slop-html-page-viewer/issues/184)).

- **Obsidian can pause for a moment when a very large page opens.** It responds while the viewer
  prepares a page's references and stylesheets, and the viewer stops preparing a page once its tab
  closes or shows something else. What Chromium does in one go still keeps Obsidian from responding:
  parsing the page, and parsing the copy's stylesheets in the frame, as a browser parses them too,
  about a twentieth of a second for each million characters of one
  ([#158](https://github.com/viell-dev/slop-html-page-viewer/issues/158)).

- **An element after a page's late `<base>` that repeats one before it** can show its `style`
  attribute's images from the `<base>`'s folder, where Chromium shows them from the page's. Chromium
  reuses what it parsed for an element with the same tag and the same attributes in the same order,
  and so resolves the repeat against the page, also in shadow DOM. Chromium 114, in Obsidian 1.5.3,
  also does this for another tag with the same attributes, and for a `<style>` with the same text
  and no imports. The viewer resolves every element after the `<base>` against it, and does not
  imitate this caching, which Chromium versions do differently
  ([#191](https://github.com/viell-dev/slop-html-page-viewer/issues/191)).

- **Image inputs, video posters, media, their sources, text tracks, SVG `<image>`, and `background`
  attributes before a page's late `<base>`** come from the page's folder in the viewer. Chromium
  resolves their URLs when it lays them out or starts to load them, a moment after it reads them:
  against the page's address when it has not read the `<base>` by then, as in a longer page or one
  with a script before the `<base>`, but against the `<base>` in a short page that it reads at once.
  Such a short page shows them from the `<base>`'s folder in a browser, and not in the viewer
  ([#187](https://github.com/viell-dev/slop-html-page-viewer/issues/187),
  [#198](https://github.com/viell-dev/slop-html-page-viewer/issues/198)).

- **Some malformed markup shows otherwise than in a browser.** The viewer parses a page, prepares
  it, and writes it as HTML again for its frame to parse, and HTML cannot write every tree so that
  it reads as the same one. A known case is a MathML element that the parser moved out of a table:
  the frame can read a `<style>` inside it as markup, whose files the viewer has then not prepared
  ([#148](https://github.com/viell-dev/slop-html-page-viewer/issues/148)).

- **A video's text tracks from the vault do not load**, such as its captions. Unless its video has a
  `crossorigin` attribute, browsers load a text track only from the page's own origin, which in the
  viewer's frame no vault file shares, and the viewer copies no files but stylesheets into a page
  ([#196](https://github.com/viell-dev/slop-html-page-viewer/issues/196)).
- **Video and audio show Chromium's own controls**, which cover the lower part of a video's poster,
  and all of a small video's: HTML has browsers show them wherever a page's scripts cannot run, so
  that its media can still be played. The poster itself loads as in a browser
  ([#196](https://github.com/viell-dev/slop-html-page-viewer/issues/196)).
- **An SVG `<use>` of a symbol in another file shows nothing**, as in
  `<use href="icons.svg#home"/>`; a symbol in the page itself shows. Browsers load the other file
  only from the page's own origin, which in the viewer's frame no vault file shares, and Obsidian
  1.15.1 refuses a copy of it as a `data:` URL, so the viewer does not copy such files
  ([#196](https://github.com/viell-dev/slop-html-page-viewer/issues/196)).
- **Parts of a page that scroll by themselves start again from their beginning** when its tab moves
  to another tab group or window, as does a page that scrolls only inside such a part, such as a
  main column beside a sidebar, or a wide table or code block in a box of its own. Only the place of
  the page as a whole is kept. A part that the page opens, such as a `<details>` element or a
  section that a checkbox shows, is closed again. A page whose place was inside it shows the closed
  part at the window's top: a `<details>` element with its summary, and a section that the page's
  styles close by its height from where its content would begin, so that a heading just before it is
  just above the window's top, or in view when an element around the section clips it too. For a
  section that they hide so that it takes no space, the page shows the element around it from that
  element's top.
- **A link to a part of another page** opens that page at its top.
- **A link that SVG `<use>` copies** from elsewhere in the page does nothing when clicked: the
  viewer cannot tell which copied link it is, and the page stays in its frame.
- **Files outside the vault never load**, even when a page refers to them, and links to them are
  refused.

## How it differs from upstream

- It shows a page's local files, gives unstyled pages Obsidian's theme, and follows links in
  Obsidian. Upstream loads the file itself into the frame, where the page's local images and
  stylesheets do not load.
- Its plugin id is `viell-html-page-viewer` and its name "HTML Page Viewer (viell)", so that
  Obsidian never replaces it with an upstream release. Both plugins open `.html` and `.htm` files,
  so enable only one of them.
- It never runs a page's scripts. Upstream can, and remembers the choice for each file, also after
  Obsidian restarts.
- It has settings, a find bar, and a split view of the source beside the page.

Changes that could serve upstream's users are kept separate from fork-only ones and offered
upstream; [issue #2](https://github.com/viell-dev/slop-html-page-viewer/issues/2) tracks them.
Upstream's source view came from the fork, so the two show and highlight the source alike.
[CHANGELOG.md](CHANGELOG.md) lists the fork's releases, and upstream's own after them.

## Keyboard

The toolbar's buttons are ordinary buttons with labels, reached with Tab. **Rendered**, **Source**,
and **Split** form a group named **View mode**, in which the selected one says it is pressed.
**Theme** says whether it is on. Ctrl+F, while the viewer has focus, opens the find bar. In it,
Enter moves to the next match and Shift+Enter to the previous one, Escape closes it, and the number
of matches is announced as it changes. The **Find in page** command has no hotkey of its own; one
can be set in **Settings → Hotkeys**.

## Troubleshooting

- **The plugin is not listed** after unzipping: check that its folder is named
  `viell-html-page-viewer` and directly holds `main.js`, `manifest.json`, and `styles.css`, then
  reload the list of installed plugins.
- **HTML files open in another viewer**: upstream's HTML Page Viewer or another plugin has the
  extension. Turn the other plugin off; the **File extensions** setting says when another view has
  an extension.
- **A page shows without its images**: images on the web never show, and neither do files outside
  the vault. A reference that resolves to no vault file, by path or by name, shows nothing.
- **A page shows without its styles**: stylesheets from the web, Google Fonts among them, do not
  apply, and a local stylesheet applies only from a `.css` file. A stylesheet that cannot be read is
  left out, as a missing one is, and so are some imports and the stylesheets past a page's limits;
  see [Limits](#limits).
- **The view says it is unable to prepare a page**: the viewer could not make the copy of the page
  that it shows, and says why rather than show the file without the copy's protections. The source
  view still shows the file, and **Refresh preview** tries again. Report a defect with the message.
- **The split view's sides scroll apart**: the split view follows only a page that scrolls as a
  whole.
- **Ctrl+F opens Obsidian's search**: the viewer does not have focus. Click in it first, or use the
  **Find in page** command.

If none of these explains it, [report a defect](CONTRIBUTING.md#report-a-defect).

## Security model

The view shows a copy of the page, never the file itself, in a sandboxed frame; a page whose copy
cannot be prepared shows an error instead. The sandbox grants only `allow-same-origin`, so that the
page can load the vault's files. The page cannot run scripts, submit forms, open popups, or navigate
Obsidian.

The copy carries a policy that lets Obsidian's file URLs load only from inside the vault, and
nothing from the web. The plugin itself makes no network requests, does not use the clipboard, and
only reads vault files: the page, and the `.css` files it links as stylesheets. The one file it
writes is its own settings. In version 0.6.0 and earlier, scripts could be turned on, and a page
could load the images, fonts, or scripts on the web that it refers to. [SECURITY.md](SECURITY.md)
has the details and how to report a vulnerability.

## Status

The fork is written and maintained by AI agents, and no person reviews the code. Changes are
accepted on their tests and on CI on Linux and Windows. These include tests in Obsidian itself, on
the oldest and the newest supported version, of a synthetic vault of archived web pages; on the
newest version, each page is also compared with how the frozen prototype build showed it.
[TESTING.md](TESTING.md) lists which tests back each promise here, and what they do not cover.

## Contributing, security, and license

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to report a defect and how to make a change, and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) what is expected of everyone who takes part. Report
vulnerabilities as [SECURITY.md](SECURITY.md) describes.

The fork is released under the [MIT license](LICENSE), as upstream is, and keeps upstream's
copyright notice. Upstream acknowledges that it was informed by the MIT-licensed
[JiaLinZhang24/obsidian-html-viewer](https://github.com/JiaLinZhang24/obsidian-html-viewer), and
includes no source code from it.
