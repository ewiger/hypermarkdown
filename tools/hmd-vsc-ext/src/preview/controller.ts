/**
 * One preview tab's behaviour (HMD-0021 §3, §5.1, §6).
 *
 * Several of these are alive at once — one per preview tab — so a controller
 * owns only what is per-preview: which card it holds, whether it is pinned,
 * and its scroll bookkeeping. Anything shared — the vaults, their indexes, and
 * the unsaved-buffer overrides — belongs to the `VaultCatalog`.
 *
 * A card is named by the vault that claims it as well as by its path, because
 * one window may hold several vaults and the same path means different cards
 * in two of them.
 */

import * as vscode from "vscode";

import { IR_VERSION, SUFFIX, cardSuffix, headingKey, type DocumentIR } from "@hypermarkdown/core";

import { sameCard, type CardRef, type DiagramDrawings, type VaultCatalog } from "../catalog.js";
import { createCard } from "../commands/createCard.js";
import { initializeVault } from "../commands/initVault.js";
import { REPARSE_DEBOUNCE_MS, debounce } from "../debounce.js";
import {
  classifyHref,
  isSafeRelativePath,
  parseWebviewMessage,
  type GraphView,
  type HostMessage,
  type PreviewMode,
  type PreviewSettings,
} from "../protocol.js";
import { recordPosted } from "../testHooks.js";
import type { Vault } from "../vault.js";
import { DEFAULT_GRAPH_VIEW, buildGraphView } from "./graphView.js";
import {
  REMOTE_IMAGES_SETTING,
  classifyImageSrc,
  collectImages,
  decideImage,
  imagePath,
  rewriteImages,
  type ImageProblem,
  type RemoteImages,
} from "./images.js";
import { ImageFileCheck, remoteImages } from "./imagePolicy.js";

/** How long to ignore the other side's scroll after applying one (§6). */
export const ECHO_LOCKOUT_MS = 250;
/** Throttle on preview -> editor scroll notifications (§6). */
export const SCROLL_THROTTLE_MS = 50;

export class PreviewController implements vscode.Disposable {
  private mode: PreviewMode = "rendered";
  /**
   * Which cut of the graph this preview is showing.
   *
   * Per preview and not persisted: it is a way of looking at the card on
   * screen, and the card changes under it as the reader moves.
   */
  private graphView: GraphView = DEFAULT_GRAPH_VIEW;
  private pinned = false;
  /** True while this preview asked the editor to stand its chrome down. */
  private fullScreen = false;
  /** Whether entering it also maximised a split, so leaving can undo just that. */
  private maximised = false;
  private current: CardRef | null = null;
  private lastAppliedScroll = 0;
  /** What each diagram cell of the card on screen last showed (HMD-0030). */
  private readonly drawings: DiagramDrawings = new Map();
  /**
   * An open `.hmd` file no vault claims, and why, so the empty state can say
   * which card and offer the fix.
   */
  private unclaimed: { uri: vscode.Uri; reason: "missing" | "refused" | "outside" } | null =
    null;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly refresh = debounce(REPARSE_DEBOUNCE_MS, () => this.send());
  private readonly cardChanged = new vscode.EventEmitter<string | null>();
  /** Which image files exist; a file created or deleted re-renders. */
  private readonly imageFiles = new ImageFileCheck(() => this.refresh());
  /** Counts sends, so a slow one never posts over a newer one. */
  private sendCount = 0;

  /** Fires when this preview moves to a different card. */
  readonly onDidChangeCard = this.cardChanged.event;

  constructor(
    private readonly catalog: VaultCatalog,
    private readonly webview: vscode.Webview,
    /** The column this preview occupies, so source never opens on top of it. */
    private readonly hostColumn: () => vscode.ViewColumn | undefined = () => undefined,
  ) {
    this.disposables.push(
      webview.onDidReceiveMessage((raw: unknown) => this.receive(raw)),
      catalog.onDidChange((card) => {
        // A new vault may claim the card this preview could not show: look
        // for it again, so a vault initialized a moment ago needs no reload.
        if (card === null && this.unclaimed !== null) void this.retryUnclaimed();
        else if (card === null && this.isStale()) void this.reopenCurrent();
        else if (card === null || sameCard(card, this.current)) this.refresh();
      }),
      vscode.window.onDidChangeActiveTextEditor(() => void this.follow()),
      vscode.window.onDidChangeTextEditorVisibleRanges((event) => this.onEditorScroll(event)),
      catalog.cells.onDidChange((uri) => {
        const card = this.current;
        if (card !== null && card.vault.uriFor(card.rel).toString() === uri.toString()) {
          this.post({ type: "running", cells: catalog.cells.runningIn(uri) });
        }
      }),
    );
    void this.follow();
  }

