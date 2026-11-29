/**
 * The editor's half of the image rules: the remote-images setting, and which
 * image files exist.
 *
 * `images.ts` holds the rules themselves and never touches the editor; this
 * file answers the two questions those rules need the editor for.
 */

import * as vscode from "vscode";

import type { RemoteImages } from "./images.js";

/**
 * Whether the preview may load `https:` images now.
 *
 * The setting has application scope, so only the user's own settings can
 * turn it on, and this reads the user value alone: a value a workspace or a
 * folder writes is ignored even if the editor were to report it. The manifest
 * also lists it under `restrictedConfigurations`. A user who turned it on
 * still gets no web images in an untrusted workspace, because trust is
 * checked here as well.
 */
export function remoteImages(): RemoteImages {
  const on =
    vscode.workspace.getConfiguration("hyperMarkdown").inspect<boolean>("preview.remoteImages")
      ?.globalValue === true;
  if (!on) return "off";
  return vscode.workspace.isTrusted ? "on" : "untrusted";
}

/** What one stat said about one image file. */
export type FileState = "file" | "folder" | "missing" | "inaccessible";

/** How long an answer is trusted before the file is checked again. */
export const FILE_CHECK_TTL_MS = 10_000;

/**
 * Which image files exist, checked once and remembered.
 *
 * The preview re-renders on every pause in typing, and a stat for every image
 * on every render would put file-system latency in front of every keystroke.
 * So an answer is kept until a watcher reports the file created or deleted,
 * or until it is `FILE_CHECK_TTL_MS` old, which covers the file systems a
 * watcher does not see. All files one render needs are checked together.
 */
export class ImageFileCheck implements vscode.Disposable {
  private readonly known = new Map<string, { state: FileState; at: number }>();
  private readonly watcher: vscode.FileSystemWatcher | undefined;

  constructor(
    /** Called when a file this check has answered for is created or deleted. */
    onChange: () => void,
    private readonly now: () => number = Date.now,
  ) {
    this.watcher = vscode.workspace.createFileSystemWatcher("**/*", false, true, false);
    const forget = (uri: vscode.Uri): void => {
      if (this.known.delete(uri.toString())) onChange();
    };
    this.watcher.onDidCreate(forget);
    this.watcher.onDidDelete(forget);
  }

  dispose(): void {
    this.watcher?.dispose();
    this.known.clear();
  }

  /** The remembered answer for one file, or undefined when it is not known. */
  state(uri: vscode.Uri): FileState | undefined {
    const entry = this.known.get(uri.toString());
    if (entry === undefined || this.now() - entry.at > FILE_CHECK_TTL_MS) return undefined;
    return entry.state;
  }

  /** Check every file whose answer is not known, all at once. */
  async check(uris: readonly vscode.Uri[]): Promise<void> {
    const fs = vscode.workspace.fs as vscode.FileSystem | undefined;
    if (fs === undefined) return;
    const pending = new Map<string, vscode.Uri>();
    for (const uri of uris) {
      if (this.state(uri) === undefined) pending.set(uri.toString(), uri);
    }
    await Promise.all(
      [...pending].map(async ([key, uri]) => {
        let state: FileState;
        try {
          const stat = await fs.stat(uri);
          state = stat.type & vscode.FileType.Directory ? "folder" : "file";
        } catch (error) {
          state = isNotFound(error) ? "missing" : "inaccessible";
        }
        this.known.set(key, { state, at: this.now() });
      }),
    );
  }
}

/** True for the error a stat throws when nothing is at the path. */
function isNotFound(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  // VS Code's own file systems say `FileNotFound`; a provider over Node's
  // `fs` may pass Node's code through.
  return code === "FileNotFound" || code === "ENOENT";
}
