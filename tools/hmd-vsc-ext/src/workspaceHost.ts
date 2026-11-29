/**
 * `WorkspaceHost` over `vscode.workspace.fs`, plus vault discovery
 * (HMD-0021 §8).
 *
 * Discovery is the host's job by design: the core has no filesystem above the
 * namespace root, and this is the only party that does. What it discovers is a
 * *vault* — a directory carrying `.hmd/`, plus the namespace root its `location_path`
 * setting names — found by walking up from the card the way git finds its
 * repository and the way the canonical implementation's `find_project_root`
 * already finds a project root.
 */

import { realpath } from "node:fs/promises";
import { sep } from "node:path";

import * as vscode from "vscode";

import {
  CONFIG_NAME,
  checkLocationPath,
  DEFAULT_PROJECT_CONFIG,
  MARKER_DIR,
  parseConfigToml,
  type DirEntry,
  type ProjectConfig,
  type WorkspaceHost,
} from "@hypermarkdown/core";

const decoder = new TextDecoder("utf-8");

export class VsCodeHost implements WorkspaceHost {
  constructor(
    readonly root: vscode.Uri,
    /** Unsaved buffers, so the preview follows the editor rather than the disk. */
    private readonly overrides: () => ReadonlyMap<string, string>,
  ) {}

  uriFor(rel: string): vscode.Uri {
    return rel === "" ? this.root : vscode.Uri.joinPath(this.root, ...rel.split("/"));
  }

  async readFile(rel: string): Promise<string> {
    const override = this.overrides().get(rel);
    if (override !== undefined) return override;
    return decoder.decode(await vscode.workspace.fs.readFile(this.uriFor(rel)));
  }

  /**
   * The bytes, which the core decodes itself: a card that is not UTF-8 is not
   * a card (HMD019), and a decoder that replaces what it cannot read hides
   * that. An unsaved buffer is already text, and is encoded back.
   */
  async readBytes(rel: string): Promise<Uint8Array> {
    const override = this.overrides().get(rel);
    if (override !== undefined) return new TextEncoder().encode(override);
    return vscode.workspace.fs.readFile(this.uriFor(rel));
  }

  async listDirectory(rel: string): Promise<DirEntry[]> {
    const entries = await vscode.workspace.fs.readDirectory(this.uriFor(rel));
    const listed = await Promise.all(
      entries.map(async ([name, kind]): Promise<DirEntry | null> => {
        if ((kind & vscode.FileType.SymbolicLink) === 0) {
          return { name, isDirectory: kind === vscode.FileType.Directory };
        }
        return this.link(rel, name, kind);
      }),
    );
    return listed.filter((entry): entry is DirEntry => entry !== null);
  }

  /**
   * A symbolic link, as the core needs to see it. A link out of the namespace
   * root is reported and never followed: nothing through it is part of the
   * namespace, and a reference whose path meets it escapes (HMD003). Inside
   * the root, a link to a file is read like the file, and a link to a
   * directory is not walked, which also keeps a link to an ancestor from
   * looping. Only a `file:` root can be followed to its target; elsewhere a
   * link to a file is read as before.
   */
  private async link(rel: string, name: string, kind: vscode.FileType): Promise<DirEntry | null> {
    const isDirectory = (kind & vscode.FileType.Directory) !== 0;
    if (this.root.scheme !== "file") return isDirectory ? null : { name, isDirectory: false };
    const target = await realpath(this.uriFor(rel === "" ? name : `${rel}/${name}`).fsPath).catch(
      () => null,
    );
    if (target === null) return null;
    const root = await realpath(this.root.fsPath);
    if (target !== root && !target.startsWith(root + sep)) {
      return { name, isDirectory: false, leavesRoot: true };
    }
    return isDirectory ? null : { name, isDirectory: false };
  }
}

/** A vault whose `.hmd/config.toml` was refused: none of its cards is opened. */
export interface RefusedRoot {
  refused: vscode.Uri;
}

