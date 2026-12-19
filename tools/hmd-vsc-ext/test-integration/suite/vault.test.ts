/**
 * A trusted window on a vault: activation, what the extension contributes,
 * the preview and its images, creating a card for a relative red link, and
 * the Doctor.
 */

import * as assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import {
  ChildProcesses,
  DOCTOR_SCHEME,
  Prompts,
  closeAllEditors,
  codeOf,
  doctorReport,
  doctorRow,
  extension,
  fileUri,
  hmdDiagnostics,
  openFile,
  previewTabs,
  waitFor,
  waitForRender,
  workspaceRoot,
} from "./helpers.js";
import { assertFixtureImages, assertImagePolicy } from "./images.js";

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
  "hyperMarkdown.showDiagram",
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

    it("contributes the hmd, hql, d2 and len languages", async () => {
      const languages = await vscode.languages.getLanguages();
      for (const id of ["hmd", "hql", "d2", "len"]) {
        assert.ok(languages.includes(id), `language ${id} is not known to the editor`);
      }
    });

    it("contributes a grammar for hmd, hql, d2 and len, and each grammar file exists", () => {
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
        ["len", "source.len"],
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

    it("opens a .len file with the language id len", async () => {
      const editor = await openFile("family.len");
      assert.equal(editor.document.languageId, "len");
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

    it("shows a relative image, and a placeholder naming the reference and the reason for the others", async () => {
      const render = await waitForRender("index.hmd");
      assertFixtureImages(render["document"], "off");
    });

    it("keeps https: out of the page's image policy while remote images are off", async () => {
      await assertImagePolicy("off");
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

    it("opens new.hmd when asked again, says nothing, and leaves its bytes alone", async () => {
      // Edit and save the card, so an overwrite would show.
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(created));
      const editor = await vscode.window.showTextDocument(document);
      await editor.edit((edit) =>
        edit.insert(document.lineAt(document.lineCount - 1).range.end, "\nWritten by hand.\n"),
      );
      await document.save();
      const before = readFileSync(created);
      assert.match(before.toString("utf8"), /Written by hand\./);

      await openFile("index.hmd");
      const shownBefore = prompts.shown.length;
      prompts.answers.push("./new");
      await vscode.commands.executeCommand("hyperMarkdown.createCardFromLink");

      await waitFor(
        "new.hmd in the active editor",
        // `fsPath` writes a Windows drive letter in lower case, so compare two of them.
        () => vscode.window.activeTextEditor?.document.uri.fsPath === vscode.Uri.file(created).fsPath,
      );
      assert.deepEqual(prompts.shown.slice(shownBefore), [], "the second run showed a message");
      assert.ok(readFileSync(created).equals(before), "new.hmd changed on disk");
      assert.equal(vscode.window.activeTextEditor?.document.isDirty, false, "new.hmd changed in the editor");
    });

    it("opens the card a link already resolves to, and creates nothing", async () => {
      const other = path.join(workspaceRoot(), "other.hmd");
      const before = readFileSync(other);
      const entries = readdirSync(workspaceRoot()).sort();

      await openFile("index.hmd");
      const shownBefore = prompts.shown.length;
      prompts.answers.push("other");
      await vscode.commands.executeCommand("hyperMarkdown.createCardFromLink");

      await waitFor(
        "other.hmd in the active editor",
        // `fsPath` writes a Windows drive letter in lower case, so compare two of them.
        () => vscode.window.activeTextEditor?.document.uri.fsPath === vscode.Uri.file(other).fsPath,
      );
      assert.deepEqual(prompts.shown.slice(shownBefore), [], "opening a card showed a message");
      assert.ok(readFileSync(other).equals(before), "other.hmd changed on disk");
      assert.deepEqual(readdirSync(workspaceRoot()).sort(), entries, "a file was created");
    });

    after(closeAllEditors);
  });

  describe("the Doctor", () => {
    it("writes one row per check into an hmd-doctor: document, and explains every problem", async () => {
      await openFile("index.hmd");
      await doctorReport();
      assert.equal(vscode.window.activeTextEditor?.document.uri.scheme, DOCTOR_SCHEME);
      assert.equal(vscode.window.activeTextEditor?.document.isDirty, false);
    });

    it("passes the vault, the language id and trust for a card in a vault", async () => {
      await openFile("index.hmd");
      const rows = await doctorReport();
      for (const check of ["Vault", "Language id", "Workspace trust"]) {
        const row = doctorRow(rows, check);
        assert.equal(row.outcome, "PASSED", row.line);
      }
    });

    it("runs hql and d2 for their versions, in a trusted workspace", async () => {
      // The positive control for the untrusted suite, which asserts the opposite.
      const processes = new ChildProcesses();
      try {
        await openFile("index.hmd");
        await doctorReport();
        const ran = processes.named("hql", "d2");
        assert.ok(
          ran.some((run) => run.args.includes("--version")),
          `no hql or d2 --version among ${JSON.stringify(processes.started)}`,
        );
      } finally {
        processes.dispose();
      }
    });

    after(closeAllEditors);
  });
});
