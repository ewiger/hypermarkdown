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
export const WEBVIEW_HTML_COMMAND = "hyperMarkdown._test.webviewHtml";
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
  // The report is always the same document. Once it has been shown, VS Code
  // keeps it, and opening it again returns the old text until the provider's
  // change event has been read back, so wait for the text to change. A report
  // identical to the last one leaves nothing to wait for, so that wait is short.
  const previous = vscode.workspace.textDocuments.find((doc) => doc.uri.scheme === DOCTOR_SCHEME);
  const before = previous === undefined ? null : { version: previous.version, text: previous.getText() };
  await vscode.commands.executeCommand("hyperMarkdown.doctor");
  const document = await waitFor("the Doctor's report in the active editor", () => {
    const active = vscode.window.activeTextEditor?.document;
    return active?.uri.scheme === DOCTOR_SCHEME && active.getText().trim() !== "" ? active : null;
  });
  if (before !== null) {
    await waitFor(
      "the Doctor's report to be replaced",
      () => document.version > before.version || document.getText() !== before.text,
      2_000,
    ).catch(() => undefined);
  }
  return document.getText();
}

/** The five outcomes, as the report writes them. */
export const OUTCOMES = ["PASSED", "WARNING", "FAILED", "INFORMATION", "SKIPPED"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** One row of the Doctor's report: the check, its outcome, and the rest of the line. */
export interface DoctorRow {
  check: string;
  outcome: Outcome;
  /** What follows the outcome. */
  text: string;
  line: string;
}

/**
 * Read the report's rows: one Markdown list item per check,
 * `- **Check**: OUTCOME. text`. An outcome word outside the five fails.
 */
export function doctorRows(report: string): DoctorRow[] {
  const rows: DoctorRow[] = [];
  for (const line of report.split("\n")) {
    if (!line.startsWith("- **")) continue;
    const match = /^- \*\*(.+?)\*\*: ([A-Z]+)\. (.*)$/.exec(line);
    assert.ok(match, `The Doctor's row is not "- **Check**: OUTCOME. text": ${line}`);
    const outcome = match[2] as Outcome;
    assert.ok(OUTCOMES.includes(outcome), `The Doctor's row has an unknown outcome: ${line}`);
    rows.push({ check: match[1]!, outcome, text: match[3]!, line });
  }
  return rows;
}

/** The row for one check, which must be there exactly once. */
export function doctorRow(rows: readonly DoctorRow[], check: string): DoctorRow {
  const found = rows.filter((row) => row.check === check);
  assert.equal(found.length, 1, `expected one "${check}" row, found ${found.length}`);
  return found[0]!;
}

/**
 * Every Failed or Warning row says what failed, why it matters, and how to
 * resolve it, each in words.
 */
export function assertProblemsExplained(rows: readonly DoctorRow[]): void {
  for (const row of rows) {
    if (row.outcome !== "FAILED" && row.outcome !== "WARNING") continue;
    const match = /^(.+?) Why it matters: (.+?) To resolve it: (.+)$/.exec(row.text);
    assert.ok(match, `a ${row.outcome} row lacks what, why or how to resolve: ${row.line}`);
    for (const part of match.slice(1)) {
      assert.ok(part!.trim().length > 3, `a ${row.outcome} row has an empty part: ${row.line}`);
    }
  }
}

/** Run the Doctor and read its rows, checking the structure every report keeps. */
export async function doctorReport(): Promise<DoctorRow[]> {
  const report = await runDoctor();
  const rows = doctorRows(report);
  assert.ok(rows.length >= 5, `only ${rows.length} rows in:\n${report}`);
  const names = rows.map((row) => row.check);
  assert.equal(new Set(names).size, names.length, `a check is listed twice:\n${report}`);
  assertProblemsExplained(rows);
  return rows;
}

type Shown = {
  kind: "information" | "warning" | "error";
  message: string;
  items: string[];
  modal: boolean;
  detail: string | undefined;
};

/**
 * Replace the message boxes and the input box with recorders.
 *
 * A modal is answered from `modalAnswers` when it holds an answer (undefined
 * closes the modal), and with its first button otherwise, so a command that
 * asks before it acts still acts. Any other message is dismissed, as if the
 * user had closed it. `answers` supplies what the input box returns.
 *
 * This works because the test files live inside the extension's own folder:
 * the Extension Host hands them the same `vscode` API object as the
 * extension, so a replaced function is the one the extension calls.
 */
export class Prompts implements vscode.Disposable {
  readonly shown: Shown[] = [];
  readonly answers: (string | undefined)[] = [];
  readonly modalAnswers: (string | undefined)[] = [];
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
        const titles = items.map((item) => (typeof item === "string" ? item : item.title));
        const options = rest.find(
          (item): item is vscode.MessageOptions =>
            typeof item === "object" && item !== null && ("modal" in item || "detail" in item),
        );
        const modal = options?.modal === true;
        this.shown.push({ kind, message, items: titles, modal, detail: options?.detail });
        if (!modal) return Promise.resolve(undefined);
        if (this.modalAnswers.length > 0) {
          const answer = this.modalAnswers.shift();
          return Promise.resolve(items[titles.indexOf(answer ?? "\0")]);
        }
        return Promise.resolve(items[0]);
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

  /** The modals shown so far. */
  modals(): Shown[] {
    return this.shown.filter((shown) => shown.modal);
  }

  dispose(): void {
    for (const undo of this.restore.splice(0)) undo();
  }
}

type Started = { command: string; args: readonly string[] };

/**
 * Record every program started through `child_process` in this Extension
 * Host, and still start it.
 *
 * The extension's bundle reads `execFile` and `spawn` from the module object
 * at each call, and a built-in module is one object for the whole process, so
 * a replacement here is the function the extension calls.
 */
export class ChildProcesses implements vscode.Disposable {
  readonly started: Started[] = [];
  private readonly restore: (() => void)[] = [];

  constructor() {
    const cp = require("node:child_process") as Record<string, unknown>;
    for (const name of ["execFile", "spawn", "exec", "execFileSync", "spawnSync", "execSync"]) {
      const original = cp[name] as (...args: unknown[]) => unknown;
      cp[name] = (...args: unknown[]) => {
        this.started.push({
          command: String(args[0]),
          args: Array.isArray(args[1]) ? (args[1] as unknown[]).map(String) : [],
        });
        return original.apply(cp, args);
      };
      this.restore.push(() => {
        cp[name] = original;
      });
    }
  }

  /** The programs started whose file name, without folder or extension, is one of `names`. */
  named(...names: string[]): Started[] {
    return this.started.filter((run) => {
      const base = run.command.split(/[\\/]/).pop()!.replace(/\.(exe|cmd)$/i, "");
      return names.includes(base);
    });
  }

  dispose(): void {
    for (const undo of this.restore.splice(0)) undo();
  }
}

/** The HTML pages the previews were loaded with, through the test-only hook. */
export async function webviewPages(): Promise<string[]> {
  return (await vscode.commands.executeCommand<string[]>(WEBVIEW_HTML_COMMAND)) ?? [];
}

/** The sources of the `img-src` directive in the newest preview page's content security policy. */
export async function imgSrcPolicy(): Promise<string[]> {
  const page = await waitFor("a preview page", async () => (await webviewPages()).at(-1));
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)?.[1];
  assert.ok(csp, "the preview page has no content security policy");
  const directive = csp
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("img-src "));
  assert.ok(directive, `no img-src in ${csp}`);
  return directive.split(/\s+/).slice(1);
}

