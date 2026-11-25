/**
 * Hooks for the Extension Host integration suite, and nothing else.
 *
 * The suite cannot read a webview's DOM, so it reads what the host posted to
 * the webview instead. Everything here is inert unless the suite's launcher
 * sets `HMD_EXTENSION_TEST=1`: no message is kept and no command is
 * registered. The command is not in `package.json`, so it never reaches the
 * Command Palette, and it exists only in a window the suite started.
 */

import * as vscode from "vscode";

/** True only in a VS Code window the integration suite launched. */
export const TEST_MODE = process.env["HMD_EXTENSION_TEST"] === "1";

/** The command that returns what the previews posted, oldest first. */
export const POSTED_MESSAGES_COMMAND = "hyperMarkdown._test.postedMessages";

/** Enough for a test to see its own render, small enough to never matter. */
const KEPT = 50;

const posted: unknown[] = [];

/** Keep a message a preview posted to its webview, in test mode only. */
export function recordPosted(message: unknown): void {
  if (!TEST_MODE) return;
  posted.push(message);
  if (posted.length > KEPT) posted.shift();
}

/** Register the test-only command, in test mode only. */
export function registerTestHooks(context: vscode.ExtensionContext): void {
  if (!TEST_MODE) return;
  context.subscriptions.push(
    vscode.commands.registerCommand(POSTED_MESSAGES_COMMAND, () => posted.slice()),
  );
}
