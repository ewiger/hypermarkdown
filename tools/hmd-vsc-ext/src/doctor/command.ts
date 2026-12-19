/**
 * **HyperMarkDown: Doctor** (issue 0119).
 *
 * Gathers what each check needs from the editor, runs the checks in
 * `checks.ts`, and shows the report as a read-only document, with a button
 * above each line whose fix the extension can apply.
 *
 * It runs in a workspace with no vault and in an untrusted one. It changes
 * nothing on its own: a fix is applied only from its button. In an untrusted
 * workspace it runs no program: the rows that would are Skipped.
 */

import { existsSync } from "node:fs";

import * as vscode from "vscode";

import type { VaultCatalog } from "../catalog.js";
import { diagramOptions } from "../diagram/options.js";
import { hqlOptions } from "../hql/options.js";
import { lenPaths } from "../len/options.js";
import { startInput, type LanguageServer } from "../lsp/client.js";
import { explainUnclaimed, inspectConfig, nearestMarker } from "../workspaceHost.js";
import { DOCTOR_COMMAND, findHmdAssociations } from "./associations.js";
import {
  checkCrashed,
  checkConfig,
  checkLanguageId,
  checkLanguageServer,
  checkProgram,
  checkSemanticHighlighting,
  checkTrust,
  checkVault,
  checkVersions,
  type CheckResult,
  type ConfigFacts,
  type VaultCheckFacts,
} from "./checks.js";
import { inspectAssociations, isCardFile } from "./languageId.js";
import { probeProgram, runOnDisk, serverVersion, trustedRunner } from "./probe.js";
import { formatReport, type Report } from "./report.js";

/** The scheme of the report document. A document under it cannot be edited. */
export const REPORT_SCHEME = "hmd-doctor";
const REPORT_URI = vscode.Uri.parse(`${REPORT_SCHEME}:/HyperMarkDown Doctor.md`);
const COPY_COMMAND = "hyperMarkdown.doctor.copy";

/** The path a report shows: relative to its workspace folder when it is in one. */
function display(uri: vscode.Uri): string {
  return vscode.workspace.asRelativePath(uri, true);
}

function cardName(uri: vscode.Uri): string {
  return display(uri);
}

/**
 * The `.hmd` file the report is about: the active editor's, or else the
 * first visible one. The report itself is not a card, so when it is in front
 * the card beside it is used.
 */
function activeCard(): vscode.TextDocument | null {
  const active = vscode.window.activeTextEditor?.document;
  if (active !== undefined && isCardFile(active)) return active;
  const visible = vscode.window.visibleTextEditors.find((editor) => isCardFile(editor.document));
  return visible?.document ?? null;
}

async function vaultFacts(
  catalog: VaultCatalog,
  card: vscode.TextDocument | null,
): Promise<VaultCheckFacts> {
  const trusted = vscode.workspace.isTrusted;
  const hasFolder = (vscode.workspace.workspaceFolders ?? []).length > 0;
  const loaded = catalog
    .loaded()
    .map((vault) => ({ projectRoot: display(vault.projectRoot), root: display(vault.root) }));
  if (card === null) {
    return { trusted, hasFolder, card: null, claim: null, unclaimed: null, loaded, cardUri: null };
  }
  const uri = card.uri;
  const ref = await catalog.openCard(uri);
  return {
    trusted,
    hasFolder,
    card: cardName(uri),
    claim:
      ref === null
        ? null
        : { projectRoot: display(ref.vault.projectRoot), root: display(ref.vault.root) },
    unclaimed: ref === null ? await explainUnclaimed(uri) : null,
    loaded,
    cardUri: uri,
  };
}

async function configFacts(card: vscode.TextDocument | null): Promise<ConfigFacts> {
  const none: ConfigFacts = { path: null, exists: false, error: null, uri: null };
  const folder =
    card === null
      ? vscode.workspace.workspaceFolders?.[0]
      : vscode.workspace.getWorkspaceFolder(card.uri);
  if (folder === undefined) return none;
  const projectRoot = await nearestMarker(folder.uri, card?.uri ?? null);
  if (projectRoot === null) return none;
  const reading = await inspectConfig(projectRoot);
  return {
    path: display(reading.uri),
    exists: reading.exists,
    error: "error" in reading ? reading.error : null,
    uri: reading.uri,
  };
}

