/**
 * A vault whose `.vscode/settings.json` maps `*.hmd` to `markdown`, beside an
 * unrelated `*.foo` entry (issue 0119): the card opens as Markdown, the
 * extension says so, the preview still opens, and removing the association
 * asks first, writes nothing when cancelled, and removes only the `*.hmd`
 * entry when confirmed.
 *
 * The `when` clauses that show the preview button cannot be read from a test.
 * What a test can see is that the command runs and opens a preview.
 */

import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  Prompts,
  closeAllEditors,
  doctorReport,
  doctorRow,
  extension,
  fileUri,
  openFile,
  previewTabs,
  waitFor,
  waitForRender,
  workspaceRoot,
} from "./helpers.js";

const CHANGE_SETTINGS = "Change the Settings";

function settingsBytes(): Buffer {
  return readFileSync(path.join(workspaceRoot(), ".vscode", "settings.json"));
}

function workspaceAssociations(): Record<string, string> | undefined {
  return vscode.workspace
    .getConfiguration("files", fileUri("card.hmd"))
    .inspect<Record<string, string>>("associations")?.workspaceValue;
}

describe("association: files.associations maps *.hmd to markdown", () => {
  let prompts: Prompts;

  before(async () => {
    // Before any card opens, so the one warning of the session is recorded.
    prompts = new Prompts();
    await waitFor("the extension to activate", () => extension().isActive);
  });

  after(() => {
    prompts.dispose();
  });

  it("opens the card with the language id markdown", async () => {
    const editor = await openFile("card.hmd");
    assert.equal(editor.document.languageId, "markdown");
  });

  it("warns once that the card opened with another language id, and offers the fix", async () => {
    const warning = await waitFor("the language-id warning", () =>
      prompts.find("warning", "card.hmd").at(0),
    );
    assert.match(warning.message, /markdown/);
    assert.match(warning.message, /files\.associations/);
    assert.ok(warning.items.length >= 1, "the warning offers no action");

    // Once per session: opening the card again says nothing more.
    await closeAllEditors();
    await openFile("card.hmd");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(prompts.find("warning", "card.hmd").length, 1);
  });

  it("opens the preview for a card with another language id", async () => {
    await openFile("card.hmd");
    await vscode.commands.executeCommand("hyperMarkdown.openPreview");
    await waitFor("a preview tab", () => previewTabs().length > 0);
    await waitForRender("card.hmd");
    await closeAllEditors();
  });

  it("does not pass the Doctor's language-id row, and names the association", async () => {
    await openFile("card.hmd");
    const row = doctorRow(await doctorReport(), "Language id");
    assert.ok(row.outcome === "FAILED" || row.outcome === "WARNING", row.line);
    assert.match(row.text, /\*\.hmd/);
    await closeAllEditors();
  });

  it("asks in a modal that lists the entry, and writes nothing when cancelled", async () => {
    const before = settingsBytes();
    const editor = await openFile("card.hmd");
    const modalsBefore = prompts.modals().length;
    prompts.modalAnswers.push(undefined);
    await vscode.commands.executeCommand("hyperMarkdown.removeAssociation", editor.document.uri);

    const modals = prompts.modals().slice(modalsBefore);
    assert.equal(modals.length, 1, "no confirmation modal was shown");
    const modal = modals[0]!;
    assert.ok(modal.items.includes(CHANGE_SETTINGS), `the modal offers ${modal.items.join(", ")}`);
    assert.match(modal.detail ?? "", /\*\.hmd/, "the modal does not list the entry");
    assert.doesNotMatch(modal.detail ?? "", /\*\.foo/, "the modal lists an unrelated entry");

    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(settingsBytes().equals(before), "cancelling changed .vscode/settings.json");
    assert.equal(workspaceAssociations()?.["*.hmd"], "markdown");
    assert.equal(editor.document.languageId, "markdown");
  });

  it("removes only the *.hmd entry when confirmed, and the open card becomes hmd", async () => {
    const editor = await openFile("card.hmd");
    prompts.modalAnswers.push(CHANGE_SETTINGS);
    await vscode.commands.executeCommand("hyperMarkdown.removeAssociation", editor.document.uri);

    const card = fileUri("card.hmd").toString();
    await waitFor("the card's language id to become hmd", () =>
      vscode.workspace.textDocuments.some(
        (doc) => doc.uri.toString() === card && doc.languageId === "hmd",
      ),
    );
    const associations = workspaceAssociations();
    assert.equal(associations?.["*.hmd"], undefined, "the *.hmd entry is still there");
    assert.equal(associations?.["*.foo"], "plaintext", "the unrelated *.foo entry is gone");
    const onDisk = JSON.parse(settingsBytes().toString("utf8")) as {
      "files.associations"?: Record<string, string>;
    };
    assert.deepEqual(onDisk["files.associations"], { "*.foo": "plaintext" });
  });

  it("opens a card as hmd after the association is gone", async () => {
    await closeAllEditors();
    const editor = await openFile("card.hmd");
    assert.equal(editor.document.languageId, "hmd");
  });
});
