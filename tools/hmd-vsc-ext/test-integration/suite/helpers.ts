/**
 * What every suite needs: the extension, the fixture workspace, waiting, and a
 * record of what the extension said to the user.
 */

import * as assert from "node:assert/strict";
import * as path from "node:path";

import * as vscode from "vscode";

export const EXTENSION_ID = "hypermarkdown.hmd";
export const PREVIEW_VIEW_TYPE = "hyperMarkdown.previewPanel";
export const POSTED_MESSAGES_COMMAND = "hyperMarkdown._test.postedMessages";
export const DOCTOR_SCHEME = "hmd-doctor";

/** The fixture copy this window opened, as the launcher set it. */
export function workspaceRoot(): string {
  const root = process.env["HMD_TEST_WORKSPACE"];
  assert.ok(root, "HMD_TEST_WORKSPACE is not set: run the suite through test-integration/run.mjs");
  return root;
}

export function fileUri(rel: string): vscode.Uri {
  return vscode.Uri.file(path.join(workspaceRoot(), rel));
}

export function extension(): vscode.Extension<unknown> {
  const found = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(found, `${EXTENSION_ID} is not loaded in the Extension Host`);
  return found;
}

/** Poll until `probe` returns something other than undefined, null, or false. */
export async function waitFor<T>(
  what: string,
  probe: () => T | undefined | null | false | Promise<T | undefined | null | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== undefined && value !== null && value !== false) return value;
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new Error(
    `Timed out after ${timeoutMs} ms waiting for ${what}${last === undefined ? "" : `: ${String(last)}`}`,
  );
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function openFile(rel: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(fileUri(rel));
  return vscode.window.showTextDocument(document, { preview: false });
}

/** The preview tabs open in any group. */
export function previewTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) =>
        tab.input instanceof vscode.TabInputWebview &&
        tab.input.viewType.endsWith(PREVIEW_VIEW_TYPE),
    );
}

/** What the previews posted to their webviews, through the test-only hook. */
export async function postedMessages(): Promise<Record<string, unknown>[]> {
  const messages = await vscode.commands.executeCommand<unknown[]>(POSTED_MESSAGES_COMMAND);
  return (messages ?? []) as Record<string, unknown>[];
}

/** The newest `render` message for the card at `rel`. */
export async function waitForRender(rel: string): Promise<Record<string, unknown>> {
  return waitFor(`a render of ${rel} posted to the preview`, async () => {
    const messages = await postedMessages();
    return messages
      .filter(
        (message) =>
          message["type"] === "render" &&
          (message["document"] as { path?: unknown } | undefined)?.path === rel,
      )
      .at(-1);
  });
}

/**
 * Run the Doctor and return its report: the text of the document it opens
 * under the `hmd-doctor:` scheme, which must be the active editor.
 */
export async function runDoctor(): Promise<string> {
  await vscode.commands.executeCommand("hyperMarkdown.doctor");
  const document = await waitFor("the Doctor's report in the active editor", () => {
    const active = vscode.window.activeTextEditor?.document;
    return active?.uri.scheme === DOCTOR_SCHEME && active.getText().trim() !== "" ? active : null;
  });
  return document.getText();
}

/** One row of the Doctor's report: the check's name and its outcome word. */
export interface DoctorRow {
  check: string;
  outcome: "pass" | "warn" | "fail" | "info" | "skip";
  line: string;
}

/**
 * Read the report's rows: one Markdown list item per check, `- **Check**:`
 * then the outcome. The outcome is read loosely — `PASS` and `Passed` are the
 * same row — so that the wording of the labels can change without the suite.
 */
export function doctorRows(report: string): DoctorRow[] {
  const rows: DoctorRow[] = [];
  for (const line of report.split("\n")) {
    const match = /^- \*\*(.+?)\*\*:?\s*(?:\*\*)?:?\s*([A-Za-z]+)/.exec(line);
    if (match === null) continue;
    const word = match[2]!.toLowerCase();
    const outcome = word.startsWith("pass")
      ? "pass"
      : word.startsWith("warn")
        ? "warn"
        : word.startsWith("fail")
          ? "fail"
          : word.startsWith("info")
            ? "info"
            : word.startsWith("skip")
              ? "skip"
              : null;
    assert.ok(outcome, `The Doctor's row has no outcome this suite can read: ${line}`);
    rows.push({ check: match[1]!, outcome, line });
  }
  return rows;
}

type Shown = { kind: "information" | "warning" | "error"; message: string; items: string[] };

/**
 * Replace the message boxes and the input box with recorders.
 *
 * A modal confirmation is answered with its first button, so a command that
 * asks before it acts still acts; any other message is dismissed, as if the
 * user had closed it. `answers` supplies what the input box returns.
 *
 * This works because the test files live inside the extension's own folder:
 * the Extension Host hands them the same `vscode` API object as the
 * extension, so a replaced function is the one the extension calls.
 */
export class Prompts implements vscode.Disposable {
  readonly shown: Shown[] = [];
  readonly answers: (string | undefined)[] = [];
  private readonly restore: (() => void)[] = [];

  constructor() {
    const window = vscode.window as unknown as Record<string, unknown>;
    for (const [name, kind] of [
      ["showInformationMessage", "information"],
      ["showWarningMessage", "warning"],
      ["showErrorMessage", "error"],
    ] as const) {
      const original = window[name];
      window[name] = (message: string, ...rest: unknown[]) => {
        const items = rest.filter(
          (item): item is string | { title: string } =>
            typeof item === "string" ||
            (typeof item === "object" && item !== null && "title" in item),
        );
        const options = rest.find(
          (item): item is vscode.MessageOptions =>
            typeof item === "object" && item !== null && "modal" in item,
        );
        this.shown.push({
          kind,
          message,
          items: items.map((item) => (typeof item === "string" ? item : item.title)),
        });
        return Promise.resolve(options?.modal === true ? items[0] : undefined);
      };
      this.restore.push(() => {
        window[name] = original;
      });
    }
    const originalInput = window["showInputBox"];
    window["showInputBox"] = () => Promise.resolve(this.answers.shift());
    this.restore.push(() => {
      window["showInputBox"] = originalInput;
    });
    assert.equal(
      vscode.window.showWarningMessage,
      window["showWarningMessage"],
      "vscode.window could not be patched",
    );
  }

  /** The messages of one kind that contain `text`. */
  find(kind: Shown["kind"], text: string): Shown[] {
    return this.shown.filter((shown) => shown.kind === kind && shown.message.includes(text));
  }

  dispose(): void {
    for (const undo of this.restore.splice(0)) undo();
  }
}

/** The HyperMarkDown diagnostics on one file. */
export function hmdDiagnostics(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === "HyperMarkDown");
}

export function codeOf(diagnostic: vscode.Diagnostic): string {
  const code = diagnostic.code;
  if (code === undefined) return "";
  return typeof code === "object" ? String(code.value) : String(code);
}

export async function closeAllEditors(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}
