/**
 * A card that opens with another language id (issue 0119).
 *
 * The cause was one `files.associations` entry, `"*.hmd": "markdown"`, which
 * took every card away from the `hmd` language with nothing to say so. What
 * is tested: which entries are found, at which scope, what the warning says,
 * that it is said once, that the fix edits the scope that holds the entry and
 * keeps every other entry, and that it writes nothing until the user confirms.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import {
  associationMatches,
  describeAssociations,
  findHmdAssociations,
  globToRegExp,
  planRemoval,
  withoutAssociations,
} from "../src/doctor/associations.js";
import {
  CHANGE_SETTINGS,
  LanguageIdWarning,
  REMOVE_ASSOCIATION,
  REMOVE_ASSOCIATION_COMMAND,
  RUN_DOCTOR,
  confirmationDetail,
  languageIdWarning,
  removeAssociationCommand,
  writeRemoval,
} from "../src/doctor/languageId.js";

describe("association patterns", () => {
  it("match a file name the way VS Code does", () => {
    expect(associationMatches("*.hmd", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("*.HMD", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("*.{md,hmd}", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("index.hmd", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("*.md", "/repo/doc/index.hmd")).toBe(false);
    expect(associationMatches("*.hmdx", "/repo/doc/index.hmd")).toBe(false);
  });

  it("match a pattern with a slash against the whole path", () => {
    expect(associationMatches("**/doc/*.hmd", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("**/*.hmd", "/repo/doc/index.hmd")).toBe(true);
    expect(associationMatches("**/wiki/*.hmd", "/repo/doc/index.hmd")).toBe(false);
  });

  it("turn a glob into an anchored expression", () => {
    expect(globToRegExp("*.hmd").test("a.hmd")).toBe(true);
    expect(globToRegExp("*.hmd").test("dir/a.hmd")).toBe(false);
    expect(globToRegExp("card?.hmd").test("card1.hmd")).toBe(true);
    expect(globToRegExp("[ab].hmd").test("b.hmd")).toBe(true);
  });
});

describe("finding the entries", () => {
  it("finds an entry at each scope, the one that wins first", () => {
    const found = findHmdAssociations({
      user: { "*.hmd": "markdown", "*.txt": "plaintext" },
      workspace: { "**/*.hmd": "markdown" },
    });
    expect(found).toEqual([
      { scope: "workspace", pattern: "**/*.hmd", language: "markdown" },
      { scope: "user", pattern: "*.hmd", language: "markdown" },
    ]);
  });

  it("ignores an entry that maps to hmd", () => {
    expect(findHmdAssociations({ user: { "*.hmd": "hmd" } })).toEqual([]);
  });

  it("finds an entry that matches only the open card", () => {
    const scopes = { workspaceFolder: { "doc/**": "markdown" } };
    expect(findHmdAssociations(scopes)).toEqual([]);
    expect(findHmdAssociations(scopes, "doc/index.hmd")).toEqual([
      { scope: "workspaceFolder", pattern: "doc/**", language: "markdown" },
    ]);
  });

  it("names each entry and its scope", () => {
    expect(
      describeAssociations([{ scope: "user", pattern: "*.hmd", language: "markdown" }]),
    ).toBe('"*.hmd": "markdown" in the user settings');
  });

  it("leaves the other entries, and deletes an empty setting", () => {
    expect(withoutAssociations({ "*.hmd": "markdown", "*.txt": "plaintext" }, ["*.hmd"])).toEqual({
      "*.txt": "plaintext",
    });
    expect(withoutAssociations({ "*.hmd": "markdown" }, ["*.hmd"])).toBeUndefined();
  });
});