/** Every HTML string in a rendered document, however deep. */
function htmlOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.includes("<")) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) htmlOf(item, out);
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) htmlOf(item, out);
  }
  return out;
}

/** An image placeholder as the host wrote it. */
export interface Placeholder {
  reason: string;
  src: string;
  /** The reference the placeholder shows. */
  shown: string;
  /** The sentence that says why the image is not shown. */
  why: string;
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const PLACEHOLDER =
  /<span class="hmd-image-placeholder" data-hmd-reason="([^"]*)" data-hmd-src="([^"]*)">.*?<code class="hmd-image-placeholder-src">([^<]*)<\/code> <span class="hmd-image-placeholder-reason">([^<]*)<\/span>/g;

/** The images of a rendered document: each `src` shown, and each placeholder. */
export function imagesOf(document: unknown): { sources: string[]; placeholders: Placeholder[] } {
  const html = htmlOf(document).join("\n");
  const sources = [...html.matchAll(/<img src="([^"]*)"/g)].map((m) => unescapeHtml(m[1]!));
  const placeholders = [...html.matchAll(PLACEHOLDER)].map((m) => ({
    reason: m[1]!,
    src: unescapeHtml(m[2]!),
    shown: unescapeHtml(m[3]!),
    why: unescapeHtml(m[4]!),
  }));
  return { sources, placeholders };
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
