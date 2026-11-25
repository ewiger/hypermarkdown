/**
 * Hooks for the Extension Host integration suite, and nothing else.
 *
 * The suite cannot read a webview's DOM, so it reads what the host gave the
 * webview instead: the messages posted to it, and the HTML page it was
 * loaded with. Everything here is inert unless the suite's launcher sets
 * `HMD_EXTENSION_TEST=1`: nothing is kept and no command is registered. The
 * commands are not in `package.json`, so they never reach the Command
 * Palette, and they exist only in a window the suite started.
 */

import * as vscode from "vscode";

/** True only in a VS Code window the integration suite launched. */
export const TEST_MODE = process.env["HMD_EXTENSION_TEST"] === "1";

/** The command that returns what the previews posted, oldest first. */
export const POSTED_MESSAGES_COMMAND = "hyperMarkdown._test.postedMessages";

/** The command that returns the HTML pages the previews were loaded with, oldest first. */
export const WEBVIEW_HTML_COMMAND = "hyperMarkdown._test.webviewHtml";

/** Enough for a test to see its own render, small enough to never matter. */
const KEPT = 50;

const posted: unknown[] = [];
const pages: string[] = [];

function keep<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > KEPT) list.shift();
}

/** Keep a message a preview posted to its webview, in test mode only. */
export function recordPosted(message: unknown): void {
  if (TEST_MODE) keep(posted, message);
}

/** Keep the HTML a preview was loaded with, in test mode only, and return it. */
export function recordShell(html: string): string {
  if (TEST_MODE) keep(pages, html);
  return html;
}

/** Register the test-only commands, in test mode only. */
export function registerTestHooks(context: vscode.ExtensionContext): void {
  if (!TEST_MODE) return;
  context.subscriptions.push(
    vscode.commands.registerCommand(POSTED_MESSAGES_COMMAND, () => posted.slice()),
    vscode.commands.registerCommand(WEBVIEW_HTML_COMMAND, () => pages.slice()),
  );
}