/**
 * The program a setting names, unless the setting comes from an untrusted
 * workspace. A workspace may not make the Doctor run a program of its
 * choosing before the user trusts it.
 */
function trustedPath(section: string, key: string): string | null {
  const inspected = vscode.workspace.getConfiguration(section).inspect<string>(key);
  const value = (
    vscode.workspace.isTrusted
      ? (inspected?.workspaceFolderValue ?? inspected?.workspaceValue ?? inspected?.globalValue)
      : inspected?.globalValue
  )?.trim();
  return value === undefined || value === "" ? null : value;
}

async function gather(
  context: vscode.ExtensionContext,
  catalog: VaultCatalog,
  server: LanguageServer,
): Promise<CheckResult[]> {
  const card = activeCard();
  const extensionUri = context.extensionUri;
  const trusted = vscode.workspace.isTrusted;
  // The trust is asked again at each run, so a program is never run once the
  // workspace is untrusted, whatever a check passes in.
  const run = trustedRunner(() => vscode.workspace.isTrusted, runOnDisk);

  // Each fact is gathered on its own, so one that throws costs one row.
  const safely = async (check: string, gatherOne: () => Promise<CheckResult>): Promise<CheckResult> => {
    try {
      return await gatherOne();
    } catch (exc) {
      return checkCrashed(check, exc, { label: "Run Doctor Again", command: DOCTOR_COMMAND });
    }
  };

  const input = startInput(extensionUri);
  const status = await server.status();
  const hql = hqlOptions(extensionUri);
  const d2 = diagramOptions(extensionUri);
  const mermaid = d2.mermaid ?? {};
  const len = lenPaths(extensionUri);

  return Promise.all([
    safely("Language id", async () =>
      checkLanguageId({
        card:
          card === null
            ? null
            : { name: cardName(card.uri), languageId: card.languageId, uri: card.uri },
        associations: findHmdAssociations(
          inspectAssociations(card?.uri ?? null),
          card?.uri.path ?? null,
        ),
      }),
    ),
    safely("Vault", async () => checkVault(await vaultFacts(catalog, card))),
    safely("Vault configuration", async () => checkConfig(await configFacts(card))),
    safely("Workspace trust", async () => checkTrust({ trusted })),
    safely("Language server", async () => {
      const version = await serverVersion(
        {
          trusted,
          reported: status.version,
          command: input.located.found ? input.located.command : null,
        },
        run,
      );
      return checkLanguageServer({
        enabled: input.enabled,
        trusted: input.trusted,
        virtual: input.folderSchemes.some((scheme) => scheme !== "file"),
        located: input.located,
        running: status.running,
        startError: status.startError,
        version,
      });
    }),
    safely("Semantic highlighting", async () =>
      checkSemanticHighlighting({
        value: vscode.workspace
          .getConfiguration("editor", { languageId: "hmd" })
          .get<unknown>("semanticHighlighting.enabled", true),
      }),
    ),
    safely("hql", async () =>
      checkProgram({
        name: "hql",
        purpose: "The program that runs HQL cells",
        without: "HQL cells do not run; a card shows the outputs saved in it.",
        setting: "hyperMarkdown.hql.path",
        probe: await probeProgram(
          {
            trusted,
            name: "hql",
            setting: "hyperMarkdown.hql.path",
            configuredPath: trustedPath("hyperMarkdown", "hql.path"),
            bundledPath: hql.bundledPath ?? null,
          },
          run,
        ),
      }),
    ),
    safely("d2", async () =>
      checkProgram({
        name: "d2",
        purpose: "The program that draws D2 diagrams",
        without: "D2 diagrams show their source, not a drawing.",
        setting: "hyperMarkdown.diagram.d2Path",
        probe: await probeProgram(
          {
            trusted,
            name: "d2",
            setting: "hyperMarkdown.diagram.d2Path",
            configuredPath: trustedPath("hyperMarkdown", "diagram.d2Path"),
            bundledPath: d2.bundledPath ?? null,
          },
          run,
        ),
      }),
    ),
    safely("merman-cli", async () =>
      checkProgram({
        name: "merman-cli",
        purpose: "The program that draws Mermaid diagrams",
        without: "Mermaid diagrams show their source, not a drawing.",
        setting: "hyperMarkdown.diagram.mermaidPath",
        probe: await probeProgram(
          {
            trusted,
            name: "merman-cli",
            setting: "hyperMarkdown.diagram.mermaidPath",
            configuredPath: trustedPath("hyperMarkdown", "diagram.mermaidPath"),
            bundledPath: mermaid.bundledPath ?? null,
          },
          run,
        ),
      }),
    ),
    safely("len", async () =>
      checkProgram({
        name: "len",
        purpose: "The program of the LEN language",
        without:
          "The extension does not run len on a card yet, so nothing in the editor changes. LEN files and fences are coloured without it.",
        setting: "hyperMarkdown.len.path",
        probe: await probeProgram(
          {
            trusted,
            name: "len",
            setting: "hyperMarkdown.len.path",
            configuredPath: trustedPath("hyperMarkdown", "len.path"),
            bundledPath: len.bundledPath,
          },
          run,
        ),
      }),
    ),
    safely("Versions", async () => {
      const manifest = context.extension.packageJSON as {
        version?: string;
        __metadata?: { targetPlatform?: string };
      };
      const target = manifest.__metadata?.targetPlatform;
      return checkVersions({
        extension: manifest.version ?? "unknown",
        editor: vscode.version,
        appName: vscode.env.appName,
        platform: `${process.platform}-${process.arch}`,
        target: target === undefined || target === "undefined" ? null : target,
        toolchain: existsSync(vscode.Uri.joinPath(extensionUri, "toolchain", "bin").fsPath),
        remote: vscode.env.remoteName ?? null,
      });
    }),
  ]);
}

