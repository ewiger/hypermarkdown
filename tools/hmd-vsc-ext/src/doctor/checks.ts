/**
 * The checks of **HyperMarkDown: Doctor** (issue 0119).
 *
 * Each check is a function from facts to one result. The facts are gathered
 * from the editor in `command.ts`; the functions here are free of the
 * `vscode` API, so each one is tested for the result it passes with and the
 * result it fails with.
 *
 * A result names the check, says what was found, and carries the fix when the
 * extension can apply one. A fix is a command and its arguments, and the
 * report shows it as a button.
 */

import type { Located } from "../lsp/locate.js";
import {
  HMD_LANGUAGE,
  REMOVE_ASSOCIATION,
  REMOVE_ASSOCIATION_COMMAND,
  describeAssociations,
  type Association,
} from "./associations.js";

/** `info` is a row that states facts and can neither pass nor fail. */
export type Outcome = "pass" | "warn" | "fail" | "info";

export interface Fix {
  /** The button's label. */
  label: string;
  command: string;
  args?: unknown[];
}

export interface CheckResult {
  check: string;
  outcome: Outcome;
  /** One or more sentences: what was found, and why it matters when it fails. */
  detail: string;
  fix: Fix | null;
}

/** The fix that opens the Settings editor on one setting. */
function openSetting(label: string, query: string): Fix {
  return { label, command: "workbench.action.openSettings", args: [query] };
}

const MANAGE_TRUST: Fix = { label: "Manage Workspace Trust", command: "workbench.trust.manage" };

// -- Language id -------------------------------------------------------------

export interface LanguageIdFacts {
  /** The active `.hmd` file, or null when none is open. */
  card: { name: string; languageId: string; uri: unknown } | null;
  /** Every `files.associations` entry that maps a `.hmd` file to another language. */
  associations: readonly Association[];
}

export function checkLanguageId(facts: LanguageIdFacts): CheckResult {
  const check = "Language id";
  const { card, associations } = facts;
  const fix: Fix = {
    label: associations.length === 0 ? "Open .hmd Files as HyperMarkDown" : REMOVE_ASSOCIATION,
    command: REMOVE_ASSOCIATION_COMMAND,
    args: card === null ? [] : [card.uri],
  };
  const cause =
    associations.length === 0
      ? ""
      : ` The setting files.associations maps .hmd files to another language: ${describeAssociations(associations)}.`;
  const effect =
    " Links, hover, Go to Definition, the cell lenses and the language server work only on the language id hmd.";

  if (card !== null && card.languageId !== HMD_LANGUAGE) {
    return {
      check,
      outcome: "fail",
      detail:
        `${card.name} has the language id "${card.languageId}", not "${HMD_LANGUAGE}".` +
        (cause === "" ? " Its language mode was changed by hand or by another extension." : cause) +
        effect,
      fix,
    };
  }
  if (associations.length > 0) {
    return { check, outcome: "fail", detail: cause.trim() + effect, fix };
  }
  return {
    check,
    outcome: "pass",
    detail:
      (card === null
        ? "No .hmd file is active."
        : `${card.name} has the language id "${HMD_LANGUAGE}".`) +
      " No files.associations entry maps .hmd files to another language.",
    fix: null,
  };
}

// -- Vault -------------------------------------------------------------------

/** A vault, by the two directories the report names. */
export interface VaultFacts {
  /** The directory that holds `.hmd/`. */
  projectRoot: string;
  /** The namespace root: where `location_path` points. */
  root: string;
}

export interface VaultCheckFacts {
  trusted: boolean;
  /** Whether the window has a folder open. */
  hasFolder: boolean;
  /** The active `.hmd` file, by name, or null when none is open. */
  card: string | null;
  /** The vault that claims the card, or null. */
  claim: VaultFacts | null;
  /** Why no vault claims the card, when none does. */
  unclaimed: "missing" | "refused" | "outside" | null;
  /** Every vault this window has opened. */
  loaded: readonly VaultFacts[];
  /** The card's URI, handed to Initialize Vault. */
  cardUri: unknown;
}

function describeVault(vault: VaultFacts): string {
  return vault.root === vault.projectRoot
    ? `the vault at ${vault.projectRoot}, whose namespace root is the same directory`
    : `the vault at ${vault.projectRoot}, whose namespace root is ${vault.root}`;
}

