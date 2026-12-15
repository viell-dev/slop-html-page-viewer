# Contributing

Thanks for helping improve HTML Page Viewer.

## Local setup

Use Node.js 24.15 or later in the 24.x series for local development.

```bash
npm ci
./scripts/check.sh
```

`./scripts/check.sh` is the one local check: manifest and version rules, a clean `npm ci`, build, tests, Obsidian lint, bundle and privacy scans, and the type check. It needs Node with npm and `jq`, and checks the working tree, so commit or stash first. Enable the pre-push hook once per clone:

```bash
git config core.hooksPath .githooks
```

After publishing a release, `./scripts/check.sh --release` (needs `gh`) verifies it: tag without `v`, not a draft, the assets and the manifest version.

`npm test` bundles the tests in `test/` with esbuild and runs them with Node's test runner, in a jsdom window with a stand-in for Obsidian's API (`test/support/`).

For manual testing, copy the repository into `.obsidian/plugins/html-page-viewer/` in a test vault, reload Obsidian, and open `.html` and `.htm` files.

## Pull requests

- Keep the plugin read-only.
- Keep scripts disabled by default.
- Do not add network APIs in plugin code unless the security model and README are updated.
- Do not add clipboard access without an explicit user action and documentation.
- Run `./scripts/check.sh` before opening a PR. A test marked `todo` reproduces a known defect; remove the marker with the fix.

## Release assets

Community releases must include:

- `main.js`
- `manifest.json`
- `styles.css`