describe("planning the removal", () => {
  it("removes each entry at its own scope, and keeps every unrelated entry at every scope", () => {
    const scopes = {
      user: { "*.hmd": "markdown", "*.txt": "plaintext", "notes/*.hmd": "hmd" },
      workspace: { "**/*.hmd": "markdown", "*.log": "log" },
      workspaceFolder: { "doc/**": "markdown", "*.hmd": "hmd", "*.cfg": "ini" },
    };
    const found = findHmdAssociations(scopes, "doc/index.hmd");
    expect(found.map((entry) => `${entry.scope} ${entry.pattern}`)).toEqual([
      "workspaceFolder doc/**",
      "workspace **/*.hmd",
      "user *.hmd",
    ]);
    expect(planRemoval(found, scopes).writes).toEqual([
      { scope: "user", value: { "*.txt": "plaintext", "notes/*.hmd": "hmd" } },
      { scope: "workspace", value: { "*.log": "log" } },
      { scope: "workspaceFolder", value: { "*.hmd": "hmd", "*.cfg": "ini" } },
    ]);
  });

  it("keeps a pattern that maps .hmd to hmd at one scope while removing it at another", () => {
    const scopes = { user: { "*.hmd": "markdown" }, workspace: { "*.hmd": "hmd" } };
    const plan = planRemoval(findHmdAssociations(scopes), scopes);
    expect(plan.writes).toEqual([{ scope: "user", value: undefined }]);
  });

  it("writes nothing at a scope it has nothing to remove from", () => {
    const scopes = { user: { "*.txt": "plaintext" }, workspace: { "*.hmd": "markdown" } };
    expect(planRemoval(findHmdAssociations(scopes), scopes).writes).toEqual([
      { scope: "workspace", value: undefined },
    ]);
  });

  it("overrides a default in the user settings, in the same write as a user removal", () => {
    const scopes = {
      default: { "*.hmd": "markdown" },
      user: { "*.hmd": "markdown", "*.txt": "plaintext" },
    };
    const plan = planRemoval(findHmdAssociations(scopes), scopes);
    expect(plan.writes).toEqual([
      { scope: "user", value: { "*.txt": "plaintext", "*.hmd": "hmd" } },
    ]);
    expect(plan.changes).toEqual([
      'Remove "*.hmd": "markdown" from the user settings.',
      'Add "*.hmd": "hmd" to the user settings, to override "*.hmd": "markdown" that another extension sets by default.',
    ]);
  });
});

interface Update {
  value: unknown;
  target: unknown;
}

const stub = vscode as unknown as {
  workspace: {
    getConfiguration: unknown;
    textDocuments: unknown[];
  };
  languages: { changed: [unknown, string][] };
  window: { showWarningMessage: unknown; activeTextEditor: unknown };
  commands: { executed: string[] };
};

/** A `files` configuration whose `associations` is `scopes`, recording each update. */
function settings(scopes: {
  defaultValue?: Record<string, unknown>;
  globalValue?: Record<string, unknown>;
  workspaceValue?: Record<string, unknown>;
  workspaceFolderValue?: Record<string, unknown>;
}): Update[] {
  const updates: Update[] = [];
  vi.spyOn(vscode.workspace, "getConfiguration").mockImplementation((() => ({
    get: <T>(_key: string, fallback: T): T => fallback,
    inspect: () => ({ key: "files.associations", ...scopes }),
    update: async (_key: string, value: unknown, target: unknown) => {
      updates.push({ value, target });
    },
  })) as never);
  return updates;
}

function card(path: string, languageId: string): { uri: vscode.Uri; languageId: string } {
  return { uri: vscode.Uri.file(path), languageId };
}

interface Shown {
  message: string;
  options: { modal?: boolean; detail?: string } | undefined;
  actions: string[];
}

/**
 * Record every warning, and answer the modal with `confirm` and the
 * once-per-session warning with `warn`.
 */
function answer(confirm: string | undefined, warn: string | undefined = undefined): Shown[] {
  const shown: Shown[] = [];
  vi.spyOn(vscode.window, "showWarningMessage").mockImplementation((async (
    message: string,
    ...rest: unknown[]
  ) => {
    const options =
      typeof rest[0] === "object" && rest[0] !== null ? (rest.shift() as Shown["options"]) : undefined;
    shown.push({ message, options, actions: rest as string[] });
    return options?.modal === true ? confirm : warn;
  }) as never);
  return shown;
}

