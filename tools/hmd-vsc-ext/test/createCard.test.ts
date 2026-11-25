/**
 * Create the card a red link points at (HMD-0021, rendering the IR).
 *
 * The path the action writes must be the path the link then resolves to, so
 * every derivation below is checked twice: once as a string, and once by
 * loading a vault that holds the new card and asking the core's resolver.
 *
 * The action is idempotent: a link that resolves opens its card, a file
 * already at the path opens with a message, and an ambiguous link names its
 * candidates. None of them writes, and the tests assert that the bytes on disk
 * are unchanged.
 */

import { readFileSync, readdirSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import { MemoryHost, Workspace, parseTarget } from "@hypermarkdown/core";

import { VaultCatalog } from "../src/catalog.js";
import { cardPathFor, createCard, planCard, type CardPlan } from "../src/commands/createCard.js";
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

/** The plan for `target` from `source` in a vault holding `files`. */
async function planIn(
  files: Record<string, string | Uint8Array>,
  source: string,
  target: string,
): Promise<{ plan: CardPlan; workspace: Workspace }> {
  const workspace = await Workspace.load(MemoryHost.from(files));
  const plan = await planCard(
    (from, pageRef) => workspace.resolve(from, pageRef),
    (rel) => workspace.hasDirectory(rel),
    source,
    target,
  );
  return { plan, workspace };
}

/**
 * Plan `target` in `files`, and when the plan creates a card, load the vault
 * again with that card added and return what the link then resolves to.
 */
async function createdIn(
  files: Record<string, string | Uint8Array>,
  source: string,
  target: string,
): Promise<{ rel: string; resolvesTo: string | null }> {
  const { plan } = await planIn(files, source, target);
  if (plan.action !== "create") throw new Error(`expected a card to create, got ${JSON.stringify(plan)}`);
  const after = await Workspace.load(MemoryHost.from({ ...files, [plan.rel]: "# Created\n" }));
  return { rel: plan.rel, resolvesTo: after.resolve(source, parseTarget(target).pageRef).path };
}

describe("the plan for a link that already resolves", () => {
  const vault = {
    "index.hmd": "# Home\n",
    "specs/index.hmd": "# Specs\n",
    "specs/a.hmd": "# A\n",
    "specs/taken.hmd": "# Taken\n",
    "specs/sub/index.hmd": "# Sub\n",
    "specs/sub/leaf.hmd": "# Leaf\n",
    "shared/tokens.hmd": "# Tokens\n",
  };

  const cases: Array<[string, string, string]> = [
    ["specs/a.hmd", "taken", "specs/taken.hmd"],
    ["specs/a.hmd", "./taken#Taken", "specs/taken.hmd"],
    ["specs/sub/leaf.hmd", "../taken", "specs/taken.hmd"],
    ["specs/a.hmd", "/shared/tokens", "shared/tokens.hmd"],
    ["specs/a.hmd", "tokens", "shared/tokens.hmd"], // reached by the recursive search
    ["specs/a.hmd", "./", "specs/index.hmd"],
    ["specs/sub/leaf.hmd", "../", "specs/index.hmd"],
    ["specs/a.hmd", "sub/", "specs/sub/index.hmd"],
    ["specs/a.hmd", "./sub/", "specs/sub/index.hmd"],
    ["specs/a.hmd", "sub", "specs/sub/index.hmd"],
    ["specs/a.hmd", "./sub", "specs/sub/index.hmd"],
    ["specs/a.hmd", "/", "index.hmd"],
  ];

  for (const [source, target, card] of cases) {
    it(`opens ${card} for [[${target}]] from ${source}`, async () => {
      expect((await planIn(vault, source, target)).plan).toEqual({ action: "open", rel: card });
    });
  }
});

describe("the plan for a folder target", () => {
  it("creates the folder note for [[./]], [[../]], [[sub/]], and [[./sub/]]", async () => {
    const vault = { "specs/auth/a.hmd": "# A\n" };
    for (const [target, rel] of [
      ["./", "specs/auth/index.hmd"],
      ["../", "specs/index.hmd"],
      ["sub/", "specs/auth/sub/index.hmd"],
      ["./sub/", "specs/auth/sub/index.hmd"],
      ["../../", "index.hmd"],
    ] as const) {
      expect(await createdIn(vault, "specs/auth/a.hmd", target)).toEqual({ rel, resolvesTo: rel });
    }
  });

  it("creates sub.hmd for [[sub]] when there is no folder sub/", async () => {
    const vault = { "specs/a.hmd": "# A\n" };
    expect(await createdIn(vault, "specs/a.hmd", "sub")).toEqual({
      rel: "specs/sub.hmd",
      resolvesTo: "specs/sub.hmd",
    });
  });

  it("creates the folder note for [[sub]] and [[./sub]] when the folder sub/ exists without one", async () => {
    const vault = { "specs/a.hmd": "# A\n", "specs/sub/leaf.hmd": "# Leaf\n" };
    for (const target of ["sub", "./sub", "/specs/sub"]) {
      expect(await createdIn(vault, "specs/a.hmd", target)).toEqual({
        rel: "specs/sub/index.hmd",
        resolvesTo: "specs/sub/index.hmd",
      });
    }
  });

  it("keeps an extension the target writes, even beside a folder of that name", async () => {
    const vault = { "specs/a.hmd": "# A\n", "specs/sub/leaf.hmd": "# Leaf\n" };
    expect(await createdIn(vault, "specs/a.hmd", "./sub.hmd")).toEqual({
      rel: "specs/sub.hmd",
      resolvesTo: "specs/sub.hmd",
    });
  });
});

describe("the plan for a link that cannot simply be created", () => {
  it("names the candidates of an ambiguous link and creates nothing", async () => {
    const vault = { "src/a.hmd": "# A\n", "x/dup.hmd": "# X\n", "y/dup/index.hmd": "# Y\n" };
    expect((await planIn(vault, "src/a.hmd", "dup")).plan).toEqual({
      action: "ambiguous",
      candidates: ["x/dup.hmd", "y/dup/index.hmd"],
    });
  });

  it("refuses a link through a nested vault", async () => {
    const vault = { "a.hmd": "# A\n", "inner/.hmd/config.toml": "", "inner/b.hmd": "# B\n" };
    const { plan } = await planIn(vault, "a.hmd", "./inner/new");
    expect(plan.action).toBe("refuse");
    expect((plan as { reason: string }).reason).toMatch(/HMD003/);
  });

  it("refuses while the index is still loading", async () => {
    const plan = await planCard(() => null, () => false, "a.hmd", "b");
    expect(plan.action).toBe("refuse");
    expect((plan as { reason: string }).reason).toMatch(/still being indexed/);
  });
});

/**
 * The conformance corpus, read as create-card would: every link that the
 * expected output resolves is opened, never created, and every link it leaves
 * unresolved is either ambiguous, an escape, or creates the card it then
 * resolves to.
 */
describe("create-card over the folder-note cases of the conformance corpus", () => {
  const casesDir = join(__dirname, "../../../examples/conformance/cases");
  const names = [
    "resolve-directory-references",
    "grammar-directory-references",
    "resolve-folder-note-collision",
    "resolve-explicit-extension",
    "markdown-folder-note",
  ];

  function treeOf(name: string): Record<string, Uint8Array> {
    const root = join(casesDir, name, "tree");
    const files: Record<string, Uint8Array> = {};
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else files[relative(root, path).split("\\").join("/")] = new Uint8Array(readFileSync(path));
      }
    };
    walk(root);
    return files;
  }

  interface Expected {
    resolutions: Array<{ raw: string; source: string; target: string | null }>;
    diagnostics: Array<{ rule: string; path: string; message: string; candidates?: string[] }>;
  }

  for (const name of names) {
    it(name, async () => {
      const files = treeOf(name);
      const expected = JSON.parse(
        readFileSync(join(casesDir, name, "expected.json"), "utf8"),
      ) as Expected;
      expect(expected.resolutions.length).toBeGreaterThan(0);

      for (const { raw, source, target: card } of expected.resolutions) {
        const target = raw.replace(/^!?\[\[/, "").replace(/\]\]$/, "");
        const { plan } = await planIn(files, source, target);
        if (card !== null) {
          expect(plan, `[[${target}]] from ${source}`).toEqual({ action: "open", rel: card });
          continue;
        }
        if (plan.action === "create") {
          const after = await createdIn(files, source, target);
          expect(after.resolvesTo, `[[${target}]] from ${source}`).toBe(after.rel);
        } else if (plan.action === "ambiguous") {
          const reported = expected.diagnostics.find(
            (d) => d.rule === "HMD002" && d.path === source && d.message.startsWith(raw),
          );
          expect(reported?.candidates).toEqual(plan.candidates);
        } else {
          expect(plan.action, `[[${target}]] from ${source}`).toBe("refuse");
          expect(
            expected.diagnostics.some(
              (d) => d.rule === "HMD003" && d.path === source && d.message.startsWith(raw),
            ),
          ).toBe(true);
        }
      }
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
    await write(
      "specs/taken.hmd",
      "# Taken\n\nIntro.\n\n## Later part\n\nA marked paragraph. ^marked\n",
    );
    await write("specs/module/index.hmd", "# Module\n");
    // A folder with a card's name, and a folder with nothing in it.
    await mkdir(join(folder, "specs/folder.hmd"), { recursive: true });
    await mkdir(join(folder, "specs/empty"), { recursive: true });
    // One bare name, two cards: ambiguous from specs/auth (HMD002).
    await write("a/dup.hmd", "# Dup A\n");
    await write("b/dup.hmd", "# Dup B\n");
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

  interface Attempt {
    edits: unknown[][];
    warnings: string[];
    infos: string[];
    /** Root-relative paths opened in an editor, in order. */
    opened: string[];
    /** The selection each `showTextDocument` asked for, or null for the top. */
    selections: Array<number | null>;
  }

  async function attempt(
    target: string,
    answer: (message: string, items: unknown[]) => unknown = () => undefined,
  ): Promise<Attempt> {
    const result: Attempt = { edits: [], warnings: [], infos: [], opened: [], selections: [] };
    vi.spyOn(stub.workspace, "applyEdit").mockImplementation(async (edit) => {
      result.edits.push(...(edit as unknown as { operations: unknown[][] }).operations);
      return true;
    });
    vi.spyOn(stub.window, "showWarningMessage").mockImplementation(
      (message: unknown, ...items: unknown[]) => {
        result.warnings.push(String(message));
        return answer(String(message), items);
      },
    );
    vi.spyOn(vscode.window, "showInformationMessage").mockImplementation(async (message) => {
      result.infos.push(String(message));
      return undefined;
    });
    vi.spyOn(vscode.workspace, "openTextDocument").mockImplementation((async (uri: vscode.Uri) => ({
      uri,
    })) as never);
    vi.spyOn(vscode.window, "showTextDocument").mockImplementation((async (
      document: { uri: vscode.Uri },
      options?: { selection?: { startLine: number } },
    ) => {
      result.opened.push(relative(folder, document.uri.fsPath).split("\\").join("/"));
      result.selections.push(options?.selection?.startLine ?? null);
      return {};
    }) as never);
    const source = await catalog.openCard(vscode.Uri.file(join(folder, "specs/auth/login.hmd")));
    expect(source).not.toBeNull();
    await createCard(catalog, source, target);
    return result;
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

  it("opens a card the link already resolves to, and writes nothing", async () => {
    const before = await readFile(join(folder, "specs/taken.hmd"));
    const result = await attempt("../taken");
    expect(result.edits).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.infos).toEqual([]);
    expect(result.opened).toEqual(["specs/taken.hmd"]);
    expect(result.selections).toEqual([null]);
    expect(await readFile(join(folder, "specs/taken.hmd"))).toEqual(before);
  });

  it("opens a resolved card at the heading or block its fragment names", async () => {
    expect((await attempt("../taken#Later part")).selections).toEqual([4]);
    vi.restoreAllMocks();
    expect((await attempt("../taken#^marked")).selections).toEqual([6]);
    vi.restoreAllMocks();
    // A fragment the card does not have opens it at the top.
    expect((await attempt("../taken#Nowhere")).selections).toEqual([null]);
  });

  it("opens the folder note a bare folder name resolves to", async () => {
    const result = await attempt("../module");
    expect(result.edits).toEqual([]);
    expect(result.opened).toEqual(["specs/module/index.hmd"]);
  });

  it("opens a file the index does not hold, explains why, and writes nothing", async () => {
    const before = await readFile(join(folder, "specs/binary.hmd"));
    const result = await attempt("../binary");
    expect(result.edits).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.opened).toEqual(["specs/binary.hmd"]);
    expect(result.infos.join("\n")).toMatch(/specs\/binary\.hmd already exists.*still red.*HMD019/);
    expect(await readFile(join(folder, "specs/binary.hmd"))).toEqual(before);
  });

  it("refuses a path where a folder stands, and writes nothing", async () => {
    const result = await attempt("../folder.hmd");
    expect(result.edits).toEqual([]);
    expect(result.opened).toEqual([]);
    expect(result.warnings.join("\n")).toMatch(/specs\/folder\.hmd is a folder/);
  });

  it("creates the folder note of an existing empty folder for a bare name", async () => {
    const result = await attempt("../empty");
    const create = result.edits.find((op) => op[0] === "createFile")!;
    expect(String(create[1])).toBe(
      vscode.Uri.file(join(folder, "specs/empty/index.hmd")).toString(),
    );
    expect(result.edits.find((op) => op[0] === "insert")?.[3]).toBe("# Empty\n");
  });

  it("creates the folder note of the linking card's folder for [[./]]", async () => {
    const result = await attempt("./");
    const create = result.edits.find((op) => op[0] === "createFile")!;
    expect(String(create[1])).toBe(
      vscode.Uri.file(join(folder, "specs/auth/index.hmd")).toString(),
    );
    expect(result.edits.find((op) => op[0] === "insert")?.[3]).toBe("# Auth\n");
  });

  it("names the candidates of an ambiguous link, creates nothing, and opens the one picked", async () => {
    vi.spyOn(vscode.window, "showQuickPick").mockImplementation((async (items: string[]) =>
      items[1]) as never);
    const result = await attempt("dup", (_message, items) => items[0]);
    expect(result.edits).toEqual([]);
    expect(result.warnings.join("\n")).toMatch(/dup is ambiguous \(HMD002\).*a\/dup\.hmd, b\/dup\.hmd/);
    expect(result.opened).toEqual(["b/dup.hmd"]);
    await expect(stat(join(folder, "specs/auth/dup.hmd"))).rejects.toThrow();
  });

  it("opens nothing for an ambiguous link when the offer is dismissed", async () => {
    const result = await attempt("dup");
    expect(result.edits).toEqual([]);
    expect(result.opened).toEqual([]);
  });
});
