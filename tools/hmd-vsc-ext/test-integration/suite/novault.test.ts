/**
 * A folder that holds a card and no `.hmd/` directory: no vault claims the
 * card, and the Doctor still runs and says so.
 */

import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { Prompts, doctorRows, extension, openFile, runDoctor, waitFor } from "./helpers.js";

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

  it("runs the Doctor with no vault and reports the vault as not passing", async () => {
    await openFile("loose.hmd");
    const report = await runDoctor();
    const rows = doctorRows(report);
    assert.ok(rows.length >= 5, `only ${rows.length} rows in:\n${report}`);
    const names = rows.map((row) => row.check);
    assert.equal(new Set(names).size, names.length, `a check is listed twice:\n${report}`);
    const vault = rows.find((row) => row.check === "Vault");
    assert.ok(vault, "no Vault row");
    assert.notEqual(vault.outcome, "pass", vault.line);
  });

  it("runs the Doctor with no card open at all", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    const rows = doctorRows(await runDoctor());
    assert.ok(rows.length >= 5);
    assert.ok(rows.some((row) => row.check === "Vault"));
  });
});
