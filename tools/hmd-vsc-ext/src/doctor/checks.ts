/**
 * The checks of **HyperMarkDown: Doctor** (issue 0119).
 *
 * Each check is a function from facts to one result. The facts are gathered
 * from the editor in `command.ts`; the functions here are free of the
 * `vscode` API, so each one is tested for every result it can give.
 *
 * A result has one of five outcomes:
 *
 * - **Passed**: the component works correctly.
 * - **Warning**: optional functionality is unavailable or degraded.
 * - **Failed**: expected functionality is broken.
 * - **Information**: a valid state of the environment.
 * - **Skipped**: the check cannot or must not be performed.
 *
 * A Failed or a Warning result must say what failed, why it matters, and how
 * to resolve it. The type requires the three fields, and the constructors
 * below refuse an empty one, so a check cannot leave one out. A fix is a
 * command and its arguments, offered only where applying it is safe, and the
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

export type Outcome = "passed" | "warning" | "failed" | "information" | "skipped";

export interface Fix {
  /** The button's label. */
  label: string;
  command: string;
  args?: unknown[];
}

/** A check that works, or a state that is valid. */
export interface Fine {
  check: string;
  outcome: "passed" | "information";
  /** One or more sentences: what was found. */
  detail: string;
  /**
   * Always null on Passed. Information may offer a next step, such as
   * **Initialize Vault…**, which the user is free to ignore.
   */
  fix: Fix | null;
}

/** Something that does not work. Every field is required and never empty. */
export interface Problem {
  check: string;
  outcome: "failed" | "warning";
  /** What failed. */
  what: string;
  /** Why it matters: what the user loses. */
  why: string;
  /** How to resolve it, in words, whether or not there is a fix button. */
  resolve: string;
  /** The automated fix, when applying it is safe. */
  fix: Fix | null;
}

/** A check that was not performed. */
export interface Skipped {
  check: string;
  outcome: "skipped";
  /** Why the check was not performed. */
  reason: string;
  /** What would let it run, or null when nothing would. */
  resolve: string | null;
  fix: Fix | null;
}

export type CheckResult = Fine | Problem | Skipped;

/** Refuses a missing or empty field, so a result that says nothing cannot be built. */
function required(field: string, value: string, check: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`The Doctor's check "${check}" gave an empty "${field}".`);
  }
  return value;
}

export function passed(check: string, detail: string): Fine {
  return { check, outcome: "passed", detail: required("detail", detail, check), fix: null };
}

export function information(check: string, detail: string, fix: Fix | null = null): Fine {
  return { check, outcome: "information", detail: required("detail", detail, check), fix };
}

interface ProblemFields {
  what: string;
  why: string;
  resolve: string;
  fix: Fix | null;
}

function problem(check: string, outcome: Problem["outcome"], fields: ProblemFields): Problem {
  return {
    check,
    outcome,
    what: required("what", fields.what, check),
    why: required("why", fields.why, check),
    resolve: required("resolve", fields.resolve, check),
    fix: fields.fix,
  };
}

export function failed(check: string, fields: ProblemFields): Problem {
  return problem(check, "failed", fields);
}

export function warning(check: string, fields: ProblemFields): Problem {
  return problem(check, "warning", fields);
}

export function skipped(
  check: string,
  fields: { reason: string; resolve: string | null; fix: Fix | null },
): Skipped {
  return {
    check,
    outcome: "skipped",
    reason: required("reason", fields.reason, check),
    resolve: fields.resolve === null ? null : required("resolve", fields.resolve, check),
    fix: fields.fix,
  };
}

/** The fix that opens the Settings editor on one setting. */
function openSetting(label: string, query: string): Fix {
  return { label, command: "workbench.action.openSettings", args: [query] };
}

export const MANAGE_TRUST: Fix = { label: "Manage Workspace Trust", command: "workbench.trust.manage" };

/** The reason every check that would run a program gives in an untrusted workspace. */
export const UNTRUSTED_REASON = "The workspace is not trusted; programs are not run.";
const UNTRUSTED_RESOLVE =
  "Trust the workspace if you trust its contents, and run the Doctor again.";

