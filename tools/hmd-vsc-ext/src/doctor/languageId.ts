/**
 * A card that opened with another language id: the warning, and the fix
 * (issue 0119).
 *
 * The decisions are in `associations.ts`, which is tested. This file reads
 * and writes the setting and talks to the user. It writes a setting only
 * after the user confirmed, in a modal, each entry that changes.
 */

import * as vscode from "vscode";

import { SUFFIX } from "@hypermarkdown/core";

import {
  CHANGE_SETTINGS,
  DOCTOR_COMMAND,
  HMD_LANGUAGE,
  REMOVE_ASSOCIATION,
  RUN_DOCTOR,
  describeAssociations,
  findHmdAssociations,
  planRemoval,
  type Association,
  type AssociationScopes,
  type PlannedWrite,
  type RemovalPlan,
} from "./associations.js";

export {
  CHANGE_SETTINGS,
  DOCTOR_COMMAND,
  REMOVE_ASSOCIATION,
  REMOVE_ASSOCIATION_COMMAND,
  RUN_DOCTOR,
} from "./associations.js";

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

const TARGETS: Record<PlannedWrite["scope"], vscode.ConfigurationTarget> = {
  user: vscode.ConfigurationTarget.Global,
  workspace: vscode.ConfigurationTarget.Workspace,
  workspaceFolder: vscode.ConfigurationTarget.WorkspaceFolder,
};

/** Give every open card that has another language id the language id `hmd`. */
async function reopenCards(): Promise<number> {
  let changed = 0;
  for (const document of vscode.workspace.textDocuments) {
    if (isCardFile(document) && document.languageId !== HMD_LANGUAGE) {
      await vscode.languages.setTextDocumentLanguage(document, HMD_LANGUAGE);
      changed += 1;
    }
  }
  return changed;
}

/**
 * Make the writes of a plan, then give every open card that still has another
 * language id the language id `hmd`, so nothing waits for a reload.
 *
 * Called only after the user confirmed the plan.
 */
export async function writeRemoval(plan: RemovalPlan, resource: vscode.Uri | null): Promise<void> {
  const config = vscode.workspace.getConfiguration("files", resource ?? undefined);
  for (const write of plan.writes) {
    await config.update("associations", write.value, TARGETS[write.scope]);
  }
  await reopenCards();
}

/** The confirmation's text, under its title: each change, and what is kept. */
export function confirmationDetail(plan: RemovalPlan): string {
  return [
    ...plan.changes,
    "",
    `Every other files.associations entry is kept. Nothing is changed unless you choose ${CHANGE_SETTINGS}.`,
  ].join("\n");
}

/**
 * **HyperMarkDown: Open .hmd Files as HyperMarkDown**, from the Command
 * Palette, the Doctor's report, or the warning.
 *
 * It finds the entries again, shows each one and its scope in a modal, and
 * writes only when the user chooses **Change the Settings**. Closing the
 * modal writes nothing. With no entry to remove, it says so, and only gives
 * the open cards the language id `hmd`.
 */
export async function removeAssociationCommand(resource?: vscode.Uri): Promise<void> {
  const target = resource ?? vscode.window.activeTextEditor?.document.uri ?? null;
  const scopes = inspectAssociations(target);
  const found = findHmdAssociations(scopes, target?.path ?? null);

  if (found.length === 0) {
    const reopened = await reopenCards();
    void vscode.window.showInformationMessage(
      reopened === 0
        ? "HyperMarkDown: nothing to change. No files.associations entry maps .hmd files to another language, and every open .hmd file has the language id hmd."
        : `HyperMarkDown: no files.associations entry maps .hmd files to another language, so the settings are not changed. ${
            reopened === 1 ? "One open .hmd file now has" : `${reopened} open .hmd files now have`
          } the language id hmd.`,
    );
    return;
  }

  const plan = planRemoval(found, scopes);
  const answer = await vscode.window.showWarningMessage(
    found.length === 1
      ? "Change files.associations so that .hmd files open as HyperMarkDown? One entry changes."
      : `Change files.associations so that .hmd files open as HyperMarkDown? ${found.length} entries change.`,
    { modal: true, detail: confirmationDetail(plan) },
    CHANGE_SETTINGS,
  );
  if (answer !== CHANGE_SETTINGS) {
    void vscode.window.setStatusBarMessage("HyperMarkDown: files.associations is not changed", 3000);
    return;
  }

  try {
    await writeRemoval(plan, target);
  } catch (exc) {
    void vscode.window.showErrorMessage(
      `HyperMarkDown could not change files.associations: ${
        exc instanceof Error ? exc.message : String(exc)
      }`,
    );
    return;
  }
  void vscode.window.setStatusBarMessage(
    "HyperMarkDown: the association is removed, and .hmd files open as HyperMarkDown",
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
