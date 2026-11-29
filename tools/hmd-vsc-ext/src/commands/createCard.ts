/**
 * Turn a red link into a card (HMD-0021, rendering the IR; VSX-012, VSX-054).
 *
 * The only code path in the extension that writes to the workspace. It goes
 * through a `WorkspaceEdit` so the action lands in the editor's undo stack
 * rather than appearing as a file that arrived from nowhere.
 *
 * The action is idempotent. It writes only when the link does not resolve and
 * nothing is at the path yet. A link that resolves opens the card it reaches,
 * a file already at the path opens with a message that says why the link is
 * still red, and an ambiguous link names its candidates. In every one of those
 * cases the action writes nothing.
 */

import * as vscode from "vscode";

import {
  INDEX_STEM,
  SUFFIX,
  basenameRel,
  cardSuffix,
  decodeCard,
  dirnameRel,
  findHeading,
  joinRel,
  normalizeParts,
  parse,
  parseTarget,
  split,
  stripSuffix,
  type FragmentKind,
  type Resolution,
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
      /**
       * The folder of the same name as the card, for a target that names a
       * card without an extension; null otherwise. When that folder exists,
       * the card to create is its folder note, `index.hmd`, and not `rel`.
       */
      module: string | null;
    }
  | { refused: string };

/**
 * The path of the card a link from `sourceRel` will resolve to once it exists,
 * following the resolver's own reading of the reference (the specification's
 * *Grammar* and *Resolving a reference within a directory*; the core's
 * `Workspace.resolve` and `Workspace.bind`):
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
 * A target that names a folder — `[[./]]`, `[[../]]`, `[[sub/]]`, `[[/]]`, or
 * a relative target whose last segment is `.` or `..` — binds only that
 * folder's note, so the card created for it is the folder note, `index.hmd`,
 * in that folder.
 *
 * A target that names a card without an extension, such as `[[sub]]` or
 * `[[./sub]]`, binds `sub.hmd` first and `sub/index.hmd` second. Either one,
 * once created, is what the link resolves to. When no folder `sub/` exists,
 * the card is `sub.hmd`. When the folder `sub/` exists, the specification
 * makes that folder a module, and the module's folder note is the card that
 * stands for it. So the card created is `sub/index.hmd`. Creating `sub.hmd`
 * instead would put a card and a module under one name, and a folder note
 * added to `sub/` later would be shadowed by the card (HMD012). The field
 * `module` names the folder that this rule depends on, and `planCard` applies
 * the rule. A target that writes its extension, such as `[[sub.hmd]]`, names
 * a file, so the card created is that file.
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
  const module = name !== null && suffix === null ? joinRel("", ...folder, name) : null;
  return { rel: joinRel("", ...folder, file), pageRef, module };
}

/** What the create-card action does for one link. */
export type CardPlan =
  /** The link resolves: open the card it reaches, and write nothing. */
  | { action: "open"; rel: string }
  /** The link is ambiguous (HMD002): name the candidates, and write nothing. */
  | { action: "ambiguous"; candidates: readonly string[] }
  /** No card can be created for the link, and this says why. */
  | { action: "refuse"; reason: string }
  /** Create the card at `rel`, unless a file is already there. */
  | { action: "create"; rel: string };

/**
 * Decide what the action does for `target`, written in the card at
 * `sourceRel`.
 *
 * `resolve` is the vault's resolver, which answers null while the index is
 * still loading. `isDirectory` says whether a folder exists at a
 * root-relative path. The plan never depends on anything else, so a test can
 * drive it with the core's `Workspace` over a `MemoryHost`.
 */
export async function planCard(
  resolve: (source: string, pageRef: string) => Resolution | null,
  isDirectory: (rel: string) => boolean | Promise<boolean>,
  sourceRel: string,
  target: string,
): Promise<CardPlan> {
  const derived = cardPathFor(sourceRel, target);
  if (!("rel" in derived)) return { action: "refuse", reason: derived.refused };
  const { pageRef, module } = derived;

  // The index knows what the path alone cannot: a nested vault, a symbolic
  // link out of the root, a card elsewhere that the search reaches, and a
  // name that several cards claim.
  const resolution = resolve(sourceRel, pageRef);
  if (resolution === null) {
    return {
      action: "refuse",
      reason: `the vault is still being indexed, so it is not yet known whether ${target} resolves. Try again in a moment.`,
    };
  }
  switch (resolution.outcome) {
    case "resolved":
      return { action: "open", rel: resolution.path! };
    case "ambiguous":
      return { action: "ambiguous", candidates: resolution.candidates };
    case "escapes":
      return {
        action: "refuse",
        reason: `${target} leads outside the namespace root (HMD003), so there is no place for it in this vault.`,
      };
    case "unresolved":
      break;
  }

  const rel =
    module !== null && (await isDirectory(module))
      ? joinRel(module, `${INDEX_STEM}${SUFFIX}`)
      : derived.rel;
  if (!isSafeRelativePath(rel) || cardSuffix(rel) === null) {
    return { action: "refuse", reason: `there is no path for ${target}.` };
  }
  return { action: "create", rel };
}