/** The Skipped result of a check that would have run a program. */
export function skippedUntrusted(check: string): Skipped {
  return skipped(check, { reason: UNTRUSTED_REASON, resolve: UNTRUSTED_RESOLVE, fix: MANAGE_TRUST });
}

// -- Language id -------------------------------------------------------------

export interface LanguageIdFacts {
  /** The active `.hmd` file, or null when none is open. */
  card: { name: string; languageId: string; uri: unknown } | null;
  /** Every `files.associations` entry that maps a `.hmd` file to another language. */
  associations: readonly Association[];
}

const LANGUAGE_ID_WHY =
  "Links, hover, Go to Definition, the cell lenses and the language server work only on the language id hmd.";

/**
 * Failed whenever a card has, or will get, another language id: opening a
 * card as HyperMarkDown is what the extension is for. Passed otherwise, with
 * or without a card, because the settings are checked either way.
 */
export function checkLanguageId(facts: LanguageIdFacts): CheckResult {
  const check = "Language id";
  const { card, associations } = facts;
  const args = card === null ? [] : [card.uri];
  const fromSettings = associations.length > 0;
  const fix: Fix = {
    label: fromSettings ? REMOVE_ASSOCIATION : "Open .hmd Files as HyperMarkDown",
    command: REMOVE_ASSOCIATION_COMMAND,
    args,
  };
  const cause = `The setting files.associations maps .hmd files to another language: ${describeAssociations(associations)}.`;
  const resolveSettings =
    "Run HyperMarkDown: Open .hmd Files as HyperMarkDown. It shows each entry and its scope, and removes them only after you confirm. Other files.associations entries are kept.";

  if (card !== null && card.languageId !== HMD_LANGUAGE) {
    return failed(check, {
      what:
        `${card.name} has the language id "${card.languageId}", not "${HMD_LANGUAGE}". ` +
        (fromSettings ? cause : "Its language mode was changed by hand or by another extension."),
      why: LANGUAGE_ID_WHY,
      resolve: fromSettings
        ? resolveSettings
        : "Run HyperMarkDown: Open .hmd Files as HyperMarkDown, or choose HyperMarkDown with Change Language Mode.",
      fix,
    });
  }
  if (fromSettings) {
    return failed(check, {
      what: cause,
      why: `Every .hmd file opens with another language id. ${LANGUAGE_ID_WHY}`,
      resolve: resolveSettings,
      fix,
    });
  }
  return passed(
    check,
    (card === null
      ? "No .hmd file is active."
      : `${card.name} has the language id "${HMD_LANGUAGE}".`) +
      " No files.associations entry maps .hmd files to another language.",
  );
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

const UNCLAIMED_WHY =
  "The extension reads a card only inside a vault, so the links of this card do not resolve, and it has no diagnostics and no graph.";

/**
 * With no card open, there is nothing to claim, and a window with no vault
 * or no folder is a valid state: Information. A card that is open and that
 * no vault claims is Failed: the user opened a card, and reading cards is the
 * extension's expected function, which is broken for that card.
 */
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

  if (facts.card !== null) {
    if (facts.claim !== null) {
      return passed(check, `${facts.card} is read by ${describeVault(facts.claim)}.`);
    }
    switch (facts.unclaimed) {
      case "refused":
        return failed(check, {
          what: `${facts.card} has a vault, but its .hmd/config.toml was refused, so the vault is not opened.`,
          why: UNCLAIMED_WHY,
          resolve: "Correct .hmd/config.toml. The Vault configuration row quotes why it was refused.",
          fix: null,
        });
      case "outside":
        return failed(check, {
          what: `${facts.card} is not in a folder of this workspace.`,
          why: UNCLAIMED_WHY,
          resolve: "Open the folder that holds the card, with File: Open Folder, or add it to the workspace.",
          fix: null,
        });
      default:
        return failed(check, {
          what: `Vault not found for ${facts.card}: no .hmd/ directory above it. A vault is the directory that holds .hmd/.`,
          why: UNCLAIMED_WHY,
          resolve: facts.trusted
            ? "Run HyperMarkDown: Initialize Vault, and choose the directory that holds your cards."
            : "Initializing a vault needs a trusted workspace. Trust the workspace, then run HyperMarkDown: Initialize Vault.",
          fix: facts.trusted ? initialize : MANAGE_TRUST,
        });
    }
  }

  if (facts.loaded.length > 0) {
    return information(
      check,
      `No .hmd file is active. This window has opened ${facts.loaded.map(describeVault).join("; ")}.`,
    );
  }
  if (!facts.hasFolder) {
    return information(
      check,
      "No .hmd file is active, and no folder is open. The extension reads cards only in an open folder.",
    );
  }
  return information(
    check,
    "No .hmd file is active, and this window has opened no vault: the workspace folder holds no .hmd/ directory. A vault is opened when a card in it is opened." +
      (facts.trusted ? "" : " Initializing a vault needs a trusted workspace."),
    initialize,
  );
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
    return information(check, "No .hmd/ directory was found, so there is no configuration to read.");
  }
  if (!facts.exists) {
    return passed(
      check,
      `${facts.path} does not exist, so the vault is read with the default configuration.`,
    );
  }
  if (facts.error !== null) {
    return failed(check, {
      what: `${facts.path} was refused: ${facts.error}`,
      why: "The vault is not opened, so none of its cards is read.",
      resolve: "Open the file and correct what the message names.",
      fix: { label: "Open config.toml", command: "vscode.open", args: [facts.uri] },
    });
  }
  return passed(check, `${facts.path} is read without an error.`);
}