export function checkVault(facts: VaultCheckFacts): CheckResult {
  const check = "Vault";
  const initialize: Fix | null =
    facts.trusted && facts.hasFolder
      ? {
          label: "Initialize Vault…",
          command: "hyperMarkdown.initVault",
          args: facts.cardUri === null ? [] : [facts.cardUri],
        }
      : null;
  const trustNote = facts.trusted ? "" : " Initializing a vault needs a trusted workspace.";

  if (facts.card !== null) {
    if (facts.claim !== null) {
      return {
        check,
        outcome: "pass",
        detail: `${facts.card} is read by ${describeVault(facts.claim)}.`,
        fix: null,
      };
    }
    switch (facts.unclaimed) {
      case "refused":
        return {
          check,
          outcome: "fail",
          detail: `${facts.card} has a vault, but its .hmd/config.toml was refused, so the vault is not opened. The Vault configuration row says why.`,
          fix: null,
        };
      case "outside":
        return {
          check,
          outcome: "fail",
          detail: `${facts.card} is not in a folder of this workspace. The extension reads cards only in an open folder.`,
          fix: null,
        };
      default:
        return {
          check,
          outcome: "fail",
          detail:
            `Vault not found for ${facts.card}: no .hmd/ directory above it. A vault is the directory that holds .hmd/, and a card is read only inside one.` +
            trustNote,
          fix: initialize,
        };
    }
  }

  if (facts.loaded.length > 0) {
    return {
      check,
      outcome: "pass",
      detail: `No .hmd file is active. This window has opened ${facts.loaded
        .map(describeVault)
        .join("; ")}.`,
      fix: null,
    };
  }
  if (!facts.hasFolder) {
    return {
      check,
      outcome: "fail",
      detail: "No folder is open, and the extension reads cards only in an open folder.",
      fix: null,
    };
  }
  return {
    check,
    outcome: "fail",
    detail:
      "No .hmd file is active, and this window has opened no vault: the workspace folder holds no .hmd/ directory." +
      trustNote,
    fix: initialize,
  };
}

// -- Vault configuration -----------------------------------------------------

export interface ConfigFacts {
  /** The `.hmd/config.toml` that applies, by path, or null when no `.hmd/` was found. */
  path: string | null;
  /** Whether that file exists. A `.hmd/` without it is read with the defaults. */
  exists: boolean;
  /** Why the file was refused, or null when it was read. */
  error: string | null;
  /** The file's URI, handed to the command that opens it. */
  uri: unknown;
}

export function checkConfig(facts: ConfigFacts): CheckResult {
  const check = "Vault configuration";
  if (facts.path === null) {
    return {
      check,
      outcome: "info",
      detail: "No .hmd/ directory was found, so there is no configuration to read.",
      fix: null,
    };
  }
  if (!facts.exists) {
    return {
      check,
      outcome: "pass",
      detail: `${facts.path} does not exist, so the vault is read with the default configuration.`,
      fix: null,
    };
  }
  if (facts.error !== null) {
    return {
      check,
      outcome: "fail",
      detail: `${facts.path} was refused, and the vault is not opened: ${facts.error}`,
      fix: { label: "Open config.toml", command: "vscode.open", args: [facts.uri] },
    };
  }
  return { check, outcome: "pass", detail: `${facts.path} is read without an error.`, fix: null };
}

// -- Workspace trust ---------------------------------------------------------

export function checkTrust(facts: { trusted: boolean }): CheckResult {
  const check = "Workspace trust";
  return facts.trusted
    ? { check, outcome: "pass", detail: "The workspace is trusted.", fix: null }
    : {
        check,
        outcome: "fail",
        detail:
          "The workspace is not trusted. HQL cells do not run and the language server does not start. The preview, the graph and the diagnostics work.",
        fix: MANAGE_TRUST,
      };
}

// -- Language server ---------------------------------------------------------

export interface LanguageServerFacts {
  /** `hyperMarkdown.languageServer.enabled`. */
  enabled: boolean;
  trusted: boolean;
  /** Whether a workspace folder is not on the local disk. */
  virtual: boolean;
  located: Located;
  /** Whether the client is running now. */
  running: boolean;
  /** Why the program did not start, when it was started and failed. */
  startError: string | null;
  /** The version the server reported, or `--version` printed. */
  version: string | null;
}

const SOURCE_NAMES = {
  setting: "the setting hyperMarkdown.languageServer.path",
  bundled: "the build of this extension",
  PATH: "PATH",
} as const;

