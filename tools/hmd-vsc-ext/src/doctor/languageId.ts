/**
 * A card that opened with another language id: the warning, and the fix
 * (issue 0119).
 *
 * The decisions are in `associations.ts`, which is tested. This file reads
 * and writes the setting and talks to the user.
 */

import * as vscode from "vscode";

import { SUFFIX } from "@hypermarkdown/core";

import {
  HMD_LANGUAGE,
  describeAssociations,
  findHmdAssociations,
  withoutAssociations,
  type Association,
  type AssociationScopes,
} from "./associations.js";

export const REMOVE_ASSOCIATION = "Remove the Association";
export const RUN_DOCTOR = "Run Doctor";

/** The command that removes the entries, from the warning or the report. */
export const REMOVE_ASSOCIATION_COMMAND = "hyperMarkdown.removeAssociation";
export const DOCTOR_COMMAND = "hyperMarkdown.doctor";

type Associations = Record<string, unknown>;

/** `files.associations` at every scope, for the resource when there is one. */
export function inspectAssociations(resource: vscode.Uri | null): AssociationScopes {
  const inspected = vscode.workspace
    .getConfiguration("files", resource ?? undefined)
    .inspect<Associations>("associations");
  return {
    default: inspected?.defaultValue,
    user: inspected?.globalValue,
    workspace: inspected?.workspaceValue,
    workspaceFolder: inspected?.workspaceFolderValue,
  };
}

/** True for a document whose file name ends in `.hmd`. */
export function isCardFile(document: vscode.TextDocument): boolean {
  return document.uri.path.endsWith(SUFFIX);
}

/**
 * Remove each entry from the settings file that holds it.
 *
 * An entry another extension contributes as a default is not in any file the
 * user owns, so it is overridden instead: the same pattern is mapped to `hmd`
 * in the user settings. Every open card that still has another language id is
 * then given `hmd`, so nothing waits for a reload.
 */
export async function removeAssociations(
  found: readonly Association[],
  resource: vscode.Uri | null,
): Promise<void> {
  const config = vscode.workspace.getConfiguration("files", resource ?? undefined);
  const inspected = config.inspect<Associations>("associations");
  const targets: [Association["scope"], vscode.ConfigurationTarget, Associations | undefined][] = [
    ["user", vscode.ConfigurationTarget.Global, inspected?.globalValue],
    ["workspace", vscode.ConfigurationTarget.Workspace, inspected?.workspaceValue],
    [
      "workspaceFolder",
      vscode.ConfigurationTarget.WorkspaceFolder,
      inspected?.workspaceFolderValue,
    ],
  ];
  for (const [scope, target, value] of targets) {
    const patterns = found.filter((entry) => entry.scope === scope).map((entry) => entry.pattern);
    if (patterns.length === 0) continue;
    await config.update("associations", withoutAssociations(value, patterns), target);
  }

  const defaults = found.filter((entry) => entry.scope === "default");
  if (defaults.length > 0) {
    const current = vscode.workspace
      .getConfiguration("files")
      .inspect<Associations>("associations")?.globalValue;
    const user = { ...(current ?? {}) };
    for (const entry of defaults) user[entry.pattern] = HMD_LANGUAGE;
    await config.update("associations", user, vscode.ConfigurationTarget.Global);
  }

  for (const document of vscode.workspace.textDocuments) {
    if (isCardFile(document) && document.languageId !== HMD_LANGUAGE) {
      await vscode.languages.setTextDocumentLanguage(document, HMD_LANGUAGE);
    }
  }
}

/** The command behind the button: find the entries again, and remove them. */
export async function removeAssociationCommand(resource?: vscode.Uri): Promise<void> {
  const target = resource ?? vscode.window.activeTextEditor?.document.uri ?? null;
  const found = findHmdAssociations(inspectAssociations(target), target?.path ?? null);
  try {
    await removeAssociations(found, target);
  } catch (exc) {
    void vscode.window.showErrorMessage(
      `HyperMarkDown could not change files.associations: ${
        exc instanceof Error ? exc.message : String(exc)
      }`,
    );
    return;
  }
  void vscode.window.setStatusBarMessage(
    found.length === 0
      ? "HyperMarkDown: .hmd files open as HyperMarkDown"
      : "HyperMarkDown: the association is removed, and .hmd files open as HyperMarkDown",
    3000,
  );
}

/** What the warning says about a card with the language id `languageId`. */
export function languageIdWarning(
  name: string,
  languageId: string,
  found: readonly Association[],
): string {
  const cause =
    found.length === 0
      ? "Its language mode was changed by hand or by another extension."
      : `The setting files.associations maps it there: ${describeAssociations(found)}.`;
  return (
    `HyperMarkDown: ${name} opened with the language id "${languageId}", not "${HMD_LANGUAGE}". ${cause} ` +
    "Links, hover, Go to Definition and the cell lenses work only on the language id hmd."
  );
}

/**
 * Warns once per session when a card opens with another language id.
 *
 * Once, because the user may want it that way; the Doctor says it again on
 * request.
 */
export class LanguageIdWarning {
  private told = false;

  async check(editor: vscode.TextEditor | undefined): Promise<void> {
    if (this.told || editor === undefined) return;
    const document = editor.document;
    if (!isCardFile(document) || document.languageId === HMD_LANGUAGE) return;
    this.told = true;

    const found = findHmdAssociations(inspectAssociations(document.uri), document.uri.path);
    const name = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1);
    const actions = found.length === 0 ? [RUN_DOCTOR] : [REMOVE_ASSOCIATION, RUN_DOCTOR];
    const answer = await vscode.window.showWarningMessage(
      languageIdWarning(name, document.languageId, found),
      ...actions,
    );
    if (answer === REMOVE_ASSOCIATION) await removeAssociationCommand(document.uri);
    else if (answer === RUN_DOCTOR) await vscode.commands.executeCommand(DOCTOR_COMMAND);
  }

  /** Forget that the warning was shown, for tests. */
  reset(): void {
    this.told = false;
  }
}
