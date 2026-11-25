/**
 * The vault fixture in Restricted Mode. The launcher opens this window
 * without `--disable-workspace-trust`, with the trust prompt turned off in
 * the user settings, so the workspace starts untrusted.
 *
 * The extension declares limited support for untrusted workspaces: indexing,
 * the preview, and the Doctor run; creating a card does not.
 */

import * as assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  Prompts,
  closeAllEditors,
  doctorRows,
  extension,
  openFile,
  previewTabs,
  runDoctor,
  waitFor,
  waitForRender,
  workspaceRoot,
} from "./helpers.js";

describe("untrusted: the vault in Restricted Mode", () => {
  let prompts: Prompts;

  before(() => {
    prompts = new Prompts();
  });

  after(() => {
    prompts.dispose();
  });

  it("is not trusted", () => {
    assert.equal(vscode.workspace.isTrusted, false);
  });

  it("activates", async () => {
    await waitFor("the extension to activate", () => extension().isActive);
  });

  it("renders the preview", async () => {
    await openFile("index.hmd");
    await vscode.commands.executeCommand("hyperMarkdown.openPreview");
    await waitFor("a preview tab", () => previewTabs().length > 0);
    await waitForRender("index.hmd");
    await closeAllEditors();
  });

  it("runs the Doctor, which reports the workspace as not trusted", async () => {
    await openFile("index.hmd");
    const report = await runDoctor();
    const rows = doctorRows(report);
    assert.ok(rows.length >= 5, `only ${rows.length} rows in:\n${report}`);
    const trust = rows.find((row) => row.check.toLowerCase().includes("trust"));
    assert.ok(trust, "no workspace trust row");
    assert.notEqual(trust.outcome, "pass", trust.line);
    await closeAllEditors();
  });

  it("refuses to create a card, and says why", async () => {
    await openFile("index.hmd");
    prompts.answers.push("./new");
    await vscode.commands.executeCommand("hyperMarkdown.createCardFromLink");
    await waitFor("a warning that names trust", () => prompts.find("warning", "trusted").at(0));
    assert.equal(existsSync(path.join(workspaceRoot(), "new.hmd")), false);
  });
});
