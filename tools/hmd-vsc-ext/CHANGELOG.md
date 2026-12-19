# Changelog — HyperMarkDown for VS Code

Notable changes to the extension, newest first. This file covers **the extension
only**; the parser, resolver, and renderer under it are
[`@hypermarkdown/core`](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd-ts-core/CHANGELOG.md),
and the `hmd` CLI is
[`hypermarkdown`](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd/CHANGELOG.md)
on PyPI.
[The repository's index](https://github.com/ewiger/hypermarkdown/blob/main/CHANGELOG.md)
lists all three.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The extension carries **its own version**, independent of the language's and of
the `hmd` tool's, and is released on its own tag — `vsc-ext-vX.Y.Z`, where the
Python tool uses `vX.Y.Z`. Implementation state is tracked per work point in
[`doc/status/vsc-ext.md`](https://github.com/ewiger/hypermarkdown/blob/main/doc/status/vsc-ext.hmd),
against
[HMD-0021](https://github.com/ewiger/hypermarkdown/blob/main/doc/proposals/HMD-0021/index.hmd).

## [Unreleased]

## [0.9.1] — 2026-12-19

### Fixed

- **Every build carries `len`.** Toolchain 0.8.0 holds `len` 0.3.0, the
  program of [LEN](https://github.com/ewiger/len), and 0.9.0 left it out of
  the VSIX. It is now in `toolchain/bin/` of every build for one platform,
  beside `d2`, `merman-cli`, `hmd-lsp` and `hql`. On Linux it needs glibc
  2.39 or later, which Ubuntu 24.04 has.
- **The Doctor says when a bundled program does not start.** A bundled
  program that ended with an error was reported as found, with the error text
  as its version. The Doctor now looks on `PATH` next, and if it finds
  nothing there, the line is a WARNING that quotes what the program printed.

### Added

- **The Doctor has a `len` line.** It says where `len` was found and which
  version it is. The order is the setting, then the bundled program, then
  `PATH`. In an untrusted workspace the line is SKIPPED.
- **`hyperMarkdown.len.path`** names a `len` to use instead of the bundled
  one. The extension does not run `len` on a card yet.

## [0.9.0] — 2026-12-19

### Added

- **Syntax highlighting for LEN.** A `.len` file opens as the language `len`,
  and the body of a `len` fence in a card is coloured the same way. The
  grammar marks the reserved words, comments, strings, numbers, declared
  names, types and constants. The words of a `form` are the module's own
  syntax and stay in the plain colour. Comment toggling and bracket matching
  work in both places.

- **The Doctor checks `merman-cli`.** The report has a `merman-cli` line beside
  the `d2` line. It says where the program that draws Mermaid diagrams was
  found and which version it is, or that it was not found. In an untrusted
  workspace the line is SKIPPED, like the other programs.

### Changed

- **The virtual-workspace note names Mermaid.** D2 and Mermaid diagrams both
  show their source in a virtual workspace, and the note now says so.

- **The build is staged from toolchain 0.8.0**, where it was staged from
  0.7.0. `d2` 0.9.0, `merman-cli` 0.11.0, `hmd-lsp` 0.1.0 and `hql` 0.8.0 are
  the same programs. Toolchain 0.8.0 also holds `len` 0.3.0. The extension
  does not run `len`, so no build carries it.

## [0.8.1] — 2026-11-30

### Fixed

- **An ordinary Mermaid flowchart was refused.** A flowchart of 14 nodes and
  21 edges was not drawn, and the preview showed the renderer's message:
  ``resource limit `max_layout_work_units` exceeded``. The renderer's own
  limit on layout work, 125,000 units, is too low for a diagram an author
  writes by hand. The limit is now 250,000 units.

### Added

- **`hyperMarkdown.diagram.mermaidLayoutLimit`.** The setting holds the limit
  on the layout work of one Mermaid diagram, and its default is 250,000. Raise
  it to draw a larger diagram. The preview redraws when the setting changes. A
  render still stops after 2 seconds, whatever the limit is.

### Changed

- **A diagram over the limit says what to change.** The preview states how
  many units of layout work the diagram needs, what the limit is, and that
  `hyperMarkdown.diagram.mermaidLayoutLimit` is the setting to raise.

## [0.8.0] — 2026-11-30

### Added

- **Diagram cells.** A fence that opens `d2#show` or `mermaid#show` is a
  diagram cell. The preview draws it the way it draws an HQL cell: the drawing
  first, the source behind **Code**, **Edit** beside it, and **Show** in place
  of Run. The drawing follows the source as you type. When an edit leaves
  source that does not draw, the cell keeps its last drawing, marked stale,
  with the reason under it. Nothing is written into the card.
- **Mermaid diagrams.** A `mermaid#show` cell is drawn by
  [`merman-cli`](https://github.com/latias94/merman), a native Mermaid
  renderer that needs no browser. It shares the bounds of D2: 64 KiB of
  source, 2 seconds for a render, and a drawing delivered as an image, so
  nothing in a diagram can run. The renderer is found by the new setting
  `hyperMarkdown.diagram.mermaidPath`, then in the build's toolchain
  directory, then on `PATH`. Every platform build carries `merman-cli` 0.11.0,
  from toolchain 0.7.0, so Mermaid draws on a fresh install. Each build is
  about 26 MiB larger for it. On Linux the bundled renderer needs glibc 2.35
  or later. Without a renderer a Mermaid cell shows its source and says why.
- **Zoom on a diagram.** Every drawing, in D2 and in Mermaid, has three small
  buttons at its top right edge: smaller, the current size, and larger. The
  middle one puts the drawing back at its own size. A zoomed drawing scrolls
  inside its own box, and a cell keeps its zoom while you edit it.
- **A diagrams example.** `npm run example:diagrams` opens a vault of diagram
  cells in both languages, with a Mermaid gallery and each state of a cell.
- **Show Diagram.** A **Show diagram** code lens above every diagram cell, and
  the command *HyperMarkDown: Show Diagram* for the cell under the cursor.
  Show draws the cell again, and it is how to retry after a timeout or after
  installing a renderer.
- **HyperMarkDown: Doctor.** The command checks the things that make the
  extension go quiet: the card's language id, the vault and its configuration,
  workspace trust, the language server, semantic highlighting, `hql`, and
  `d2`. Each check is Passed, Warning, Failed, Information, or Skipped. A
  Failed or Warning line says what failed, why it matters, and how to resolve
  it, with a button when the extension can apply the fix. The report is a
  read-only document that states the versions, so it can be copied into a bug
  report whole. In an untrusted workspace the Doctor starts no program.
- **A warning when a card opens as another language.** A `files.associations`
  entry that maps `*.hmd` to `markdown` turned off the grammar, the language
  server, and the cell lenses without a word. The extension now says so once
  per session and names the setting and its scope.
- **HyperMarkDown: Open .hmd Files as HyperMarkDown**, in the Command
  Palette. It lists each association it will change, writes only after you
  confirm, keeps every other entry, and takes effect without a reload.
- **Remote images, when you ask for them.** The setting
  `hyperMarkdown.preview.remoteImages`, off by default, lets the preview load
  `https:` images in a trusted workspace. Only your user settings can turn
  it on, never a workspace's, and it never allows `http:`.
- **D2 is coloured in the editor.** A `d2` or `d2#show` fence and a `.d2`
  file are coloured with Terrastruct's D2 grammar, which the extension now
  carries, so no second extension is needed.

### Changed

- **A plain `mermaid` fence is a listing.** It is shown as code, as it always
  was, and only `mermaid#show` is drawn. A Mermaid block written for GitHub or
  Obsidian draws here once its fence is renamed. A plain `d2` fence still
  draws; `d2#show` is the form that will keep drawing.
- **The Edit button of a cell inside an embed** opens the embedded card, at
  the cell. It opened the card on screen at the wrong line.

### Fixed

- **The ⚡ preview button shows on every `.hmd` file**, whatever language id
  the editor gave it.
- **A relative image shows in the preview.** `![chart](chart.png)` is read
  from the card's own folder, and from the embedded card inside an embed.
- **No image is an unexplained broken icon.** An image the preview does not
  show is replaced by its alt text, the reference as the card wrote it, and
  the reason: no file at the path, a file that cannot be read, a path outside
  the workspace, a scheme the preview does not load, or remote images being
  off.
- **Links and cells are coloured inside a paragraph, a list, and a quote.** A
  link in the middle of a sentence was coloured as a Markdown reference, and a
  cell inside a list item or a block quote was not coloured at all. A link
  inside math is no longer coloured, since the preview draws it as math.
- **Create Missing Card accepts a relative link, and opens what exists.**
  `[[./x]]` and `[[../x]]` create the card where the link will find it, and a
  folder target creates that folder's `index.hmd`. A link that already
  resolves opens its card and writes nothing. An ambiguous link names its
  candidates, and a target above the namespace root is refused. Before, asking
  for a card that already existed added a heading to its top.

## [0.7.0] — 2026-11-25

### Added

- **The build carries the language server.** Every platform build holds
  `hmd-lsp` 0.1.0, from toolchain 0.6.0, so a link that names no card is
  coloured as an error, hover on a link says what it resolves to, and **Go to
  Definition** opens the card, with nothing to install.
- **Syntax highlighting for HQL.** A `.hql` file is coloured, and so is the
  body of an `hql` fence in a card: `hql`, `hql#eval`, `hql#query`. Comment
  toggling and bracket matching inside a cell are those of HQL.
- **A cell in any language is coloured as that language.** A fence with a
  cell suffix, such as `python#eval id=plot`, was shown in one colour, because
  the Markdown grammar does not read a language name followed by `#`. The
  mode and the attributes of a cell, and the `hql:output` markers, have their
  own colours.
- **Fences know the languages GitHub knows.** A fence may name any of the 770
  languages of GitHub Linguist 9.7.0 that have a grammar, by name, by alias,
  or by a file extension only one language uses: `kotlin`, `kt`, `toml`,
  `c#`. The body is coloured when an installed extension provides the
  grammar of that language. Without one, the fence line is coloured and the
  body is not.
- **A client of the language server.** The extension starts `hmd-lsp` for
  `.hmd` files when it finds one: at the path in
  `hyperMarkdown.languageServer.path`, then in the build's `toolchain/bin/`,
  then on `PATH`. With the server, a link that names no card, names several
  cards, or leaves the namespace is coloured as an error, hover on a link says
  what it resolves to, and **Go to Definition** opens the card.
- **The extension works the same without the server.** When no program is
  found, it says so once per installation and changes nothing else. The
  server never starts in an untrusted or a virtual workspace, and
  `hyperMarkdown.languageServer.enabled` turns it off.
- **Semantic highlighting is on for `.hmd` files**, whatever the theme sets,
  so the server's colours show. A resolved link keeps the colour the grammar
  gives it.

## [0.6.1] — 2026-11-25

### Added

- **HyperMarkDown: Initialize Vault.** It lists the workspace folder, which is
  the default, and every directory between it and the open card, such as
  `doc/`, with the number of `.hmd` files each would claim. It creates an empty
  `.hmd/` in the one you pick, which is a complete vault, and re-indexes, so the
  card is claimed without a reload. It runs only in a trusted workspace.
- **Vault not found, with the fix beside it.** Opening a card that no vault
  claims shows an error with an **Initialize Vault…** button, once per
  workspace folder in a session. The preview says the same with the button
  under it, and running a cell says it every time, before `hql` is called, so
  `hql`'s own "not a vault" error is no longer what a user sees.
- **A `.hmd/` created or removed outside the extension is picked up.** One made
  by hand, by `hmd init`, or by a checkout rebuilds the index, and an open
  preview finds its card in the new vault. Before, nothing changed until
  **Rebuild Index** or a reload.

### Changed

- **Breaking: a card with no `.hmd/` above it is not read.** The workspace folder
  used to be the vault of last resort, so the preview drew such a card while
  `hql` refused it. The specification says that with no vault found and no
  explicit namespace root, an implementation reports an error and reads
  nothing, and the extension now does. Initialize a vault, or set
  `hyperMarkdown.root`, which is the explicit root.
- The preview's ⚡ button and its commands are offered on any `.hmd` file, not
  only in a window that already holds a vault, since that is where the preview
  explains what is missing.
- **The bundled `hql` is 0.8.0**, from toolchain 0.5.3, where 0.6.0 carried
  0.7.2. 0.8.0 reads `location_path` and defaults to the vault itself, so a
  cell runs in a vault that is only an empty `.hmd/`. 0.7.2 looked for
  `doc/wiki` there and asked for the retired `wiki` key.

## [0.6.0] — 2026-11-25

### Changed

- **The namespace root comes from `location_path`, and defaults to the folder
  itself.** A vault's `.hmd/config.toml` names it with `location_path`, which
  was called `wiki`. A config that still sets `wiki` is refused: the error
  names both keys, and none of that vault's cards opens, in it or in the
  folder's vault. A folder with no `.hmd/` is now its own namespace root,
  where it used to fall back to `doc/wiki`. The `hyperMarkdown.root` setting
  keeps its name and overrides it as before.
- **Follows the HyperMarkDown 0.1 heading rules** from `@hypermarkdown/core`:
  opening a heading link from the preview finds the first heading whose key
  is the fragment's, so case, punctuation, and composed or decomposed accents
  no longer matter, and setext headings are found.
- A diagnostic on a line with a character outside the Basic Multilingual
  Plane is underlined at the right column: the core counts columns in code
  points, and the extension converts them to the editor's code units.

### Added

- **HMD019 in the Problems panel**: a card file that is not valid UTF-8 is
  reported on itself, line 1, instead of being indexed with its undecodable
  bytes replaced. The vault reads cards as bytes for this.

## [0.5.2] — 2026-11-22

### Added

- **Windows brings its own `hql`.** The `win32-x64` and `win32-arm64` builds
  carry `hql.exe` beside `d2.exe`, from toolchain 0.5.2, so Run needs nothing
  on `PATH` there; `win32-arm64` runs the x64 binary under emulation, as it
  does `d2`. Only Linux ARM64 still runs cells with an `hql` on `PATH`.

### Changed

- **The extension carries `hql` 0.7.2**, where it carried 0.7.1. A card's
  path in a cell is written with `/` on every host, so a cell reads a vault
  the same on Windows as elsewhere. The cell protocol is unchanged.

## [0.5.1] — 2026-11-16

### Changed

- **The extension carries `hql` 0.7.1**, where it carried 0.7.0, from
  toolchain 0.5.1. `import m` binds the module's name only: a cell that
  called a non-prelude module's function bare after `import m` writes
  `m.f(…)` or `from m import f`. The cell protocol is unchanged.

## [0.5.0] — 2026-11-15

### Changed

- **The extension carries `hql` 0.7.0**, where it carried 0.6.0, from
  toolchain 0.5.0. HQL 0.7 reads a vault's cards from its namespace root and
  resolves every reference through HyperMarkdown's own resolver, so a cell's
  `@[[name]]` and the preview's `[[name]]` name the same card. A vault that
  keeps its cards at its root states `wiki = "."` in `.hmd/config.toml`.
- **A cell runs in its card's directory.** HQL was started in the vault root,
  so a relative path in a cell, `file("data.csv")`, was read against the
  vault root whatever folder the card was in. It is now started in the
  directory holding the card: a relative path resolves beside the card, and
  HQL finds the card's HQL project by searching upward from the card for
  `.hql/config.toml`. A card that reads a file by a path relative to the
  vault root needs that path rewritten relative to the card.
- **HQL is given the vault root.** `--vault` named the namespace root (the
  `wiki` directory), so in a vault whose cards start below the vault root HQL
  found no `.hmd/config.toml` and read neither `[hql] project` nor
  `[semantics]`. It now names the directory holding `.hmd/`, which HQL 0.7
  requires.
- `@hypermarkdown/core` 0.3.0.

### Added

- **Markdown cards** ([HMD-0029](https://github.com/ewiger/hypermarkdown/blob/main/doc/proposals/HMD-0029/index.hmd)).
  `.md` and `.markdown` files in a vault are cards: a `[[link]]` to one
  resolves, opens the file, and shows it in the preview, and the vault
  watches them. The preview does not follow an ordinary Markdown file opened
  in the editor, so VS Code's own Markdown preview still serves those.

## [0.4.4] — 2026-11-13

### Fixed

- **A vault nested inside another is its own vault in the editor too.** A
  directory carrying its own `.hmd/` inside an indexed vault used to be swept
  into it: the outer vault's diagnostics reported false ambiguities for names
  the inner vault also used, flagged the inner vault's absolute links as
  unresolved, and claimed the inner cards for itself, so opening one never
  discovered the vault it belonged to. The outer vault now skips the nested
  one on load, on file changes, and on edits, and opening an inner card
  indexes the inner vault. Adding or removing a `.hmd/` directory while the
  window is open still needs **Rebuild Index**.

## [0.4.3] — 2026-11-13

### Changed

- **The extension carries `hql` 0.6.0**, where it carried 0.5.2, from
  [hypermarkdown-toolchain](https://github.com/ewiger/hypermarkdown-toolchain)
  0.4.0, on Linux x64 and macOS. Cells run as before. HQL 0.6 changes the
  language itself, so a cell written for 0.5 may need editing: see
  [HQL's changelog](https://github.com/ewiger/hql/releases/tag/v0.6.0).

### Fixed

- **A plain Markdown link in the preview opens its target.** Clicking
  `[bar](../foo/bar.md)` used to move the editor to the line the link is on.
  Now a path opens the file it names, resolved from the card's own folder, or
  from the vault root when it starts with `/`. A card opens in the preview,
  any other file opens in the editor, and a folder is shown in the explorer.
  `http`, `https` and `mailto` links open outside the editor. Other schemes,
  `command:` included, do nothing.

## [0.4.2] — 2026-10-26

### Changed

- **The extension carries `hql` 0.5.2**, where it carried 0.4.2, from
  [hypermarkdown-toolchain](https://github.com/ewiger/hypermarkdown-toolchain)
  0.3.0, on Linux x64 and macOS.

### Fixed

- **A cell that did not run says why again.** HQL 0.5 renamed the run's
  `reports` to `diagnostics`. The extension reads both, so an older `hql` on
  `PATH` still works.
- **A folder that is not a vault is refused with HQL's own reason.** HQL 0.5
  runs cells only inside a vault, a folder holding `.hmd/` or `hql.toml`. Run
  in a workspace with neither now reports `not a vault`.

## [0.4.1] — 2026-10-19

### Fixed

- **Run works on a fresh install.** `0.4.0` ran cells only with an `hql` the
  reader had installed by hand. The extension now carries `hql` 0.4.2 from the
  same pinned [hypermarkdown-toolchain](https://github.com/ewiger/hypermarkdown-toolchain)
  release as `d2`, on Linux x64 and macOS, and uses it by default.
  `hyperMarkdown.hql.path` overrides it. On Linux ARM64 and Windows, where HQL
  publishes no binary yet, Run uses `hql` on `PATH`.

## [0.4.0] — 2026-10-19

**Cards are notebooks.** A card's HQL cells show their saved output, with the
query one click away and a Run button beside it.

### Added

- **HQL cells.** A `hql#eval` or `hql#query` fence draws as the output saved in
  the card, with its code behind a **Code** toggle and **Edit** and **Run**
  beside it, and a badge saying whether the output is current or stale. **Run**,
  a code lens above each cell, and two commands — *Run HQL Cell* and *Run All HQL
  Cells* — hand the card to `hql` and write its answer back as one undoable
  edit. Runs need a trusted workspace and never happen on their own. An
  `hql#query` cell is `hql#eval hidden`: it runs for the cells that read it and
  keeps no output. A plain `hql` fence is a listing and never runs. New setting: `hyperMarkdown.hql.path`.

### Fixed

- A saved HQL output no longer shows its `<!-- hql:output -->` markers as text.

## [0.3.0] — 2026-09-14

**The vault has a picture, and the preview label is off.** A **Graph** tab draws
the cards and the edges between them, a repository can hold more than one vault,
and the extension no longer ships marked *preview*: everything it claims to do
is built, gated by tests, and has been read in a running editor.

### Added

- **A graph of the vault.** Link edges thin, embed edges heavy, both arrowed,
  and clicking a node moves the preview to that card with its source alongside,
  exactly as clicking a link does. Read it as the whole network, or as the card
  you are on and its neighbours in one direction: what it links to, or what
  links to it. Zoom, fit, re-run the layout, and go **full screen** from the
  toolbar over the canvas.
- **Full screen means the window, not the panel.** The editor drops into zen
  mode with the tab bar, side bar, and status bar gone, the centred layout
  undone so the canvas keeps the width, and a split maximised — what is left on
  screen is the graph and its toolbar. `Escape` gives the editor back, and so
  does the button. A large network is the case this exists for.
- **One folder can hold several vaults.** A vault is a directory carrying its
  own `.hmd/`, and the vault a card belongs to is now discovered from the card —
  walking up to the nearest `.hmd/` and stopping at the workspace folder, the
  way `git` finds its repository and the way the `hmd` CLI already finds a
  project root. Each vault gets its own index, file watcher, and diagnostics,
  built the first time you open a card in it. Cards in a repository holding a
  `doc/wiki` and a self-contained example tree now all preview; before this,
  every card outside the one root chosen at startup showed an empty state.
- Resolution stays inside a vault: a `[[wikilink]]`, an embed, and a backlink
  never cross into a neighbouring one, because two vaults are two namespaces.

### Changed

- **The extension is no longer marked `preview`** on either gallery. The graph
  tab was the last thing the flag was waiting on.
- `hyperMarkdown.diagnostics.scope: "workspace"` means every vault the window
  has opened a card in, which is what "every card in the index" comes to once a
  folder can hold more than one index.
- A preview looking at a `.hmd` file that no vault claims says so and says what
  would claim it, instead of asking you to open a card while you are looking at
  one.

### Removed

- **The Backlinks tab**, replaced by that graph. It listed the cards with an
  edge into the current one, which is the card scope pointed at what links
  here — the same answer drawn instead of listed. Two tabs offering it once each
  was the arrangement worth removing, not the answer.

### Notes

Two things the graph deliberately does not do. A link that does not resolve is
not drawn, because there is no card at the other end to draw it to; those are
reported in the rendered preview and in the Problems panel where a work item
belongs. And the network view stops at 400 cards, keeping those nearest the one
you are reading and saying how many it left out — a hairball nobody can read is
not a more honest picture than a bounded one that names what is missing.

The drawing is [Cytoscape.js](https://js.cytoscape.org), compiled into the
extension rather than fetched: the preview's content security policy forbids
remote script, and the graph works with no network at all. It costs about 400 KB
in the VSIX.

The tab is specified in
[HMD-0025](https://github.com/ewiger/hypermarkdown/blob/main/doc/proposals/HMD-0025/index.hmd),
which is where its bounds and its rules about what is not drawn are argued.

## [0.2.0] — 2026-09-14

**Diagrams now work on a fresh install.** The extension is published as one
build per platform, each carrying the `d2` binary it needs, so a `d2` fence
draws with nothing installed and nothing configured. VS Code downloads the build
matching the machine; nothing here downloads anything at run time.

### Added

- **`d2` is bundled**, from a pinned
  [`hypermarkdown-toolchain`](https://github.com/ewiger/hypermarkdown-toolchain)
  release — the same binary the `hmd` CLI's tests and
  [hypermarkdown.org](https://hypermarkdown.org) render with, so a card that
  draws in the editor draws identically on the published site. Packages ship for
  `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `win32-x64` and
  `win32-arm64`.
- **`hyperMarkdown.diagram.d2Path`** — an absolute path to a `d2` of your own,
  for deliberately testing another build. It takes precedence over the bundled
  binary and does not fall through: a path that is not an executable is
  reported in the placeholder rather than silently replaced, because a setting
  that appears to do nothing is worse than one that fails.

### Changed

- **Renderer resolution is now:** the configured path, then the bundled
  binary, then `d2` on `PATH`, then a labelled placeholder. A source checkout
  bundles nothing and lands on `PATH`, as before.

### Fixed

- **A renderer that exits without reading its input no longer takes the
  extension host down.** Writing to the stdin of a process that has already
  gone raises `EPIPE` on the stream rather than on the render, and nothing was
  listening. The diagram now reports what the renderer said instead.

### Removed

- **The Docker fallback.** `docker run terrastruct/d2:latest` is gone. It was
  never a pin — two runs of the same card could produce different pictures and
  nothing recorded why — and it made drawing a diagram depend on a container
  runtime being installed and running. An editor is not a place to acquire
  software.

## [0.1.0] — 2026-08-10

First public release, on [Open VSX](https://open-vsx.org/extension/hypermarkdown/hmd)
as `hypermarkdown.hmd` — so Cursor, Windsurf and VSCodium install it directly,
and VS Code proper takes the VSIX from
[the release](https://github.com/ewiger/hypermarkdown/releases/tag/vsc-ext-v0.1.0)
until the VS Marketplace upload happens by hand. Flagged **preview**: the preview surface is
complete and gated by tests, the graph tab and the publication model are not
built yet, and the flag comes off when they are.

### Added

- **Rendered preview**, updating from the unsaved buffer rather than from the
  last save, scroll-synced with the editor in both directions. The DOM is patched
  per block rather than rebuilt, so selection and scroll survive a keystroke.
- **Embeds render as cards** — labelled with the card and fragment they came
  from, collapsible, nested, and navigating to the embedded card rather than the
  embedding one. An embed flattened into anonymous prose is a defect here, which
  is the load-bearing difference between a preview and a published page.
- **Red links** for targets that do not resolve, with a create-the-card action
  that writes the file through a `WorkspaceEdit`.
- **Backlinks** for the current card, listing link and embed edges separately.
- **Diagnostics** in the Problems panel using the same rule IDs as `hmd lint`,
  debounced at 500 ms and suppressed on the line the cursor is on, so a
  half-typed link does not squiggle under your hands.
- **Syntax highlighting** for `.hmd` as its own language, embedding the markdown
  grammar and YAML inside frontmatter.
- **The preview is an editor tab, not a side-bar view.** The ⚡ at the top right
  of any editor group opens a preview *in that group* — including when the
  neighbouring group is locked, which is where "open to the side" gives up and
  splits a third group instead. Open as many as you like, each titled after its
  card; pin one with the 📌 to hold it while you read elsewhere; tabs come back
  on their own cards after a window reload.
- **A preview follows the active editor** and its own links: clicking a
  `[[wikilink]]` moves the preview to the target and opens its source alongside,
  leaving focus in the preview so the next link is one click away.
- **Math, callouts, and D2 diagrams.** Diagrams render through the `d2` binary,
  falling back to Docker, with a 64-entry cache keyed by content; KaTeX ships its
  stylesheet and fonts inside the VSIX rather than fetching them.
- **The preview renders without Python.** The extension carries its own
  implementation of the format — no interpreter to find, no virtualenv to
  activate, and no subprocess between a keystroke and the preview. Completion
  and the other language-server features are not in this release; they arrive
  with the Python server, and the preview stays independent of it.

### Security

- The webview runs under a content security policy with a per-load nonce, and
  raw HTML in a card is escaped rather than passed through. That is a deliberate
  divergence from the MkDocs build: a webview rendering HTML out of a workspace
  is a script-injection surface reachable from any cloned repository.
- Indexing and preview are read-only and work in untrusted workspaces. Creating
  a missing card requires trust.

### Changed

- **Renamed from `vscode-hyper-markdown` to `hmd-vsc-ext`**, published under the
  `hypermarkdown` publisher, making the marketplace identifier
  `hypermarkdown.hmd`. That identifier is
  permanent from the first publish — renaming afterwards means a second listing
  and every install of the first one stranded on it — so the rename was taken
  while nothing was published. Only the identity moved: the displayed name, the
  `hmd` language id, the TextMate scope, every command id, and every setting key
  are unchanged, because those are what a user and a theme author see.
- This extension carries its own README, changelog, and license, rather than
  borrowing the repository's.

### Not yet built

- **The graph tab** is specified and unstarted.
- **The integration suite** under `@vscode/test-cli` is written and parked, on
  two blockers in the harness rather than in this code: `@vscode/test-electron`
  2.5.2 spawns `Contents/MacOS/Electron` where VS Code 1.132.0 ships that binary
  as `Code`, and symlinking around the rename invalidates the `.app` signature
  so macOS kills the process. Neither blocker exists on a Linux runner. The unit
  suites (`protocol`, `renderer`, `panel`) run on every push.
- **`HMD017` and the publication model** — `nav.visibility` in the canonical
  implementation — are unported in the core, so the extension has no notion of a
  card being published and never warns about a public card linking to a private
  one.

[Unreleased]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.9.1...HEAD
[0.9.1]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.9.0...vsc-ext-v0.9.1
[0.9.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.8.1...vsc-ext-v0.9.0
[0.8.1]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.8.0...vsc-ext-v0.8.1
[0.8.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.7.0...vsc-ext-v0.8.0
[0.6.1]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.6.0...vsc-ext-v0.6.1
[0.7.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.6.1...vsc-ext-v0.7.0
[0.6.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.5.2...vsc-ext-v0.6.0
[0.5.2]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.5.1...vsc-ext-v0.5.2
[0.5.1]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.5.0...vsc-ext-v0.5.1
[0.5.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.4.4...vsc-ext-v0.5.0
[0.4.4]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.4.3...vsc-ext-v0.4.4
[0.4.3]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.4.2...vsc-ext-v0.4.3
[0.4.2]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.4.1...vsc-ext-v0.4.2
[0.4.1]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.4.0...vsc-ext-v0.4.1
[0.4.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.3.0...vsc-ext-v0.4.0
[0.3.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.2.0...vsc-ext-v0.3.0
[0.2.0]: https://github.com/ewiger/hypermarkdown/compare/vsc-ext-v0.1.0...vsc-ext-v0.2.0
[0.1.0]: https://github.com/ewiger/hypermarkdown/releases/tag/vsc-ext-v0.1.0
