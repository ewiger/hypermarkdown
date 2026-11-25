/**
 * Turn a red link into a card (HMD-0021, rendering the IR; VSX-012, VSX-054).
 *
 * The only code path in the extension that writes to the workspace. It goes
 * through a `WorkspaceEdit` so the action lands in the editor's undo stack
 * rather than appearing as a file that arrived from nowhere.
 */

import * as vscode from "vscode";

import {
  INDEX_STEM,
  SUFFIX,
  basenameRel,
  cardSuffix,
  dirnameRel,
  joinRel,
  normalizeParts,
  parseTarget,
  split,
  stripSuffix,
} from "@hypermarkdown/core";

import type { CardRef, VaultCatalog } from "../catalog.js";
import { isSafeRelativePath } from "../protocol.js";

/** Where the card for a link goes, or why the action will not create one. */
export type CardPath =
  | {
      /** Root-relative path of the card to create. */
      rel: string;
      /** The link's page reference, with any fragment and display text removed. */
      pageRef: string;
    }
  | { refused: string };

/**
 * The path of the card a link from `sourceRel` will resolve to once it exists,
 * following the resolver's own reading of the reference (HMD-0001, the
 * grammar; the core's `Workspace.resolve`):
 *
 * - a bare name goes in the linking card's own folder, which the spine walk
 *   tries first;
 * - an absolute name goes under the namespace root;
 * - `./x` and `../x/y` go where the path leads from the linking card's folder,
 *   with `.` and `..` collapsed, and a path that climbs above the root is
 *   refused, because the link escapes the namespace (HMD003).
 *
 * A heading, a block id, and display text are dropped, and `.hmd` is added
 * unless the name already ends in a card extension, which then binds whole.
 *
 * A target that names a folder — `[[./]]`, `[[../]]`, a trailing `/`, or a
 * last segment of `.` or `..` — binds only that folder's note, so the card
 * created for it is the folder note, `index.hmd`, in that folder. A target
 * with no trailing `/` is always a card beside the folder, even when a folder
 * of that name exists: the resolver tries `x.hmd` before `x/index.hmd`.
 */
export function cardPathFor(sourceRel: string, target: string): CardPath {
  let pageRef: string;
  try {
    pageRef = parseTarget(target).pageRef;
  } catch (error) {
    return { refused: `${target} is not a link target: ${(error as Error).message}.` };
  }

  const suffix = cardSuffix(pageRef);
  const stem = suffix === null ? pageRef : pageRef.slice(0, -suffix.length);
  const folderOnly = stem.endsWith("/");

  let folder: string[];
  let name: string | null;
  if (stem.startsWith("./") || stem.startsWith("../")) {
    const { parts, escapes } = normalizeParts([
      ...split(dirnameRel(sourceRel)),
      ...stem.split("/"),
    ]);
    if (escapes) {
      return {
        refused: `${target} leads outside the namespace root (HMD003), so there is no place for it in this vault.`,
      };
    }
    const last = stem.split("/").pop();
    const namesFolder = folderOnly || parts.length === 0 || last === "." || last === "..";
    folder = namesFolder ? parts : parts.slice(0, -1);
    name = namesFolder ? null : parts[parts.length - 1]!;
  } else {
    const parts = split(stem);
    const base = stem.startsWith("/") ? [] : split(dirnameRel(sourceRel));
    if (parts.length === 0 && !folderOnly) return { refused: `${target} names no card.` };
    folder = folderOnly ? [...base, ...parts] : [...base, ...parts.slice(0, -1)];
    name = folderOnly ? null : parts[parts.length - 1]!;
  }

  const file = `${name ?? INDEX_STEM}${suffix ?? SUFFIX}`;
  return { rel: joinRel("", ...folder, file), pageRef };
}

/**
 * Create the card in the source card's own vault.
 *
 * A red link belongs to the vault that rendered it, so there is no choice to
 * make here: with no source card there is no namespace to create in either.
 * Nothing is ever overwritten: a card the link already reaches is opened, and
 * any other file at the path stops the action.
 */
export async function createCard(
  catalog: VaultCatalog,
  source: CardRef | null,
  target: string,
): Promise<void> {
  if (source === null) return;
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(
      "HyperMarkDown: creating a card requires a trusted workspace.",
    );
    return;
  }

  const derived = cardPathFor(source.rel, target);
  if (!("rel" in derived)) {
    void vscode.window.showWarningMessage(`HyperMarkDown: cannot create a card: ${derived.refused}`);
    return;
  }
  const { rel, pageRef } = derived;
  if (!isSafeRelativePath(rel) || cardSuffix(rel) === null) {
    void vscode.window.showWarningMessage(`HyperMarkDown: cannot derive a path for ${target}.`);
    return;
  }

  // The index knows what the path alone cannot: a nested vault, or a symbolic
  // link out of the root, on the way to the target.
  const resolution = source.vault.resolve(source.rel, pageRef);
  if (resolution?.outcome === "escapes") {
    void vscode.window.showWarningMessage(
      `HyperMarkDown: cannot create a card for ${target}: it leads outside the namespace root (HMD003), so there is no place for it in this vault.`,
    );
    return;
  }

  const uri = source.vault.uriFor(rel);
  if (resolution?.outcome === "resolved" || (await exists(uri))) {
    void vscode.window.showWarningMessage(
      `HyperMarkDown: ${rel} already exists, and is not overwritten.`,
    );
    return;
  }

  // Intermediate folders first; `createDirectory` is a no-op on one that exists.
  const folder = dirnameRel(rel);
  if (folder !== "") await vscode.workspace.fs.createDirectory(source.vault.uriFor(folder));

  const edit = new vscode.WorkspaceEdit();
  edit.createFile(uri, { overwrite: false, ignoreIfExists: false });
  edit.insert(uri, new vscode.Position(0, 0), `# ${titleFor(rel)}\n`);

  if (!(await vscode.workspace.applyEdit(edit))) {
    void vscode.window.showErrorMessage(`HyperMarkDown: could not create ${rel}.`);
    return;
  }

  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** A heading from the card's name; a folder note takes its folder's name. */
function titleFor(rel: string): string {
  let name = stripSuffix(basenameRel(rel));
  const folder = dirnameRel(rel);
  if (name === INDEX_STEM && folder !== "") name = basenameRel(folder);
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
