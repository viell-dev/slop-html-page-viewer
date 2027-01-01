# Contributing

Issues and pull requests from people and from agents are welcome. This is a personal fork,
maintained by AI agents as the [README](README.md#status) says, and it serves its owner's use first.
A change to HTML Page Viewer that its other users would want may belong
[upstream](https://github.com/viggomeesters/obsidian-html-page-viewer) as well. The owner follows
the fork through issue and pull request descriptions rather than code, so write them for a reader
who has not seen the code. Agents maintaining the repository also follow [AGENTS.md](AGENTS.md),
and publish releases as [RELEASING.md](RELEASING.md) describes. Everyone follows the
[code of conduct](CODE_OF_CONDUCT.md).

If an agent wrote your issue or pull request, open it with a short note, such as a `> [!NOTE]`
callout, that says so, names the model and the tool that ran it, and says whether you reviewed it.
The maintaining agents mark their own posts the same way.

## Report a defect

Search the open and closed [issues](https://github.com/viell-dev/slop-html-page-viewer/issues)
first, then open one with the bug form's details:

- the commit you built, the Obsidian version, and the operating system;
- a minimal HTML file that shows the problem, synthetic or public, with any files it refers to;
- the view (rendered, source, or split) and whether scripts were on;
- what happened, and what you expected.

Remove private content from every example. Agents should open an issue only when their operator has
authorized publishing it. Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.

## Set up

Development needs npm and the Node.js version in `.nvmrc`; in the checkout, `nvm use`
or `fnm use` selects it. CI and the release workflow read the same file. The end-to-end Docker image
names the version in its `FROM` line, and `@types/node` in both package files describes its major
version, so change them together; Dependabot leaves those major versions alone.

```sh
git clone https://github.com/viell-dev/slop-html-page-viewer.git
cd slop-html-page-viewer
npm ci
npm run build
```

`npm run build` writes a minified `main.js`; `npm run dev` writes an unminified one with an inline
source map. Neither is tracked. To try a build, copy `main.js`, `manifest.json`, and `styles.css`
into `.obsidian/plugins/viell-html-page-viewer/` in a test vault, reload Obsidian, and enable the
plugin. Use a vault made for testing, with synthetic pages.

## Checks

```sh
npx tsc --noEmit
npm run lint
npm run format:check
npm run build
npm test
npm run test:stress
```

`npm run lint` runs ESLint with `typescript-eslint`'s type-checked rules and the rules of Obsidian's
plugin review. A rule that is wrong for one line is disabled on that line, with its reason after
`--`. `npm run format` formats the code with Prettier; the fixture pages and the prototype build are
left as they are.

`npm test` bundles each `test/*.test.ts` file with esbuild and runs the bundles with Node.js's test
runner. The tests run the plugin in a jsdom window, with a stand-in for the parts of Obsidian's API
that it uses (`test/support/obsidian.ts`), and check what the view shows. A test marked `todo`
reproduces a known defect and names its issue; remove the marker with the fix. No test is skipped
or focused with `.skip` or `.only`. `test/consistency.test.ts` checks that the versions, changelog,
release notes, the README's settings, labels, CI jobs, end-to-end suites, and documents' links
agree.

`npm run test:stress` runs the `test/*.stress.ts` files the same way: tests on pages at the sizes
that once broke the plugin, which take seconds each, so `npm test` leaves them out. Run it after
changing how pages are prepared; CI runs it with `npm test`.

[TESTING.md](TESTING.md) maps each promise of the README to the tests behind it and lists what no
test covers. Update it with a change that adds a promise or changes its tests.

### Tests in Obsidian

Whether pages load and behave correctly depends on Obsidian itself, so `test/e2e/` runs the built
plugin in real Obsidian with WebdriverIO 10 and `wdio-obsidian-service` 3.5, against the synthetic
vault in `test/e2e/vaults/pages/`. The tools have their own package, `test/e2e/package.json`, with a
separate dependency audit
([#21](https://github.com/viell-dev/slop-html-page-viewer/issues/21)).

Update every `@wdio/*` package together; the service and reporter must support that major. Follow
the [v10 migration guide](https://webdriver.io/docs/v10-migration), including strict selectors
and namespaced capability spec lists. Keep `mocha` at the version that `@wdio/mocha-framework`
installs: `test/e2e/support/late-requests.ts` wraps its `Runnable#run`, and every test fails when
the run's Mocha is another copy. Dependabot leaves out new `mocha` majors until the framework
depends on one; remove that rule from `.github/dependabot.yml` then. `late-requests.check.ts` runs
tests through `@wdio/utils`, the `@wdio/*` package that wraps them. The Docker image installs
`unzip` for driver downloads, and `lifecycle.e2e.ts` uses it to unzip the packaged plugin as a user
does.

With Docker, on any system, Windows included:

```sh
npm run build
npm run test:e2e:docker
```

On Linux with Obsidian's system libraries, Xvfb, herbstluftwm, and `unzip` installed,
`npm ci --prefix test/e2e` and then `npm run test:e2e` run the suite directly. Neither takes
arguments; environment variables choose what runs. Screenshots and logs go to `test-results/e2e/`,
and downloaded Obsidian versions to `.obsidian-cache/` or, with Docker, the
`html-page-viewer-obsidian-cache` volume.

The suite runs Obsidian 1.5.3, the oldest public release that the manifest's `minAppVersion` allows,
and the latest public release. Set `OBSIDIAN_VERSIONS` to `appVersion/installerVersion` pairs to
test others. To run only some suites, set `E2E_ONLY` to their spec file names, separated by commas:
names such as `links.e2e.ts`, not paths or patterns. A name that matches no spec, or an argument
such as `--spec`, stops the run before Obsidian starts.

```sh
E2E_ONLY=viewer.e2e.ts,links.e2e.ts npm run test:e2e:docker
```

In PowerShell, set `$env:E2E_ONLY = "viewer.e2e.ts"` first, and `Remove-Item Env:E2E_ONLY`
afterwards to return to full runs. Each suite runs only against the vault it is written for, so a
run of ordinary suites leaves out the archive corpus and its comparison with the prototype; a full
run, or one that names `corpus.e2e.ts`, fails if the corpus results are missing.

Obsidian is downloaded, never stored in the repository or the image, because its terms do not allow
redistributing it. It serves files whose paths are not ASCII only under a UTF-8 locale, which
`session.sh` sets, together with a window manager layout that keeps every Obsidian window at full
size, so that one test worker's window never reflows another's pages.

### The archive corpus

The plugin's main use is a vault that caches web pages as archival semantic HTML, so the suite also
opens every page of a synthetic vault in that layout. `test/e2e/corpus/vault/` holds hand-written
pages, each with a README, dated HTML representations, and dated asset directories, in the format
such a cache uses. `test/e2e/corpus/generate.mjs` copies them into `dist/e2e-vaults/archive/`, adds
generated parts at the sizes such a vault reaches, and writes every asset the pages refer to, so
that the repository holds no binaries. The corpus covers:

- names with accents, ampersands, apostrophes, commas, dashes, and parentheses;
- tables with merged cells and header groups, note groups, figures, many languages and writing
  systems, and downloads;
- an asset that is missing on purpose, and assets that only Obsidian's link resolution finds;
- a 600 KB page with 500 images;
- a mirrored fan site with stylesheets, an import, a font, scripts, query strings, and folder
  links.

`specs/corpus.e2e.ts` checks each page against the files on disk:

- every image that resolves, by path or by name, loads, and a missing one does not;
- stylesheets and imports apply, and the font loads;
- scripts never run;
- the reading style appears exactly on pages without styles.

The same spec also runs with the frozen prototype build in `test/e2e/prototype/`, byte-identical to
the one the owner's vault used before this fork, with its settings. `corpus/compare.mjs` fails if
the prototype showed an image the plugin does not. To add a case, add a page in the cache's format
to `corpus/vault/`, and to `UNAVAILABLE` or `ELSEWHERE` in `generate.mjs` when its assets are meant
to be missing or stored elsewhere.

### CI

GitHub Actions runs the type check, build, and tests on Linux and Windows with the Node.js version
in `.nvmrc`, and the lint and format checks and the dependency audit on Linux; `main` requires both
platforms. The `e2e` job runs the tests in Obsidian on Linux for every pull request, and weekly, so
that a new Obsidian release is tested within a week. The Docker image is built and run weekly and
on request.

The dependency audit, `npm run check:audit` for the root package and
`npm run check:audit -- test/e2e` for the test tools, fails on any advisory above moderate severity
unless [`.github/audit-exceptions.json`](.github/audit-exceptions.json) lists it for the affected
dependency and that package directory. It also fails on a severity that npm does not define and on
a report that it cannot fully read. Moderate, low, and informational advisories are listed but do
not fail it. An exception is only for an advisory that cannot affect the project and that has no
working fix yet: no release fixes it, or tests show that the packages that need the dependency break
with every release that does. It links an issue that shows both and says when to remove it, and the
pinned dependency overview ([#2](https://github.com/viell-dev/slop-html-page-viewer/issues/2)) lists
that issue. The audit fails on an exception that it no longer needs, so that the entry goes: when a
lockfile update adopts a fix, that update fails until it also removes the entry, and when GitHub
withdraws, downgrades, or narrows the advisory, every branch fails until the entry is removed.

Dependabot waits a week after a version's publication before proposing it, so that a compromised or
broken release can be found first. A published advisory against a version in the dependency tree is
a known risk and takes precedence over that wait, but only for the versions the fix needs:

1. Confirm that the advisory covers the resolved version, and that the fixed release comes from the
   package's usual publisher and source and is named as the fix by the advisory, changelog, or
   release notes.
2. Take the smallest version that resolves it, normally its patch release, within the declared
   range where there is one. Dependabot's security updates are not held by the wait. When the
   vulnerable package comes through a dependency that has not adopted the fix, pin it with an
   `overrides` entry in that directory's `package.json`, once the checks show that the dependency
   still works with it. Remove the override when the dependency adopts the fix, also without the
   wait. When no working fixed version exists, record the advisory in #2 as blocked upstream or
   worked around, with an audit exception if the rules above allow one.
3. Decide whether the change between the current and fixed versions needs an independent review of
   the published package, not only its repository. A check of the release notes and diff can do for
   a widely used, actively maintained package with an established release process; a less used
   package, a recent change of maintainer or publishing method, or a fix release with substantial
   unrelated changes gets the review.
4. Record the advisory, the affected and fixed versions, the dependency path, the skipped wait, and
   the review decision with its reason in the pull request. Unrelated updates, and later releases of
   the same package, keep the wait.

For [#85](https://github.com/viell-dev/slop-html-page-viewer/issues/85), remove the root
`eslint-plugin-n` override once the Obsidian linter's SDL dependency resolves without an affected
`minimatch`. In `test/e2e`, for #85 and [#220](https://github.com/viell-dev/slop-html-page-viewer/issues/220),
remove Mocha's `glob` and `minimatch` overrides individually once its ranges resolve `glob` 15.0.14
and `minimatch` 11.0.31 or later, respectively. Remove the `@wdio/config` override with the update to
WebdriverIO 10.3.0 or later, whose range takes `glob` 15.0.16 and up. Remove the `readdir-glob`
override once WebdriverIO's archive tools resolve `minimatch` 11.0.31 or later on that path, and the
`wdio-obsidian-service` override once that service's range resolves `tar` 8.2.2 or later. For
[#225](https://github.com/viell-dev/slop-html-page-viewer/issues/225), remove the `cheerio-select`
override once its range and `css-select`'s resolve `css-what` 8.1.0 or later. For
[#241](https://github.com/viell-dev/slop-html-page-viewer/issues/241), remove the `cheerio` override
once `cheerio`'s range and those of its `parse5` tools resolve `parse5` 8.1.1 or later. Do not
override `domutils` to 4.x under `cheerio` 1.2.0: the audit passes, but `cheerio` breaks. Its audit
exceptions go once `cheerio` and `cheerio-select` have releases that take `domutils` 4.1.0 or later.
Rerun the corresponding audit and consumer checks when removing each override.

The root `eslint` overrides under `@microsoft/eslint-plugin-sdl` and `eslint-plugin-import` are for
compatibility, not an advisory ([#221](https://github.com/viell-dev/slop-html-page-viewer/issues/221)).
The Obsidian linter depends on both, and their peer ranges end at ESLint 9, as does that of SDL's
`eslint-plugin-react`; the overrides let them use the root's ESLint 10, under which the rules of
theirs that the linter turns on work. Remove each override once the version that the linter resolves
includes ESLint 10 in its own range, SDL's together with its `eslint-plugin-react`, and check that
`npm ls --all` and `npm run lint` still pass. Until then, check any rule of theirs that a linter
update turns on: some of `eslint-plugin-import`'s and `eslint-plugin-react`'s other rules fail under
ESLint 10.

The root package uses TypeScript 6.0, because `typescript-eslint` supports TypeScript below 6.1
only, and TypeScript 7's package has no compiler API for its parser
([#232](https://github.com/viell-dev/slop-html-page-viewer/issues/232)). Dependabot leaves out
TypeScript 6.1 and later there. Remove that rule from `.github/dependabot.yml` once the
`typescript-eslint` that the linter resolves includes TypeScript 7 in its peer range, and check that
`npx tsc --noEmit` and `npm run lint` still pass. The end-to-end tools are not linted, and their
`tsc` check can use TypeScript 7.

## Branches

The fork keeps every change that could serve upstream separate, so that it can be offered upstream
exactly as it was merged here:

- **Upstream-bound** changes, labelled `Target: Upstream`, start from upstream's `main`, or from the
  upstream-bound branch they build on. They contain nothing specific to the fork: not its documents,
  `.github/` files, plugin id, or versions, and never `main.js`.
- **Fork-only** changes, the default without that label, start from this repository's `main`.

To base a branch on upstream, add it as a remote:

```sh
git remote add upstream https://github.com/viggomeesters/obsidian-html-page-viewer.git
git fetch upstream
git switch -c my-change upstream/main
```

Never merge `main` into an upstream-bound branch; that would add the fork's files to it.

## Pull requests

Every change to `main` goes through a pull request with passing CI and is merged with a merge
commit, which keeps upstream-bound commits identical to the ones offered upstream. Contributions are
made under the MIT license. Keep discussion respectful and about reproducible behavior.

- Describe the problem, the resulting behavior, and the decisions made and why, for a reader who
  will not read the diff. Link the issue, and say whether the change is upstream-bound.
- Keep upstream's security rules: the plugin stays read-only, scripts stay off by default, and it
  adds no network or clipboard access. Scripts and same-origin access are never granted to a page
  together. Document any change to the sandbox in the README and [SECURITY.md](SECURITY.md).
- State how you verified the change, on which platforms, what you checked in Obsidian, and what
  remains unverified.
- Update every document, fixture, and test that describes what you changed, in the same pull
  request. Add a line to the **Unreleased** section of [CHANGELOG.md](CHANGELOG.md) for a change
  that users would notice.
- Keep changes scoped, and state remaining limits.

## Maintaining documentation

The README owns the user journey and supported behavior; `SECURITY.md` owns the security model,
`TESTING.md` the coverage and limits, and `RELEASING.md` the release and recovery procedure.
`AGENTS.md` adds durable maintenance instructions and non-obvious safeguards. Link to the owning
document rather than repeating its procedure elsewhere. Public procedures must stand alone.

Keep guidance accurate when behavior or policy changes. Issues and pull requests own decisions,
investigations, progress, and verification receipts; do not append their history to agent
instructions or other documents. A document states the current behavior, coverage, and procedure,
and replaces an outdated statement rather than adding a dated one beside it. For example,
`TESTING.md`'s **Shown to fail** names each deliberate breakage and the check that it fails; the
date it ran, the commit it ran against, the behavior before the fix, and what each review round
found belong in the pull request. Read configuration from its checked-in source and release state
from tags and releases. Preserve changelogs, version-specific release notes, compatibility and
upgrade guidance, active restrictions, and unresolved work.

The public default, including the README, `SECURITY.md`, and installation links, describes the
latest installable release rather than `main`, and the README names that version. Contributor
commands and `TESTING.md` describe the current checkout; distinguish evidence for unreleased
behavior from evidence for the installed release.

When a change exists only on `main`, preserve the released instructions and add a visibly labelled
`**Unreleased (#N):**` paragraph beside the affected guidance in README, SECURITY, or TESTING,
where `N` is the change's issue number. Reference that issue in the changelog's **Unreleased**
entry too. The consistency test requires each such notice to have a matching issue reference in
that list; a changelog-only change need not add a notice. Plans belong in issues, not unreleased
notices.
State affected versions for compatibility and security changes, including the first fixed version
when known. Manifests, settings, and tests are authoritative for comparable facts; review prose
for meaning as well.

At release time, follow [RELEASING.md](RELEASING.md#prepare-the-release) to promote notices and
check the published guidance. Correct inaccurate current documentation through a pull request,
keeping historical version qualifications. For a published release's notes, use RELEASING.md's
[wrong-text recovery route](RELEASING.md#when-a-step-fails); never move its tag or replace assets.