/**
 * Create the card in the source card's own vault, or open the one the link
 * already reaches.
 *
 * A red link belongs to the vault that rendered it, so there is no choice to
 * make here: with no source card there is no namespace to create in either.
 * Nothing is ever overwritten.
 */
export async function createCard(
  catalog: VaultCatalog,
  source: CardRef | null,
  target: string,
): Promise<void> {
  if (source === null) return;
  const { vault } = source;

  const plan = await planCard(
    (from, pageRef) => vault.resolve(from, pageRef),
    async (rel) => (await statOf(vault.uriFor(rel))) === "directory",
    source.rel,
    target,
  );
  const fragment = fragmentOf(target);

  switch (plan.action) {
    case "refuse":
      void vscode.window.showWarningMessage(`HyperMarkDown: cannot create a card: ${plan.reason}`);
      return;
    case "open":
      await openCard(source, plan.rel, fragment);
      return;
    case "ambiguous":
      await offerCandidates(source, target, plan.candidates, fragment);
      return;
    case "create":
      break;
  }

  const { rel } = plan;
  const uri = vault.uriFor(rel);
  switch (await statOf(uri)) {
    case "directory":
      void vscode.window.showWarningMessage(
        `HyperMarkDown: ${rel} is a folder, not a card, so no card was created for ${target}.`,
      );
      return;
    case "file":
      await openUnindexed(source, rel, target);
      return;
    case "none":
      break;
  }

  // Creating writes, and writing needs trust; opening a card does not.
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(
      "HyperMarkDown: creating a card requires a trusted workspace.",
    );
    return;
  }

  // Intermediate folders first; `createDirectory` is a no-op on one that exists.
  const folder = dirnameRel(rel);
  if (folder !== "") await vscode.workspace.fs.createDirectory(vault.uriFor(folder));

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

interface Fragment {
  text: string;
  kind: FragmentKind;
}

function fragmentOf(target: string): Fragment | null {
  try {
    const parsed = parseTarget(target);
    if (parsed.fragment === null || parsed.fragmentKind === null) return null;
    return { text: parsed.fragment, kind: parsed.fragmentKind };
  } catch {
    return null;
  }
}

/**
 * Open a card the link reaches, at the heading or block its fragment names,
 * or at the top when the fragment names nothing in the card.
 */
async function openCard(source: CardRef, rel: string, fragment: Fragment | null): Promise<void> {
  const document = await vscode.workspace.openTextDocument(source.vault.uriFor(rel));
  const line = fragment === null ? null : lineOf(source, rel, fragment);
  if (line === null) {
    await vscode.window.showTextDocument(document);
    return;
  }
  const at = Math.max(line - 1, 0);
  await vscode.window.showTextDocument(document, { selection: new vscode.Range(at, 0, at, 0) });
}

/** The 1-based line of the heading or block anchor a fragment names. */
function lineOf(source: CardRef, rel: string, fragment: Fragment): number | null {
  const text = source.vault.text(rel);
  if (text === null) return null;
  const document = parse(rel, text);
  if (fragment.kind === "heading") return findHeading(document, fragment.text)?.span.line ?? null;
  return document.anchors.find((a) => a.blockId === fragment.text)?.span.line ?? null;
}

/**
 * The link is ambiguous (HMD002). Creating a card beside the linking card
 * would make the spine walk find it first, and so change what the link means
 * without saying so. Name the candidates and offer to open one instead.
 */
async function offerCandidates(
  source: CardRef,
  target: string,
  candidates: readonly string[],
  fragment: Fragment | null,
): Promise<void> {
  const choose = "Open One…";
  const answer = await vscode.window.showWarningMessage(
    `HyperMarkDown: ${target} is ambiguous (HMD002): it matches ${candidates.join(", ")}. No card was created, because a new card would change what the link means. Write a path that names one card.`,
    choose,
  );
  if (answer !== choose) return;
  const picked = await vscode.window.showQuickPick([...candidates], {
    placeHolder: `The card ${target} should mean`,
  });
  if (picked !== undefined) await openCard(source, picked, fragment);
}

/**
 * A file is at the path, but the link does not resolve to it. Open it, write
 * nothing, and say why the link is still red.
 */
async function openUnindexed(source: CardRef, rel: string, target: string): Promise<void> {
  const uri = source.vault.uriFor(rel);
  let reason: string;
  try {
    const read = decodeCard(await vscode.workspace.fs.readFile(uri));
    reason = read.ok
      ? "the index has not read it yet. The link turns blue once the index catches up"
      : `it is not a card: ${read.message} (HMD019)`;
  } catch (error) {
    reason = `it cannot be read: ${(error as Error).message}`;
  }
  const message = `HyperMarkDown: ${rel} already exists, so nothing was created for ${target}. The link is still red because ${reason}.`;
  try {
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document);
  } catch {
    // The editor cannot open every file as text; the message still explains.
  }
  void vscode.window.showInformationMessage(message);
}

async function statOf(uri: vscode.Uri): Promise<"none" | "file" | "directory"> {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return stat.type & vscode.FileType.Directory ? "directory" : "file";
  } catch {
    return "none";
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