export interface DiscoveredRoot {
  /** The directory carrying `.hmd/`, or the workspace folder for an explicit root. */
  projectRoot: vscode.Uri;
  /** The namespace root: `location_path` resolved against the project root. */
  root: vscode.Uri;
  config: ProjectConfig;
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

function isUnder(root: vscode.Uri, uri: vscode.Uri): boolean {
  const base = root.toString();
  const target = uri.toString();
  return target === base || target.startsWith(`${base}/`);
}

/** Path segments from `folder` down to `uri`, or null if `uri` is outside it. */
function segmentsBetween(folder: vscode.Uri, uri: vscode.Uri): string[] | null {
  const base = folder.toString();
  const target = uri.toString();
  if (!target.startsWith(`${base}/`)) return null;
  return decodeURIComponent(target.slice(base.length + 1)).split("/");
}

/** Config files already reported as refused, so each error is shown once. */
const reported = new Set<string>();

/** A project root's `.hmd/config.toml`, read, or the reason it was refused. */
export type ConfigReading =
  | { uri: vscode.Uri; exists: boolean; config: ProjectConfig }
  | { uri: vscode.Uri; exists: true; error: string };

/**
 * Read a project root's `.hmd/config.toml`, and say why when it is refused.
 *
 * Refused means it does not parse, it sets a key the format forbids, such as
 * `wiki`, or its namespace root is inside a nested vault. A missing file is
 * not refused: the vault is read with the defaults.
 */
export async function inspectConfig(projectRoot: vscode.Uri): Promise<ConfigReading> {
  const uri = vscode.Uri.joinPath(projectRoot, MARKER_DIR, CONFIG_NAME);
  if (!(await exists(uri))) return { uri, exists: false, config: { ...DEFAULT_PROJECT_CONFIG } };
  try {
    const config = parseConfigToml(
      decoder.decode(await vscode.workspace.fs.readFile(uri)),
      `${MARKER_DIR}/${CONFIG_NAME}`,
    );
    // A namespace root inside a nested vault is refused like an unreadable
    // config: the vault is not opened, and the user is told why.
    await checkLocationPath(config.locationPath, (directory) =>
      exists(vscode.Uri.joinPath(projectRoot, ...directory.split("/"), MARKER_DIR)),
    );
    return { uri, exists: true, config };
  } catch (exc) {
    return { uri, exists: true, error: exc instanceof Error ? exc.message : String(exc) };
  }
}

/**
 * Read a project root's `.hmd/config.toml`.
 *
 * Null when the file is refused, and the error is shown once. A refused vault
 * is not opened at all: reading it with the defaults would load cards from a
 * namespace root nobody chose.
 */
async function readConfig(projectRoot: vscode.Uri): Promise<ProjectConfig | null> {
  const reading = await inspectConfig(projectRoot);
  if ("config" in reading) return reading.config;
  const key = reading.uri.toString();
  if (!reported.has(key)) {
    reported.add(key);
    void vscode.window.showErrorMessage(
      `HyperMarkDown: ${reading.error}. The vault at ${projectRoot.fsPath} is not opened.`,
    );
  }
  return null;
}

/**
 * The nearest directory that holds `.hmd/`, from the card's own directory up
 * to and including the workspace folder, or null when there is none.
 *
 * With no card, the workspace folder alone is asked.
 */
export async function nearestMarker(
  folder: vscode.Uri,
  card: vscode.Uri | null,
): Promise<vscode.Uri | null> {
  const segments = card === null ? [] : segmentsBetween(folder, card);
  const directories = segments === null ? [] : segments.slice(0, -1);
  for (let depth = directories.length; depth >= 0; depth -= 1) {
    const directory =
      depth === 0 ? folder : vscode.Uri.joinPath(folder, ...directories.slice(0, depth));
    if (await exists(vscode.Uri.joinPath(directory, MARKER_DIR))) return directory;
  }
  return null;
}

/** `location_path` resolved against a project root. `.` and `` both mean the root. */
function namespaceRoot(projectRoot: vscode.Uri, locationPath: string): vscode.Uri {
  const parts = locationPath.split("/").filter((part) => part !== "" && part !== ".");
  return parts.length === 0 ? projectRoot : vscode.Uri.joinPath(projectRoot, ...parts);
}

/**
 * The vault that claims `card`, searching strictly below `folder`.
 *
 * Walks up from the card's own directory looking for `.hmd/`, and stops at the
 * containing workspace folder: an editor may not read arbitrary ancestors of
 * the user's disk, and the canonical implementation's `.git` fallback is a CLI
 * convenience that a workspace folder already provides. A marker directory
 * whose `location_path` resolves to a tree the card is not in does not claim the card,
 * so the walk continues past it.
 *
 * Returns null when nothing below the folder and above the card carries a
 * marker; the folder's own vault (`folderRoot` below) is asked next, and it
 * exists only when the folder holds `.hmd/` or an explicit root is set.
 * Returns a refusal when the nearest marker's
 * config is refused: the card is that vault's, and it is not opened anywhere.
 */
export async function discoverVault(
  card: vscode.Uri,
  folder: vscode.Uri,
): Promise<DiscoveredRoot | RefusedRoot | null> {
  const segments = segmentsBetween(folder, card);
  if (segments === null) return null;
  const directories = segments.slice(0, -1);

  for (let depth = directories.length; depth >= 1; depth -= 1) {
    const projectRoot = vscode.Uri.joinPath(folder, ...directories.slice(0, depth));
    if (!(await exists(vscode.Uri.joinPath(projectRoot, MARKER_DIR)))) continue;

    const config = await readConfig(projectRoot);
    if (config === null) return { refused: projectRoot };
    const root = namespaceRoot(projectRoot, config.locationPath);
    if (isUnder(root, card) && (await exists(root))) return { projectRoot, root, config };
  }

  return null;
}

/**
 * Resolve the namespace root for a workspace folder itself.
 *
 * The folder is a vault only when it holds `.hmd/`, or when the
 * `hyperMarkdown.root` setting names an explicit namespace root. That setting
 * is the explicit root the specification requires an implementation to offer,
 * and it wins over the marker. With neither, the result is null: with no vault
 * found and no explicit root, the specification says to report an error and
 * read nothing, which is what git does in a folder that was never initialized
 * (issue 0116).
 *
 * With a marker, the root is `.hmd/config.toml`'s `location_path`, which
 * defaults to `.`, the folder itself. A refusal when that config is refused.
 */
export async function folderRoot(
  folder: vscode.Uri,
): Promise<DiscoveredRoot | RefusedRoot | null> {
  const override = vscode.workspace.getConfiguration("hyperMarkdown").get<string>("root", "");
  const explicit = override.trim() !== "";
  if (!explicit && !(await exists(vscode.Uri.joinPath(folder, MARKER_DIR)))) return null;

  const config = await readConfig(folder);
  if (config === null) return { refused: folder };

  const candidate = namespaceRoot(folder, explicit ? override.trim() : config.locationPath);
  if (await exists(candidate)) return { projectRoot: folder, root: candidate, config };
  // An explicit root that does not exist names nothing to read.
  if (explicit) return null;
  return { projectRoot: folder, root: folder, config };
}

/** Why no vault claims a card: none was found, or the nearest one is refused. */
export type Unclaimed = "missing" | "refused" | "outside";

/**
 * Explain a card that no vault claims, for the message that says so.
 *
 * `outside` is a file with no workspace folder, which the extension never
 * reads. `refused` is a card whose nearest `.hmd/` has a config that was
 * refused: it has a vault, and the fix is the config, not a second marker.
 * Everything else is `missing`: no `.hmd/` above the card, up to and including
 * the workspace folder.
 */
export async function explainUnclaimed(card: vscode.Uri): Promise<Unclaimed> {
  const folder = vscode.workspace.getWorkspaceFolder(card);
  if (folder === undefined) return "outside";
  const discovered = await discoverVault(card, folder.uri);
  if (discovered !== null && "refused" in discovered) return "refused";
  const own = await folderRoot(folder.uri);
  if (own !== null && "refused" in own) return "refused";
  return "missing";
}

/**
 * The directories where a new `.hmd/` would claim `card`, outermost first.
 *
 * Every directory from the workspace folder down to the card's own directory
 * is one: the walk up from the card would meet a marker in any of them. With
 * no card, the folder itself, and its `doc/` when there is one, since that is
 * where a project's documentation usually lives.
 */
export async function vaultCandidates(
  folder: vscode.Uri,
  card: vscode.Uri | null,
): Promise<vscode.Uri[]> {
  if (card === null) {
    const doc = vscode.Uri.joinPath(folder, "doc");
    return (await exists(doc)) ? [folder, doc] : [folder];
  }
  const segments = segmentsBetween(folder, card);
  if (segments === null) return [];
  const directories = segments.slice(0, -1);
  const candidates = [folder];
  for (let depth = 1; depth <= directories.length; depth += 1) {
    candidates.push(vscode.Uri.joinPath(folder, ...directories.slice(0, depth)));
  }
  return candidates;
}
