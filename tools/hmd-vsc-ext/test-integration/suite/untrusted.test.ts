/**
 * The vault fixture in Restricted Mode. The launcher opens this window
 * without `--disable-workspace-trust`, with the trust prompt turned off in
 * the user settings, so the workspace starts untrusted.
 *
 * The extension declares limited support for untrusted workspaces: indexing,
 * the preview, and the Doctor run; no program is started, and no card is
 * created.
 */

import * as assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  ChildProcesses,
  Prompts,
  closeAllEditors,
  doctorReport,
  doctorRow,
  extension,
  openFile,
  previewTabs,
  waitFor,
  waitForRender,
  workspaceRoot,
} from "./helpers.js";
import { assertFixtureImages, assertImagePolicy } from "./images.js";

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

  it("renders the preview, with the same image placeholders as a trusted window", async () => {
    await openFile("index.hmd");
    await vscode.commands.executeCommand("hyperMarkdown.openPreview");
    await waitFor("a preview tab", () => previewTabs().length > 0);
    const render = await waitForRender("index.hmd");
    assertFixtureImages(render["document"], "off");
    await assertImagePolicy("off");
    await closeAllEditors();
  });

  it("runs the Doctor: trust is information, the programs are skipped, and none is started", async () => {
    const processes = new ChildProcesses();
    try {
      await openFile("index.hmd");
      const rows = await doctorReport();
      const trust = doctorRow(rows, "Workspace trust");
      assert.equal(trust.outcome, "INFORMATION", trust.line);
      for (const check of ["Language server", "hql", "d2", "merman-cli", "len"]) {
        const row = doctorRow(rows, check);
        assert.equal(row.outcome, "SKIPPED", row.line);
      }
      assert.deepEqual(
        processes.named("hql", "d2", "merman-cli", "len", "hmd-lsp"),
        [],
        "the Doctor started a program in an untrusted workspace",
      );
    } finally {
      processes.dispose();
    }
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
