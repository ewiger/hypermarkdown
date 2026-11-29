/**
 * Activation, commands, and disposables (HMD-0021 §1).
 *
 * Activation is `workspaceContains` on any `.hmd` file, plus the language, so
 * the bolt in the editor title bar is there before the first card is opened. A
 * knowledge-base extension that costs startup time in every window will be
 * uninstalled by people who have one `.hmd` file.
 */

import * as vscode from "vscode";

import { VaultCatalog } from "./catalog.js";
import { createCard } from "./commands/createCard.js";
import { initializeVault, reportMissingVault } from "./commands/initVault.js";
import { debounce } from "./debounce.js";
import { DiagnosticPublisher } from "./diagnostics.js";
import { DiagramLensProvider, diagramCellIn } from "./diagram/lens.js";
import { registerDoctor } from "./doctor/command.js";
import {
  LanguageIdWarning,
  REMOVE_ASSOCIATION_COMMAND,
  removeAssociationCommand,
} from "./doctor/languageId.js";
import { CellLensProvider, cellAtCursor } from "./hql/runner.js";
import { LanguageServer } from "./lsp/client.js";
import { PreviewPanel, VIEW_TYPE, type PanelState } from "./preview/panel.js";
import { registerTestHooks } from "./testHooks.js";

/** Gates the editor title-bar button: this window holds at least one vault. */
const HAS_ROOT = "hyperMarkdown.hasRoot";

