/**
 * The checks of HyperMarkDown: Doctor (issue 0119).
 *
 * Each check is a function from facts to one result, and each is tested for
 * the result it passes with and the result it fails with, plus the fix the
 * report offers. Gathering the facts needs a running editor, and is not
 * tested here.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as vscode from "vscode";

import {
  checkConfig,
  checkLanguageId,
  checkLanguageServer,
  checkProgram,
  checkSemanticHighlighting,
  checkTrust,
  checkVault,
  checkVersions,
  type LanguageServerFacts,
  type VaultCheckFacts,
} from "../src/doctor/checks.js";
import { probeProgram, runOnDisk, versionLine, type RunAnswer } from "../src/doctor/probe.js";
import { formatReport } from "../src/doctor/report.js";
import { inspectConfig, nearestMarker } from "../src/workspaceHost.js";
import { nodeFileSystem } from "./stubs/fs.js";

const MARKDOWN_ASSOCIATION = { scope: "user" as const, pattern: "*.hmd", language: "markdown" };

describe("Language id", () => {
  it("passes on a card with the language id hmd and no association", () => {
    const result = checkLanguageId({
      card: { name: "doc/index.hmd", languageId: "hmd", uri: "u" },
      associations: [],
    });
    expect(result.outcome).toBe("pass");
    expect(result.fix).toBeNull();
  });

  it("passes with no card open and no association", () => {
    expect(checkLanguageId({ card: null, associations: [] }).outcome).toBe("pass");
  });

  it("fails on a card opened as markdown, names the entry, and offers its removal", () => {
    const result = checkLanguageId({
      card: { name: "doc/index.hmd", languageId: "markdown", uri: "u" },
      associations: [MARKDOWN_ASSOCIATION],
    });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain('"*.hmd": "markdown" in the user settings');
    expect(result.fix).toEqual({
      label: "Remove the Association",
      command: "hyperMarkdown.removeAssociation",
      args: ["u"],
    });
  });

  it("fails on an association even with no card open", () => {
    const result = checkLanguageId({ card: null, associations: [MARKDOWN_ASSOCIATION] });
    expect(result.outcome).toBe("fail");
    expect(result.fix?.args).toEqual([]);
  });
});

describe("Vault", () => {
  const base: VaultCheckFacts = {
    trusted: true,
    hasFolder: true,
    card: "doc/index.hmd",
    claim: null,
    unclaimed: null,
    loaded: [],
    cardUri: "u",
  };

  it("passes on a claimed card, and names the vault and its namespace root", () => {
    const result = checkVault({ ...base, claim: { projectRoot: "doc", root: "doc/wiki" } });
    expect(result.outcome).toBe("pass");
    expect(result.detail).toContain("the vault at doc, whose namespace root is doc/wiki");
  });

  it("fails on a card no vault claims, and offers Initialize Vault", () => {
    const result = checkVault({ ...base, unclaimed: "missing" });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("Vault not found for doc/index.hmd");
    expect(result.fix).toEqual({
      label: "Initialize Vault…",
      command: "hyperMarkdown.initVault",
      args: ["u"],
    });
  });

  it("offers nothing an untrusted workspace would refuse", () => {
    const result = checkVault({ ...base, trusted: false, unclaimed: "missing" });
    expect(result.fix).toBeNull();
    expect(result.detail).toContain("needs a trusted workspace");
  });

  it("points a refused vault at its configuration", () => {
    const result = checkVault({ ...base, unclaimed: "refused" });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("Vault configuration");
  });

  it("passes with no card when the window has opened a vault", () => {
    const result = checkVault({
      ...base,
      card: null,
      loaded: [{ projectRoot: "doc", root: "doc" }],
    });
    expect(result.outcome).toBe("pass");
  });

  it("fails with no card in a workspace with no vault", () => {
    const result = checkVault({ ...base, card: null, cardUri: null });
    expect(result.outcome).toBe("fail");
    expect(result.fix?.args).toEqual([]);
  });

  it("fails with no folder open, and offers nothing", () => {
    const result = checkVault({ ...base, card: null, hasFolder: false, cardUri: null });
    expect(result.outcome).toBe("fail");
    expect(result.fix).toBeNull();
  });
});

describe("Vault configuration", () => {
  it("passes on a file read without an error", () => {
    const result = checkConfig({ path: "doc/.hmd/config.toml", exists: true, error: null, uri: "u" });
    expect(result.outcome).toBe("pass");
  });

  it("passes on a vault with no config.toml", () => {
    expect(checkConfig({ path: "doc/.hmd/config.toml", exists: false, error: null, uri: "u" }).outcome).toBe(
      "pass",
    );
  });

  it("fails on a refused file, quotes the message, and opens the file", () => {
    const result = checkConfig({
      path: "doc/.hmd/config.toml",
      exists: true,
      error: "the key `wiki` is not supported",
      uri: "u",
    });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("the key `wiki` is not supported");
    expect(result.fix).toEqual({ label: "Open config.toml", command: "vscode.open", args: ["u"] });
  });

  it("states that there is nothing to read without a vault", () => {
    expect(checkConfig({ path: null, exists: false, error: null, uri: null }).outcome).toBe("info");
  });
});

describe("Workspace trust", () => {
  it("passes in a trusted workspace", () => {
    expect(checkTrust({ trusted: true }).outcome).toBe("pass");
  });

  it("fails in an untrusted one, says what is off, and offers Manage Workspace Trust", () => {
    const result = checkTrust({ trusted: false });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("cells do not run and the language server does not start");
    expect(result.fix?.command).toBe("workbench.trust.manage");
  });
});

describe("Language server", () => {
  const base: LanguageServerFacts = {
    enabled: true,
    trusted: true,
    virtual: false,
    located: { found: true, command: "/usr/bin/hmd-lsp", source: "PATH" },
    running: true,
    startError: null,
    version: "0.1.0",
  };

  it("passes when it runs, and says where it was found and its version", () => {
    const result = checkLanguageServer(base);
    expect(result.outcome).toBe("pass");
    expect(result.detail).toBe("hmd-lsp is running from /usr/bin/hmd-lsp, found through PATH, version 0.1.0.");
  });

  it("fails when it is turned off, and opens the setting", () => {
    const result = checkLanguageServer({ ...base, enabled: false, running: false });
    expect(result.outcome).toBe("fail");
    expect(result.fix?.args).toEqual(["hyperMarkdown.languageServer.enabled"]);
  });

  it("fails in an untrusted workspace", () => {
    const result = checkLanguageServer({ ...base, trusted: false, running: false });
    expect(result.outcome).toBe("fail");
    expect(result.fix?.command).toBe("workbench.trust.manage");
  });

  it("fails when it was not found", () => {
    const result = checkLanguageServer({
      ...base,
      located: { found: false, reason: "none is on PATH" },
      running: false,
    });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("hmd-lsp was not found: none is on PATH.");
    expect(result.fix?.args).toEqual(["hyperMarkdown.languageServer.path"]);
  });

  it("fails when it was found and did not start, and quotes why", () => {
    const result = checkLanguageServer({ ...base, running: false, startError: "spawn EACCES" });
    expect(result.outcome).toBe("fail");
    expect(result.detail).toContain("spawn EACCES");
  });
});

describe("Semantic highlighting", () => {
  it("passes when it is on for hmd", () => {
    expect(checkSemanticHighlighting({ value: true }).outcome).toBe("pass");
  });

  it("fails when it is off for hmd, and opens the setting for hmd", () => {
    const result = checkSemanticHighlighting({ value: false });
    expect(result.outcome).toBe("fail");
    expect(result.fix?.args).toEqual(["@lang:hmd editor.semanticHighlighting.enabled"]);
  });

  it("warns when the colour theme decides", () => {
    expect(checkSemanticHighlighting({ value: "configuredByTheme" }).outcome).toBe("warn");
  });
});

describe("hql and d2", () => {
  const hql = {
    name: "hql" as const,
    purpose: "The program that runs HQL cells",
    setting: "hyperMarkdown.hql.path",
  };

  it("passes when the program was found, with its path and version", () => {
    const result = checkProgram({
      ...hql,
      probe: { found: true, command: "/opt/hql", source: "bundled", version: "0.8.0" },
    });
    expect(result.outcome).toBe("pass");
    expect(result.detail).toBe(
      "The program that runs HQL cells is /opt/hql, found through the build of this extension, version 0.8.0.",
    );
  });

  it("fails when it was not found, and opens its setting", () => {
    const result = checkProgram({ ...hql, probe: { found: false, reason: "none is on PATH" } });
    expect(result.outcome).toBe("fail");
    expect(result.fix).toEqual({
      label: "Open hyperMarkdown.hql.path",
      command: "workbench.action.openSettings",
      args: ["hyperMarkdown.hql.path"],
    });
  });
});

describe("Versions", () => {
  it("always states the versions and the platform", () => {
    const result = checkVersions({
      extension: "0.7.0",
      editor: "1.106.0",
      appName: "Visual Studio Code",
      platform: "darwin-arm64",
      target: "darwin-arm64",
      toolchain: true,
      remote: null,
    });
    expect(result.outcome).toBe("info");
    expect(result.detail).toBe(
      "HyperMarkDown 0.7.0; Visual Studio Code 1.106.0; extension host on darwin-arm64; build for darwin-arm64, with the bundled toolchain.",
    );
  });
});

describe("finding a program", () => {
  const answer = (stdout: string): RunAnswer => ({ missing: false, stdout, stderr: "" });
  const missing: RunAnswer = { missing: true, stdout: "", stderr: "" };
  const input = {
    name: "d2",
    setting: "hyperMarkdown.diagram.d2Path",
    configuredPath: null,
    bundledPath: "/ext/toolchain/bin/d2",
  };

  it("takes the bundled program before PATH", async () => {
    const tried: string[] = [];
    const probe = await probeProgram(input, async (command) => {
      tried.push(command);
      return answer("v0.7.1\n");
    });
    expect(probe).toEqual({
      found: true,
      command: "/ext/toolchain/bin/d2",
      source: "bundled",
      version: "v0.7.1",
    });
    expect(tried).toEqual(["/ext/toolchain/bin/d2"]);
  });

  it("falls through to PATH", async () => {
    const probe = await probeProgram(input, async (command) =>
      command === "d2" ? answer("v0.7.1") : missing,
    );
    expect(probe).toMatchObject({ found: true, command: "d2", source: "PATH" });
  });

  it("does not fall through from a setting that names nothing", async () => {
    const tried: string[] = [];
    const probe = await probeProgram({ ...input, configuredPath: "/nope/d2" }, async (command) => {
      tried.push(command);
      return missing;
    });
    expect(probe).toEqual({
      found: false,
      reason: "hyperMarkdown.diagram.d2Path names /nope/d2, which is not an executable",
    });
    expect(tried).toEqual(["/nope/d2"]);
  });

  it("reports a program found nowhere", async () => {
    const probe = await probeProgram(input, async () => missing);
    expect(probe.found).toBe(false);
  });

  it("drops the program's own name from its version", () => {
    expect(versionLine(answer("hql 0.8.0\n"), "hql")).toBe("0.8.0");
    expect(versionLine(answer("hmd-lsp 0.1.0"), "hmd-lsp")).toBe("0.1.0");
    expect(versionLine(answer(""), "d2")).toBeNull();
  });
});

describe("the report", () => {
  it("prints one line for each check, with its result and fix", () => {
    const report = formatReport(
      [checkTrust({ trusted: true }), checkTrust({ trusted: false })],
      new Date("2026-11-25T21:30:00Z"),
    );
    expect(report.text).toContain("Run at 2026-11-25 21:30 UTC. 1 check failed.");
    const lines = report.text.split("\n");
    expect(report.rows.map((row) => lines[row.line])).toEqual([
      "- **Workspace trust**: PASS. The workspace is trusted.",
      expect.stringMatching(/^- \*\*Workspace trust\*\*: FAIL\. .* Fix: Manage Workspace Trust\.$/),
    ]);
  });

  it("says when every check passed", () => {
    expect(formatReport([checkTrust({ trusted: true })], new Date()).text).toContain(
      "Every check passed.",
    );
  });
});

describe("reading the configuration on the disk", () => {
  const stub = vscode as unknown as { workspace: { fs: unknown } };
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "hmd-doctor-"));
    stub.workspace.fs = nodeFileSystem;
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  async function write(path: string, text: string): Promise<void> {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), text, "utf8");
  }

  it("finds the nearest .hmd/ above a card, and the folder's own with no card", async () => {
    await write("doc/.hmd/config.toml", "");
    await write("doc/wiki/index.hmd", "# Index\n");
    const root = vscode.Uri.file(folder);
    const card = vscode.Uri.file(join(folder, "doc/wiki/index.hmd"));
    expect((await nearestMarker(root, card))?.fsPath).toBe(join(folder, "doc"));
    expect(await nearestMarker(root, null)).toBeNull();
  });

  it("reads a configuration, and quotes the reason one is refused", async () => {
    await write("doc/.hmd/config.toml", 'location_path = "."\n');
    const read = await inspectConfig(vscode.Uri.file(join(folder, "doc")));
    expect("config" in read && read.exists).toBe(true);

    await write("doc/.hmd/config.toml", 'wiki = "wiki"\n');
    const refused = await inspectConfig(vscode.Uri.file(join(folder, "doc")));
    expect("error" in refused ? refused.error : null).toMatch(/wiki/);
  });

  it("reads a vault with no config.toml with the defaults", async () => {
    await mkdir(join(folder, ".hmd"), { recursive: true });
    const read = await inspectConfig(vscode.Uri.file(folder));
    expect(read.exists).toBe(false);
    expect("config" in read).toBe(true);
  });
});

describe("running a program for its version", () => {
  it("reports a program that does not exist as missing", async () => {
    const answer = await runOnDisk("hmd-doctor-no-such-program", ["--version"]);
    expect(answer.missing).toBe(true);
  });
});
