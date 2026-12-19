/**
 * Where this installation's `len` may be found.
 *
 * `len` is the program of the LEN language. The pinned toolchain release
 * holds it for every platform since toolchain 0.8.0, so every
 * platform-specific VSIX carries it beside `d2`. The order is the one the
 * other programs have: the setting, which never falls through; the build's
 * own toolchain; `PATH`.
 *
 * The extension does not run `len` on a card yet. The Doctor reports where
 * it is and which version it is.
 */

import { existsSync } from "node:fs";

import * as vscode from "vscode";

import { executable } from "../diagram/options.js";

/** The bundled binary's path inside the extension, when a build carries one. */
const BUNDLED = ["toolchain", "bin", process.platform === "win32" ? "len.exe" : "len"];

export interface LenPaths {
  /** The value of `hyperMarkdown.len.path`, or null when it is empty. */
  configuredPath: string | null;
  /** The `len` in this build's toolchain, or null when the build carries none. */
  bundledPath: string | null;
}

export function lenPaths(extensionUri: vscode.Uri): LenPaths {
  const configured = vscode.workspace
    .getConfiguration("hyperMarkdown")
    .get<string>("len.path", "")
    .trim();
  const bundled = vscode.Uri.joinPath(extensionUri, ...BUNDLED).fsPath;
  return {
    configuredPath: configured === "" ? null : configured,
    bundledPath: existsSync(bundled) && executable(bundled) ? bundled : null,
  };
}