describe("the command Open .hmd Files as HyperMarkDown", () => {
  let infos: string[];

  beforeEach(() => {
    stub.languages.changed.length = 0;
    stub.workspace.textDocuments = [];
    stub.commands.executed.length = 0;
    stub.window.activeTextEditor = undefined;
    infos = [];
    vi.spyOn(vscode.window, "showInformationMessage").mockImplementation((async (
      message: string,
    ) => {
      infos.push(message);
      return undefined;
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it("is in the Command Palette under its title", () => {
    const manifest = JSON.parse(
      readFileSync(join(__dirname, "../package.json"), "utf8"),
    ) as {
      contributes: {
        commands: { command: string; title: string; category: string }[];
        menus: { commandPalette: { command: string; when?: string }[] };
      };
    };
    const command = manifest.contributes.commands.find(
      (entry) => entry.command === REMOVE_ASSOCIATION_COMMAND,
    );
    expect(`${command?.category}: ${command?.title}`).toBe(
      "HyperMarkDown: Open .hmd Files as HyperMarkDown",
    );
    const hidden = manifest.contributes.menus.commandPalette.find(
      (entry) => entry.command === REMOVE_ASSOCIATION_COMMAND,
    );
    expect(hidden?.when).not.toBe("false");
  });

  it("shows each entry and its scope in a modal before it writes", async () => {
    const updates = settings({
      globalValue: { "*.hmd": "markdown", "*.txt": "plaintext" },
      workspaceValue: { "**/*.hmd": "markdown" },
    });
    const shown = answer(undefined);
    await removeAssociationCommand();
    expect(shown).toHaveLength(1);
    expect(shown[0]!.options?.modal).toBe(true);
    expect(shown[0]!.actions).toEqual([CHANGE_SETTINGS]);
    expect(shown[0]!.message).toContain("2 entries change");
    expect(shown[0]!.options?.detail).toContain(
      'Remove "**/*.hmd": "markdown" from the workspace settings.',
    );
    expect(shown[0]!.options?.detail).toContain('Remove "*.hmd": "markdown" from the user settings.');
    expect(shown[0]!.options?.detail).toContain("Every other files.associations entry is kept.");
    expect(updates).toEqual([]);
  });

  it("writes nothing, and changes no language id, when the modal is cancelled", async () => {
    const updates = settings({ globalValue: { "*.hmd": "markdown" } });
    stub.workspace.textDocuments = [card("/repo/doc/index.hmd", "markdown")];
    answer(undefined);
    await removeAssociationCommand();
    expect(updates).toEqual([]);
    expect(stub.languages.changed).toEqual([]);
  });

  it("writes only on Change the Settings, and keeps the unrelated entries", async () => {
    const updates = settings({
      globalValue: { "*.hmd": "markdown", "*.txt": "plaintext" },
      workspaceValue: { "*.hmd": "markdown" },
      workspaceFolderValue: { "*.hmd": "hmd", "*.cfg": "ini" },
    });
    const open = card("/repo/doc/index.hmd", "markdown");
    stub.workspace.textDocuments = [open, card("/repo/README.md", "markdown")];
    answer(CHANGE_SETTINGS);
    await removeAssociationCommand();
    expect(updates).toEqual([
      { value: { "*.txt": "plaintext" }, target: vscode.ConfigurationTarget.Global },
      { value: undefined, target: vscode.ConfigurationTarget.Workspace },
    ]);
    expect(stub.languages.changed).toEqual([[open, "hmd"]]);
  });

  it("overrides an entry another extension contributes, in the user settings, after confirmation", async () => {
    const updates = settings({ defaultValue: { "*.hmd": "markdown" }, globalValue: { "*.txt": "plaintext" } });
    answer(CHANGE_SETTINGS);
    await removeAssociationCommand();
    expect(updates).toEqual([
      { value: { "*.txt": "plaintext", "*.hmd": "hmd" }, target: vscode.ConfigurationTarget.Global },
    ]);
  });

  it("says there is nothing to change, and shows no modal and writes nothing", async () => {
    const updates = settings({ globalValue: { "*.txt": "plaintext", "*.hmd": "hmd" } });
    const shown = answer(CHANGE_SETTINGS);
    await removeAssociationCommand();
    expect(shown).toEqual([]);
    expect(updates).toEqual([]);
    expect(infos).toEqual([expect.stringContaining("nothing to change")]);
  });

  it("with no entry, gives an open card the language id hmd, and says the settings are not changed", async () => {
    const updates = settings({});
    const open = card("/repo/doc/index.hmd", "plaintext");
    stub.workspace.textDocuments = [open];
    await removeAssociationCommand();
    expect(updates).toEqual([]);
    expect(stub.languages.changed).toEqual([[open, "hmd"]]);
    expect(infos).toEqual([expect.stringContaining("the settings are not changed")]);
  });

  it("writes the plan it is handed, and nothing else", async () => {
    const updates = settings({});
    await writeRemoval({ changes: [], writes: [{ scope: "workspaceFolder", value: { a: "b" } }] }, null);
    expect(updates).toEqual([{ value: { a: "b" }, target: vscode.ConfigurationTarget.WorkspaceFolder }]);
  });

  it("lists each change in the confirmation", () => {
    expect(
      confirmationDetail({ changes: ["Remove x.", "Remove y."], writes: [] }).split("\n").slice(0, 2),
    ).toEqual(["Remove x.", "Remove y."]);
  });
});

describe("the warning", () => {
  beforeEach(() => {
    stub.commands.executed.length = 0;
    stub.languages.changed.length = 0;
    stub.workspace.textDocuments = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it("names the setting that causes it", () => {
    expect(
      languageIdWarning("index.hmd", "markdown", [
        { scope: "user", pattern: "*.hmd", language: "markdown" },
      ]),
    ).toContain('files.associations maps it there: "*.hmd": "markdown" in the user settings');
  });

  it("is shown once per session, with both buttons", async () => {
    settings({ globalValue: { "*.hmd": "markdown" } });
    const shown = answer(undefined, RUN_DOCTOR);
    const warning = new LanguageIdWarning();
    const editor = { document: card("/repo/doc/index.hmd", "markdown") } as never;
    await warning.check(editor);
    await warning.check(editor);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.actions).toEqual([REMOVE_ASSOCIATION, RUN_DOCTOR]);
    expect(stub.commands.executed).toContain("hyperMarkdown.doctor");
  });

  it("leads its Remove button to the same confirmation, and writes nothing when it is cancelled", async () => {
    const updates = settings({ globalValue: { "*.hmd": "markdown" } });
    const shown = answer(undefined, REMOVE_ASSOCIATION);
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "markdown") } as never);
    expect(shown).toHaveLength(2);
    expect(shown[1]!.options?.modal).toBe(true);
    expect(shown[1]!.actions).toEqual([CHANGE_SETTINGS]);
    expect(updates).toEqual([]);
  });

  it("writes through its Remove button only once the change is confirmed", async () => {
    const updates = settings({ globalValue: { "*.hmd": "markdown" } });
    answer(CHANGE_SETTINGS, REMOVE_ASSOCIATION);
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "markdown") } as never);
    expect(updates).toEqual([{ value: undefined, target: vscode.ConfigurationTarget.Global }]);
  });

  it("says nothing about a card with the language id hmd, or another file", async () => {
    settings({});
    const shown = answer(undefined);
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "hmd") } as never);
    await warning.check({ document: card("/repo/README.md", "markdown") } as never);
    expect(shown).toHaveLength(0);
  });

  it("offers no removal when no setting causes it", async () => {
    settings({});
    const shown = answer(undefined);
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "plaintext") } as never);
    expect(shown[0]!.actions).toEqual([RUN_DOCTOR]);
    expect(shown[0]!.message).toContain("changed by hand");
  });
});
