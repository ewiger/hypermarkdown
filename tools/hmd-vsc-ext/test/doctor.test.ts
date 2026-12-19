/**
 * The checks of HyperMarkDown: Doctor (issue 0119).
 *
 * Each check is a function from facts to one result, and each is tested for
 * the outcome it gives in each state: trusted and untrusted, with and without
 * a vault, with and without a card. A Failed or a Warning result must say
 * what failed, why it matters, and how to resolve it, and that is tested
 * twice: by the type, and over every result the checks can give. No program
 * is run in an untrusted workspace, and a spy runner proves it. Gathering the
 * facts needs a running editor, and is not tested here.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import {
  checkConfig,
  checkCrashed,
  checkLanguageId,
  checkLanguageServer,
  checkProgram,
  checkSemanticHighlighting,
  checkTrust,
  checkVault,
  checkVersions,
  failed,
  information,
  passed,
  skipped,
  warning,
  type CheckResult,
  type LanguageServerFacts,
  type Problem,
  type Probe,
  type ProgramFacts,
  type VaultCheckFacts,
} from "../src/doctor/checks.js";
import {
  probeProgram,
  runOnDisk,
  serverVersion,
  trustedRunner,
  UntrustedWorkspaceError,
  versionLine,
  type RunAnswer,
  type Runner,
} from "../src/doctor/probe.js";
import { describeResult, formatReport } from "../src/doctor/report.js";
import { inspectConfig, nearestMarker } from "../src/workspaceHost.js";
import { nodeFileSystem } from "./stubs/fs.js";

const MARKDOWN_ASSOCIATION = { scope: "user" as const, pattern: "*.hmd", language: "markdown" };
const MANAGE_TRUST = { label: "Manage Workspace Trust", command: "workbench.trust.manage" };

/** What a result says after its outcome, whatever its outcome. */
const text = (result: CheckResult): string => describeResult(result);

/** Narrow to a Failed or a Warning result, or fail the test. */
function asProblem(result: CheckResult): Problem {
  if (result.outcome !== "failed" && result.outcome !== "warning") {
    throw new Error(`expected a problem, got ${result.outcome}`);
  }
  return result;
}

describe("the result type", () => {
  it("requires what, why and how to resolve on a Failed or a Warning result", () => {
    const fields = { what: "w", why: "y", resolve: "r", fix: null };
    expect(failed("c", fields)).toEqual({ check: "c", outcome: "failed", ...fields });
    expect(warning("c", fields).outcome).toBe("warning");

    // A Failed result without `why` does not compile, and is refused at run time.
    // @ts-expect-error -- `why` is missing.
    expect(() => failed("c", { what: "w", resolve: "r", fix: null })).toThrow(/"why"/);
    // @ts-expect-error -- `resolve` is missing.
    expect(() => warning("c", { what: "w", why: "y", fix: null })).toThrow(/"resolve"/);
    // @ts-expect-error -- nor can one be written by hand with a `detail` alone.
    const byHand: CheckResult = { check: "c", outcome: "failed", detail: "d", fix: null };
    void byHand;
  });

  it("refuses an empty field at run time", () => {
    expect(() => failed("c", { what: "w", why: " ", resolve: "r", fix: null })).toThrow(
      /gave an empty "why"/,
    );
    expect(() => warning("c", { what: "", why: "y", resolve: "r", fix: null })).toThrow(
      /gave an empty "what"/,
    );
    expect(() => warning("c", { what: "w", why: "y", resolve: "", fix: null })).toThrow(
      /gave an empty "resolve"/,
    );
    expect(() => skipped("c", { reason: "", resolve: null, fix: null })).toThrow(/"reason"/);
    expect(() => passed("c", "")).toThrow(/"detail"/);
    expect(() => information("c", "")).toThrow(/"detail"/);
  });

  it("gives every Failed and Warning result a non-empty what, why and resolve", () => {
    const results = everyResult();
    const problems = results.filter((r) => r.outcome === "failed" || r.outcome === "warning");
    expect(problems.length).toBeGreaterThan(10);
    for (const result of problems) {
      const problem = asProblem(result);
      for (const field of [problem.what, problem.why, problem.resolve]) {
        expect(field.trim(), `${problem.check}: ${JSON.stringify(problem)}`).not.toBe("");
      }
      expect(problem).not.toHaveProperty("detail");
    }
    // Every outcome is reachable.
    expect(new Set(results.map((r) => r.outcome))).toEqual(
      new Set(["passed", "warning", "failed", "information", "skipped"]),
    );
  });

  it("gives a Passed result no fix", () => {
    for (const result of everyResult().filter((r) => r.outcome === "passed")) {
      expect(result.fix, result.check).toBeNull();
    }
  });
});