/** How long `.hmd/` events settle before the catalog is rebuilt. */
const MARKER_SETTLE_MS = 300;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const catalog = new VaultCatalog(context.extensionUri);
  context.subscriptions.push(catalog, { dispose: () => PreviewPanel.disposeAll() });

  const diagnostics = new DiagnosticPublisher(catalog);
  context.subscriptions.push(diagnostics);

  // Constructed here so the Doctor can ask it; started last, below.
  const languageServer = new LanguageServer(context);
  context.subscriptions.push(languageServer);
  registerDoctor(context, catalog, languageServer);
  registerTestHooks(context);

  const publishHasRoot = (): void => {
    void vscode.commands.executeCommand("setContext", HAS_ROOT, catalog.ready);
  };
  context.subscriptions.push(
    catalog.onDidChange((card) => {
      if (card === null) publishHasRoot();
    }),
  );

  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel, state: unknown): Promise<void> {
        PreviewPanel.restore(panel, catalog, context.extensionUri, panelState(state));
      },
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("hyperMarkdown.openPreview", () => {
      PreviewPanel.open(catalog, context.extensionUri, { column: vscode.ViewColumn.Active });
    }),
    vscode.commands.registerCommand("hyperMarkdown.openPreviewToSide", () => {
      PreviewPanel.open(catalog, context.extensionUri, {
        column: vscode.ViewColumn.Beside,
        preserveFocus: true,
      });
    }),
    vscode.commands.registerCommand("hyperMarkdown.togglePin", () => {
      const preview = PreviewPanel.active;
      if (preview === undefined) {
        void vscode.window.setStatusBarMessage("HyperMarkDown: no preview tab is focused", 2000);
        return;
      }
      void vscode.window.setStatusBarMessage(
        preview.togglePin() ? "HyperMarkDown: preview pinned" : "HyperMarkDown: preview following",
        2000,
      );
    }),
    vscode.commands.registerCommand("hyperMarkdown.initVault", async (uri?: vscode.Uri) => {
      const editor = vscode.window.activeTextEditor;
      const card = uri ?? (editor?.document.languageId === "hmd" ? editor.document.uri : null);
      if ((await initializeVault(catalog, card)) !== null) diagnostics.refresh();
    }),
    vscode.commands.registerCommand(REMOVE_ASSOCIATION_COMMAND, (uri?: vscode.Uri) =>
      removeAssociationCommand(uri),
    ),
    vscode.commands.registerCommand("hyperMarkdown.refreshIndex", async () => {
      await catalog.rebuild();
      diagnostics.refresh();
    }),
    vscode.commands.registerCommand(
      "hyperMarkdown.runCell",
      async (uri?: vscode.Uri, index?: number) => {
        const editor = vscode.window.activeTextEditor;
        const target = uri ?? editor?.document.uri;
        const cell = index ?? (editor === undefined ? null : cellAtCursor(editor));
        if (target === undefined || cell === null) {
          void vscode.window.setStatusBarMessage("HyperMarkDown: the cursor is not in an HQL cell", 2000);
          return;
        }
        await catalog.cells.run(target, cell);
      },
    ),
    vscode.commands.registerCommand("hyperMarkdown.runAllCells", async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target !== undefined) await catalog.cells.run(target, null);
    }),
    vscode.languages.registerCodeLensProvider(
      { language: "hmd" },
      new CellLensProvider(catalog.cells),
    ),
    vscode.commands.registerCommand(
      "hyperMarkdown.showDiagram",
      async (uri?: vscode.Uri, index?: number) => {
        const editor = vscode.window.activeTextEditor;
        const document =
          uri === undefined
            ? editor?.document
            : vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
        const cell =
          document === undefined
            ? null
            : index !== undefined
              ? diagramCellIn(document.getText(), { index })
              : editor === undefined
                ? null
                : diagramCellIn(document.getText(), { line: editor.selection.active.line });
        if (cell === null) {
          void vscode.window.setStatusBarMessage(
            "HyperMarkDown: the cursor is not in a diagram cell",
            2000,
          );
          return;
        }
        // The drawing lives in the preview, so asking for one opens it.
        if (!PreviewPanel.isOpen) {
          PreviewPanel.open(catalog, context.extensionUri, {
            column: vscode.ViewColumn.Beside,
            preserveFocus: true,
          });
        }
        await catalog.showDiagram(cell.language, cell.source);
      },
    ),
    vscode.languages.registerCodeLensProvider({ language: "hmd" }, new DiagramLensProvider()),
    vscode.commands.registerCommand("hyperMarkdown.createCardFromLink", async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor === undefined) return;
      const target = await vscode.window.showInputBox({
        prompt: "Card to create, as it would be written in a [[wikilink]]",
      });
      if (target === undefined || target.trim() === "") return;
      await createCard(catalog, await catalog.openCard(editor.document.uri), target.trim());
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("hyperMarkdown.root")) void catalog.rebuild();
      else if (
        event.affectsConfiguration("hyperMarkdown.diagram.d2Path") ||
        event.affectsConfiguration("hyperMarkdown.diagram.mermaidPath") ||
        event.affectsConfiguration("hyperMarkdown.diagram.mermaidLayoutLimit")
      ) {
        catalog.refreshDiagramEngine();
      } else if (event.affectsConfiguration("hyperMarkdown.hql.path")) {
        catalog.cells.refresh();
      } else if (event.affectsConfiguration("hyperMarkdown")) diagnostics.refresh();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void catalog.rebuild()),
  );

  // A `.hmd/` created or removed outside the extension — by hand, by `hmd
  // init`, by a checkout — changes which vault claims which card, and the
  // catalog caches that answer. Rebuild once the burst of events settles.
  const markers = vscode.workspace.createFileSystemWatcher("**/.hmd");
  const rebuildForMarker = debounce(MARKER_SETTLE_MS, () => {
    void catalog.rebuild().then(() => diagnostics.refresh());
  });
  context.subscriptions.push(
    markers,
    markers.onDidCreate(() => rebuildForMarker()),
    markers.onDidDelete(() => rebuildForMarker()),
    { dispose: () => rebuildForMarker.cancel() },
  );

  // A card opened where no vault claims it gets an error with the fix, at most
  // once per workspace folder in a session (issue 0116).
  const checkCard = async (editor: vscode.TextEditor | undefined): Promise<void> => {
    if (editor === undefined || editor.document.languageId !== "hmd") return;
    const uri = editor.document.uri;
    if (uri.scheme !== "file") return;
    if ((await catalog.openCard(uri)) === null) await reportMissingVault(catalog, uri);
  };
  // A card with another language id gets none of the above, so it is told
  // why, once per session (issue 0119).
  const languageId = new LanguageIdWarning();
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      void checkCard(editor);
      void languageId.check(editor);
    }),
  );

  try {
    await catalog.initialize();
  } catch (exc) {
    void vscode.window.showErrorMessage(
      `HyperMarkDown could not index this workspace: ${
        exc instanceof Error ? exc.message : String(exc)
      }`,
    );
  }
  publishHasRoot();
  void checkCard(vscode.window.activeTextEditor);
  void languageId.check(vscode.window.activeTextEditor);

  // Last, and never awaited: the language server adds to the editor and
  // nothing above waits on it (HMD-0033).
  languageServer.restart();
}

/**
 * Narrow the state a restored webview persisted for itself.
 *
 * It survived a window reload and a possible extension update, so it is
 * untrusted for the same reason every other webview message is.
 */
function panelState(raw: unknown): PanelState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const state = raw as Record<string, unknown>;
  return {
    card: typeof state["card"] === "string" ? state["card"] : null,
    vault: typeof state["vault"] === "string" ? state["vault"] : null,
  };
}

export function deactivate(): void {
  // Everything is registered on context.subscriptions.
}
