# Developing the VS Code extension

The loop for *this* tool: two bundles, an Extension Development Host, and a
manual walkthrough for the things unit tests cannot see.
[The repository's `DEVELOP.md`](../../DEVELOP.md) covers what is shared, and
[`tools/hmd-ts-core/DEVELOP.md`](../hmd-ts-core/DEVELOP.md) covers the
implementation this extension renders with — a preview bug is as likely to live
there as here.

Specified by [HMD-0021](../../doc/proposals/HMD-0021/index.hmd), with the graph
tab in [HMD-0025](../../doc/proposals/HMD-0025/index.hmd); work points are
tracked in [`doc/status/vsc-ext.hmd`](../../doc/status/vsc-ext.hmd).

## Prerequisites

Node 20 or later. Python is **not** required to run the extension — that is a
design constraint, not an oversight. It *is* required for the conformance gate in
the core package, which asks the canonical implementation what the right answer
is.

```bash
npm install          # from the repository root — both TypeScript tools
uv sync --locked     # only for the core's parity check
```

## Build

```bash
npm run build                  # core (tsc) then this extension (esbuild)
npm run typecheck              # both packages, no emit
npm run -w tools/hmd-vsc-ext watch   # rebuild both bundles on save
```

Two bundles come out, both gitignored: `dist/extension.js` for the Node
extension host, and `media/webview.js` for the sandboxed webview. They are
separate contexts and neither can reach the other's globals — the message
protocol between them is the whole interface.

## The grammars

`syntaxes/hmd-fences.tmLanguage.json` is generated, by `npm run grammar`, from
two tables. Commit the generated file with any change to either. `npm test`
fails when it is out of date.

- The built-in table in `syntaxes/fences.mjs` holds the languages VS Code
  ships a grammar for, with the scope VS Code uses and the editor's language
  id. A language with an id also needs its line in the `embeddedLanguages` of
  the card grammar in `package.json`.
- `syntaxes/languages.json` holds every language of GitHub Linguist that has
  a TextMate scope. To move it to a newer release, download
  `lib/linguist/languages.yml` at the release tag and run
  `uv run python tools/hmd-vsc-ext/syntaxes/linguist.py languages.yml vX.Y.Z`
  from the repository root.

Neither table nor the two scripts ship in the VSIX; the generated grammar
does.

The built-in table also holds `hql`, `d2` and `len`, because the extension
carries their grammars. `syntaxes/d2.tmLanguage.json` and
`d2.language-configuration.json` are copies of the files in Terrastruct's
[D2 extension](https://github.com/terrastruct/d2-vscode), unchanged, under the
BSD 3-Clause License. `syntaxes/d2.LICENSE.txt` names the upstream commit and
the checksum of each file, carries the licence, and ships in the VSIX. To move
to a newer commit, copy both files again and update the notice. `npm test`
fails when a file no longer matches its checksum.

The extension registers the language `d2`, for `.d2` files, with the same id
and the same scope, `source.d2`, as the D2 extension. When both are installed,
VS Code merges the two declarations of the language into one, and the grammar
registered last serves `source.d2`, with a warning in the developer console.
Both grammars come from the same upstream file, so a reader sees the same
colours. A separate id would give `.d2` files two languages to choose from. A
grammar without a language would leave `.d2` files uncoloured and give the
body of a `d2` fence no comment toggling.

The D2 grammar includes Terrastruct's own Markdown grammar,
`text.html.markdown.d2`, for a `|md … |` block. Without the D2 extension that
include is missing, the editor drops the rule, and the block is coloured as a
plain block string.

`test/d2.test.ts` tokenizes a `.d2` file and a card with `d2` fences through
`vscode-textmate` and `vscode-oniguruma`, the tokenizer VS Code uses.

`syntaxes/len.tmLanguage.json` is the grammar of
[LEN](https://github.com/ewiger/len), for `.len` files and for the body of a
`len` fence. It marks what the language fixes: the reserved words, comments,
strings, numbers, and names by their shape. A name that starts with a capital
is a type after a colon and a constant elsewhere. A LEN module declares its
own syntax with `form`, and the words of a form are known only to LEN's
checker, so the grammar leaves them in the plain colour. Colouring them needs
semantic tokens from a language server for LEN, which does not exist yet.

The reserved words are those of `is_reserved` in LEN's `src/syntax.rs`. When
LEN reserves a new word, add it to the grammar and to the list in
`test/len.test.ts`, which tokenizes a module and a card with `len` fences.

The card grammar, `syntaxes/hmd.tmLanguage.json`, includes the Markdown
grammar and injects its own rules ahead of it: the links, the embeds, the
anchors, the cell output markers, math, and the fence grammar. The injection
is in the `injections` key of the card grammar, so it applies to `.hmd` files
only. An injection is needed because a Markdown paragraph, list item or block
quote that is open applies only its own patterns. The selector leaves out
code spans, fenced and indented code, the frontmatter, HTML comments, math,
and the guard of the fence grammar.

The grammar colours a link where the preview renders one, and the rules
follow the core:

- Math. VS Code's Markdown grammar gives math no scope, and the built-in
  Markdown Math extension injects into `text.html.markdown` only, not into a
  card. The card grammar therefore reads math itself, with the rule of the
  core's math plugin (`tools/hmd-ts-core/src/parse/math.ts`). A line that is
  only `$$` opens a block, `markup.math.block.hmd`, and the next line that is
  only `$$` closes it. `$…$` and `$$…$$` on one line are
  `markup.math.inline.hmd` when no space or tab follows the opening delimiter
  or precedes the closing one. A backslash escapes the next character, so
  `\$5` is prose. `$5 and $10` is prose too, because the second `$` follows
  a space. A whole `[[link]]` inside math is read as one piece, because the
  core finds links before it finds math. The preview does not render a link
  inside math, so no link, embed or anchor is coloured there. The Markdown
  grammar reads the `[$i$]` of `A[$i$]` as a shortcut reference link and
  gives its text no patterns, so the card grammar takes that `[` first and
  the math inside is coloured.
- Raw HTML. The core renders with `html: false`, so a tag is shown as text,
  and a link inside an HTML block, an inline tag, a `<script>` or a `<style>`
  is rendered as a link. The grammar colours it. An HTML comment is masked
  by the scanner, and a link inside one is not coloured.

`test/tokens.test.ts` runs the grammars through
`vscode-textmate` with VS Code's Markdown grammar from `tm-grammars`, which is
how a change here is checked without an editor.

## Test

```bash
npm run -w tools/hmd-vsc-ext test               # unit suites: renderer under jsdom, protocol, panel, CSP
npm run -w tools/hmd-vsc-ext test:integration   # the extension inside a real VS Code
```

The extension is tested in three layers:

1. **Unit suites**, under vitest, for the parts that can be exercised without
   an editor: the webview renderer against jsdom, the store-to-webview
   protocol, panel and pin behaviour, the content security policy, the
   grammars through `vscode-textmate`, and each Doctor check.
2. **The Extension Host integration suite**, which runs the built extension
   inside a downloaded VS Code against fixture workspaces. It is described in
   [the integration suite](#the-integration-suite) below.
3. **The visual layer**, which is still read by hand: what the preview looks
   like, the colours of the grammar, the graph. It is
   [what to exercise by hand](#what-to-exercise-by-hand).

## Run it — the Extension Development Host

```bash
npm run example            # examples/cs-alg-sorting — callouts, math, diagrams
npm run example:small      # examples/small — namespaces, imports, a red link
npm run example:highlighting  # examples/highlighting — HQL, cells, fences in many languages
npm run example:repo       # this whole repository — several vaults at once
npm run example:wiki       # the same target, under its older name
```

Each builds both bundles, then opens a second VS Code window with the example as
its workspace and every other extension disabled — including the released build
of this extension, which is why a marketplace install is no obstacle to testing
a working tree. The same scripts exist on the workspace root and on this
package, so they run from either directory. Add `--print` to see the command
without running it:

```bash
npm run example:small -- --print
```

**Why a script and no `launch.json`.** F5 runs whichever launch configuration VS
Code last remembered, and that memory lives in workspace storage — invisible, and
not resettable from a file. Reducing the file to a single entry did not help,
because the stored pointer survives. A command has no memory, so the launch
configurations were deleted rather than maintained alongside something that
works.

The script passes `-n`. Without it `code` hands its arguments to an
already-running instance, which ignores `--extensionDevelopmentPath` and quietly
opens an ordinary window — the most likely reason a manual
`code --extensionDevelopmentPath=…` appears to do nothing.

**`example:repo` is the only target that holds more than one vault**, and so the
only one that exercises discovery: the repository has no `.hmd/` at its root, a
vault in `doc/wiki`, and one per example tree. Open
`examples/cs-alg-sorting/complexity.hmd` and `doc/wiki/index.hmd` in the same
window and both must render, against different roots (issue 0108).

**Do not target `examples/` itself.** `examples/small` uses absolute refs such as
`/shared/tokens`, which are absolute to *its own* root. A root one level up turns
every one of them red: `hmd lint --root examples` reports 3 errors and 12
warnings that do not exist when each tree is linted on its own.

While a host window is running:

- **Cmd+R** reloads the extension after a rebuild. Much faster than relaunching,
  but it does not rebuild — keep `npm run -w tools/hmd-vsc-ext watch` in a terminal for
  a tight loop.
- **Help → Toggle Developer Tools** shows the extension host's console, including
  anything the extension logs or throws.
- The webview is a separate context. Its breakpoints and console need
  **Developer: Open Webview Developer Tools** from the command palette *in the
  host window*.

**If you need breakpoints.** No debugger configuration ships. Add a throwaway
`.vscode/launch.json` of `type: extensionHost` with `--extensionDevelopmentPath`
and an `outFiles` glob over `dist`; the bundles carry source maps, so breakpoints
in TypeScript resolve. It is deliberately not committed — one person's debugger
setup is not worth the F5 ambiguity it reintroduces for everyone else.

## What to exercise by hand

In order, against `examples/small`. These are the behaviours no unit test sees:

1. **The ⚡ is in the editor title bar before you open anything.** The extension
   activates on a workspace containing `.hmd` files, so the button is there on any
   editor, not only on a card. Open `specs/auth/login.hmd` and click it: a preview
   tab opens **in that column**, titled `login`.
2. **Split the window and lock the right group** (`View: Toggle Editor Group
   Lock`), then click the ⚡ in the left group. The tab must land in the left
   group. A third group appearing means something reverted to `ViewColumn.Beside`.
3. **Line 38, `![[token#^definition]]`.** It must render as a bordered card headed
   `glossary/token.hmd`, with a `▾` toggle and an "embed" badge — not as anonymous
   inline prose. Clicking the header opens the *embedded* card.
4. **`glossary/index.hmd` line 11.** `[[idempotency]]` renders red with a dashed
   underline; clicking it offers to create the card where the resolver would next
   have looked. Change it to `[[../ops/idempotency]]` and click again: the
   card must appear at `ops/idempotency.hmd`, the folder created with it,
   and the link must turn blue. Click it again: the card opens, and nothing is
   written. `[[../../idempotency]]` must be refused with a warning that names
   HMD003. The rules the action follows are under
   [Create Missing Card](#create-missing-card).
5. **The Problems panel.** Exactly one entry, `HMD001` at
   `glossary/index.hmd:11:3`. Cross-check with
   `uv run hmd lint --root examples/small`.
6. **Type without saving.** The preview follows about 150 ms behind. Type `[[to`
   and stop: the preview keeps rendering with `[[to` as literal text, and no
   squiggle appears on the cursor's line. Move away and wait ~500 ms — the
   diagnostic then arrives.
7. **Scroll either pane.** They track each other without fighting.
8. **Graph tab** on `glossary/token.hmd`: the card and the cards linking to it,
   embed edges drawn heavier than link edges, and the note under the canvas
   naming what is on screen. Switch to **Links to** and the picture turns
   around; switch to **Network** and the direction control greys out. Click a
   node: the preview moves there and the source opens alongside. **Full screen**
   takes the whole window — zen mode, uncentred, a split maximised, nothing left
   but the canvas and its toolbar — and `Escape` gives the editor back. Close the
   preview while it is full screen: the editor comes back on its own.
9. **Collapse an embed card, then edit the source.** The card stays collapsed and
   the preview does not jump to the top. This is keyed DOM patching, and it is the
   behaviour most likely to regress silently.

`examples/cs-alg-sorting` is the feature-rich fixture and what `npm run example`
opens: five sorting algorithms, seven D2 flowcharts, KaTeX throughout, `!!!` and
`???` callouts, block embeds, and cross-card links. It lints clean under
`--strict`, and every diagram in it compiles with `d2`.

**Diagrams need `d2`, and a released build brings its own.** The extension
resolves a renderer in one order, highest first (issue 0107):

1. `hyperMarkdown.diagram.d2Path` — an explicit path, for deliberately testing
   another build of d2. It does **not** fall through: a setting pointing at
   nothing is reported, not quietly replaced by the bundled binary.
2. `toolchain/bin/d2` inside the extension — the pinned
   [`hypermarkdown-toolchain`](https://github.com/ewiger/hypermarkdown-toolchain)
   release, staged into the VSIX per target platform by the release workflow.
   This is the deterministic default, and the same binary CI and the published
   site render with.
3. `d2` on `PATH`.
4. Nothing. The block shows its source and says what was looked for — a diagram
   that is not drawn is not a defect in the card.

There is no Docker fallback and no download at run time. An editor is not a
place to acquire software, and `terrastruct/d2:latest` was never a pin.

A **source checkout** has no `toolchain/`, so the Extension Development Host
lands on step 3 or 4. Either install `d2`, or stage the pinned one into the
checkout exactly as the release does:

```bash
node ../../scripts/toolchain.mjs --dest tools/hmd-vsc-ext/toolchain
brew install d2      # or see https://d2lang.com
```

`npm run package` stages it for you. Everything but diagrams renders with no
external tool.

**Cells need `hql`, and a released build brings its own** on Linux x64, macOS
and Windows (issue 0111). The order mirrors `d2`'s: `hyperMarkdown.hql.path`,
which never falls through; then `toolchain/bin/hql`, which the same toolchain
archive carries beside `d2` wherever HQL publishes the platform; then `hql` on
`PATH`. Staging the toolchain into a checkout, as above, gives the Extension
Development Host the bundled `hql` too.

**`len` is carried, and not run on a card yet.** The toolchain archive holds
`len`, the program of [LEN](https://github.com/ewiger/len), for every
platform since toolchain 0.8.0. The order is the same: `hyperMarkdown.len.path`,
then `toolchain/bin/len`, then `len` on `PATH`. The Doctor's `len` line is the
only reader. The Linux programs need glibc 2.39, and on an older system the
line is a Warning that quotes what the program printed.

**HQL cells.** `npm run example:notebook` opens `examples/notebook/`. In
`contents.hmd` the preview should show three outputs — a list of links, a list
of titles, a table — one hidden query cell, and no query text and no
`hql:output` markers; the last fence, a plain `hql` listing, shows as code. Toggle **Code** on a cell and edit
the source: the toggle stays, and the badge turns *stale*. **Run** uses the
staged `hql`, or one on `PATH`, or the one `hyperMarkdown.hql.path` names — a
shell alias does not count. Run one cell, then **Run all cells** from the code lens; undo
takes a run back. In an untrusted window, Run should refuse and say why. The
engine's tests run against a real binary when `HQL_BIN` names one:

```bash
HQL_BIN=/path/to/hql npm test
```

**Highlighting.** `npm run example:highlighting` opens
`examples/highlighting/`, whose `index.hmd` lists what each card shows. Look
at `queries/catalog.hql` for HQL as a file, `cells.hmd` for HQL cells and
their output markers, and `languages.hmd` for cells in the languages the
editor ships. The launcher disables every other extension, so the bodies in
`more-languages.hmd` stay in one colour and only their opening lines are
coloured. To see those bodies coloured, print the command with
`npm run example:highlighting -- --print`, and run it without
`--disable-extensions` in an editor that has an extension for the language.
**Developer: Inspect Editor Tokens and Scopes** names the scopes under the
cursor.

**The language server.** Build it with `cargo build` in `tools/hmd-lsp`, and
set `hyperMarkdown.languageServer.path` to `tools/hmd-lsp/target/debug/hmd-lsp`
in the development host. Then, in `examples/small`:

- `glossary/index.hmd` line 11: `idempotency` inside `[[idempotency]]` is the
  theme's error colour, and every link that resolves keeps the colour it had.
- Hover on a link that resolves: the card's path and the rule that found it.
- **Go to Definition** on that link opens the card.
- The Problems panel still has exactly one `HMD001` for that line, not two:
  the extension turns the server's diagnostics off.
- Type a link to a card that does not exist yet, create the card in a second
  editor without saving, and the link loses its error colour.
- Clear the setting with no `hmd-lsp` on `PATH` and reload: one notice, and
  the preview, the graph and the diagnostics work as before.

**Expected rough edges.** `login.hmd` exercises callouts, math, task lists,
tables, footnotes, code fences, all six link constructs, and a D2 diagram; all of
them should render. What remains ledgered is narrower — `~x~` subscript, setext
headings, raw HTML (escaped here by design), and column numbers after
astral-plane characters — and the full list with reasons is
[`conformance-xfail.json`](../hmd-ts-core/conformance-xfail.json).

## Create Missing Card

The action in `src/commands/createCard.ts` is idempotent. It writes a file
only when the link does not resolve and nothing is at the path yet, and it
never overwrites. `planCard` decides what to do, and `cardPathFor` derives the
path. The rules come from the specification's *Grammar* and *Resolving a
reference within a directory*, and from the core's `Workspace.resolve`:

| The link | What the action does |
| --- | --- |
| resolves | opens the card it resolves to, at the heading or block the fragment names, and writes nothing |
| is ambiguous (HMD002) | names the candidates, offers to open one, and writes nothing |
| escapes the namespace (HMD003) | refuses with a warning |
| is unresolved, and a file is at the path | opens the file and says why the link is still red (for example, the file is not UTF-8, HMD019) |
| is unresolved, and a folder is at the path | refuses with a warning |
| is unresolved, and nothing is at the path | creates the card and opens it |

The path for an unresolved link:

| Target | Card created |
| --- | --- |
| `[[name]]` | `name.hmd` beside the linking card |
| `[[/dir/name]]` | `dir/name.hmd` under the root |
| `[[./name]]`, `[[../dir/name]]` | where the path leads from the linking card's folder |
| `[[./]]`, `[[../]]`, `[[sub/]]`, `[[./sub/]]`, `[[/]]` | that folder's note, `index.hmd` |
| `[[sub]]`, `[[./sub]]`, when the folder `sub/` exists | `sub/index.hmd` |
| `[[sub.hmd]]`, `[[./sub.md]]` | that file, even when the folder `sub/` exists |

A name without an extension binds `sub.hmd` first and `sub/index.hmd` second,
so either card makes the link resolve. When the folder `sub/` exists, it is a
module, and its folder note is the card that stands for it. A `sub.hmd` beside
it would put a card and a module under one name, and would shadow any folder
note added later (HMD012). So the action creates the folder note.

The unit tests check every row through the core's `Workspace`. They also
read the folder-note cases of the conformance corpus: each link that the
expected output resolves must open its card, and each link it leaves
unresolved must be ambiguous, an escape, or create the card it then resolves
to.

## Package the VSIX

```bash
npm run -w tools/hmd-vsc-ext package
code --install-extension tools/hmd-vsc-ext/hmd-0.1.0.vsix
```

Reload the window afterwards, and uninstall from the Extensions panel when you
are done — this one modifies your editor, unlike the development host. The VSIX
is ~440 KB, mostly KaTeX's fonts, and carries no `node_modules`:
[`.vscodeignore`](.vscodeignore) keeps it to the two bundles and the static
assets they need. `README.md`, `CHANGELOG.md`, and `LICENSE` travel too — the
marketplace renders the first two as its Details and Changelog tabs, which is why
this tool has its own rather than borrowing the repository's. `DEVELOP.md` does
not travel: a build guide in front of someone who installed a preview is noise.

**There is no working live-version badge for the VS Marketplace, and the badge
here is deliberately static.** Both providers are gone: shields.io retired its
whole `visual-studio-marketplace/*` family — those URLs render a grey *retired
badge* rather than failing — and `vsmarketplacebadges.dev`, which replaced it,
began answering `500` on 2026-08-11, hours after the listing went up. It had
served `v0.1.0` correctly earlier the same day, so this is an unreliable host
rather than a wrong URL, and a retry is not a fix.

So the marketplace badge is a shields *static* badge naming the extension ID,
which cannot break and cannot go stale. The live version number comes from the
Open VSX badge beside it, which works and is the same build. The installs badge
is dropped rather than replaced — it had the same dead provider and no
substitute exists.

If a live provider appears, it has to be on the trusted-host list `vsce` carries
in `out/package.js` or `vsce package` refuses the SVG outright; `img.shields.io`
is on that list, which is why the static badge packages. VS Code's own manifest
linter flags these URLs anyway; its list is older than `vsce`'s, and packaging is
the check that decides.

**Every link in `README.md` and `CHANGELOG.md` MUST be absolute.** `vsce`
rewrites a relative link against the *repository root* and ignores
`repository.directory`, so `../../doc/…` ships as
`…/blob/HEAD/../../doc/…` and 404s on the listing. Nothing catches this locally
except reading the packaged file, which is what the check below does.

**The identifier is `hypermarkdown.hmd` and is permanent.** Renaming
means a second listing and every install of the first one stranded on it, so do
not change `name` or `publisher`.

## Release it

The extension carries **its own version**. It is not the language's and not the
`hmd` tool's: a release here never implies either, and neither waits for it. The
tags say so — `vsc-ext-v0.1.0` here, `v0.1.0` for PyPI, and
[`release.yml`](../../.github/workflows/release.yml) filters on `v[0-9]*` so the
two never trigger each other.

Publication runs in
[`release-vsc-ext.yml`](../../.github/workflows/release-vsc-ext.yml): it packages
the VSIXes, checks the tag against `package.json`, and uploads *those files* to
the VS Marketplace, to Open VSX, and to the GitHub release. Packaging twice would
publish a build nobody verified. The GitHub release follows the repository's
release rules, and is the only one marked Latest
([how a release reads](../../DEVELOP.md#how-a-release-reads)).

**A release is one tag and nothing else.** Every gallery is reached from CI with
no stored credential — see [below](#how-the-galleries-are-reached). Nothing is
uploaded by hand.

```bash
# 1. version, changelog, and a green tree
#    - bump "version" in package.json
#    - move the [Unreleased] entries into a new [X.Y.Z] section with today's date
#    - add the two link references at the bottom of CHANGELOG.md
npm run typecheck && HMD_REQUIRE_PARITY=1 npm test && npm run -w tools/hmd-vsc-ext package

# 2. tag and push — both galleries and the GitHub release are automatic
git tag vsc-ext-v0.1.0 && git push origin vsc-ext-v0.1.0
```

If a gallery has to be checked afterwards, download rather than repackage: the
file on the release is the one every gate ran against, and a fresh `vsce package`
is bytes nobody verified.

```bash
gh release download vsc-ext-v0.1.0 --pattern '*.vsix'
```

**Verifying a Marketplace upload is not the same check as Open VSX's.** The Marketplace
re-zips what it serves, so the VSIX on the CDN never hashes to the asset on the
release even when the upload was perfect — compare the *members*, not the file:

```bash
python3 - <<'PY'
import zipfile, hashlib
a = zipfile.ZipFile('mkt.vsix'); b = zipfile.ZipFile('hmd-0.1.0.vsix')
print([n for n in b.namelist()
       if hashlib.sha256(a.read(n)).digest() != hashlib.sha256(b.read(n)).digest()] or 'identical')
PY
```

Open VSX serves the uploaded bytes unchanged, so there a plain `shasum -a 256`
on both files is the right check. Do not carry one recipe over to the other.

A dry run without minting a tag: **Actions → Release (VS Code extension) →
Run workflow**. That path packages and verifies and publishes nowhere.

If Open VSX has to be reached by hand — a publish job to redo, or a workflow that
never got the chance to run — it takes a token from anywhere:

```bash
npx ovsx publish --packagePath hmd-0.1.0.vsix -p "$OVSX_PAT"
```

### How the galleries are reached

**Neither gallery holds a credential of ours.** The Marketplace job mints a
federated OIDC token, `azure/login@v2` exchanges it for an Entra session, and
`vsce publish --azure-credential` spends that on the gallery. Open VSX takes an
`OVSX_PAT`. There is no `VSCE_PAT` and there should never be one: a PAT and
`--azure-credential` are mutually exclusive, and `vsce` errors when both are set.

Two earlier arrangements are recorded here because their remains are still
findable and both are dead ends:

- **Trusted publishing (`--oidc`) never shipped.** microsoft/vsmarketplace#1422
  has been open since August 2025, the gallery exposes no policy UI, and the
  flag is in no released `vsce` — 3.9.2 offers `--pat` and `--azure-credential`
  and nothing else. Do not wait for it again.
- **A PAT never published anything.** Two runs died on `Request timeout:
  /_apis/gallery`. It was a bridge to 2026-12-01 in any case, when global PATs —
  the "all accessible organizations" scope the Marketplace requires — stop
  working.

**What blocks `--azure-credential` is a grant, not tooling.** `vsce` builds a
`ChainedTokenCredential` and asks it for the Azure DevOps scope; any Azure
session in the job satisfies that. The gallery then answers
`InvalidAccessException: The requested operation is not allowed` unless the
*exact principal asking* is a member of the publisher. That grant is keyed on an
Azure DevOps **profile id** — not a client id, object id, or resource id — and
is a browser step on the publisher's Members page, once per identity. CI's app
registration `hypermarkdown-vsce-publish` carries its own grant; a grant to a
human user does not cover it.

**`azure/login@v2` is required, not decoration.** `EnvironmentCredential` is
first in `vsce`'s chain and does not read `AZURE_FEDERATED_TOKEN_FILE`, so
handing the job a bare federated token gets it nowhere. `azure/login` performs
the OIDC `az login` itself and `AzureCliCredential`, next in the chain, picks the
session up. `allow-no-subscriptions` because publishing touches no Azure
resource.

**The federated credential names a subject, and this repository has
`use_immutable_subject` on**, so GitHub qualifies owner and repository with their
numeric ids. A credential registered against the plain `repo:<owner>/<repo>`
spelling is never matched and Entra answers `AADSTS700213` — naming, helpfully,
the subject it received. Both spellings are registered on the app.
`gh api repos/<owner>/<repo>/actions/oidc/customization/sub` reports which is
live. The credential is bound to `...:environment:vscode-marketplace`, so a job
outside that environment cannot mint the token at all.

**Reading the gallery back: `flags: 1073` lies.** The `extensionquery` recipe in
circulation sets `ExcludeNonValidated`, so a package still in validation is
*absent* from the response rather than reported as pending — and absent reads
identically to never uploaded. Use `flags: 17`. Open VSX has the mirror-image
trap: its plain `/versions` endpoint serves a stale CDN copy, so add a cache
buster before concluding anything is missing. Trust either gallery's API over
`vsce`'s own output.

The fuller account, including what it cost to find each of these, is
[`doc/archive/memory/2026-09-14-marketplace-federated-publishing.hmd`](../../doc/archive/memory/2026-09-14-marketplace-federated-publishing.hmd).

### What has to exist first, once

Both registries are accounts, not repository settings, and neither can be
created by CI:

| Registry | Set up | Secret |
| --- | --- | --- |
| [VS Marketplace](https://marketplace.visualstudio.com/manage) | A publisher with ID `hypermarkdown` — done. The old `hyper-markdown` publisher is retained unused rather than released, because a publisher name returned to the pool is one an impostor can register under. Then, in Entra, the app registration `hypermarkdown-vsce-publish` with a federated credential for this repository, and that app granted **Contributor** on the publisher's Members page by its Azure DevOps profile id. | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` — identifiers, not credentials |
| [Open VSX](https://open-vsx.org/) | Log in with GitHub and sign the publisher agreement. No `ovsx create-namespace` is needed: `hypermarkdown` already exists — `hyper-markdown` never did — and as of 2026-08-10 it is **verified**, claimed through [open-vsx.org#12443](https://github.com/EclipseFdn/open-vsx.org/issues/12443) against a DNS TXT record on `hypermarkdown.org`. Verification closes the namespace to non-members, so `OVSX_PAT` MUST belong to the account that filed that claim. | `OVSX_PAT` |

**The Marketplace holds no secret of ours, and that is the point.** A
GitHub-issued identity token is exchanged for an Entra session that lives for
minutes, so there is nothing to leak and nothing to rotate. The app registration
carries no client secret and no certificate, so nothing expires either. What
replaces the token is configuration: an app registration in the directory rather
than a managed identity in a resource group, because the directory outlives any
subscription. There is no PAT fallback — a grant that does not match fails the
release rather than reaching for a stored token.

This project never had a `VSCE_PAT`, and should not acquire one. Azure DevOps
retires global PATs on **2026-12-01**, which is the whole reason the older
recipe — an Azure DevOps organisation, a token scoped to all accessible
organisations with **Marketplace → Manage** — is not written here. It works
until it abruptly does not. Microsoft's own
[publishing docs](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
still document that route and an Entra ID managed-identity one, and both drag in
an Azure DevOps organisation this repository has no other use for.

**Optional, and it is what puts the blue check on the listing:** verify the
publisher's domain. Marketplace → publisher settings → verify `hypermarkdown.org`
with the TXT record it gives you.

### Reading the listing before it is public

The gallery page is built from `package.json` and the two markdown files, so most
of it can be checked from the VSIX:

```bash
npm run -w tools/hmd-vsc-ext package
cd tools/hmd-vsc-ext && unzip -o -d /tmp/vsix hmd-vsc-ext-*.vsix >/dev/null
grep -c 'blob/HEAD/\.\.' /tmp/vsix/extension/readme.md   # MUST be 0
```

| On the listing | From |
| --- | --- |
| Title, blurb, icon, banner | `displayName`, `description`, `icon`, `galleryBanner` |
| Body and the Changelog tab | `README.md`, `CHANGELOG.md` |
| Badges under the title | `badges[]` — from a host on `vsce`'s trusted list, or packaging fails |
| Categories, tags | `categories`, `keywords` |
| Resources: Repository, Issues, Homepage, License, Q&A | `repository`, `bugs`, `homepage`, `license`, `qna` |
| "Preview" flag | `preview` — drop it when the graph tab lands |
| Feature Contributions tab | `contributes` — settings and commands, rendered by VS Code itself |

## Regenerating the gallery icon

`media/logo.svg` is the bolt, copied byte-for-byte from
`doc/wiki/assets/logo.svg`. `vsce` will not accept an SVG for the manifest's
`icon` field, so a PNG is committed beside it. It is generated once, not on every
build — the CI runner has no guaranteed librsvg, and the source does not change:

```bash
sed 's/viewBox="0 0 24 24"/viewBox="-4 -4 32 32"/' media/logo.svg > /tmp/padded.svg
rsvg-convert -w 128 -h 128 -b none /tmp/padded.svg -o media/logo.png
```

The widened `viewBox` is the padding: rendered from the original the bolt runs
edge to edge, which reads as clipped at gallery size.

The same restriction reaches the README: `vsce package` fails outright on any
`<img>` pointing at an SVG, remote URL included, so the masthead image in
`README.md` is `doc/wiki/assets/logo.png` — the unpadded bolt, committed beside
the SVG and regenerated the same way:

```bash
rsvg-convert -w 256 -h 256 -b none doc/wiki/assets/logo.svg -o doc/wiki/assets/logo.png
```

Command icons in `package.json` are unaffected; VS Code accepts SVG there, which
is why `media/logo.svg` still ships.

## Before you open a pull request

```bash
npm run typecheck && npm run build
HMD_REQUIRE_PARITY=1 npm test        # both TypeScript suites
npm run -w tools/hmd-vsc-ext test:integration   # the extension in a real VS Code
npm run -w tools/hmd-vsc-ext package       # the VSIX is a CI gate too
```

Then walk the manual list above if you touched the preview, the protocol, or the
panel surface.

## The integration suite

`test-integration/` runs the built extension inside a real VS Code, with
`@vscode/test-electron` and mocha. Run it from the repository root, after
`npm install`:

```bash
npm run build                                    # once: the extension bundles the core's dist/
npm run -w tools/hmd-vsc-ext test:integration    # every suite
cd tools/hmd-vsc-ext && node test-integration/run.mjs vault   # one suite, without the rebuild
HMD_VSCODE_VERSION=1.148.0 npm run -w tools/hmd-vsc-ext test:integration   # another VS Code
```

The first run downloads VS Code, about 370 MB, into `tools/hmd-vsc-ext/.vscode-test/`,
which is gitignored and reused after. That download is why the suite is not part
of `npm test`. `HMD_VSCODE_VERSION` takes `stable` (the default), `insiders`, or a
version number. A window opens for each suite and closes when it finishes; leave
it alone while it runs. CI runs the suite in the `vsc-ext-integration` job of
`.github/workflows/ci.yml`, under `xvfb-run` on Linux.

**How it is put together.** `test-integration/run.mjs` bundles the suites with
esbuild into `out/test-integration/`, then starts one VS Code window per suite,
each on a fresh copy of its fixture in the system's temporary directory, with an
empty user data directory, installed extensions disabled (the built-in ones still run), and
`HMD_EXTENSION_TEST=1` in the environment. `suite/index.ts` is the entry VS Code
calls, and it runs the one suite the launcher named.

| Suite | Fixture | What it checks |
| --- | --- | --- |
| `vault` | `fixtures/vault/` | The extension activates on its own because the folder holds a `.hmd` file. Every contributed command is registered. The `hmd`, `hql`, `d2` and `len` languages and grammars are contributed, a `.d2` file opens as `d2`, and a `.len` file opens as `len`. The preview command opens a webview tab and renders the card: `img.png` becomes a webview resource URI, and `gone.png` (missing), an `https:` image (remote images off) and an `http:` image (never loaded) each become a placeholder that keeps the reference and gives the reason. The page's `img-src` has no `https:`. **Create Missing Card** on `[[./new]]` writes `new.hmd` beside the card and the `HMD001` diagnostic clears; asked again, it opens `new.hmd` with no message and leaves its bytes alone; on `other`, which already resolves, it opens `other.hmd` and creates nothing. The Doctor writes one row per check into an `hmd-doctor:` document, every Failed or Warning row says what, why and how to resolve it, the vault, language id and trust rows are Passed, and it runs `hql` and `d2` for their versions |
| `association` | `fixtures/association/`, whose `.vscode/settings.json` maps `*.hmd` to `markdown` and `*.foo` to `plaintext` | The card opens as `markdown`. The extension warns once, naming the setting. The preview still opens and renders. The Doctor's language-id row is Failed or Warning and names `*.hmd`. **Open .hmd Files as HyperMarkDown** asks in a modal that lists the `*.hmd` entry and not the other one; cancelled, it leaves `settings.json` byte for byte; confirmed, it removes `*.hmd`, keeps `*.foo`, and the open card becomes `hmd` |
| `novault` | `fixtures/novault/`, a card with no `.hmd/` above it | The extension activates. With the card open the Doctor's Vault row is Failed; with no editor open it is Information |
| `untrusted` | `fixtures/vault/`, in Restricted Mode | The workspace is untrusted and the extension activates. The preview renders with the same image placeholders. The Doctor's trust row is Information, its language server, `hql`, `d2`, `merman-cli` and `len` rows are Skipped, and no `hql`, `d2`, `merman-cli`, `len` or `hmd-lsp` process is started. Creating a card is refused with a warning |
| `remote` | `fixtures/vault/`, with `hyperMarkdown.preview.remoteImages` on in the user settings | The `https:` image is shown as written and `img-src` holds `https:`; the `http:` image is still a placeholder, and `img-src` holds neither `http:` nor `*` |
| `remote-untrusted` | `fixtures/vault/`, the same setting, in Restricted Mode | The `https:` image is a placeholder whose reason is trust, and `img-src` has no `https:` |

**Restricted Mode.** `runTests` in `@vscode/test-electron` always passes
`--disable-workspace-trust`, so every window it starts is trusted. The launcher
therefore starts VS Code itself, with the same flags as `runTests`, and leaves
that one flag out for the untrusted suites. The user settings it writes turn
the trust prompt off, so the window opens in Restricted Mode without waiting for
a click.

**What the suite cannot see, and how it gets around that.**

- A webview's DOM is out of reach of an extension test. In a window the
  launcher started, the extension keeps the last messages each preview posted
  to its webview and the HTML page each preview was loaded with, and returns
  them from the commands `hyperMarkdown._test.postedMessages` and
  `hyperMarkdown._test.webviewHtml` (`src/testHooks.ts`). The commands are
  registered only when `HMD_EXTENSION_TEST=1`, and they are not in
  `package.json`, so they never reach the Command Palette of an installed
  extension.
- Message boxes and the input box are replaced by recorders
  (`Prompts` in `suite/helpers.ts`), which keep each message, its buttons, and
  a modal's detail. A test can queue the answer a modal gets; without one, a
  modal is answered with its first button. Every other message is dismissed.
  This works because the test files sit inside the extension's folder, so VS
  Code hands them the same `vscode` API object as the extension.
- Programs the extension starts are recorded by wrapping `child_process`
  (`ChildProcesses` in `suite/helpers.ts`), which is one module object for the
  whole Extension Host. The trusted vault suite is the positive control: there
  the Doctor runs `hql --version` and `d2 --version`.
- A `when` clause cannot be evaluated from a test, so the suite checks that the
  command runs, not that its button is visible.
- Token scopes are not exposed to an extension. The grammars are tested through
  `vscode-textmate` in the unit suite, and the suite here checks only that they
  are contributed and load as JSON.

**What stays manual** is the visual layer: how the preview looks, the colours
the grammar and the semantic tokens produce in a theme, the graph's legibility,
scroll sync, and the live feel of editing. That is
[what to exercise by hand](#what-to-exercise-by-hand).

**Where it has run.** On macOS (Apple silicon) against VS Code 1.148.0, all six
suites pass. `@vscode/test-electron` 3.1.0 finds the macOS executable, which is
now `Contents/MacOS/Code`, by itself; the 2.x releases looked for
`Contents/MacOS/Electron` and could not start current VS Code on macOS. The Linux
job runs in CI only, and the Windows job has not run yet; both macOS and Windows
are allowed to fail in CI until each has passed there.