describe("Language id", () => {
  it("passes on a card with the language id hmd and no association", () => {
    const result = checkLanguageId({
      card: { name: "doc/index.hmd", languageId: "hmd", uri: "u" },
      associations: [],
    });
    expect(result.outcome).toBe("passed");
    expect(result.fix).toBeNull();
  });

  it("passes with no card open and no association: the settings are checked either way", () => {
    expect(checkLanguageId({ card: null, associations: [] }).outcome).toBe("passed");
  });

  it("fails on a card opened as markdown, names the entry, and offers its removal", () => {
    const result = asProblem(
      checkLanguageId({
        card: { name: "doc/index.hmd", languageId: "markdown", uri: "u" },
        associations: [MARKDOWN_ASSOCIATION],
      }),
    );
    expect(result.outcome).toBe("failed");
    expect(result.what).toContain('"*.hmd": "markdown" in the user settings');
    expect(result.why).toContain("work only on the language id hmd");
    expect(result.resolve).toContain("Open .hmd Files as HyperMarkDown");
    expect(result.resolve).toContain("only after you confirm");
    expect(result.fix).toEqual({
      label: "Remove the Association…",
      command: "hyperMarkdown.removeAssociation",
      args: ["u"],
    });
  });

  it("fails on a card whose language mode was changed by hand", () => {
    const result = asProblem(
      checkLanguageId({
        card: { name: "doc/index.hmd", languageId: "plaintext", uri: "u" },
        associations: [],
      }),
    );
    expect(result.outcome).toBe("failed");
    expect(result.what).toContain("changed by hand");
    expect(result.fix?.label).toBe("Open .hmd Files as HyperMarkDown");
  });

  it("fails on an association even with no card open", () => {
    const result = checkLanguageId({ card: null, associations: [MARKDOWN_ASSOCIATION] });
    expect(result.outcome).toBe("failed");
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
    for (const trusted of [true, false]) {
      const result = checkVault({ ...base, trusted, claim: { projectRoot: "doc", root: "doc/wiki" } });
      expect(result.outcome).toBe("passed");
      expect(text(result)).toContain("the vault at doc, whose namespace root is doc/wiki");
    }
  });

  it("fails on an open card no vault claims, and offers Initialize Vault", () => {
    const result = asProblem(checkVault({ ...base, unclaimed: "missing" }));
    expect(result.outcome).toBe("failed");
    expect(result.what).toContain("Vault not found for doc/index.hmd");
    expect(result.why).toContain("links of this card do not resolve");
    expect(result.fix).toEqual({
      label: "Initialize Vault…",
      command: "hyperMarkdown.initVault",
      args: ["u"],
    });
  });

  it("fails on an unclaimed card in an untrusted workspace, and offers trust, not Initialize Vault", () => {
    const result = asProblem(checkVault({ ...base, trusted: false, unclaimed: "missing" }));
    expect(result.outcome).toBe("failed");
    expect(result.resolve).toContain("needs a trusted workspace");
    expect(result.fix).toEqual(MANAGE_TRUST);
  });

  it("fails on a refused vault, and points at its configuration", () => {
    const result = asProblem(checkVault({ ...base, unclaimed: "refused" }));
    expect(result.outcome).toBe("failed");
    expect(result.resolve).toContain("Vault configuration");
  });

  it("fails on a card outside every folder of the workspace", () => {
    const result = asProblem(checkVault({ ...base, unclaimed: "outside" }));
    expect(result.outcome).toBe("failed");
    expect(result.resolve).toContain("Open Folder");
  });

  it("informs, with no card, which vaults the window has opened", () => {
    const result = checkVault({ ...base, card: null, loaded: [{ projectRoot: "doc", root: "doc" }] });
    expect(result.outcome).toBe("information");
    expect(text(result)).toContain("the vault at doc");
  });

  it("informs, with no card and no vault, and offers Initialize Vault in a trusted workspace", () => {
    const result = checkVault({ ...base, card: null, cardUri: null });
    expect(result.outcome).toBe("information");
    expect(result.fix?.command).toBe("hyperMarkdown.initVault");
    expect(result.fix?.args).toEqual([]);
  });

  it("informs, with no card and no vault in an untrusted workspace, and offers nothing it would refuse", () => {
    const result = checkVault({ ...base, trusted: false, card: null, cardUri: null });
    expect(result.outcome).toBe("information");
    expect(result.fix).toBeNull();
    expect(text(result)).toContain("needs a trusted workspace");
  });

  it("informs with no folder open, and offers nothing", () => {
    const result = checkVault({ ...base, card: null, hasFolder: false, cardUri: null });
    expect(result.outcome).toBe("information");
    expect(result.fix).toBeNull();
  });
});

