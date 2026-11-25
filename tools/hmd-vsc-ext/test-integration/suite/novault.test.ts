/**
 * A folder that holds a card and no `.hmd/` directory: no vault claims the
 * card, and the Doctor still runs and says so.
 */

import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { Prompts, doctorReport, doctorRow, extension, openFile, waitFor } from "./helpers.js";

describe("novault: a card that no vault claims", () => {
  let prompts: Prompts;

  before(() => {
    prompts = new Prompts();
  });

  after(() => {
    prompts.dispose();
  });

  it("activates, because the folder holds a .hmd file", async () => {
    await waitFor("the extension to activate", () => extension().isActive);
  });

  it("opens the card as hmd", async () => {
    const editor = await openFile("loose.hmd");
    assert.equal(editor.document.languageId, "hmd");
  });

  it("fails the Vault check while the unclaimed card is open, and says how to resolve it", async () => {
    await openFile("loose.hmd");
    const vault = doctorRow(await doctorReport(), "Vault");
    assert.equal(vault.outcome, "FAILED", vault.line);
    assert.match(vault.text, /loose\.hmd/);
  });

  it("reports the Vault check as information when no card is open", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    // The extension host hears that the editors closed a moment after the
    // command returns, and the Doctor reads the card from the visible editors.
    await waitFor(
      "every editor to close",
      () => vscode.window.visibleTextEditors.length === 0 && !vscode.window.activeTextEditor,
    );
    const vault = doctorRow(await doctorReport(), "Vault");
    assert.equal(vault.outcome, "INFORMATION", vault.line);
  });
});
