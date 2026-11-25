/**
 * A card that opens with another language id (issue 0119).
 *
 * The cause was one `files.associations` entry, `"*.hmd": "markdown"`, which
 * took every card away from the `hmd` language with nothing to say so. What
 * is tested: which entries are found, at which scope, what the warning says,
 * that it is said once, and that the fix edits the scope that holds the entry.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import {
  associationMatches,
  describeAssociations,
  findHmdAssociations,
  globToRegExp,
  withoutAssociations,
} from "../src/doctor/associations.js";
import {
  LanguageIdWarning,
  REMOVE_ASSOCIATION,
  RUN_DOCTOR,
  languageIdWarning,
  removeAssociations,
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
  window: { showWarningMessage: unknown };
  commands: { executed: string[] };
};

/** A `files` configuration whose `associations` is `scopes`, recording each update. */
function settings(scopes: {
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

describe("removing the entries", () => {
  beforeEach(() => {
    stub.languages.changed.length = 0;
    stub.workspace.textDocuments = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it("edits the setting at the scope that holds each entry", async () => {
    const updates = settings({
      globalValue: { "*.hmd": "markdown", "*.txt": "plaintext" },
      workspaceValue: { "*.hmd": "markdown" },
    });
    await removeAssociations(
      [
        { scope: "workspace", pattern: "*.hmd", language: "markdown" },
        { scope: "user", pattern: "*.hmd", language: "markdown" },
      ],
      null,
    );
    expect(updates).toEqual([
      { value: { "*.txt": "plaintext" }, target: vscode.ConfigurationTarget.Global },
      { value: undefined, target: vscode.ConfigurationTarget.Workspace },
    ]);
  });

  it("overrides an entry another extension contributes, in the user settings", async () => {
    const updates = settings({});
    await removeAssociations([{ scope: "default", pattern: "*.hmd", language: "markdown" }], null);
    expect(updates).toEqual([
      { value: { "*.hmd": "hmd" }, target: vscode.ConfigurationTarget.Global },
    ]);
  });

  it("gives every open card the language id hmd, without a reload", async () => {
    settings({ globalValue: { "*.hmd": "markdown" } });
    const open = card("/repo/doc/index.hmd", "markdown");
    stub.workspace.textDocuments = [open, card("/repo/README.md", "markdown")];
    await removeAssociations([{ scope: "user", pattern: "*.hmd", language: "markdown" }], null);
    expect(stub.languages.changed).toEqual([[open, "hmd"]]);
  });
});

describe("the warning", () => {
  let shown: { message: string; actions: string[] }[];

  beforeEach(() => {
    shown = [];
    stub.commands.executed.length = 0;
    vi.spyOn(vscode.window, "showWarningMessage").mockImplementation((async (
      message: string,
      ...actions: string[]
    ) => {
      shown.push({ message, actions });
      return RUN_DOCTOR;
    }) as never);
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
    const warning = new LanguageIdWarning();
    const editor = { document: card("/repo/doc/index.hmd", "markdown") } as never;
    await warning.check(editor);
    await warning.check(editor);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.actions).toEqual([REMOVE_ASSOCIATION, RUN_DOCTOR]);
    expect(stub.commands.executed).toContain("hyperMarkdown.doctor");
  });

  it("says nothing about a card with the language id hmd, or another file", async () => {
    settings({});
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "hmd") } as never);
    await warning.check({ document: card("/repo/README.md", "markdown") } as never);
    expect(shown).toHaveLength(0);
  });

  it("offers no removal when no setting causes it", async () => {
    settings({});
    const warning = new LanguageIdWarning();
    await warning.check({ document: card("/repo/doc/index.hmd", "plaintext") } as never);
    expect(shown[0]!.actions).toEqual([RUN_DOCTOR]);
    expect(shown[0]!.message).toContain("changed by hand");
  });
});
