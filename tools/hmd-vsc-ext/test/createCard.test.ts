/**
 * Create the card a red link points at (HMD-0021, rendering the IR).
 *
 * The path the action writes must be the path the link then resolves to, so
 * every derivation below is checked twice: once as a string, and once by
 * loading a vault that holds the new card and asking the core's resolver.
 */

import { mkdtemp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import { MemoryHost, Workspace, parseTarget } from "@hypermarkdown/core";

import { VaultCatalog } from "../src/catalog.js";
import { cardPathFor, createCard } from "../src/commands/createCard.js";
import { nodeFileSystem } from "./stubs/fs.js";

/** The path derived for `target`, or the reason it was refused. */
function derive(source: string, target: string): string {
  const result = cardPathFor(source, target);
  return "rel" in result ? result.rel : `refused: ${result.refused}`;
}

/**
 * Load a vault holding `source` and the card derived for `target`, and
 * return what the link resolves to from `source`.
 */
async function resolvesTo(source: string, target: string): Promise<string | null> {
  const result = cardPathFor(source, target);
  if (!("rel" in result)) throw new Error(result.refused);
  const workspace = await Workspace.load(
    MemoryHost.from({ [source]: "# Source\n", [result.rel]: "# Created\n" }),
  );
  return workspace.resolve(source, parseTarget(target).pageRef).path;
}

describe("create-card path derivation", () => {
  it("puts a bare name beside the card that links to it", () => {
    expect(derive("specs/auth/login.hmd", "tokens")).toBe("specs/auth/tokens.hmd");
    expect(derive("specs/auth/login.hmd", "sub/new")).toBe("specs/auth/sub/new.hmd");
  });

  it("puts an absolute name at the root", () => {
    expect(derive("specs/auth/login.hmd", "/shared/tokens")).toBe("shared/tokens.hmd");
  });

  it("puts ./sibling beside the linking card", () => {
    expect(derive("specs/auth/login.hmd", "./sibling")).toBe("specs/auth/sibling.hmd");
    expect(derive("login.hmd", "./sibling")).toBe("sibling.hmd");
  });

  it("puts ./sub/new in a folder below the linking card", () => {
    expect(derive("specs/auth/login.hmd", "./sub/new")).toBe("specs/auth/sub/new.hmd");
  });

  it("puts ../up in the folder above the linking card", () => {
    expect(derive("specs/auth/login.hmd", "../up")).toBe("specs/up.hmd");
    expect(derive("specs/auth/login.hmd", "../../top/x")).toBe("top/x.hmd");
  });

  it("normalises . and .. inside a relative target", () => {
    expect(derive("specs/auth/login.hmd", "./a/../b/./c")).toBe("specs/auth/b/c.hmd");
  });

  it("refuses a relative target that leaves the namespace root", () => {
    expect(derive("a.hmd", "../up")).toMatch(/^refused: .*outside the namespace root.*HMD003/);
    expect(derive("specs/a.hmd", "../../escapes-root")).toMatch(/^refused: .*HMD003/);
    expect(derive("specs/a.hmd", "./../../x")).toMatch(/^refused: .*HMD003/);
  });

  it("strips a heading, block, or display text from the target", () => {
    expect(derive("specs/a.hmd", "page#Section")).toBe("specs/page.hmd");
    expect(derive("specs/a.hmd", "./page#Section")).toBe("specs/page.hmd");
    expect(derive("specs/a.hmd", "../page#^block-1")).toBe("page.hmd");
    expect(derive("specs/a.hmd", "./page#Section|Shown")).toBe("specs/page.hmd");
  });

  it("keeps an extension the target writes, and adds .hmd otherwise", () => {
    expect(derive("specs/a.hmd", "./notes.md")).toBe("specs/notes.md");
    expect(derive("specs/a.hmd", "./v1.2")).toBe("specs/v1.2.hmd");
  });

  it("creates the folder note for a target that names a folder", () => {
    expect(derive("specs/a.hmd", "./sub/")).toBe("specs/sub/index.hmd");
    expect(derive("specs/auth/a.hmd", "../")).toBe("specs/index.hmd");
    expect(derive("specs/a.hmd", "./")).toBe("specs/index.hmd");
    expect(derive("specs/a.hmd", "..")).toMatch(/^refused:/); // not relative: malformed
    expect(derive("specs/auth/a.hmd", "./x/..")).toBe("specs/auth/index.hmd");
    expect(derive("specs/a.hmd", "sub/")).toBe("specs/sub/index.hmd");
    expect(derive("specs/a.hmd", "/shared/")).toBe("shared/index.hmd");
    expect(derive("specs/a.hmd", "/")).toBe("index.hmd");
  });

  it("refuses a target the grammar calls malformed", () => {
    expect(derive("a.hmd", "a/../b")).toMatch(/^refused:/);
    expect(derive("a.hmd", "#Section")).toMatch(/^refused:/);
    expect(derive("a.hmd", "")).toMatch(/^refused:/);
    expect(derive("a.hmd", "a\\b")).toMatch(/^refused:/);
  });
});

describe("the created card is the one the link resolves to", () => {
  const cases: Array<[string, string]> = [
    ["specs/auth/login.hmd", "tokens"],
    ["specs/auth/login.hmd", "/shared/tokens"],
    ["specs/auth/login.hmd", "./sibling"],
    ["specs/auth/login.hmd", "./sub/new"],
    ["specs/auth/login.hmd", "../up"],
    ["specs/auth/login.hmd", "../../top/x"],
    ["specs/auth/login.hmd", "./a/../b/./c"],
    ["specs/a.hmd", "./page#Section"],
    ["specs/a.hmd", "../page#^block-1"],
    ["specs/a.hmd", "./notes.md"],
    ["specs/a.hmd", "./v1.2"],
    ["specs/a.hmd", "./sub/"],
    ["specs/auth/a.hmd", "../"],
    ["specs/a.hmd", "./"],
    ["specs/auth/a.hmd", "./x/.."],
    ["specs/a.hmd", "/shared/"],
  ];

  for (const [source, target] of cases) {
    it(`[[${target}]] from ${source}`, async () => {
      expect(await resolvesTo(source, target)).toBe(derive(source, target));
    });
  }
});

describe("creating the card in a vault", () => {
  const stub = vscode as unknown as {
    workspace: {
      fs: unknown;
      workspaceFolders: { uri: unknown; name: string; index: number }[] | undefined;
      applyEdit: (edit: vscode.WorkspaceEdit) => Promise<boolean>;
    };
    window: { showWarningMessage: (...args: unknown[]) => unknown };
  };

  let folder: string;
  let catalog: VaultCatalog;

  async function write(path: string, text: string): Promise<void> {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), text, "utf8");
  }

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "hmd-create-"));
    await write(".hmd/config.toml", 'location_path = "."\n');
    await write("specs/auth/login.hmd", "# Login\n");
    await write("specs/taken.hmd", "# Taken\n");
    // A card extension, but not UTF-8: on disk, and not in the index (HMD019).
    await mkdir(join(folder, "specs"), { recursive: true });
    await writeFile(join(folder, "specs/binary.hmd"), Buffer.from([0xff, 0xfe, 0x00]));
    await write("inner/.hmd/config.toml", 'location_path = "."\n');
    await write("inner/card.hmd", "# Inner\n");
    stub.workspace.fs = nodeFileSystem;
    stub.workspace.workspaceFolders = [{ uri: vscode.Uri.file(folder), name: "v", index: 0 }];
    catalog = new VaultCatalog(vscode.Uri.file("/ext"));
    await catalog.initialize();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    catalog.dispose();
    stub.workspace.workspaceFolders = undefined;
    stub.workspace.fs = undefined;
    await rm(folder, { recursive: true, force: true });
  });

  async function attempt(target: string): Promise<{ edits: unknown[][]; warnings: string[] }> {
    const edits: unknown[][] = [];
    const warnings: string[] = [];
    vi.spyOn(stub.workspace, "applyEdit").mockImplementation(async (edit) => {
      edits.push(...(edit as unknown as { operations: unknown[][] }).operations);
      return true;
    });
    vi.spyOn(stub.window, "showWarningMessage").mockImplementation((message: unknown) => {
      warnings.push(String(message));
      return undefined;
    });
    const source = await catalog.openCard(vscode.Uri.file(join(folder, "specs/auth/login.hmd")));
    expect(source).not.toBeNull();
    await createCard(catalog, source, target);
    return { edits, warnings };
  }

  it("creates ../../top/x with its folders, never overwriting", async () => {
    const { edits, warnings } = await attempt("../../top/x");
    expect(warnings).toEqual([]);
    const create = edits.find((op) => op[0] === "createFile")!;
    expect(String(create[1])).toBe(vscode.Uri.file(join(folder, "top/x.hmd")).toString());
    expect(create[2]).toEqual({ overwrite: false, ignoreIfExists: false });
    expect(edits.find((op) => op[0] === "insert")?.[3]).toBe("# X\n");
    // The folder the card goes in exists before the edit creates the file.
    expect((await stat(join(folder, "top"))).isDirectory()).toBe(true);
  });

  it("refuses a target that escapes the namespace root", async () => {
    const { edits, warnings } = await attempt("../../../escapes-root");
    expect(edits).toEqual([]);
    expect(warnings.join("\n")).toMatch(/outside the namespace root.*HMD003/);
  });

  it("refuses a target inside a nested vault", async () => {
    const { edits, warnings } = await attempt("../../inner/new");
    expect(edits).toEqual([]);
    expect(warnings.join("\n")).toMatch(/HMD003/);
  });

  it("does not overwrite a card that is already there", async () => {
    const { edits, warnings } = await attempt("../taken");
    expect(edits).toEqual([]);
    expect(warnings.join("\n")).toMatch(/already exists/);
  });

  it("does not overwrite a file the index does not hold", async () => {
    const { edits, warnings } = await attempt("../binary");
    expect(edits).toEqual([]);
    expect(warnings.join("\n")).toMatch(/already exists/);
  });
});