/** Serves the report, and the buttons beside its lines. */
class ReportView implements vscode.TextDocumentContentProvider, vscode.CodeLensProvider {
  private report: Report = formatReport([], new Date());
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly lensesChanged = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.lensesChanged.event;

  show(report: Report): void {
    this.report = report;
    this.changed.fire(REPORT_URI);
    this.lensesChanged.fire();
  }

  get text(): string {
    return this.report.text;
  }

  provideTextDocumentContent(): string {
    return this.report.text;
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (document.uri.toString() !== REPORT_URI.toString()) return [];
    const top = new vscode.Range(0, 0, 0, 0);
    const lenses = [
      new vscode.CodeLens(top, { title: "Run Doctor Again", command: DOCTOR_COMMAND }),
      new vscode.CodeLens(top, { title: "Copy the Report", command: COPY_COMMAND }),
    ];
    for (const { line, result } of this.report.rows) {
      if (result.fix === null) continue;
      lenses.push(
        new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: result.fix.label,
          command: result.fix.command,
          arguments: result.fix.args ?? [],
        }),
      );
    }
    return lenses;
  }

  dispose(): void {
    this.changed.dispose();
    this.lensesChanged.dispose();
  }
}

/** Registers the command, the report document and its buttons. */
export function registerDoctor(
  context: vscode.ExtensionContext,
  catalog: VaultCatalog,
  server: LanguageServer,
): void {
  const view = new ReportView();
  context.subscriptions.push(
    view,
    vscode.workspace.registerTextDocumentContentProvider(REPORT_SCHEME, view),
    vscode.languages.registerCodeLensProvider({ scheme: REPORT_SCHEME }, view),
    vscode.commands.registerCommand(COPY_COMMAND, async () => {
      await vscode.env.clipboard.writeText(view.text);
      void vscode.window.setStatusBarMessage("HyperMarkDown: the report is copied", 2000);
    }),
    vscode.commands.registerCommand(DOCTOR_COMMAND, async () => {
      const results = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: "HyperMarkDown: Doctor" },
        () => gather(context, catalog, server),
      );
      view.show(formatReport(results, new Date()));
      const document = await vscode.workspace.openTextDocument(REPORT_URI);
      await vscode.window.showTextDocument(document, { preview: false });
    }),
  );
}