  dispose(): void {
    // A preview closed while it held the window would leave the editor with no
    // tabs, no side bar, and nothing on screen that explains why.
    if (this.fullScreen) void this.setFullScreen(false);
    this.refresh.cancel();
    this.imageFiles.dispose();
    for (const d of this.disposables) d.dispose();
    this.cardChanged.dispose();
  }

  /** The path of the card on screen, for the tab title. */
  get card(): string | null {
    return this.current?.rel ?? null;
  }

  get isPinned(): boolean {
    return this.pinned;
  }

  togglePin(): boolean {
    this.pinned = !this.pinned;
    this.send();
    return this.pinned;
  }

  /**
   * Hold this preview on one card for good.
   *
   * `show` alone would not survive the next active-editor change, and a tab
   * opened from a card is expected to keep showing that card.
   */
  pinTo(card: CardRef): void {
    this.pinned = true;
    this.setCard(card);
    this.send();
  }

  setMode(mode: PreviewMode): void {
    this.mode = mode;
    this.send();
  }

  /** Point the preview at one card, regardless of the active editor. */
  show(card: CardRef): void {
    this.setCard(card);
    this.send();
  }

  /**
   * Point the preview at the card a reloaded window handed back.
   *
   * The vault behind the persisted key need not be indexed yet — the catalog
   * builds vaults when a card asks for one, and a restored tab is exactly that
   * ask arriving before any editor has been clicked. The persisted state
   * survived a window reload and a possible extension update, so the path is
   * checked here the way an inbound message would be.
   */
  async restore(vaultKey: string, rel: string): Promise<void> {
    if (!isSafeRelativePath(rel) || cardSuffix(rel) === null) return;

    const indexed = this.catalog.vaultAt(vaultKey);
    if (indexed !== undefined) {
      this.show({ vault: indexed, rel });
      return;
    }

    let uri: vscode.Uri;
    try {
      uri = vscode.Uri.parse(`${vaultKey}/${rel.split("/").map(encodeURIComponent).join("/")}`, true);
    } catch {
      return;
    }
    const card = await this.catalog.openCard(uri);
    if (card !== null) this.show(card);
  }

  // -- editor -> preview -----------------------------------------------