export function checkLanguageServer(facts: LanguageServerFacts): CheckResult {
  const check = "Language server";
  const without =
    " Without it, a link that names no card is not coloured as broken, and hover and Go to Definition do not work on links.";
  if (!facts.enabled) {
    return {
      check,
      outcome: "fail",
      detail: "hyperMarkdown.languageServer.enabled is off." + without,
      fix: openSetting("Open the Setting", "hyperMarkdown.languageServer.enabled"),
    };
  }
  if (!facts.trusted) {
    return {
      check,
      outcome: "fail",
      detail: "The language server does not start in an untrusted workspace." + without,
      fix: MANAGE_TRUST,
    };
  }
  if (facts.virtual) {
    return {
      check,
      outcome: "warn",
      detail: "The language server does not start in a virtual workspace, which has no disk to read.",
      fix: null,
    };
  }
  if (!facts.located.found) {
    return {
      check,
      outcome: "fail",
      detail: `hmd-lsp was not found: ${facts.located.reason}.` + without,
      fix: openSetting("Open the Setting", "hyperMarkdown.languageServer.path"),
    };
  }
  const where = `${facts.located.command}, found through ${SOURCE_NAMES[facts.located.source]}`;
  const version = facts.version === null ? "" : `, version ${facts.version}`;
  if (!facts.running) {
    return {
      check,
      outcome: "fail",
      detail:
        `hmd-lsp is at ${where}${version}, and it is not running` +
        (facts.startError === null ? "." : `: ${facts.startError}.`) +
        without,
      fix: openSetting("Open the Setting", "hyperMarkdown.languageServer.path"),
    };
  }
  return { check, outcome: "pass", detail: `hmd-lsp is running from ${where}${version}.`, fix: null };
}

// -- Semantic highlighting ---------------------------------------------------

export function checkSemanticHighlighting(facts: { value: unknown }): CheckResult {
  const check = "Semantic highlighting";
  const fix = openSetting("Open the Setting", "@lang:hmd editor.semanticHighlighting.enabled");
  if (facts.value === false) {
    return {
      check,
      outcome: "fail",
      detail:
        "editor.semanticHighlighting.enabled is off for hmd, so the colours the language server sends, such as the colour of a broken link, are not shown.",
      fix,
    };
  }
  if (facts.value === "configuredByTheme") {
    return {
      check,
      outcome: "warn",
      detail:
        'editor.semanticHighlighting.enabled is "configuredByTheme" for hmd, so the colour theme decides whether the colours of the language server are shown.',
      fix,
    };
  }
  return {
    check,
    outcome: "pass",
    detail: "editor.semanticHighlighting.enabled is on for hmd.",
    fix: null,
  };
}

// -- hql and d2 --------------------------------------------------------------

/** Where a program was found, and the version it printed. */
export type Probe =
  | { found: true; command: string; source: "setting" | "bundled" | "PATH"; version: string | null }
  | { found: false; reason: string };

export interface ProgramFacts {
  /** The program's name, as the report heads its row. */
  name: "hql" | "d2";
  /** What the program does, in a few words. */
  purpose: string;
  /** The setting that names the program. */
  setting: string;
  probe: Probe;
}

export function checkProgram(facts: ProgramFacts): CheckResult {
  const check = facts.name;
  const fix = openSetting(`Open ${facts.setting}`, facts.setting);
  if (!facts.probe.found) {
    return {
      check,
      outcome: "fail",
      detail: `${facts.purpose} was not found: ${facts.probe.reason}.`,
      fix,
    };
  }
  const source =
    facts.probe.source === "setting"
      ? `the setting ${facts.setting}`
      : facts.probe.source === "bundled"
        ? "the build of this extension"
        : "PATH";
  const version = facts.probe.version === null ? "" : `, version ${facts.probe.version}`;
  return {
    check,
    outcome: "pass",
    detail: `${facts.purpose} is ${facts.probe.command}, found through ${source}${version}.`,
    fix: null,
  };
}

// -- Versions ----------------------------------------------------------------

export interface VersionFacts {
  extension: string;
  editor: string;
  /** The editor's name, such as `Visual Studio Code` or `VSCodium`. */
  appName: string;
  /** `process.platform`-`process.arch` of the extension host. */
  platform: string;
  /** The platform this build of the extension was packaged for, when it says. */
  target: string | null;
  /** Whether this build carries the toolchain: `d2`, `hql` and `hmd-lsp`. */
  toolchain: boolean;
  /** The remote the extension host runs in, such as `ssh-remote`, or null. */
  remote: string | null;
}

export function checkVersions(facts: VersionFacts): CheckResult {
  const parts = [
    `HyperMarkDown ${facts.extension}`,
    `${facts.appName} ${facts.editor}`,
    `extension host on ${facts.platform}${facts.remote === null ? "" : ` (remote: ${facts.remote})`}`,
    `build for ${facts.target ?? "every platform"}, ${
      facts.toolchain ? "with the bundled toolchain" : "without a bundled toolchain"
    }`,
  ];
  return { check: "Versions", outcome: "info", detail: parts.join("; ") + ".", fix: null };
}
