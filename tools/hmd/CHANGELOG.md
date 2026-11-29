# Changelog — `hypermarkdown` (the `hmd` command)

Notable changes to the Python tool, newest first. This file covers **this
distribution only** — the version on PyPI, the `hmd` CLI, the library, and the
MkDocs plugin. The other tools in the monorepo version themselves and keep their
own changelogs; [the repository's index](../../CHANGELOG.md) lists them.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) with
the usual `0.x` caveat: **the format itself may change between minor versions.**
Until `1.0`, treat a minor bump as potentially breaking for `.hmd` sources, not
only for the Python API.

## [Unreleased]

## [0.6.1] — 2026-11-30

### Fixed
- **An ordinary Mermaid flowchart was refused.** A flowchart of 14 nodes and
  21 edges was not drawn in a site build, with the reason
  ``resource limit `max_layout_work_units` exceeded``. The renderer's own
  limit on layout work, 125,000 units, is too low for a diagram an author
  writes by hand. `merman-cli` is now run with
  `--resource-limit max_layout_work_units=250000`, and the number is
  `diagram.MAX_LAYOUT_WORK_UNITS`. A render still stops after 2 seconds.

## [0.6.0] — 2026-11-30

### Added
- **Mermaid diagrams in the site build.** A fence that opens `mermaid#show` is
  drawn by [`merman-cli`](https://github.com/latias94/merman), a native Mermaid
  renderer that needs no browser, found on `PATH`. It shares the bounds of D2:
  64 KiB of source, 2 seconds for a render, and a drawing delivered as a
  `data:` image. With no `merman-cli` installed the cell shows its source and
  the reason, and the build stays green.
- **Diagram cells.** `d2#show` is drawn exactly as a `d2` fence is. A plain
  `mermaid` fence is a listing and stays a code block. A plain `d2` fence
  still draws; `d2#show` is the form that will keep drawing.
- `diagram.MermaidEngine`, `diagram.engines()`, and `diagram.engine_name()`.
  `D2Engine` and `MermaidEngine` share one base class, `diagram.Engine`.

## [0.5.1] — 2026-11-25

### Changed
- **A tree with no vault says "vault not found".** With no `.hmd/` in the
  start directory or above it, and no `--root`, every command still exits 2,
  and the error now reads the way git's does outside a repository. It starts
  with "vault not found", names the directory searched from, and says to run
  `hmd init` to initialize a vault or to pass `--root`.
- The README describes `location_path` and `hmd init --location-path`, where it
  still described the `wiki` setting and the `--wiki` flag that 0.5.0 removed.

## [0.5.0] — 2026-11-25

### Added
- **A Pygments lexer for HyperMarkDown**, registered as `hmd` (alias
  `hypermarkdown`, files `*.hmd`). A code sample fenced as ```` ```hmd ```` is
  coloured as a card in MkDocs, in `hmd render --to html`, and anywhere else
  Pygments is used: wikilinks, embeds, block anchors, and frontmatter are
  distinct tokens, and a fenced block inside the sample is coloured as its own
  language. Nothing has to be configured; Pygments finds the lexer through an
  entry point.
- **An anchored repeat heading is not HMD011.** A heading whose key equals an
  earlier one's is reported only when it carries no block anchor: the anchor
  is the remedy, and makes the heading reachable.
- **An anchor on a heading embeds its section.** `![[card#^setup-linux]]`,
  where `^setup-linux` ends a heading's line, expands that heading's whole
  section, exactly as `![[card#Linux]]` does, instead of the heading line alone.
- **Setext headings are headings.** `Setup` over a line of `===` or `---` is
  indexed and addressable like `# Setup`, at level 1 or 2, and ends an embedded
  section the way an ATX heading does. A `---` after a blank line is still a
  thematic break, a `---` frontmatter fence is still frontmatter, and no line
  inside a fence or a comment is ever a heading.
- **HMD019**, an error: a file with a card extension that is not valid UTF-8,
  reported at line 1, column 1. The file is then not a card — not scanned, not
  a link target, not in the graph — where it used to stop the run with a
  `UnicodeDecodeError`. `hmd lint` accepts such a file by path.

### Changed
- **A reference that ends in `/` names a directory**, and resolves only to
  its folder note, in every phase: `[[m/]]` reaches `m/index.hmd` even
  where `m.hmd` claims the name, it never matches a named import, and the
  recursive search considers only folder notes. `[[/]]` is the root's folder
  note. A trailing `/` used to be dropped, so `[[m/]]` reached `m.hmd`.
- **A `location_path` that resolves into a nested vault is refused.** If a
  directory between the vault and the namespace root carries its own `.hmd/`,
  the vault is not loaded, and the error names `location_path` and the nested
  vault.
- **Frontmatter diagnostics are reported where the problem is written**, no
  longer all at line 1, column 1. A malformed value of a top-level key is at
  the key; a problem inside `nav` at the key inside it; a malformed list entry,
  such as a tag, a `use` entry, or an `import` statement, at the entry's first
  character (after `- ` in a block list, its own first character in a flow
  list); anything else at its nearest enclosing key. HMD015 and HMD003 about an
  import are at its statement. Invalid YAML stays at the block's start.
- **A block anchor's position starts at its `^`**, not at the spaces or
  tabs before it, so HMD006 points at the `^`. The blanks before the anchor
  still go with it when a block is embedded or rendered.
- **Breaking: `wiki` is renamed `location_path`, and its default is `.`**, the
  vault itself, where it was `doc/wiki`. A `.hmd/config.toml` that still sets
  `wiki` is refused: the vault is not loaded, every command exits 2, and the
  error names `wiki` and `location_path`. The MkDocs plugin stops the build
  with the same message. `hmd init` takes `--location-path` in place of
  `--wiki`, writes `location_path`, and with no flag makes no directory of its
  own, since `.` is the project root; it prints the root on a `location:`
  line. In the Python API, `config.init` takes `location_path=`,
  `InitResult.wiki` is `InitResult.location`, and `DEFAULT_WIKI` is
  `DEFAULT_LOCATION_PATH`.
- **A backslash anywhere in a wikilink is HMD010**: in its path, its
  fragment, or its display. A backslash is never a path separator and
  escapes nothing; one before `[[` is outside the link and changes nothing.
- **An `import` statement takes only spaces and tabs as whitespace**, between
  its words and on either side of a comma, as the grammar's `WS` says; another
  whitespace character there is HMD014. An imported name or alias is a
  segment with no whitespace, so `:` and the reserved characters make it
  HMD014 too.
- **A local name bound twice by imports is HMD015 even when both bindings
  reach one card**, as in `from /shared import tokens` beside
  `from ./shared import tokens`. It used to be reported only when the two
  cards differed. The first binding stands.
- **Resolution follows the HyperMarkDown 0.1 algorithm**, checked by the
  corpus's `resolve-*` cases, which are written from the specification rather
  than generated. `.` and `..` belong to relative references alone, and are
  normalised there: in an absolute or unqualified reference, such as
  `[[/a/../b]]` or `[[a/../b]]`, either one is HMD010 and the reference is not
  a link. A relative reference whose last component is `.` or `..` names that
  directory, and reaches only its folder note. A path that leaves the namespace is HMD003 in every phase: one
  that climbs above the root, enters a nested vault, or meets a symbolic link
  out of the root; a path into a nested vault used to be HMD001. `[[./]]` and
  `[[../]]` bind only the directory's folder note, the root's included. A
  reference that writes an extension reaches a shadowed card in the
  recursive search too, and a named import whose card has another extension
  does not apply to it. In the recursive search a folder note matched by its
  directory's name gives way to a card beside the directory. Every imported
  search path is probed, and HMD016 names each other card once; one card
  reached through two imports is not reported.
- **A symbolic link out of the namespace root is not a card.** Nothing
  through one is loaded, where a linked file used to be read as a card
  wherever it pointed.
- **An unclosed `[[` is text, not HMD010.** A `[[` with no `]]` after it on
  its line, or with a `[` or `]` first, begins no link and is ordinary
  Markdown, so a matrix in maths such as `$[[1,2],[3,4]]$` no longer reports an
  error. A link that is closed but malformed is still HMD010.
- **`:` is reserved in a link target**, for namespace-qualified references
  such as `[[namespace:article]]`. A target containing one is HMD010.
- **HMD012 is a warning.** A card beside a module's folder note of the same name
  shadows the note, which stays reachable by its `index` path; like HMD018,
  that is a shadow decided by a fixed order, not a content bug.
- **A heading fragment matches by key, not by slug** — the HyperMarkDown 0.1
  rule. The key is the text in NFC, case-folded, with every character that is
  not a letter, mark, or number turned into a space and the spaces collapsed.
  `[[card#ошибка 404]]` reaches `# Ошибка 404!`, `[[card#STRASSE]]` reaches
  `Straße`, and `[[card#Cafe]]` no longer reaches `Café`: accents are
  significant, and letters of every script are kept, where the old slug
  dropped them. A fragment matches the first heading with its key; the `_1`
  suffix that reached a repeat is gone, so `[[card#setup_1]]` is now HMD004 and
  a repeat is reached by a block anchor on its line.
- **HMD011 reports headings with the same key**, at each repeat, naming the
  line of the heading a fragment reaches instead. It used to report a slug
  collision and suggest the `_1` address.
- A heading's text is what a reader sees: `## The *fast* path` is
  `The fast path` in the graph and in the derived nav, without its markup. The
  graph's `slug` field is replaced by `key`.
- **HMD004 names the fragment as written**, `has no heading '#Cafe Menu'`,
  rather than its slug.
- The MkDocs plugin and `hmd render` rewrite each heading link to the id
  Python-Markdown's `toc` gives the heading the link matched — numbered `_1`
  when an embedded heading of the same slug comes first on the page, `_1` for
  a heading `toc` cannot slug at all, and the id set by `attr_list`'s `{#id}`.
  A link whose fragment matched nothing links to the page.
- **Spans count UTF-8 bytes; columns count code points.** A span's offsets are
  byte offsets from byte 0 of the card, and a line ends at `\n`, `\r\n`, or a
  lone `\r`. Cards are read as bytes, so a `\r\n` file keeps its offsets, and a
  block anchor on a `\r\n` line is found. A form feed or U+2028 no longer
  starts a line.
- **A leading byte-order mark is ignored**, so frontmatter after one is
  frontmatter.
- **Names compare in NFC.** A reference and a name on disk match whether
  either is stored composed or decomposed, for cards and for import origins.
- **Only `.hmd/` marks a project root.** The `.git` fallback is gone: a tree
  with no `.hmd/` above it is refused with a pointer to `hmd init` and
  `--root`, where it used to load the repository root as a project.

### Fixed
- **A key inside a one-line flow mapping is located.** A problem in
  `nav: {order: x}` is reported at `order`, as the frontmatter position rules
  say, no longer at `nav`.
- **The embed depth limit counts from zero, and HMD008 is reported at the
  embed.** The starting card is depth zero and the limit is 16, so a chain of
  exactly sixteen nested embeds is fine; it used to be reported. HMD008 is now
  reported once, at the embed that would exceed the limit, where it used to
  sit at line 1, column 1 of the card past it, once per chain.
- **An embed of a section no longer reports a false cycle.** The HMD007 check
  followed every embed in the embedded card, where an embed of a heading or a
  block expands that region only. One section of a card embedding another
  section of the same card is not a cycle, and is no longer reported as one.

## [0.4.0] — 2026-11-15

### Added
- **Markdown files are cards** ([HMD-0029](https://github.com/ewiger/hypermarkdown/blob/main/doc/proposals/HMD-0029/index.hmd)).
  A `.md` or `.markdown` file below the namespace root loads as a Markdown card:
  `[[guide]]` resolves to `guide.md`, `[[guide#Install]]` checks its headings,
  and `![[guide]]` transcludes its body. Its body is not scanned and not
  linted, and its frontmatter is exposed but not interpreted. Binding tries
  `.hmd`, `.md`, `.markdown`, then the folder note in the same order, and
  `[[owl.md]]` binds only `owl.md`. `hmd lint` accepts `.md` and `.markdown`
  paths.
- **HMD018**, a warning: a card shadows a card of the same name with a later
  extension, as `owl.hmd` beside `owl.md`.
- The MkDocs plugin links a card to the page MkDocs builds from a Markdown
  card, and never registers one itself; a Markdown card outside `docs_dir` is
  a red link.

### Changed
- A `.md` file inside the namespace is no longer invisible: a reference that
  was HMD001 can resolve, and a bare name it shares with a card found by the
  sweep is HMD002.

### Fixed
- **Block anchors are no longer rendered.** `hmd render` and the site printed
  the trailing `^id` of every anchored block, including the tutorial paragraph
  that says its anchor cannot be seen. Expansion now drops each anchor and its
  leading whitespace, in a card's own text and in embedded text alike; an
  anchor shown inside a fenced block stays.
- **An import alias is compared after NFC**, like every other name, so a
  decomposed alias is reachable by a composed reference.
- **A code span does not cross a blank line in a `\r\n` or `\r` card.** The
  test looked for two `\n` in a row and missed a blank line written with `\r`.
- **A heading right below the frontmatter fence is a heading.** The fence was
  blanked together with its line breaks, so the first body line read as
  indented: `# Title` directly under `---` produced no heading, and a fragment
  naming it was HMD004.

## [0.3.1] — 2026-11-13

### Fixed
- **A nested vault is no longer swept into the vault around it.** A directory
  below the namespace root that carries its own `.hmd/` is another vault, and
  the outer `Workspace` now loads none of its cards. Before, a bare name unique
  in the outer vault became HMD002 as soon as the inner vault had a card of the
  same name, an inner card's absolute link was reported as HMD001 when linted
  from the outer root, and a MkDocs site rooted at the outer vault published
  the inner vault's public cards as its own pages. An import naming a
  directory inside a nested vault is HMD015, the same as a missing directory.
  Linting the nested vault with `--root` set to it, or from a card inside it,
  is unchanged.
- **A folder note's ordinary Markdown links reach their targets on a built
  site.** The MkDocs plugin registers `a/b/index.hmd` as the page `a/b.md`, one
  directory above the file, and rewrote its wikilinks for that place but left
  its relative Markdown links as written, so MkDocs resolved them from `a/`.
  A link to a sibling card, such as `` [`Bool`](bool.hmd) ``, reached the site
  as a link to a source file that is not served, and a link to a plain page or
  an image pointed one directory too high. Every relative link in a folder
  note is now resolved from the file's own directory and rewritten for the
  registered page: inline links, images, and reference definitions. A card
  that is not a folder note is unchanged. A site that worked around this by
  writing a folder note's links against the parent directory has to write
  them against the file's own directory again.

### Changed
- **A Markdown link to a card is repointed in more spellings.** A link to a
  `.hmd` file with a title, `[card](one.hmd "Title")`, and one given as a
  reference definition, `[card]: one.hmd`, now reach the card's page. Before,
  only the bare inline form did.

## [0.3.0] — 2026-09-14

### Added
- **`hmd init`** — create `.hmd/config.toml` at a project root, with every
  setting written at its default and commented. A blank file, or one with the
  defaults commented out, teaches nothing that no file at all does not; the
  written file is where an author finds out which keys exist. `--wiki` names
  the namespace root, and the command creates that directory too, because
  `load()` rejects a `wiki` setting pointing at nothing — writing the config
  and stopping there would leave a project whose next command fails about a
  directory nobody asked for. A missing project directory is created; an
  existing config is never replaced without `--force`. Initialising inside an
  existing project succeeds and says so on stderr, since the nearer marker wins
  and that silently changes where cards resolve.
- **`[namespace]` in the written config** — `name` and `provider`. A project's
  own namespace is otherwise unnamed, and naming it is what lets another
  project bind to it and address a card as `name:card`. `--name` defaults to
  the project directory's own name and is *repaired* into that address form
  when it has to be (`My Notes` → `My-Notes`); a `--name` passed explicitly is
  validated and refused instead, because a name somebody typed is a request
  and answering a different one is worse than an error. `provider` is `folder`
  — a local tree — and no other value is accepted yet.

  **Nothing reads either key.** The specification pins the MVP to exactly two
  settings, `wiki` and `[discovery]`, and requires the rest of the file to be
  ignored; `init` writing a section is not the resolver reading one. The
  section exists so binding has somewhere to land when it is implemented.

## [0.2.0] — 2026-08-10

**The distribution is renamed.** `pip install hypermarkdown` replaces
`pip install hyper-markdown`, and the import package is `hypermarkdown` rather
than `hyper_markdown`. PyPI has no rename, so this is a new project: `0.1.1`
stays installable under the old name, receives no further release, and is
retired deliberately later.

A minor bump rather than a patch, for two reasons that are about `.hmd` sources
and about the library rather than about the name: `nav` becomes a mapping, and
the import package moves. Under this project's `0.x` rule a minor release is
where the format is allowed to move, so that is where these belong.

### Added
- **`nav.visibility` gates publication, and the default is private.** A card
  reaches a built site only with `nav: {visibility: public}`; absent that there
  is no page and no URL. Visibility inherits the way `use` does — the card, then
  the nearest ancestor `index.hmd`, then the default — so a folder note
  publishes its whole subtree and a card inside opts out with its own `private`.
  Both errors are possible, but they are not symmetric: a page that should have
  shipped and did not is visible to its author on the next build, while one that
  shipped and should not have is a leak nobody looks for.
- **`HMD017`**, a warning when a published card links to or embeds one that is
  not published. Expansion copies the target's bytes into the host page, so
  `expand` takes a `can_embed` predicate rather than learning what visibility
  is — publication is the caller's policy, and `hmd render` on a card you named
  yourself is not a site build. A blocked embed degrades to the same red link a
  blocked link gets.

### Changed
- **The MkDocs plugin key is `hypermarkdown`.** The old `hyper-markdown` key is
  retained as an alias resolving to the same class, so an existing `mkdocs.yml`
  keeps building untouched — that key is the one renamed identifier that appears
  inside files this project does not own, and dropping it would be a hard build
  failure whose cause the site's author never saw. `hypermarkdown` is the
  supported spelling; the alias is a compatibility measure with an end date yet
  to be set.
- **`import hyper_markdown` becomes `import hypermarkdown`.** No alias is
  provided here. The library API was never the documented interface — the `hmd`
  command and the plugin key were — and the package is `0.x`.
- The project's name is written **HyperMarkDown** in prose and `hypermarkdown`
  in identifiers, its site is `hypermarkdown.org`, and its repository is
  `github.com/ewiger/hypermarkdown`.

- **`nav` is a mapping, not an integer.** `nav: 10` becomes
  `nav: {order: 10}`; the known keys are `order` and `visibility`. Ordering was
  simply the dimension that existed first, and a scalar would have needed a
  second spelling the moment `visibility` was wanted. The old form is reported
  as `HMD013` rather than quietly accepted — a card carrying it is asking to be
  ordered, and the silent outcome, falling into the unkeyed bucket and sorting
  last, is exactly the failure its author would not look for.
- **The distribution has its own README, changelog, and license.** All three
  were symlinks into the repository root, which made the PyPI long description
  the monorepo's front page — an install page that opened by explaining the
  format and closed by naming three tools, two of which you cannot `pip
  install`. Each tool under `tools/` now carries its own set of these files, and
  this one is about the `hmd` command: install, the commands, the linter's
  severities, the MkDocs plugin, and the library. Nothing installed by name
  changed.
- **Every link in the long description is absolute.** A relative link in a PyPI
  description resolves against `pypi.org`, not against the repository, so the
  old symlinked README's links to `examples/small/` and `DEVELOP.md` were dead
  on the page most users read first.
- **`hmd lint` is described as `HMD001`–`HMD017`.** Seventeen rules are
  implemented; the README and the changelog had both been saying sixteen since
  `nav` visibility and HMD017 landed.

## [0.1.1] — 2026-08-08

A dependency-correctness release. No behaviour of the format, the CLI, or the
plugin changed.

### Fixed

- **`hmd render --to html` was unprotected against the Pygments 2.20 defect.**
  `pymdownx.superfences` is loaded by the HTML renderer, so it is a *base*
  dependency — but 0.1.0 carried its `pygments<2.20` guard in the `mkdocs`
  extra. A plain `pip install hyper-markdown` could therefore resolve a
  combination in which every fenced code block rendered as running text, with
  nothing raised and no site involved.
- **The README told a `pip install` user to lint `examples/small`**, which
  travels in the repository and the source archive but not in the wheel. The
  quickstart now lints your own tree, and points at a clone for the fixture.
- **The card that teaches the format taught resolution wrongly.**
  `doc/wiki/hyper-markdown.hmd` described a bare name as matching "by filename
  alone", predating the spine walk. It now states the real order — beside the
  card, then each folder above without recursion, nearest winning, a whole-tree
  sweep only if that fails, and two matches in the sweep an error rather than a
  tie-break.

### Changed

- **`pygments<2.20` is gone; `pymdown-extensions>=10.21.2` replaces it.** The
  defect was never Pygments' own: 10.21.2, published the same day as Pygments
  2.20.0, restores fence matching. Bisected against 2.20.0 — 10.20.1 and 10.21
  broken, 10.21.2, 10.21.3, and 11.0.1 correct. The constraint now sits in the
  base dependencies, with the code that needs it.
- **Every dependency range is capped at the next major**, the bound a dependency
  is allowed to break its own contract at: `typer>=0.12,<1`, `pyyaml>=6,<7`,
  `markdown>=3.6,<4`, `pymdown-extensions>=10.21.2,<12`, `pytest>=8,<10`. The
  existing `mkdocs>=1.6,<2` and `mkdocs-material>=9,<10` are unchanged.
- **`uv.lock` is committed**, and CI and the Pages deploy install with
  `uv sync --locked` rather than resolving fresh on every run. The published
  site is now built from the same versions the tests ran against, and a
  dependency upgrade arrives as a reviewable diff. The wheel smoke test stays
  deliberately unlocked, since its job is to exercise what `pip install` gives a
  stranger.

Contributor setup is now `uv sync --locked --all-extras`; see
[DEVELOP.md](../../DEVELOP.md).

## [0.1.0] — 2026-08-08

First public release. Everything below is new; there is nothing to compare it
against.

### The format

- **Six owned constructs** on top of GitHub-flavored markdown: wikilinks,
  aliased links, heading links, block anchors, block references, and the three
  embed forms. Everything else is ordinary GFM.
- **Deterministic resolution.** A bare name is resolved against explicit imports
  first, then the *spine* — this folder, then each folder above it, probed
  without recursion — then imported search paths, then a whole-tree sweep. A
  spine lookup never reaches sideways; the final sweep may find a unique card
  elsewhere in the namespace.
- **Autodiscovery does not tie-break.** Multiple matches in the final sweep are
  an error. Ordered wildcard imports use declaration precedence and report
  shadowing as HMD016.
- **Frontmatter** carries `tags`, `use`, `import`, and `nav`. Both import forms
  are supported: named with an alias, and star, which contributes a search path.
- **Folder notes.** `[[a/b]]` and `[[a/b/index]]` address the folder note at
  `a/b/index.hmd`. A sibling `a/b.hmd` would collide with that address (HMD012).

### The `hmd` command

- `hmd lint` — parse, resolve, and report. Sixteen rules with stable IDs, text
  or JSON output, `--strict` to count warnings as errors. Exit codes are pinned
  for CI: `0` clean, `1` diagnostics, `2` usage error.
- `hmd render PATH --to markdown|html` — expand embeds and rewrite resolved
  links. Embed depth is capped at 16 (`HMD008`) and cycles are reported
  (`HMD007`).
- `hmd graph` — the resolved link graph as JSON.
- `hmd info` — the resolved root and the discovery policy in force.
- `hmd --version`.
- Every command takes `--root` to override the namespace root, which otherwise
  comes from the `wiki` setting in `.hmd/config.toml` and defaults to
  `doc/wiki`. A `.hmd/` directory doubles as a project-root marker, so any
  subtree can be self-contained.

### Publishing

- A **MkDocs plugin**, registered through the `mkdocs.plugins` entry point and
  installed with the `mkdocs` extra. It registers `.hmd` files as pages, derives
  the nav from the namespace tree, expands embeds, and rewrites every wikilink
  to a source-relative link that MkDocs resolves and validates itself.
- A card at `a/b.hmd` serves at `a/b/`; cards sort by path, or by a `nav:`
  integer in their frontmatter.
- **A book with a wiki in it.** Point `docs_dir` at a documentation tree and the
  plugin's `root` at the subtree that is a namespace. An authored `nav` is used
  verbatim except where it names `hmd://wiki`, which is replaced by the derived
  wiki section.
- An unresolved link renders as a **red link** rather than failing the build, so
  a wiki stays publishable while it is still being written.
- `mkdocs serve` picks up `.hmd` edits — the plugin watches the namespace root,
  which MkDocs would otherwise ignore.
- Math, callouts, footnotes, and **D2 diagrams**. Diagrams render through the
  `d2` binary, which is not a Python dependency: without it a diagram degrades
  to its labelled source instead of failing the build. Rendered SVG reaches the
  page as a `data:` URI.

### Distribution

- Published to PyPI as `hyper-markdown`; `pip install "hyper-markdown[mkdocs]"`
  adds the site extra. Python 3.11 through 3.14.
- Two dependency ceilings, both deliberate and both carrying their reasons
  inline in `pyproject.toml`: `mkdocs>=1.6,<2`, because "MkDocs 2.0" is a
  ground-up rewrite with no plugin system — under it every card would vanish
  from the build rather than merely render worse — and `pygments<2.20`, which
  silently stops `pymdownx.superfences` from matching fences at all, turning
  every code block on every page into inline text while the build stays green.

### Known limitations

Deliberate, and tracked per proposal under `doc/proposals/HMD-NNNN/STATUS.md`:

- `hmd render --to markdown` is **one-way**. Erasure drops the embed boundary
  and the provenance of every link; it is a build product, not an interchange
  format.
- Indented code blocks are not masked, so a `[[link]]` inside one is seen as a
  link. `admonition` and `footnotes` both overload the four-space indent.
- The scanner is a hand-written masker rather than a CommonMark block parser, so
  divergence from CommonMark is possible and currently undetectable. A
  conformance corpus is the planned way to expose it.
- Links out of the namespace root are ordinary markdown links and are not
  checked by `hmd lint`. MkDocs reports them at `info`.
- There is no lint suppression syntax. A finding must be fixed or tolerated at
  the call site.

Both specifications — the format and the site — are still `drafted`. Expect the
format to move before `1.0`.

[Unreleased]: https://github.com/ewiger/hypermarkdown/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/ewiger/hypermarkdown/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/ewiger/hypermarkdown/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/ewiger/hypermarkdown/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/ewiger/hypermarkdown/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/ewiger/hypermarkdown/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/ewiger/hypermarkdown/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/ewiger/hypermarkdown/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/ewiger/hypermarkdown/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/ewiger/hypermarkdown/releases/tag/v0.1.0
