/**
 * A trusted window on a vault: activation, what the extension contributes,
 * the preview and its images, creating a card for a relative red link, and
 * the Doctor.
 */

import * as assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  Prompts,
  closeAllEditors,
  codeOf,
  doctorRows,
  extension,
  fileUri,
  hmdDiagnostics,
  openFile,
  previewTabs,
  runDoctor,
  waitFor,
  waitForRender,
  workspaceRoot,
} from "./helpers.js";

const COMMANDS = [
  "hyperMarkdown.openPreview",
  "hyperMarkdown.openPreviewToSide",
  "hyperMarkdown.togglePin",
  "hyperMarkdown.createCardFromLink",
  "hyperMarkdown.initVault",
  "hyperMarkdown.refreshIndex",
  "hyperMarkdown.doctor",
  "hyperMarkdown.doctor.copy",
  "hyperMarkdown.removeAssociation",
  "hyperMarkdown.runCell",
  "hyperMarkdown.runAllCells",
];

describe("vault: a trusted window on a vault", () => {
  let prompts: Prompts;

  before(() => {
    prompts = new Prompts();
  });

  after(() => {
    prompts.dispose();
  });

  describe("activation and contributions", () => {
    it("activates on its own, because the workspace holds a .hmd file", async () => {
      // Nothing in this suite calls activate(): `workspaceContains:**/*.hmd` must.
      await waitFor("the extension to activate", () => extension().isActive);
    });

    it("is trusted, as a window the launcher opened with trust disabled", () => {
      assert.equal(vscode.workspace.isTrusted, true);
    });

    it("registers every command it contributes", async () => {
      const registered = new Set(await vscode.commands.getCommands(true));
      for (const command of COMMANDS) {
        assert.ok(registered.has(command), `${command} is not registered`);
      }
      const contributed = (
        extension().packageJSON as { contributes: { commands: { command: string }[] } }
      ).contributes.commands.map((entry) => entry.command);
      assert.deepEqual([...contributed].sort(), [...COMMANDS].sort());
    });

    it("keeps the test-only command out of the contribution list", () => {
      const manifest = JSON.stringify(extension().packageJSON);
      assert.ok(!manifest.includes("_test."), "a test hook is contributed in package.json");
    });

    it("contributes the hmd, hql and d2 languages", async () => {
      const languages = await vscode.languages.getLanguages();
      for (const id of ["hmd", "hql", "d2"]) {
        assert.ok(languages.includes(id), `language ${id} is not known to the editor`);
      }
    });

    it("contributes a grammar for hmd, hql and d2, and each grammar file exists", () => {
      const ext = extension();
      const grammars = (
        ext.packageJSON as {
          contributes: { grammars: { language?: string; scopeName: string; path: string }[] };
        }
      ).contributes.grammars;
      const byLanguage = new Map(grammars.map((g) => [g.language, g]));
      for (const [language, scope] of [
        ["hmd", "source.hmd"],
        ["hql", "source.hql"],
        ["d2", "source.d2"],
      ] as const) {
        const grammar = byLanguage.get(language);
        assert.ok(grammar, `no grammar for ${language}`);
        assert.equal(grammar.scopeName, scope);
        const file = path.join(ext.extensionPath, grammar.path);
        assert.ok(existsSync(file), `${file} does not exist`);
        JSON.parse(readFileSync(file, "utf8"));
      }
    });

    it("opens a card with the language id hmd", async () => {
      const editor = await openFile("index.hmd");
      assert.equal(editor.document.languageId, "hmd");
    });

    it("opens a .d2 file with the language id d2", async () => {
      const editor = await openFile("diagram.d2");
      assert.equal(editor.document.languageId, "d2");
    });

    it("shows no language-id warning for a card that opened as hmd", () => {
      assert.deepEqual(prompts.find("warning", "language id"), []);
    });
  });

  describe("the preview", () => {
    before(closeAllEditors);

    it("opens a webview tab for the active card", async () => {
      await openFile("index.hmd");
      await vscode.commands.executeCommand("hyperMarkdown.openPreview");
      const tabs = await waitFor("a preview tab", () => {
        const found = previewTabs();
        return found.length > 0 ? found : null;
      });
      assert.equal(tabs.length, 1);
    });

    it("renders the card, and rewrites a relative image to a webview resource", async () => {
      const render = await waitForRender("index.hmd");
      const html = JSON.stringify(render["document"]);
      const sources = [...html.matchAll(/<img src=\\"([^"\\]*)\\"/g)].map((m) => m[1]!);
      const image = sources.find((src) => src.endsWith("/img.png"));
      assert.ok(image, `no image ending in /img.png among ${JSON.stringify(sources)}`);
      assert.notEqual(image, "img.png");
      // `asWebviewUri` gives https://file+.vscode-resource.vscode-cdn.net/<path>.
      assert.match(image, /vscode-resource/);
      const imagePath = decodeURIComponent(new URL(image).pathname);
      assert.ok(
        imagePath.endsWith(`${path.basename(workspaceRoot())}/img.png`),
        `${imagePath} is not the fixture's img.png`,
      );
    });

    it("reuses the unpinned preview in the same column", async () => {
      await vscode.commands.executeCommand("hyperMarkdown.openPreview");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(previewTabs().length, 1);
    });

    after(closeAllEditors);
  });

  describe("creating the card a relative red link names", () => {
    const index = fileUri("index.hmd");
    const created = path.join(workspaceRoot(), "new.hmd");

    it("reports [[./new]] as a link that names no card", async () => {
      await openFile("index.hmd");
      const diagnostics = await waitFor("a diagnostic on [[./new]]", () => {
        const found = hmdDiagnostics(index).filter((d) => codeOf(d) === "HMD001");
        return found.length > 0 ? found : null;
      });
      assert.equal(diagnostics.length, 1);
      assert.equal(diagnostics[0]!.range.start.line, 2);
    });

    it("creates new.hmd beside the card, and the link resolves", async () => {
      await openFile("index.hmd");
      prompts.answers.push("./new");
      await vscode.commands.executeCommand("hyperMarkdown.createCardFromLink");

      await waitFor("new.hmd on disk", () => existsSync(created));
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(created));
      assert.match(document.getText(), /^# New\b/);
      await document.save();

      await waitFor(
        "the diagnostic on [[./new]] to clear",
        () => hmdDiagnostics(index).filter((d) => codeOf(d) === "HMD001").length === 0,
      );
    });

    it("never rewrites the card when it is asked for again", async () => {
      // Edit and save the card, so an overwrite would show.
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(created));
      const editor = await vscode.window.showTextDocument(document);
      await editor.edit((edit) =>
        edit.insert(document.lineAt(document.lineCount - 1).range.end, "\nWritten by hand.\n"),
      );
      await document.save();
      const before = readFileSync(created, "utf8");
      assert.match(before, /Written by hand\./);

      await openFile("index.hmd");
      const warningsBefore = prompts.shown.length;
      prompts.answers.push("./new");
      await vscode.commands.executeCommand("hyperMarkdown.createCardFromLink");

      // Today the command warns that the card exists; it may instead open the
      // card. Either is fine, as long as the file is untouched.
      await waitFor("a warning that new.hmd exists, or new.hmd in the active editor", () => {
        const warned = prompts.shown
          .slice(warningsBefore)
          .some((shown) => shown.kind === "warning" && shown.message.includes("new.hmd"));
        const opened = vscode.window.activeTextEditor?.document.uri.fsPath === created;
        return warned || opened;
      });
      assert.equal(readFileSync(created, "utf8"), before);
      const reopened = await vscode.workspace.openTextDocument(vscode.Uri.file(created));
      assert.equal(reopened.isDirty, false, "new.hmd was changed in the editor");
    });

    after(closeAllEditors);
  });

  describe("the Doctor", () => {
    it("writes one row per check into an hmd-doctor: document", async () => {
      await openFile("index.hmd");
      const report = await runDoctor();
      const rows = doctorRows(report);
      assert.ok(rows.length >= 5, `only ${rows.length} rows in:\n${report}`);
      const names = rows.map((row) => row.check);
      assert.equal(new Set(names).size, names.length, `a check is listed twice:\n${report}`);
      assert.equal(vscode.window.activeTextEditor?.document.isDirty, false);
    });

    it("passes the vault and the language id for a card in a vault", async () => {
      await openFile("index.hmd");
      const rows = doctorRows(await runDoctor());
      const vault = rows.find((row) => row.check === "Vault");
      assert.ok(vault, "no Vault row");
      assert.equal(vault.outcome, "pass", vault.line);
      const languageId = rows.find((row) => row.check.toLowerCase().startsWith("language id"));
      assert.ok(languageId, "no Language id row");
      assert.equal(languageId.outcome, "pass", languageId.line);
      const trust = rows.find((row) => row.check.toLowerCase().includes("trust"));
      assert.ok(trust, "no workspace trust row");
      assert.equal(trust.outcome, "pass", trust.line);
    });

    after(closeAllEditors);
  });
});
