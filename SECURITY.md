# Security policy

Report a suspected vulnerability through [GitHub's private vulnerability
reporting](https://github.com/viell-dev/slop-html-page-viewer/security/advisories/new), with the
commit you built, the Obsidian version, and a minimal synthetic HTML file. Do not put exploitable
details or private documents in a public issue.

Reports are handled by an AI agent that the repository owner assigns, without a guaranteed response
time. Fixes are released as new versions of the fork. A vulnerability in code the fork shares with
[upstream](https://github.com/viggomeesters/obsidian-html-page-viewer) is also reported there,
through upstream's security policy, following the rules for submissions to upstream in
[AGENTS.md](AGENTS.md#upstream).

## Security model

HTML files can run scripts and load resources, so the viewer limits what a rendered page may do.

- **A copy in a sandboxed frame.** The view parses the file, prepares a copy of it, and shows the
  copy through the `srcdoc` of an `iframe` with a `sandbox` attribute. Parsing runs nothing, and the
  file is never changed. If the copy cannot be prepared, the view shows an error in its place, never
  the file itself, which has none of the copy's protections; the source view still shows the file.
  The frame has its sandbox from the moment it is created, so that no document of it ever has less
  of one.
- **No scripts.** Pages never run scripts. The sandbox grants only `allow-same-origin`, and the
  copy's own policy refuses scripts too. The page has Obsidian's origin, which a page needs in
  Obsidian to load the vault's files. Without `allow-scripts`, nothing in the page can use that
  origin: no script runs, including event handler attributes and `javascript:` links, and forms,
  popups, and navigation of Obsidian's window stay blocked. The sandbox must never grant
  `allow-scripts` as well, because a page with both could reach Obsidian, and through it the vault
  and the computer; it is one constant in the code, and tests cover it
  ([#252](https://github.com/viell-dev/slop-html-page-viewer/issues/252)).

  The copy holds no vault file's contents but its `.css` stylesheets', whose text goes into
  `<style>` elements; its other files load by their URLs, or not at all. So a text track, which
  Chromium loads only from the frame's own origin unless its video has a `crossorigin` attribute,
  does not load, rather than be copied
  ([#196](https://github.com/viell-dev/slop-html-page-viewer/issues/196)).

- **Only the vault's files, and nothing from the web.** The copy carries its own Content Security
  Policy, which the browser enforces together with Obsidian's. It allows the vault's files and
  `data:` URLs as images, media, and fonts, inline styles, and frames of `data:` URLs, and refuses
  everything else: web resources of every kind, scripts, `<object>` and `<embed>` content, and
  frames of other files. Obsidian's file URLs load only from inside the vault, so a page cannot show
  a file elsewhere on the computer by referring to it. A page in a `srcdoc` or `data:` frame
  inherits the policy. A frame of another HTML file of the vault would not, as that file would be a
  document of its own, so none loads.

  The copy also leaves out what the policy does not govern: a `<meta>` refresh, and the hints with
  which a page has Chromium look up or connect to a server, `preconnect`, `dns-prefetch`, and
  `x-dns-prefetch-control`. It leaves out only the page's own hints: a `dns-prefetch` in a page that
  a `srcdoc` or `data:` frame holds still has Chromium look up the name of the server, as does one
  that malformed markup hides from the viewer (#148, below) on Obsidian 1.5.3. Whoever answers for
  that name can then learn that the page was opened, but nothing of the vault, as the name is as the
  page has it, and nothing connects to the server
  ([#252](https://github.com/viell-dev/slop-html-page-viewer/issues/252)).

- **Version 0.6.0 and earlier** could run a page's scripts, when the toolbar's button or a setting
  turned them on. The sandbox then kept Obsidian and the vault's files out of their reach, apart
  from the files that the viewer copied into the page, which the scripts could read: its `.css`
  stylesheets and, with the setting **Local files with scripts on**, the images, media, text tracks,
  fonts, and scripts that it names. In those versions, a rendered page can also request the images,
  fonts, scripts, or media on the web that it refers to, as any browser would, with scripts on or
  off. Read
  [0.6.0's security model](https://github.com/viell-dev/slop-html-page-viewer/blob/0.6.0/SECURITY.md#security-model)
  before going back to it. Changed in 0.7.0
  ([#252](https://github.com/viell-dev/slop-html-page-viewer/issues/252)).
- **Links.** The view follows clicks on the page's links itself, including links inside shadow DOM,
  so the frame never leaves the copy: web links are handed to Obsidian to open outside it, vault
  files open in Obsidian, and links to other local files are refused. The copy declares the page's
  shadow roots open, so that none of its links is hidden from the view, and the view cancels every
  other navigation of the frame. The copy is also inert, so that nothing in it can be clicked,
  focused, or reached with keys, until the view has added its listeners to the document that shows
  it. That holds for every document the frame shows: when Obsidian moves a tab to another tab group
  or window, the frame loads the copy again, and the view adds its listeners as soon as the new
  document exists. On Chromium 135 to 141, which some Obsidian versions use, a page's own styles can
  lift that inertness, so there only the listeners protect it
  ([#127](https://github.com/viell-dev/slop-html-page-viewer/issues/127)).
- **CSS resources.** A stylesheet names resources only with its URL arguments, a string directly
  inside `image-set()` or `-webkit-image-set()` among them, and the sources of the imports that
  browsers apply, including their quoted forms: imports at the start of a stylesheet, after nothing
  but `@charset`, `@supports-condition` rules, other imports, and `@layer` statements before the
  first import. The viewer reads files only for links and imports; for its other URL arguments, it
  only makes them absolute or finds the file by name. Resource-like text inside other CSS strings
  and comments, in the page's stylesheets and in its shadow DOM's alike, causes no reads
  ([#179](https://github.com/viell-dev/slop-html-page-viewer/issues/179)).

  Each of the page's stylesheets, its own and imported ones, ends in the copy where CSS ends it,
  with what it leaves open closed. So string and comment text after an import stays text and names
  no file, an import without its `;` at a stylesheet's end is read, and an unquoted URL at a linked
  stylesheet's end resolves from that stylesheet's folder
  ([#155](https://github.com/viell-dev/slop-html-page-viewer/issues/155)). The scan does not
  evaluate CSS, and inlining can still change which of the importing sheet's rules an `@namespace`
  rule applies to ([#152](https://github.com/viell-dev/slop-html-page-viewer/issues/152)).

  The viewer also reads and copies the stylesheets of imports into cascade layers, and of imports
  with support conditions. Imports with a scope, which no Chromium in Obsidian applies, cause no
  reads ([#151](https://github.com/viell-dev/slop-html-page-viewer/issues/151)). An import whose
  stylesheet the copy does not take in, from the web or from a vault file that is missing or past a
  limit, leaves no import in the copy, only the declaration of its cascade layer, if it names one
  ([#152](https://github.com/viell-dev/slop-html-page-viewer/issues/152)).

  For each page, the viewer follows at most 1,000 links and imports, up to eight imports deep, and
  adds at most 16 million characters to the copy
  ([#154](https://github.com/viell-dev/slop-html-page-viewer/issues/154)). That counts the
  stylesheets' text with what closing it, making its URLs absolute, and the conditions of imports
  add. A stylesheet whose own text, so rewritten, would take the page past the limit is left out,
  and the stylesheets that it imports are not read. One can also be left out after its imports were
  read, where the conditions of its import, or what writing it as HTML adds, no longer fit. A page's
  own `<style>` keeps its URLs as written, which resolve against the page. The limits decide only
  how many of the stylesheets that the page's CSS names are read and copied; each read still passes
  the vault-path, `.css`, depth, cycle, and page-limit checks
  ([#177](https://github.com/viell-dev/slop-html-page-viewer/issues/177)).

  Each of the page's stylesheets resolves against the base that Chromium applies where it stands: a
  `<style>` and its imports, a stylesheet link, and a `style` attribute before the page's `<base>`
  resolve against the page's own address, so the viewer reads the stylesheet of such a link or
  import from the page's folder. It ignores a `<base>` inside SVG or MathML and one with a `data:`
  or `javascript:` URL, as Chromium does
  ([#185](https://github.com/viell-dev/slop-html-page-viewer/issues/185)).

  Version 0.6.0 differs in which stylesheets it reads, with the same vault-path, `.css`, depth, and
  cycle checks for each: none for imports into layers or with support conditions, or for an import
  without its `;` at the end of one of the page's own stylesheets; those before a page's late
  `<base>` from the `<base>`'s folder; and without a limit on how many a page names. A string in
  `image-set()` in its linked stylesheets names a file beside the page.

  Before 0.6.0, the viewer also read stylesheets, and with the setting **Local files with scripts
  on**, which 0.7.0 removed, copied files, that only CSS strings or comments named, or that imports
  named which never apply: one after a style rule, and one into a cascade layer written with a
  comment or an escape before `layer`. An imported stylesheet that ended inside a string or a
  comment could make text after its import name files. Each such read and copy still passed the
  vault-path, `.css`, file-type, and copy-limit checks, so none gave a page a file that it could not
  name in CSS that applies. Fixed in 0.6.0
  ([#91](https://github.com/viell-dev/slop-html-page-viewer/issues/91),
  [#136](https://github.com/viell-dev/slop-html-page-viewer/issues/136),
  [#139](https://github.com/viell-dev/slop-html-page-viewer/issues/139),
  [#144](https://github.com/viell-dev/slop-html-page-viewer/issues/144)).

- **What the plugin does.** It reads vault files to prepare the copy: the page, and the `.css` files
  that the page links or imports as stylesheets. It never writes to vault files, makes no network
  requests, and does not read or write the clipboard. The one file it writes is its own settings,
  which Obsidian keeps in the plugin's folder. Obsidian saves an open file's view to the file when
  the file leaves it; the viewer turns that saving off, so Obsidian does not write the files it
  shows either.

  Since 0.6.0, these include the `.css` files that the content of the page's `<template>` elements
  links or imports, read by the same file type, limits, and vault-only paths as the rest of the
  page's ([#124](https://github.com/viell-dev/slop-html-page-viewer/issues/124)). That covers its
  shadow DOM, which comes from such templates, and also a template that declares no shadow root.
  They also include those of a `<noscript>`, whose content shows where no scripts run
  ([#148](https://github.com/viell-dev/slop-html-page-viewer/issues/148)).

  Of the page's `<style>` and `<link>` elements, it reads only for an HTML or SVG `<style>`
  element's own text and for HTML stylesheet `<link>` elements, the ones whose namespace Chromium
  applies. The elements inside an SVG `<style>`, a MathML `<style>`, and a `<link>` inside SVG or
  MathML cause no reads, and the copy keeps them as the page has them. Such a `<link>` loads
  nothing; a `<style>` in its place would be parsed as SVG's or MathML's in the frame, which reads
  its text as markup. Before 0.6.0, the viewer read and copied for all of these, and replaced a
  `<link>` inside SVG or MathML with such a `<style>`; fixed in 0.6.0
  ([#143](https://github.com/viell-dev/slop-html-page-viewer/issues/143)).

  Of those, it reads only for the elements that Chromium also applies. The others cause no reads,
  and the copy keeps them as the page has them:
  - **By type:** a `<style>` applies with no `type`, an empty one, or `text/css` in any case,
    without parameters or spaces, and a link without `disabled` whose `type` is absent, or whose
    part before any `;`, trimmed of whitespace, is empty or `text/css` in any case. On Obsidian
    1.5.3, whose Chromium applies an SVG `<style>` only with a lowercase `text/css`, an SVG
    `<style>` with that type in other case is still prepared, though it applies nothing
    ([#147](https://github.com/viell-dev/slop-html-page-viewer/issues/147)).
  - **By title:** in the page itself, the untitled ones apply and those titled with the name of the
    preferred set, `alternate stylesheet` links of that title among them. The first of these in the
    page names the set: a `<meta http-equiv="Default-Style">` that is not empty, a titled `<style>`,
    or a titled stylesheet link that is not an alternate one and whose `href` is a valid URL, also
    of a missing file; in shadow DOM and in templates, every one but alternate links
    ([#169](https://github.com/viell-dev/slop-html-page-viewer/issues/169)).
  - **By `rel`:** a link is a stylesheet link only when ASCII whitespace separates `stylesheet` from
    the other words of its `rel`, as HTML splits it
    ([#192](https://github.com/viell-dev/slop-html-page-viewer/issues/192)).

  Version 0.6.0 checks none of these: it reads for a `<style>` or a link of any type, for a disabled
  link, for every titled stylesheet but an `alternate stylesheet` link, and for a `rel` whose words
  another space of JavaScript's `\s` joins, such as U+00A0. Each such read passes the same checks.

  The frame parses the copy again, and malformed markup can then hold elements that the viewer never
  saw, such as a `<meta http-equiv="refresh">`, which it removes from every page that it prepares.
  The sandbox and the copy's policy apply to them all the same, and neither tested Obsidian version
  follows such a refresh ([#148](https://github.com/viell-dev/slop-html-page-viewer/issues/148)).

A rendered page requests nothing from the web, though it can have Chromium look up a server's name,
as the policy section above says.

A change to this model is documented here and in the README in the same pull request.