// -- Workspace trust ---------------------------------------------------------

/**
 * Not trusting a workspace is the user's choice, and a valid one, so it is
 * Information and never Failed: the Doctor does not press anyone to trust a
 * workspace. The rows that need trust say Skipped on their own.
 */
export function checkTrust(facts: { trusted: boolean }): CheckResult {
  const check = "Workspace trust";
  return facts.trusted
    ? passed(check, "The workspace is trusted.")
    : information(
        check,
        "The workspace is not trusted. HQL cells do not run, the language server does not start, and the Doctor runs no program. The preview, the graph and the diagnostics work.",
        MANAGE_TRUST,
      );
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

const SERVER_WHY =
  "Without it, a link that names no card is not coloured as broken, and hover and Go to Definition do not work on links.";

/**
 * The extension works without the language server, so a server that cannot
 * be had is a Warning. One that is enabled, found and trusted but is not
 * running is Failed: it was expected to run.
 */
export function checkLanguageServer(facts: LanguageServerFacts): CheckResult {
  const check = "Language server";
  if (!facts.enabled) {
    return information(
      check,
      "hyperMarkdown.languageServer.enabled is off, so the language server is not started. " +
        SERVER_WHY,
      openSetting("Open the Setting", "hyperMarkdown.languageServer.enabled"),
    );
  }
  if (!facts.trusted) return skippedUntrusted(check);
  if (facts.virtual) {
    return warning(check, {
      what: "The language server does not start in a virtual workspace, which has no disk to read.",
      why: SERVER_WHY,
      resolve: "Open the folder from the local disk to use the language server.",
      fix: null,
    });
  }
  const pathSetting = openSetting("Open the Setting", "hyperMarkdown.languageServer.path");
  if (!facts.located.found) {
    return warning(check, {
      what: `hmd-lsp was not found: ${facts.located.reason}.`,
      why: SERVER_WHY,
      resolve:
        "Install hmd-lsp on PATH, or name it in the setting hyperMarkdown.languageServer.path, and reload the window.",
      fix: pathSetting,
    });
  }
  const where = `${facts.located.command}, found through ${SOURCE_NAMES[facts.located.source]}`;
  const version = facts.version === null ? "" : `, version ${facts.version}`;
  if (!facts.running) {
    return failed(check, {
      what:
        `hmd-lsp is at ${where}${version}, and it is not running` +
        (facts.startError === null ? "." : `: ${facts.startError}.`),
      why: SERVER_WHY,
      resolve:
        "Check that the program runs from a terminal, or name a working one in hyperMarkdown.languageServer.path, and reload the window. The HyperMarkDown output channel holds the log.",
      fix: pathSetting,
    });
  }
  return passed(check, `hmd-lsp is running from ${where}${version}.`);
}

// -- Semantic highlighting ---------------------------------------------------

/**
 * Off is a Warning: the colours of the language server are optional, and
 * they are lost. `configuredByTheme` is the editor's default, and a valid
 * state: Information.
 */
export function checkSemanticHighlighting(facts: { value: unknown }): CheckResult {
  const check = "Semantic highlighting";
  const fix = openSetting("Open the Setting", "@lang:hmd editor.semanticHighlighting.enabled");
  if (facts.value === false) {
    return warning(check, {
      what: "editor.semanticHighlighting.enabled is off for hmd.",
      why: "The colours the language server sends, such as the colour of a broken link, are not shown.",
      resolve: "Set editor.semanticHighlighting.enabled to true for the hmd language.",
      fix,
    });
  }
  if (facts.value === "configuredByTheme") {
    return information(
      check,
      'editor.semanticHighlighting.enabled is "configuredByTheme" for hmd, the default, so the colour theme decides whether the colours of the language server are shown.',
    );
  }
  return passed(check, "editor.semanticHighlighting.enabled is on for hmd.");
}

// -- hql, d2, merman-cli and len ---------------------------------------------

/** Where a program was found, and the version it printed. */
export type Probe =
  | { found: true; command: string; source: "setting" | "bundled" | "PATH"; version: string | null }
  | {
      found: false;
      reason: string;
      /** True when the setting names a program, and that program cannot be run. */
      configured: boolean;
    }
  /** The probe ran nothing, because the workspace is not trusted. */
  | { found: null; refused: "untrusted" };

export interface ProgramFacts {
  /** The program's name, as the report heads its row. */
  name: "hql" | "d2" | "merman-cli" | "len";
  /** What the program does, in a few words. */
  purpose: string;
  /** What the user loses without it. */
  without: string;
  /** The setting that names the program. */
  setting: string;
  probe: Probe;
}

/**
 * HQL cells and diagrams are optional, so a program found nowhere is a
 * Warning. A setting that names a program that cannot be run is Failed: the
 * user asked for that program, and it is broken.
 */
export function checkProgram(facts: ProgramFacts): CheckResult {
  const check = facts.name;
  const probe = facts.probe;
  if (probe.found === null) return skippedUntrusted(check);
  const fix = openSetting(`Open ${facts.setting}`, facts.setting);
  if (!probe.found) {
    const fields = {
      what: `${facts.purpose} was not found: ${probe.reason}.`,
      why: facts.without,
      resolve: probe.configured
        ? `Correct the path in ${facts.setting}, or clear it to use the bundled program or the one on PATH.`
        : `Install ${facts.name} on PATH, or name it in ${facts.setting}.`,
      fix,
    };
    return probe.configured ? failed(check, fields) : warning(check, fields);
  }
  const source =
    probe.source === "setting"
      ? `the setting ${facts.setting}`
      : probe.source === "bundled"
        ? "the build of this extension"
        : "PATH";
  const version = probe.version === null ? "" : `, version ${probe.version}`;
  return passed(check, `${facts.purpose} is ${probe.command}, found through ${source}${version}.`);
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
  /** Whether this build carries the toolchain: `d2`, `merman-cli`, `hql`, `hmd-lsp` and `len`. */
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
  return information("Versions", parts.join("; ") + ".");
}

// -- A check that threw ------------------------------------------------------

/** The row of a check that threw while its facts were gathered. */
export function checkCrashed(check: string, error: unknown, rerun: Fix): Problem {
  return failed(check, {
    what: `The check itself failed: ${error instanceof Error ? error.message : String(error)}`,
    why: `The report cannot say whether ${check} works.`,
    resolve:
      "Run the Doctor again. If the check fails again, copy the report into a bug report.",
    fix: rerun,
  });
}