describe("Vault configuration", () => {
  it("passes on a file read without an error", () => {
    const result = checkConfig({ path: "doc/.hmd/config.toml", exists: true, error: null, uri: "u" });
    expect(result.outcome).toBe("passed");
  });

  it("passes on a vault with no config.toml", () => {
    expect(
      checkConfig({ path: "doc/.hmd/config.toml", exists: false, error: null, uri: "u" }).outcome,
    ).toBe("passed");
  });

  it("fails on a refused file, quotes the message, and opens the file", () => {
    const result = asProblem(
      checkConfig({
        path: "doc/.hmd/config.toml",
        exists: true,
        error: "the key `wiki` is not supported",
        uri: "u",
      }),
    );
    expect(result.outcome).toBe("failed");
    expect(result.what).toContain("the key `wiki` is not supported");
    expect(result.why).toContain("not opened");
    expect(result.fix).toEqual({ label: "Open config.toml", command: "vscode.open", args: ["u"] });
  });

  it("informs that there is nothing to read without a vault", () => {
    expect(checkConfig({ path: null, exists: false, error: null, uri: null }).outcome).toBe(
      "information",
    );
  });
});

describe("Workspace trust", () => {
  it("passes in a trusted workspace", () => {
    expect(checkTrust({ trusted: true }).outcome).toBe("passed");
  });

  it("informs in an untrusted one, says what is off, and offers Manage Workspace Trust", () => {
    const result = checkTrust({ trusted: false });
    expect(result.outcome).toBe("information");
    expect(text(result)).toContain("cells do not run, the language server does not start");
    expect(text(result)).toContain("the Doctor runs no program");
    expect(result.fix).toEqual(MANAGE_TRUST);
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
    expect(result.outcome).toBe("passed");
    expect(text(result)).toBe(
      "hmd-lsp is running from /usr/bin/hmd-lsp, found through PATH, version 0.1.0.",
    );
  });

  it("informs when the user turned it off, and opens the setting", () => {
    const result = checkLanguageServer({ ...base, enabled: false, running: false });
    expect(result.outcome).toBe("information");
    expect(result.fix?.args).toEqual(["hyperMarkdown.languageServer.enabled"]);
  });

  it("is skipped in an untrusted workspace, with the reason and Manage Workspace Trust", () => {
    const result = checkLanguageServer({ ...base, trusted: false, running: false, version: null });
    expect(result.outcome).toBe("skipped");
    expect(text(result)).toContain("The workspace is not trusted; programs are not run.");
    expect(result.fix).toEqual(MANAGE_TRUST);
  });

  it("warns in a virtual workspace", () => {
    expect(checkLanguageServer({ ...base, virtual: true, running: false }).outcome).toBe("warning");
  });

  it("warns when it was not found: the extension works without it", () => {
    const result = asProblem(
      checkLanguageServer({
        ...base,
        located: { found: false, reason: "none is on PATH" },
        running: false,
      }),
    );
    expect(result.outcome).toBe("warning");
    expect(result.what).toBe("hmd-lsp was not found: none is on PATH.");
    expect(result.fix?.args).toEqual(["hyperMarkdown.languageServer.path"]);
  });

  it("fails when it was found and did not start, and quotes why", () => {
    const result = asProblem(
      checkLanguageServer({ ...base, running: false, startError: "spawn EACCES" }),
    );
    expect(result.outcome).toBe("failed");
    expect(result.what).toContain("spawn EACCES");
  });
});