  /**
   * Move to the active editor's card, indexing its vault the first time.
   *
   * Asynchronous because discovery walks the file system: the vault that
   * claims a card is found by walking up from the card itself, and a click
   * into an example tree is the first time this window has heard of it.
   */
  private async follow(): Promise<void> {
    if (this.pinned) return;
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) return;
    const uri = editor.document.uri;
    const card = await this.catalog.openCard(uri);
    if (card === null) {
      // Only a card can be unclaimed; any other file leaves the preview alone.
      if (!uri.path.endsWith(SUFFIX)) return;
      const reason = await this.catalog.explain(uri);
      // Say so only while that editor is still the active one: the answer
      // arrived late, and the user may have clicked on.
      if (vscode.window.activeTextEditor?.document.uri.toString() === uri.toString()) {
        this.unclaimed = { uri, reason };
        this.setCard(null);
        this.send();
      }
      return;
    }
    this.unclaimed = null;
    this.setCard(card);
    this.send();
  }

  /**
   * Try the unclaimed card again, after the catalog changed.
   *
   * Not `follow`: the button that initialized the vault is in this preview, so
   * the preview has focus and there is no active text editor to follow.
   */
  private async retryUnclaimed(): Promise<void> {
    const unclaimed = this.unclaimed;
    if (unclaimed === null || this.pinned) return;
    const card = await this.catalog.openCard(unclaimed.uri);
    if (card === null || this.unclaimed !== unclaimed) return;
    this.unclaimed = null;
    this.setCard(card);
    this.send();
  }

  /** True when the catalog was rebuilt and this preview holds a dropped vault. */
  private isStale(): boolean {
    const card = this.current;
    return card !== null && this.catalog.vaultAt(card.vault.key) !== card.vault;
  }

  /**
   * Find the card on screen again, in the rebuilt catalog.
   *
   * A `.hmd/` created or removed changes which vault claims a card, so the
   * card may now belong to another vault, or to none.
   */
  private async reopenCurrent(): Promise<void> {
    const held = this.current;
    if (held === null) return;
    const uri = held.vault.uriFor(held.rel);
    const card = await this.catalog.openCard(uri);
    if (this.current !== held) return;
    if (card === null) {
      this.unclaimed = { uri, reason: await this.catalog.explain(uri) };
      this.setCard(null);
    } else {
      this.setCard(card);
    }
    this.send();
  }

  private setCard(card: CardRef | null): void {
    if (sameCard(this.current, card)) return;
    this.current = card;
    // A drawing kept for one card's cell must not show under another card's.
    this.drawings.clear();
    this.cardChanged.fire(card?.rel ?? null);
  }

  private onEditorScroll(event: vscode.TextEditorVisibleRangesChangeEvent): void {
    if (!this.settings().scrollSync) return;
    if (Date.now() - this.lastAppliedScroll < ECHO_LOCKOUT_MS) return;
    const card = this.catalog.cardFor(event.textEditor.document.uri);
    if (!sameCard(card, this.current)) return;
    const range = event.visibleRanges[0];
    if (range === undefined) return;
    this.post({ type: "revealLine", line: range.start.line + 1 });
  }

  // -- preview -> editor -----------------------------------------------

  private receive(raw: unknown): void {
    const message = parseWebviewMessage(raw);
    if (message === null) return;

    switch (message.type) {
      case "ready":
        this.send();
        return;
      case "modeChanged":
        // Tabs are switched in the webview, so the host hears about the switch
        // rather than causing it — and the new tab has nothing to draw until
        // this sends it.
        this.mode = message.mode;
        this.send();
        return;
      case "graphView":
        this.graphView = message.view;
        this.send();
        return;
      case "fullScreen":
        void this.setFullScreen(message.on);
        return;
      case "scrolled":
        this.applyScroll(message.line);
        return;
      case "openSource":
        // Revealing a source line means going there to edit it, so focus goes
        // with you.
        void this.open(message.path, message.line, null, { follow: false });
        return;
      case "openTarget":
        // Following a link means reading, so focus stays in the preview and
        // the next link is one click away rather than two.
        void this.open(message.path, null, message.fragment, { follow: true });
        return;
      case "openHref":
        void this.openHref(message.href);
        return;
      case "createCard":
        void createCard(this.catalog, this.current, message.target);
        return;
      case "initVault":
        void initializeVault(this.catalog, this.unclaimed?.uri ?? null);
        return;
      case "remoteImagesSetting":
        // The one setting a placeholder offers, named here and not in the
        // message, so the webview cannot open any other.
        void vscode.commands.executeCommand("workbench.action.openSettings", REMOTE_IMAGES_SETTING);
        return;
      case "showDiagram":
        // Show writes nothing and runs the renderer the preview already runs,
        // on source the preview already holds, so it needs no trust check and
        // is offered inside an embed as well (HMD-0030).
        void this.catalog.showDiagram(message.language, message.source);
        return;
      case "runCell":
      case "runAllCells": {
        // Only the card on screen runs: a cell inside an embed belongs to
        // another card, and the preview offers no button for it.
        const card = this.current;
        if (card === null) return;
        const index = message.type === "runCell" ? message.index : null;
        void this.catalog.cells.run(card.vault.uriFor(card.rel), index);
        return;
      }
      default:
        return;
    }
  }

  private applyScroll(line: number): void {
    if (!this.settings().scrollSync) return;
    const editor = vscode.window.visibleTextEditors.find((e) =>
      sameCard(this.catalog.cardFor(e.document.uri), this.current),
    );
    if (editor === undefined) return;
    this.lastAppliedScroll = Date.now();
    const target = Math.min(Math.max(line - 1, 0), editor.document.lineCount - 1);
    editor.revealRange(
      new vscode.Range(target, 0, target, 0),
      vscode.TextEditorRevealType.AtTop,
    );
  }

  private async open(
    requested: string,
    line: number | null,
    fragment: string | null,
    options: { follow: boolean },
  ): Promise<void> {
    // Every path in a message is relative to the vault of the card that
    // produced it: a link never leaves its own namespace, so there is no
    // discovery to do here.
    const source = this.current;
    if (source === null) return;

    // An empty path means "the card being previewed", which is what a
    // click-to-reveal on ordinary rendered content asks for (VSX-021).
    const path = requested === "" ? source.rel : requested;

    // The renderer only sends paths the core produced, so this can only fire on
    // a defect — which is exactly when a file-read primitive would be worth
    // having (§4).
    if (!isSafeRelativePath(path) || cardSuffix(path) === null) return;
    const uri = source.vault.uriFor(path);

    // Move this preview itself rather than waiting for the active editor to
    // change, which is what lets focus stay in the webview (issue 0105).
    if (options.follow && !this.pinned) this.show({ vault: source.vault, rel: path });

    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document, {
      preserveFocus: options.follow,
      viewColumn: this.sourceColumn(),
    });

    const target = line ?? this.lineOfFragment({ vault: source.vault, rel: path }, fragment);
    if (target !== null) {
      const at = Math.min(Math.max(target - 1, 0), document.lineCount - 1);
      editor.selection = new vscode.Selection(at, 0, at, 0);
      editor.revealRange(new vscode.Range(at, 0, at, 0), vscode.TextEditorRevealType.AtTop);
    }
  }

  /**
   * Where to reveal source: anywhere but this preview's own column.
   *
   * A hard-coded column one put the source on top of the preview whenever the
   * preview happened to be there, which is the ordinary case for anyone whose
   * second group is locked to something else (issue 0105).
   */
  private sourceColumn(): vscode.ViewColumn {
    const mine = this.hostColumn();
    const active = vscode.window.activeTextEditor?.viewColumn;
    if (active !== undefined && active !== mine) return active;

    const elsewhere = vscode.window.tabGroups.all.find(
      (group) => group.viewColumn !== mine,
    );
    if (elsewhere !== undefined) return elsewhere.viewColumn;

    // Only the preview's own group exists, so there is nowhere to put the
    // source except a new group.
    return vscode.ViewColumn.Beside;
  }

  /**
   * Follow a plain Markdown link, `[bar](../foo/bar.md)`.
   *
   * A wiki link reaches the host already resolved by the core; this one
   * arrives as its author wrote it, and is resolved here the way any Markdown
   * reader resolves it: against the folder of the card it sits in, or, for a
   * path starting with `/`, against the vault root. A card it names is
   * followed as a wiki link is, and any other file opens in the editor. A link
   * may leave the vault but not the workspace, and a target that does not
   * exist is reported, not opened as an empty buffer.
   */
  private async openHref(href: string): Promise<void> {
    const source = this.current;
    if (source === null) return;
    const target = classifyHref(href);
    if (target === null) return;

    if (target.kind === "external") {
      await vscode.env.openExternal(vscode.Uri.parse(target.url, true));
      return;
    }

    const uri = target.path.startsWith("/")
      ? vscode.Uri.joinPath(source.vault.root, target.path)
      : vscode.Uri.joinPath(source.vault.uriFor(source.rel), "..", target.path);
    if (vscode.workspace.getWorkspaceFolder(uri) === undefined) return;

    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch {
      void vscode.window.showWarningMessage(
        `HyperMarkDown: the link \`${href}\` names no file (${vscode.workspace.asRelativePath(uri)}).`,
      );
      return;
    }
    if (stat.type & vscode.FileType.Directory) {
      await vscode.commands.executeCommand("revealInExplorer", uri);
      return;
    }

    const card = uri.path.endsWith(SUFFIX) ? await this.catalog.openCard(uri) : null;
    if (card === null) {
      await vscode.commands.executeCommand("vscode.open", uri, {
        preserveFocus: true,
        viewColumn: this.sourceColumn(),
      });
      return;
    }

    if (!this.pinned) this.show(card);
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document, {
      preserveFocus: true,
      viewColumn: this.sourceColumn(),
    });
    const line = this.lineOfFragment(card, target.fragment);
    if (line !== null) {
      const at = Math.min(Math.max(line - 1, 0), document.lineCount - 1);
      editor.selection = new vscode.Selection(at, 0, at, 0);
      editor.revealRange(new vscode.Range(at, 0, at, 0), vscode.TextEditorRevealType.AtTop);
    }
  }

  private lineOfFragment(card: CardRef, fragment: string | null): number | null {
    if (fragment === null) return null;
    const ir = card.vault.render(card.rel);
    if (ir === null) return null;
    // The first heading with the fragment's key, as the core's link check reads it.
    const wanted = headingKey(fragment);
    if (wanted === "") return null;
    const heading = ir.headings.find((h) => h.key === wanted);
    return heading?.line ?? null;
  }

  // -- full screen -----------------------------------------------------

  /**
   * Give the graph the window, or give the editor back.
   *
   * Hiding the preview's own chrome is not enough for a large network: the tab
   * bar, the side bar, the panel, and the status bar are still there, and what
   * a reader asked for is the picture at the size of the screen. Zen mode is
   * the editor's own name for exactly that, and it is what a reader who leaves
   * with `Escape Escape` instead of the button will already know.
   *
   * Every command here is a toggle and none of them can be read back, so this
   * tracks what it did and undoes precisely that. The cost of that bargain: a
   * reader who leaves zen mode by hand leaves the button one press out of step,
   * and the next press puts it back in.
   */
  private async setFullScreen(on: boolean): Promise<void> {
    if (on === this.fullScreen) return;
    this.fullScreen = on;

    if (on) {
      // A split neighbour would take half the screen the reader just asked for.
      this.maximised = vscode.window.tabGroups.all.length > 1;
      await vscode.commands.executeCommand("workbench.action.toggleZenMode");
      // Zen mode centres the layout by default, which is right for prose and
      // wrong for a canvas: it trades the width away again.
      if (vscode.workspace.getConfiguration("zenMode").get<boolean>("centerLayout", true)) {
        await vscode.commands.executeCommand("workbench.action.toggleCenteredLayout");
      }
      if (this.maximised) {
        await vscode.commands.executeCommand("workbench.action.toggleMaximizeEditorGroup");
      }
      return;
    }

    if (this.maximised) {
      await vscode.commands.executeCommand("workbench.action.toggleMaximizeEditorGroup");
      this.maximised = false;
    }
    // Leaving zen mode restores the layout it found, centring included, so the
    // centred-layout toggle is not undone here.
    await vscode.commands.executeCommand("workbench.action.toggleZenMode");
  }

  // -- delivery --------------------------------------------------------

  private settings(): PreviewSettings {
    const config = vscode.workspace.getConfiguration("hyperMarkdown");
    return {
      scrollSync: config.get<boolean>("preview.scrollSync", true),
      embeds: config.get<"expanded" | "collapsed">("preview.embeds", "expanded"),
    };
  }

  /**
   * Send the current card.
   *
   * A failed render leaves the previous one on screen: stale content with a
   * warning is strictly better than a blank panel, because the author can still
   * read what they wrote (§5.1).
   */
  private send(): void {
    if (this.current === null) {
      // A card with no vault is reported even in a window with no vault at
      // all, since that is exactly the window where it needs saying.
      if (this.unclaimed?.reason === "missing") {
        this.post({ type: "error", message: this.emptyState(), action: "initVault" });
      } else if (this.catalog.ready || this.unclaimed !== null) {
        this.post({ type: "error", message: this.emptyState() });
      }
      return;
    }
    if (!this.catalog.ready) return;

    if (this.mode === "graph") {
      this.post({
        type: "graph",
        irVersion: IR_VERSION,
        graph: buildGraphView(this.current.vault.graph(), this.current.rel, this.graphView),
      });
      return;
    }

    let document;
    try {
      document = this.current.vault.render(this.current.rel);
    } catch (exc) {
      this.post({
        type: "error",
        message: `Render failed: ${exc instanceof Error ? exc.message : String(exc)}`,
      });
      return;
    }

    if (document === null) {
      this.post({ type: "error", message: `${this.current.rel} is not in the index.` });
      return;
    }

    const mode = this.mode;
    const settings = this.settings();
    const pinned = this.pinned;
    const card = this.current;
    const sent = ++this.sendCount;

    // Drawing diagrams and checking image files are the asynchronous steps;
    // the guard below drops the result if the preview moved on, or a newer
    // send started, while they were in flight. Diagrams are drawn on every
    // edit, so two sends of one card are often in flight together.
    void this.catalog
      .attachDiagrams(document, this.drawings)
      .then(async (withDiagrams) => {
        await this.imageFiles.check(this.imageFilesOf(card.vault, withDiagrams));
        return withDiagrams;
      })
      .then((withDiagrams) => {
        if (!sameCard(this.current, card) || sent !== this.sendCount) return;
        const remote = remoteImages();
        this.post({
          type: "render",
          irVersion: IR_VERSION,
          vault: card.vault.key,
          document: rewriteImages(withDiagrams, (rel, src) =>
            this.imageSource(card.vault, rel, src, remote),
          ),
          mode,
          settings,
          pinned,
        });
      });
  }

  /** The workspace files a document's images name, for one batched check. */
  private imageFilesOf(vault: Vault, document: DocumentIR): vscode.Uri[] {
    const uris: vscode.Uri[] = [];
    for (const { card, src } of collectImages(document)) {
      const file = this.imageFile(vault, card, src);
      if (file instanceof vscode.Uri) uris.push(file);
    }
    return uris;
  }

  /**
   * The workspace file an image names, or the problem that stops it short of
   * one. Null for an image that is not a file: a web or a `data:` image.
   */
  private imageFile(vault: Vault, card: string, src: string): vscode.Uri | ImageProblem | null {
    const target = classifyImageSrc(src);
    if (target.kind !== "file") return null;
    const path = imagePath(card, target.path);
    if (path === null) return { reason: "unreadable" };
    const uri = vscode.Uri.joinPath(vault.root, path);
    if (vscode.workspace.getWorkspaceFolder(uri) === undefined) return { reason: "outside" };
    return uri;
  }

  /**
   * The `src` the webview gets for one image, or why it gets none (issue 0113).
   *
   * A file is resolved as `openHref` resolves a link, from the folder of the
   * card it is written in, and may leave the vault but not the workspace:
   * the workspace folders are what the webview may read (see `panel.ts`). A
   * file the check found missing, unreadable, or a folder is explained and
   * not posted. A file not checked yet is posted, and if it fails to load,
   * the webview explains it.
   */
  private imageSource(
    vault: Vault,
    card: string,
    src: string,
    remote: RemoteImages = remoteImages(),
  ): string | ImageProblem {
    const decided = decideImage(src, remote);
    if (decided !== null) return decided;
    const file = this.imageFile(vault, card, src);
    if (file === null) return { reason: "unreadable" };
    if (!(file instanceof vscode.Uri)) return file;
    switch (this.imageFiles.state(file)) {
      case "missing":
        return { reason: "missing", path: workspacePath(file) };
      case "inaccessible":
        return { reason: "inaccessible", path: workspacePath(file) };
      case "folder":
        return { reason: "folder", path: workspacePath(file) };
      default:
        return this.webview.asWebviewUri(file).toString();
    }
  }

  /**
   * What to say when there is nothing to draw.
   *
   * "Open a .hmd card to preview it" was told to people looking straight at an
   * open card: what it meant was that no vault claimed the file, which is a
   * different fact and the one they can act on (issue 0108).
   */
  private emptyState(): string {
    if (this.unclaimed === null) return "Open a .hmd card to preview it.";
    const { uri, reason } = this.unclaimed;
    const name = uri.path.slice(uri.path.lastIndexOf("/") + 1);
    switch (reason) {
      case "refused":
        return `The vault that holds ${name} is not opened, because its .hmd/config.toml was refused.`;
      case "outside":
        return `${name} is outside every workspace folder, so no vault can claim it.`;
      default:
        return `Vault not found for ${name}: no .hmd/ directory above it. A vault is the directory that holds .hmd/, and a card is read only inside one.`;
    }
  }

  private post(message: HostMessage): void {
    recordPosted(message);
    void this.webview.postMessage(message);
  }
}

/**
 * A file's path inside its workspace folder, for a message.
 *
 * The folder's name leads when the window has more than one, so that the
 * `img/chart.png` of one folder reads differently from another's.
 */
function workspacePath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (folder === undefined) return uri.path;
  const inside = uri.path.slice(folder.uri.path.replace(/\/$/, "").length + 1);
  return (vscode.workspace.workspaceFolders?.length ?? 0) > 1 ? `${folder.name}/${inside}` : inside;
}

export { SCROLL_THROTTLE_MS as PREVIEW_SCROLL_THROTTLE_MS };
