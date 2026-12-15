# Changelog

## [0.1.7] - 2026-12-15

- The source view takes its syntax colours from the theme (Obsidian's `--code-*` variables) instead of fixed colours, so it follows the theme and light/dark.

## 0.1.6 - 2026-11-18

- Prevent stale refreshes and inherited save paths from overwriting HTML files.

## 0.1.5 - 2026-11-16

- Maintenance verification for Obsidian 1.15.1 on macOS desktop.
- Add reproducible official Obsidian lint checks; no runtime code change.

## 0.1.4 - 2026-11-11

- Preserve source whitespace and highlighting across multiline tags, attribute values, and comments.
- Handle quoted tag delimiters and script/style content in source view.

## 0.1.3 - 2026-11-10

- Remember the Scripts toggle per HTML file across note changes and Obsidian restarts. Scripts start off for files without permission.

## 0.1.2 - 2026-10-25

- Cross-platform production build.
- Current Community installation documentation.


All notable changes to HTML Page Viewer are documented here.

## 0.1.1 - 2026-06-07

- Remove the redundant product name from the manifest description for Community review compatibility.

## 0.1.0 - 2026-06-07

- Initial public release.
- Add read-only `.html` and `.htm` file view.
- Add sandboxed rendered preview with scripts disabled by default.
- Add per-viewer Scripts OFF/ON toggle that never grants same-origin, forms, popups, or top-level navigation.
- Add rendered/source toggle, manual refresh, empty/error states, and lightweight HTML syntax highlighting.