describe("Semantic highlighting", () => {
  it("passes when it is on for hmd", () => {
    expect(checkSemanticHighlighting({ value: true }).outcome).toBe("passed");
  });

  it("warns when it is off for hmd, and opens the setting for hmd", () => {
    const result = checkSemanticHighlighting({ value: false });
    expect(result.outcome).toBe("warning");
    expect(result.fix?.args).toEqual(["@lang:hmd editor.semanticHighlighting.enabled"]);
  });

  it("informs when the colour theme decides, the editor's default", () => {
    expect(checkSemanticHighlighting({ value: "configuredByTheme" }).outcome).toBe("information");
  });
});

describe("hql, d2, merman-cli and len", () => {
  const hql: Omit<ProgramFacts, "probe"> = {
    name: "hql",
    purpose: "The program that runs HQL cells",
    without: "HQL cells do not run.",
    setting: "hyperMarkdown.hql.path",
  };

  it("passes when the program was found, with its path and version", () => {
    const result = checkProgram({
      ...hql,
      probe: { found: true, command: "/opt/hql", source: "bundled", version: "0.8.0" },
    });
    expect(result.outcome).toBe("passed");
    expect(text(result)).toBe(
      "The program that runs HQL cells is /opt/hql, found through the build of this extension, version 0.8.0.",
    );
  });

  it("warns when it was found nowhere, and opens its setting", () => {
    const result = asProblem(
      checkProgram({ ...hql, probe: { found: false, reason: "none is on PATH", configured: false } }),
    );
    expect(result.outcome).toBe("warning");
    expect(result.why).toBe("HQL cells do not run.");
    expect(result.fix).toEqual({
      label: "Open hyperMarkdown.hql.path",
      command: "workbench.action.openSettings",
      args: ["hyperMarkdown.hql.path"],
    });
  });

  it("fails when its setting names a program that cannot be run", () => {
    const result = asProblem(
      checkProgram({ ...hql, probe: { found: false, reason: "not an executable", configured: true } }),
    );
    expect(result.outcome).toBe("failed");
    expect(result.resolve).toContain("Correct the path in hyperMarkdown.hql.path");
  });

  it("is skipped when the probe refused to run in an untrusted workspace", () => {
    const result = checkProgram({ ...hql, probe: { found: null, refused: "untrusted" } });
    expect(result).toEqual({
      check: "hql",
      outcome: "skipped",
      reason: "The workspace is not trusted; programs are not run.",
      resolve: "Trust the workspace if you trust its contents, and run the Doctor again.",
      fix: MANAGE_TRUST,
    });
  });
});

describe("Versions", () => {
  it("always informs of the versions and the platform", () => {
    const result = checkVersions({
      extension: "0.7.0",
      editor: "1.106.0",
      appName: "Visual Studio Code",
      platform: "darwin-arm64",
      target: "darwin-arm64",
      toolchain: true,
      remote: null,
    });
    expect(result.outcome).toBe("information");
    expect(text(result)).toBe(
      "HyperMarkDown 0.7.0; Visual Studio Code 1.106.0; extension host on darwin-arm64; build for darwin-arm64, with the bundled toolchain.",
    );
  });
});

