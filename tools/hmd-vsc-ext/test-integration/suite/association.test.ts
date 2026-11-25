/**
 * A vault whose `.vscode/settings.json` maps `*.hmd` to `markdown` (issue
 * 0119): the card opens as Markdown, the extension says so, the preview still
 * opens, and removing the association gives the card the language id hmd.
 *
 * The `when` clauses that show the preview button cannot be read from a test.
 * What a test can see is that the command runs and opens a preview.
 */

import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import {
  Prompts,
  closeAllEditors,
  doctorRows,
  extension,
  fileUri,
  openFile,
  previewTabs,
  runDoctor,
  waitFor,
  waitForRender,
} from "./helpers.js";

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

  it("names the association in the Doctor's language-id row", async () => {
    await openFile("card.hmd");
    const rows = doctorRows(await runDoctor());
    const row = rows.find((r) => r.check.toLowerCase().startsWith("language id"));
    assert.ok(row, "no Language id row");
    assert.notEqual(row.outcome, "pass", row.line);
    assert.match(row.line, /\*\.hmd|files\.associations/);
    await closeAllEditors();
  });

  it("removes the association, and the open card becomes hmd", async () => {
    const editor = await openFile("card.hmd");
    // A confirmation modal, if the command asks one, is answered with its
    // first button by the recorder.
    await vscode.commands.executeCommand("hyperMarkdown.removeAssociation", editor.document.uri);

    const card = fileUri("card.hmd").toString();
    await waitFor("the card's language id to become hmd", () =>
      vscode.workspace.textDocuments.some(
        (doc) => doc.uri.toString() === card && doc.languageId === "hmd",
      ),
    );

    const associations = vscode.workspace
      .getConfiguration("files", fileUri("card.hmd"))
      .inspect<Record<string, string>>("associations");
    assert.notEqual(associations?.workspaceValue?.["*.hmd"], "markdown");
  });

  it("opens a card as hmd after the association is gone", async () => {
    await closeAllEditors();
    const editor = await openFile("card.hmd");
    assert.equal(editor.document.languageId, "hmd");
  });
});
