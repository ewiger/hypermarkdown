<div align="center">

<img src="https://raw.githubusercontent.com/ewiger/hypermarkdown/main/doc/wiki/assets/logo.png" width="76" height="76" alt="">

# HyperMarkDown for VS Code

[![Open VSX](https://img.shields.io/open-vsx/v/hypermarkdown/hmd?color=ffb300&label=open%20vsx)](https://open-vsx.org/extension/hypermarkdown/hmd)
[![VS Marketplace](https://img.shields.io/badge/marketplace-hypermarkdown.hmd-ffb300?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=hypermarkdown.hmd)
[![Documentation](https://img.shields.io/badge/docs-hypermarkdown.org-ffb300)](https://hypermarkdown.org/tools/vscode/)

</div>

An editor for [HyperMarkDown](https://hypermarkdown.org/) (`.hmd`)
knowledge bases, with real-time preview: source on the left, the rendered card
on the right, keeping up as you type.

![The extension previewing a card: source on the left, rendered card on the
right, with resolved links, a table, a callout, and a d2 diagram.](https://raw.githubusercontent.com/ewiger/hypermarkdown/main/doc/assets/hmd-vsc-ext-screenshot-1.png)

HyperMarkDown is ordinary markdown plus links into a knowledge graph: you write
the *name* of a card and it is resolved for you, a card can be built out of other
cards, and a linter checks the whole graph. Every `.md` file is already valid
`.hmd` syntax. A file is read as a card when it is inside a vault: some
directory above it must contain a `.hmd/` directory. An empty one is enough,
and **HyperMarkDown: Initialize Vault** creates it.
The format itself — every construct, the resolution rules, the rule IDs —
is documented at [hypermarkdown.org](https://hypermarkdown.org/). This page is
about the extension.

## Install

```
ext install hypermarkdown.hmd
```

- **VS Code** —
  [the marketplace listing](https://marketplace.visualstudio.com/items?itemName=hypermarkdown.hmd),
  or search *HyperMarkDown* in the Extensions view.
- **Cursor, Windsurf, VSCodium** —
  [Open VSX](https://open-vsx.org/extension/hypermarkdown/hmd).
- **From a VSIX** — every CI run attaches one, and each release carries it:
  [releases](https://github.com/ewiger/hypermarkdown/releases?q=vsc-ext).

Then open any `.hmd` file and click the ⚡ at the top right of the editor.
If no `.hmd/` directory is above the card, the extension says **vault not
found** and offers **Initialize Vault…**, which asks where the vault goes and
creates an empty `.hmd/` there. Nothing else is required: no interpreter, no
virtualenv, no configuration.
Requires VS Code 1.90 or newer.

> Everything below is built and gated by tests. The publication model is not
> ported yet, and it is one of several deliberate divergences from the CLI — see
> [Known gaps](#known-gaps).

## What it does

- **Rendered preview**, updating from the unsaved buffer, scroll-synced with the
  editor in both directions.
- **Embeds render as cards** — labelled with the card and fragment they came
  from, collapsible, and navigating to the embedded card rather than the
  embedding one. An embed flattened into anonymous prose is a defect here.
- **Images** in the workspace show in the preview, read from the folder of the
  card that names them. The preview replaces an image that it does not show
  with the alt text, the reference as the card wrote it, and the reason: no
  file at that path, a file outside the workspace, an address the preview does
  not load, or a web image while remote images are off.
- **Red links** for targets that do not resolve, with a create-the-card action.
- **A graph of the vault**, drawn in the preview: cards as nodes, link and embed
  edges apart, and clicking one moves the preview to that card. Read it as the
  whole network, or as the card you are on and its neighbours — what it links
  to, or what links to it, which is what the backlinks tab used to list. Zoom,
  fit, re-run the layout, or hand the graph the whole window with **Full
  screen** — the editor drops into zen mode and `Escape` brings it back.
- **Diagnostics** in the Problems panel using the `HMD001`–`HMD016` rule IDs,
  identical to `hmd lint`.
- **Math, callouts, and D2 diagrams.** KaTeX ships inside the extension, and so
  does [`d2`](https://d2lang.com): the build for your platform carries a pinned
  [`hypermarkdown-toolchain`](https://github.com/ewiger/hypermarkdown-toolchain)
  release, the same binary the documentation site is built with, so a `d2` fence
  draws on a fresh install with nothing to configure and nothing downloaded at
  run time. Set `hyperMarkdown.diagram.d2Path` to use a different `d2`.
- **Mermaid diagrams.** A `mermaid#show` fence is drawn by
  [`merman-cli`](https://github.com/latias94/merman), a native Mermaid renderer
  that starts no browser. It ships in the same pinned toolchain as `d2`, so
  Mermaid draws on a fresh install too. A plain `mermaid` fence is a listing
  and is shown as code. Set `hyperMarkdown.diagram.mermaidPath` to use a
  different `merman-cli`.
- **Diagram cells.** A `d2#show` or `mermaid#show` fence is a cell: the preview
  shows the drawing, with its source behind **Code**, plus **Edit** and
  **Show**. The drawing follows the source as you type. When an edit leaves
  source that does not draw, the cell keeps its last drawing, marked stale,
  with the reason under it. Three small buttons at the edge of every drawing
  zoom out, reset, and zoom in.
- **HQL cells, as a notebook.** A `hql#eval` or `hql#query` fence is a cell. The
  preview shows the output saved in the card — a table of contents reads as a
  table of contents — with the query behind **Code**, plus **Edit** and **Run**.
  A badge says whether the output came from the code as it stands or is stale.
  **Run** hands the card to [`hql`](https://hql-lang.org/) and writes
  the answer back into the card as one undoable edit. Nothing runs when a card
  opens, and nothing runs in an untrusted workspace. An `hql#query` cell is
  `hql#eval hidden`: it computes a value other cells read, and shows nothing. A
  plain `hql` fence is a listing: shown as code, never run.
- **Syntax highlighting** for `.hmd` as its own language, and for HQL: in a
  `.hql` file and in the body of an `hql` cell. [LEN](https://github.com/ewiger/len)
  is coloured in a `.len` file and in the body of a `len` fence; the words of
  a module's own `form` syntax stay plain. A cell in another language,
  such as `python#eval`, is coloured as that language. A fence may name any
  language GitHub knows; the body is coloured when an extension for that
  language is installed.

## What it needs

The extension is the preview and the viewer, and it carries its own
implementation of the format for them. Nothing has to be installed to render a
card: no interpreter to find, no virtualenv to activate, and no subprocess
between a keystroke and the preview. The
[`hmd` CLI](https://pypi.org/project/hypermarkdown/) remains the canonical
implementation and CI checks the two against a shared conformance corpus.

Running an HQL cell needs the `hql` binary, and on Linux x64, macOS and Windows
the extension brings its own, from the same pinned toolchain as `d2`. On Linux
ARM64, where HQL publishes no binary yet, put `hql` on `PATH`. Set
`hyperMarkdown.hql.path` to run cells with a different `hql`. Reading a card's
saved outputs needs nothing.

The extension is a client of `hmd-lsp`, the HyperMarkDown language server, and
the build for your platform carries it. With it, a link that names no card is
coloured as broken, hover on a link says what it resolves to, and **Go to
Definition** opens the card. Set `hyperMarkdown.languageServer.path` to use
another `hmd-lsp`, such as one from `cargo install hypermarkdown-lsp`.
Everything else works the same without the server. Completion and rename are
not written yet.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `hyperMarkdown.root` | `""` | An explicit namespace root for the workspace folder, relative to it. Set it to read cards that have no `.hmd/` above them; it also wins over the folder's own `.hmd/config.toml`. Empty means no explicit root. |
| `hyperMarkdown.preview.scrollSync` | `true` | Keep preview and editor on the same source line. |
| `hyperMarkdown.preview.embeds` | `expanded` | Whether embed cards start expanded. |
| `hyperMarkdown.preview.remoteImages` | `false` | Load images from `https:` addresses in the preview. While it is off, the preview makes no network request, and a web image shows its alt text, its address, a link that opens it in the browser, and a link to this setting. The preview never loads an image over `http:`. Only your user settings can turn it on; a workspace's settings cannot. In an untrusted workspace the preview loads no web images, even with this setting on. |
| `hyperMarkdown.diagnostics.scope` | `workspace` | Publish diagnostics for every indexed card — in every vault opened this session — or only for open ones. |
| `hyperMarkdown.diagram.d2Path` | `""` | A `d2` to draw diagrams with instead of the bundled one. |
| `hyperMarkdown.diagram.mermaidPath` | `""` | A `merman-cli` to draw Mermaid diagrams with instead of the bundled one. Empty uses the bundled `merman-cli`, falling back to `merman-cli` on `PATH`. |
| `hyperMarkdown.diagram.mermaidLayoutLimit` | `250000` | How much layout work `merman-cli` may spend on one Mermaid diagram. A diagram that needs more is not drawn, and the preview says how many units it needs. Raise it to draw a larger diagram. |
| `hyperMarkdown.languageServer.enabled` | `true` | Start `hmd-lsp` for `.hmd` files. It never starts in an untrusted or a virtual workspace. |
| `hyperMarkdown.languageServer.path` | `""` | An `hmd-lsp` to start instead of the default. Empty uses the bundled one, falling back to `hmd-lsp` on `PATH`. |
| `hyperMarkdown.hql.path` | `""` | An `hql` to run cells with instead of the bundled one. Empty uses the bundled `hql`, falling back to `hql` on `PATH`. A shell alias is not on `PATH`. |
| `hyperMarkdown.len.path` | `""` | A `len` to use instead of the bundled one. Empty uses the bundled `len`, falling back to `len` on `PATH`. The extension does not run `len` on a card yet; the Doctor reports where it is and which version it is. |

## Commands

- **HyperMarkDown: Open Preview in This Column** — a preview tab in the editor
group you are in
- **HyperMarkDown: Open Preview to the Side** — the same, in the group beside it
- **HyperMarkDown: Pin Preview to This Card** — stop following the active editor
- **HyperMarkDown: Create Missing Card** — write the card a red link points at:
beside the linking card for a bare name, under the root for `/name`, and where
the path leads for `./name` or `../dir/name`. A target that ends in `/` gets
that folder's `index.hmd`, and so does a name when a folder of that name
already exists. A link that already resolves opens its card instead. An
existing file is opened, never overwritten, with a message that says why the
link is still red. An ambiguous link names its candidates and creates nothing,
and a path above the root is refused
- **HyperMarkDown: Initialize Vault** — choose a directory, from the workspace
folder down to the open card, and create an empty `.hmd/` in it
- **HyperMarkDown: Rebuild Index** — drop every vault and re-scan from scratch
- **HyperMarkDown: Doctor** — check the setup and write a report that you can
copy into a bug report
- **HyperMarkDown: Open .hmd Files as HyperMarkDown** — remove the
`files.associations` entries that open `.hmd` files with another language,
after it shows you each entry and you confirm
- **HyperMarkDown: Run HQL Cell** — run the cell under the cursor and write its
output into the card
- **HyperMarkDown: Run All HQL Cells** — the same, for every cell of the card

## Several vaults in one folder

A **vault** is a directory carrying a `.hmd/` directory, and one folder open in
the editor may hold several — a `doc/wiki` alongside a self-contained example
tree, say. The vault a card belongs to is found from the card: the extension
walks up from it to the nearest `.hmd/`, stopping at the workspace folder, the
way `git` finds its repository. Each vault is indexed, watched, and linted on
its own the first time you open a card in it.

Nothing resolves across a boundary. Two vaults are two namespaces, so a
`[[wikilink]]`, an embed, and a backlink all stay inside the vault of the card
that wrote them.

A card with no `.hmd/` above it, up to and including the workspace folder, has
no vault, and the extension does not read it. This is the rule of the format,
and it works the way git does in a folder that was never initialized: the
preview says **vault not found**, running a cell says the same, and both offer
**Initialize Vault…**. The choices are the workspace folder, which is the
default, and every directory between it and the card, such as `doc/`. The
extension creates an empty `.hmd/` in the one you pick, so the namespace root
is that directory, and re-indexes without a reload. A `.hmd/` created any other
way, by hand or by `hmd init`, is picked up the same way.

To read such cards without a vault, set `hyperMarkdown.root`: it is an explicit
namespace root, and it wins over discovery for the workspace folder.

## Where the preview appears

The preview is an editor tab, not a side-bar view. Click the ⚡ at the top right
of any editor group and a preview opens **in that group** — including when the
neighbouring group is locked, which is where "open to the side" gives up and
splits a third group instead.

A preview follows the active editor: click another card in the Explorer or the
tab bar and the preview re-renders on it. Clicking a `[[wikilink]]` moves the
preview to the target and opens its source alongside, leaving focus in the
preview so the next link is one click away.

Open as many as you like — each is titled after its card. To hold one on a card
while you read elsewhere, click the 📌 in its title bar; the breadcrumb shows
`pinned` while it is held. Tabs come back on their own cards after a window
reload.

## Troubleshooting

If a `.hmd` file shows no link colours, no hover and no **Run HQL Cell** lens,
run **HyperMarkDown: Doctor** from the Command Palette. It checks the language
id of the file, the vault, the vault's configuration, workspace trust, the
language server, semantic highlighting, `hql`, `d2`, `merman-cli` and `len`, and it
writes one line for each check. A fix that the extension can apply is a button
above its line.
The report is read-only, so you can copy all of it into a bug report.

Each line has one of five outcomes:

- **PASSED**: the component works correctly.
- **WARNING**: optional functionality is unavailable or degraded, such as
  `d2` or `merman-cli` not found, or the language server not found.
- **FAILED**: expected functionality is broken, such as an open card with the
  wrong language id, an open card that no vault reads, or a `config.toml` that
  was refused.
- **INFORMATION**: a valid state, such as no open card, no vault in the
  workspace, or an untrusted workspace.
- **SKIPPED**: the check was not run.

A FAILED or a WARNING line says what failed, why it matters, and how to
resolve it.

A build for one platform carries `len`, the program of
[LEN](https://github.com/ewiger/len). On Linux it needs glibc 2.39 or later,
which Ubuntu 24.04 has. On an older system the `len` line is a WARNING that
quotes what the program printed, and nothing else in the extension changes.

In an untrusted workspace, the Doctor runs no program. The `hql`, `d2`,
`merman-cli`, `len` and language server lines are SKIPPED, with the reason "The workspace is not
trusted; programs are not run." and the button **Manage Workspace Trust**.

The most common cause is a `files.associations` entry in your settings that
maps `.hmd` files to Markdown:

```json
"files.associations": {
    "*.hmd": "markdown"
}
```

With that entry, VS Code opens a card with the language id `markdown`, and the
extension's colours, hover, cell lenses and language server do not apply to it.
The extension warns you once when this happens. To fix it, run **HyperMarkDown:
Open .hmd Files as HyperMarkDown** from the Command Palette, or click **Remove
the Association…** in the warning or the Doctor's report. Each of these shows
every entry that will change and the settings it is in (user, workspace, or
workspace folder), and changes nothing until you click **Change the Settings**.
Every other `files.associations` entry is kept, including an entry that maps
`.hmd` files to `hmd`. An entry that another extension sets by default is
overridden in your user settings: the same pattern is mapped to `hmd`. When no entry needs to
change, the command says so. You can also delete the entry from your settings
yourself.

## Known gaps

Every divergence from the canonical `hmd` CLI is ledgered with its reason in
[`conformance-xfail.json`](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd-ts-core/conformance-xfail.json),
and a ledgered entry that stops diverging fails the build. The ones worth knowing
about while you write:

- **Raw HTML in a card is escaped** rather than passed through. Deliberate, and
  a divergence from the MkDocs build: a webview rendering HTML out of a
  workspace is a script-injection surface reachable from any cloned repository.
- **The graph draws what resolved.** A red link has no card at the other end, so
  it is absent from the picture; broken links are reported in the rendered
  preview and in the Problems panel. The network view is capped at 400 cards,
  keeping those nearest the one you are reading and saying how many it left
  out.

What has changed is in
[CHANGELOG.md](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd-vsc-ext/CHANGELOG.md);
work points are tracked in
[`doc/status/vsc-ext.hmd`](https://github.com/ewiger/hypermarkdown/blob/main/doc/status/vsc-ext.hmd).
Bugs and questions go to
[the issue tracker](https://github.com/ewiger/hypermarkdown/issues).

## Contributing

The extension lives in
[the HyperMarkDown repository](https://github.com/ewiger/hypermarkdown/tree/main/tools/hmd-vsc-ext);
its parser, resolver, and renderer come from
[`@hypermarkdown/core`](https://github.com/ewiger/hypermarkdown/tree/main/tools/hmd-ts-core),
so a rendering fix usually belongs there rather than here.
[DEVELOP.md](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd-vsc-ext/DEVELOP.md)
is the contributor's guide — how to build, run, and test the extension, and how
the VSIX is published — and links on to the specification behind it.

## License

MIT — see
[LICENSE](https://github.com/ewiger/hypermarkdown/blob/main/tools/hmd-vsc-ext/LICENSE).