describe("a check that threw", () => {
  it("fails, quotes the error, and offers to run the Doctor again", () => {
    const result = checkCrashed("Vault", new Error("boom"), {
      label: "Run Doctor Again",
      command: "hyperMarkdown.doctor",
    });
    expect(result.outcome).toBe("failed");
    expect(result.what).toBe("The check itself failed: boom");
    expect(result.why).toContain("cannot say whether Vault works");
  });
});

describe("finding a program", () => {
  const answer = (stdout: string): RunAnswer => ({ missing: false, stdout, stderr: "" });
  const missing: RunAnswer = { missing: true, stdout: "", stderr: "" };
  const input = {
    trusted: true,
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
      configured: true,
    });
    expect(tried).toEqual(["/nope/d2"]);
  });

  it("reports a program found nowhere", async () => {
    const probe = await probeProgram(input, async () => missing);
    expect(probe).toMatchObject({ found: false, configured: false });
  });

  it("drops the program's own name from its version", () => {
    expect(versionLine(answer("hql 0.8.0\n"), "hql")).toBe("0.8.0");
    expect(versionLine(answer("hmd-lsp 0.1.0"), "hmd-lsp")).toBe("0.1.0");
    expect(versionLine(answer(""), "d2")).toBeNull();
  });

  it("finds merman-cli in the same order, and reads its version", async () => {
    const tried: string[] = [];
    const probe = await probeProgram(
      {
        trusted: true,
        name: "merman-cli",
        setting: "hyperMarkdown.diagram.mermaidPath",
        configuredPath: null,
        bundledPath: "/ext/toolchain/bin/merman-cli",
      },
      async (command) => {
        tried.push(command);
        return answer("merman-cli 0.11.0\n");
      },
    );
    expect(tried).toEqual(["/ext/toolchain/bin/merman-cli"]);
    expect(probe).toEqual({
      found: true,
      command: "/ext/toolchain/bin/merman-cli",
      source: "bundled",
      version: "0.11.0",
    });
  });
});

describe("a bundled program that does not start", () => {
  const answer = (stdout: string): RunAnswer => ({ missing: false, stdout, stderr: "" });
  const input = {
    trusted: true,
    name: "len",
    setting: "hyperMarkdown.len.path",
    configuredPath: null,
    bundledPath: "/ext/toolchain/bin/len",
  };
  const glibc = "/ext/toolchain/bin/len: /lib/x86_64-linux-gnu/libc.so.6: version `GLIBC_2.39' not found";

  it("finds the bundled len and reads its version", async () => {
    const probe = await probeProgram(input, async () => answer("len 0.3.0\n"));
    expect(probe).toEqual({
      found: true,
      command: "/ext/toolchain/bin/len",
      source: "bundled",
      version: "0.3.0",
    });
  });

  it("falls back to PATH when the bundled program ends with an error", async () => {
    const tried: string[] = [];
    const probe = await probeProgram(input, async (command) => {
      tried.push(command);
      return command === "len"
        ? answer("len 0.3.0\n")
        : { missing: false, failed: true, stdout: "", stderr: `${glibc}\n` };
    });
    expect(tried).toEqual(["/ext/toolchain/bin/len", "len"]);
    expect(probe).toEqual({ found: true, command: "len", source: "PATH", version: "0.3.0" });
  });

  it("says what the bundled program printed when none is on PATH, as a Warning", async () => {
    const probe = await probeProgram(input, async (command) =>
      command === "len"
        ? { missing: true, stdout: "", stderr: "" }
        : { missing: false, failed: true, stdout: "", stderr: `${glibc}\n` },
    );
    expect(probe).toEqual({
      found: false,
      reason: `the len in this build does not start on this system (${glibc}), and none is on PATH`,
      configured: false,
    });
    const row = checkProgram({ name: "len", purpose: "p", without: "w", setting: "s", probe });
    expect(row.outcome).toBe("warning");
  });
});

