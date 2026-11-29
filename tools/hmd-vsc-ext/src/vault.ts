/**
 * One vault: a namespace root, its index, and its watcher (HMD-0021 §8).
 *
 * A vault is a directory tree that carries its own `.hmd/`, so a workspace
 * folder may hold several and they nest. Everything that is per-vault lives
 * here — the core `Workspace`, the host reading under its root, the unsaved
 * buffers, and the file watcher. What is per-window lives in the
 * `VaultCatalog`, which owns the vaults and decides which one claims a card.
 */

import * as vscode from "vscode";

import {
  Renderer,
  Workspace,
  cardSuffix,
  buildGraph,
  check,
  decodeCard,
  parse,
  type Diagnostic,
  type DocumentIR,
  type Graph,
  type ProjectConfig,
  type Resolution,
} from "@hypermarkdown/core";

import { VsCodeHost } from "./workspaceHost.js";

export class Vault implements vscode.Disposable {
  private readonly overrides = new Map<string, string>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly host: VsCodeHost;
  private workspace: Workspace | null = null;

  private constructor(
    /**
     * The directory carrying `.hmd/`, or the workspace folder when no marker
     * was found. Reported in diagnostics and used to name the vault.
     */
    readonly projectRoot: vscode.Uri,
    /** The namespace root: `location_path` resolved against the project root. */
    readonly root: vscode.Uri,
    readonly config: ProjectConfig,
    /** Fires with the card that changed, or null when the whole index moved. */
    private readonly changed: (rel: string | null) => void,
  ) {
    this.host = new VsCodeHost(root, () => this.overrides);
  }

  static async load(
    projectRoot: vscode.Uri,
    root: vscode.Uri,
    config: ProjectConfig,
    changed: (rel: string | null) => void,
  ): Promise<Vault> {
    const vault = new Vault(projectRoot, root, config, changed);
    vault.workspace = await Workspace.load(vault.host, config);
    vault.syncOpenDocuments();
    vault.watch();
    return vault;
  }

  /** Identity for the catalog's map, and what a preview persists. */
  get key(): string {
    return this.root.toString();
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  // -- addressing ------------------------------------------------------

  /**
   * Root-relative POSIX path for a document, or null if it is outside.
   *
   * A card inside a vault nested below this one is outside: it belongs to the
   * nested vault. Answering null here keeps it out of every incremental path
   * (the watcher, open buffers, edits) and lets the catalog discover the
   * nested vault instead of claiming the card for this one.
   */
  relFor(uri: vscode.Uri): string | null {
    const base = this.root.toString();
    const target = uri.toString();
    if (target === base) return "";
    if (!target.startsWith(`${base}/`)) return null;
    const rel = decodeURIComponent(target.slice(base.length + 1));
    if (cardSuffix(rel) === null) return null;
    return this.workspace?.inNestedVault(rel) ? null : rel;
  }

  uriFor(rel: string): vscode.Uri {
    return this.host.uriFor(rel);
  }

  /** True when the URI lies under this vault's namespace root, card or not. */
  contains(uri: vscode.Uri): boolean {
    const base = this.root.toString();
    const target = uri.toString();
    return target === base || target.startsWith(`${base}/`);
  }

  // -- reads -----------------------------------------------------------

  pages(): string[] {
    return this.workspace?.pages() ?? [];
  }

  /** A card's text as the index holds it, or null when it is not a card. */
  text(rel: string): string | null {
    return this.workspace?.documents.get(rel)?.text ?? null;
  }

  /** What `pageRef`, written in the card at `source`, resolves to; null before the index loads. */
  resolve(source: string, pageRef: string): Resolution | null {
    return this.workspace?.resolve(source, pageRef) ?? null;
  }

  diagnostics(): Diagnostic[] {
    return this.workspace === null ? [] : check(this.workspace);
  }

  render(rel: string): DocumentIR | null {
    if (this.workspace === null) return null;
    return new Renderer(this.workspace).render(rel);
  }

  /**
   * The whole vault as nodes and edges, for the graph tab.
   *
   * The same data `hmd graph --format json` emits, off the index the vault
   * maintains anyway — so the graph is a query against what is already there,
   * not a second traversal of the tree.
   */
  graph(): Graph {
    return this.workspace === null ? { nodes: [], edges: [] } : buildGraph(this.workspace);
  }

  // -- writes ----------------------------------------------------------

  /** Re-parse one card from an in-memory buffer (VSX-013). */
  update(rel: string, text: string): void {
    if (this.workspace === null) return;
    this.overrides.set(rel, text);
    this.workspace.addDocument(rel, parse(rel, text));
    this.changed(rel);
  }

  private syncOpenDocuments(): void {
    for (const document of vscode.workspace.textDocuments) {
      const rel = this.relFor(document.uri);
      if (rel === null) continue;
      this.overrides.set(rel, document.getText());
      this.workspace?.addDocument(rel, parse(rel, document.getText()));
    }
  }

  private watch(): void {
    const watcher = vscode.workspace.createFileSystemWatcher(
      // Every card extension (HMD-0029): a Markdown card is a link target.
      new vscode.RelativePattern(this.root, "**/*.{hmd,md,markdown}"),
    );
    this.disposables.push(watcher);

    const reload = async (uri: vscode.Uri): Promise<void> => {
      const rel = this.relFor(uri);
      if (rel === null || this.workspace === null) return;
      try {
        // Bytes, so a file that is not UTF-8 is reported (HMD019) rather than
        // indexed with its undecodable bytes replaced.
        const read = decodeCard(await this.host.readBytes(rel));
        if (read.ok) this.workspace.addDocument(rel, parse(rel, read.text));
        else this.workspace.addUndecodable(rel, read.message);
      } catch {
        return;
      }
      this.changed(rel);
    };

    this.disposables.push(
      watcher.onDidCreate((uri) => void reload(uri)),
      watcher.onDidChange((uri) => {
        // An open document is authoritative; its own change event already
        // refreshed the index from the buffer, which may be ahead of disk.
        const rel = this.relFor(uri);
        if (rel !== null && this.overrides.has(rel)) return;
        void reload(uri);
      }),
      watcher.onDidDelete((uri) => {
        const rel = this.relFor(uri);
        if (rel === null) return;
        this.overrides.delete(rel);
        this.workspace?.removeDocument(rel);
        this.changed(null);
      }),
      // Render from the unsaved buffer: saving is never a precondition
      // (VSX-013). This belongs to the vault rather than to a preview because
      // every open preview would otherwise write the same buffer into the
      // index on every keystroke, and each write fans a change event back to
      // all of them.
      vscode.workspace.onDidChangeTextDocument((event) => {
        const rel = this.relFor(event.document.uri);
        if (rel !== null) this.update(rel, event.document.getText());
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        const rel = this.relFor(document.uri);
        if (rel !== null) this.overrides.delete(rel);
      }),
    );
  }
}