describe("no program in an untrusted workspace", () => {
  const spy = (): ReturnType<typeof vi.fn<Runner>> =>
    vi.fn<Runner>(async () => ({ missing: false, stdout: "1.0.0", stderr: "" }));

  it("probeProgram refuses without calling the runner, for every source", async () => {
    for (const configuredPath of [null, "/workspace/bin/hql"]) {
      for (const bundledPath of [null, "/ext/toolchain/bin/hql"]) {
        const run = spy();
        const probe = await probeProgram(
          { trusted: false, name: "hql", setting: "hyperMarkdown.hql.path", configuredPath, bundledPath },
          run,
        );
        expect(probe).toEqual({ found: null, refused: "untrusted" });
        expect(run).not.toHaveBeenCalled();
      }
    }
  });

  it("serverVersion does not run hmd-lsp --version", async () => {
    const run = spy();
    expect(await serverVersion({ trusted: false, reported: null, command: "/x/hmd-lsp" }, run)).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("serverVersion runs hmd-lsp --version in a trusted workspace when the server did not say", async () => {
    const run = spy();
    expect(await serverVersion({ trusted: true, reported: null, command: "/x/hmd-lsp" }, run)).toBe(
      "1.0.0",
    );
    expect(run).toHaveBeenCalledWith("/x/hmd-lsp", ["--version"]);
  });

  it("serverVersion takes the version the server reported, and runs nothing", async () => {
    const run = spy();
    expect(await serverVersion({ trusted: true, reported: "0.2.0", command: "/x/hmd-lsp" }, run)).toBe(
      "0.2.0",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("trustedRunner asks the trust at each call, and rejects before running", async () => {
    let trusted = true;
    const inner = spy();
    const run = trustedRunner(() => trusted, inner);
    await run("d2", ["--version"]);
    expect(inner).toHaveBeenCalledTimes(1);
    trusted = false;
    await expect(run("d2", ["--version"])).rejects.toBeInstanceOf(UntrustedWorkspaceError);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("a check that is handed a trusted probe through an untrusted runner still runs nothing", async () => {
    const inner = spy();
    const run = trustedRunner(() => false, inner);
    await expect(
      probeProgram(
        { trusted: true, name: "d2", setting: "s", configuredPath: null, bundledPath: null },
        run,
      ),
    ).rejects.toBeInstanceOf(UntrustedWorkspaceError);
    expect(inner).not.toHaveBeenCalled();
  });

  it("every check that would run a program says Skipped, with Manage Workspace Trust", async () => {
    const run = spy();
    const probe = await probeProgram(
      { trusted: false, name: "d2", setting: "s", configuredPath: null, bundledPath: "/b/d2" },
      run,
    );
    const rows = [
      checkProgram({ name: "d2", purpose: "p", without: "w", setting: "s", probe }),
      checkProgram({ name: "merman-cli", purpose: "p", without: "w", setting: "s", probe }),
      checkProgram({ name: "len", purpose: "p", without: "w", setting: "s", probe }),
      checkProgram({ name: "hql", purpose: "p", without: "w", setting: "s", probe }),
      checkLanguageServer({
        enabled: true,
        trusted: false,
        virtual: false,
        located: { found: true, command: "/b/hmd-lsp", source: "bundled" },
        running: false,
        startError: null,
        version: null,
      }),
    ];
    for (const row of rows) {
      expect(row.outcome).toBe("skipped");
      expect(row.fix).toEqual(MANAGE_TRUST);
    }
    expect(run).not.toHaveBeenCalled();
  });
});

describe("the report", () => {
  it("prints one line for each check, with its outcome, and what, why and how for a problem", () => {
    const report = formatReport(
      [
        checkTrust({ trusted: true }),
        checkConfig({ path: "c.toml", exists: true, error: "bad key", uri: "u" }),
        checkTrust({ trusted: false }),
        checkProgram({
          name: "d2",
          purpose: "The program that draws diagrams",
          without: "Diagrams show their source.",
          setting: "s",
          probe: { found: null, refused: "untrusted" },
        }),
      ],
      new Date("2026-11-25T21:30:00Z"),
    );
    expect(report.text).toContain("Run at 2026-11-25 21:30 UTC. 1 check failed and 1 check was skipped.");
    const lines = report.text.split("\n");
    expect(report.rows.map((row) => lines[row.line])).toEqual([
      "- **Workspace trust**: PASSED. The workspace is trusted.",
      "- **Vault configuration**: FAILED. c.toml was refused: bad key Why it matters: The vault is not opened, so none of its cards is read. To resolve it: Open the file and correct what the message names. Fix: Open config.toml.",
      expect.stringMatching(/^- \*\*Workspace trust\*\*: INFORMATION\. .* Action: Manage Workspace Trust\.$/),
      "- **d2**: SKIPPED. The workspace is not trusted; programs are not run. To run it: Trust the workspace if you trust its contents, and run the Doctor again. Fix: Manage Workspace Trust.",
    ]);
  });

  it("says when nothing failed, warned, or was skipped", () => {
    expect(
      formatReport([checkTrust({ trusted: true }), checkConfig({ path: null, exists: false, error: null, uri: null })], new Date()).text,
    ).toContain("No check failed, warned, or was skipped.");
  });

  it("counts warnings", () => {
    expect(formatReport([checkSemanticHighlighting({ value: false })], new Date()).text).toContain(
      "1 check warned.",
    );
  });
});

/** Every result the checks give over a grid of states, for the structural tests. */
function everyResult(): CheckResult[] {
  const results: CheckResult[] = [];
  const cards = [
    null,
    { name: "a.hmd", languageId: "hmd", uri: "u" },
    { name: "a.hmd", languageId: "markdown", uri: "u" },
  ];
  for (const card of cards) {
    for (const associations of [[], [MARKDOWN_ASSOCIATION]]) {
      results.push(checkLanguageId({ card, associations }));
    }
  }
  for (const trusted of [true, false]) {
    for (const hasFolder of [true, false]) {
      for (const card of [null, "a.hmd"]) {
        for (const unclaimed of ["missing", "refused", "outside", null] as const) {
          for (const claim of [null, { projectRoot: "d", root: "d" }]) {
            for (const loaded of [[], [{ projectRoot: "d", root: "d" }]]) {
              results.push(
                checkVault({ trusted, hasFolder, card, claim, unclaimed, loaded, cardUri: null }),
              );
            }
          }
        }
      }
    }
    results.push(checkTrust({ trusted }));
    for (const enabled of [true, false]) {
      for (const virtual of [true, false]) {
        for (const located of [
          { found: true as const, command: "c", source: "PATH" as const },
          { found: false as const, reason: "r" },
        ]) {
          for (const running of [true, false]) {
            for (const startError of [null, "e"]) {
              results.push(
                checkLanguageServer({ enabled, trusted, virtual, located, running, startError, version: null }),
              );
            }
          }
        }
      }
    }
  }
  for (const path of [null, "p"]) {
    for (const exists of [true, false]) {
      for (const error of [null, "e"]) {
        results.push(checkConfig({ path, exists, error, uri: null }));
      }
    }
  }
  for (const value of [true, false, "configuredByTheme", undefined]) {
    results.push(checkSemanticHighlighting({ value }));
  }
  const probes: Probe[] = [
    { found: true, command: "c", source: "PATH", version: null },
    { found: false, reason: "r", configured: true },
    { found: false, reason: "r", configured: false },
    { found: null, refused: "untrusted" },
  ];
  for (const probe of probes) {
    results.push(checkProgram({ name: "d2", purpose: "p", without: "w", setting: "s", probe }));
  }
  results.push(
    checkVersions({
      extension: "e",
      editor: "e",
      appName: "a",
      platform: "p",
      target: null,
      toolchain: false,
      remote: null,
    }),
  );
  results.push(checkCrashed("c", new Error("e"), { label: "l", command: "c" }));
  return results;
}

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
