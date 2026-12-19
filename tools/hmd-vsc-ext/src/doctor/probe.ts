/**
 * Finding a program the way the extension would, and asking its version
 * (issue 0119).
 *
 * `d2`, `merman-cli`, `hql` and `len` are looked for in one order: the setting, which never falls
 * through; the build's own toolchain; `PATH`. The engines find a program by
 * running it on real input. The Doctor runs `--version` instead, in the same
 * order, and stops where the engine would have stopped.
 *
 * No program is run in an untrusted workspace: a program named by its
 * settings, or found on `PATH` from its folder, is the workspace's choice, and
 * running one there would be a security exception the user never granted.
 * Two gates enforce it. `probeProgram` and `serverVersion` take the trust and
 * return a refusal without calling the runner, and the runner the Doctor
 * uses, `trustedRunner`, asks the trust again and rejects before it runs.
 *
 * Free of the `vscode` API: the runner is injected, so the order is tested
 * without a program on the disk.
 */

import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

import type { Probe } from "./checks.js";

/** How long a program may take to print its version. */
const VERSION_TIMEOUT_MS = 5_000;

export interface RunAnswer {
  /** True when there is no such program, or it may not be run. */
  missing: boolean;
  /**
   * True when the program was started and did not end with exit code 0. A
   * program that needs a newer system library than the machine has ends
   * this way, before it prints a version.
   */
  failed?: boolean;
  stdout: string;
  stderr: string;
}

export type Runner = (command: string, args: readonly string[]) => Promise<RunAnswer>;

export interface ProbeInput {
  /** Whether the workspace is trusted. When it is not, nothing is run. */
  trusted: boolean;
  /** The program's name on `PATH`. */
  name: string;
  /** The setting's name, for the message when the path it holds is wrong. */
  setting: string;
  /** The setting's value, or null when it is empty. */
  configuredPath: string | null;
  /** The program in this build's toolchain, or null when the build carries none. */
  bundledPath: string | null;
}

/** The first line of what the program printed, or null when it printed nothing. */
function firstLine(answer: RunAnswer): string | null {
  const first = (answer.stdout.trim() || answer.stderr.trim()).split(/\r?\n/)[0]?.trim() ?? "";
  return first === "" ? null : first;
}

/** The first line of what the program printed, without its own name in front. */
export function versionLine(answer: RunAnswer, name: string): string | null {
  const first = firstLine(answer);
  if (first === null) return null;
  const prefix = new RegExp(`^${name.replace(/[^a-z0-9]/gi, "\\$&")}(?:\\s+version)?\\s+`, "i");
  return first.replace(prefix, "");
}

export async function probeProgram(input: ProbeInput, run: Runner): Promise<Probe> {
  if (!input.trusted) return { found: null, refused: "untrusted" };
  const configured = input.configuredPath?.trim() ?? "";
  if (configured !== "") {
    const answer = await run(configured, ["--version"]);
    return answer.missing
      ? {
          found: false,
          reason: `${input.setting} names ${configured}, which is not an executable`,
          configured: true,
        }
      : {
          found: true,
          command: configured,
          source: "setting",
          version: versionLine(answer, input.name),
        };
  }
  // What the bundled program said when it was started and did not run.
  let broken: string | null = null;
  if (input.bundledPath !== null) {
    const answer = await run(input.bundledPath, ["--version"]);
    if (answer.failed === true) {
      broken = firstLine(answer) ?? "it ended with an error and printed nothing";
    } else if (!answer.missing) {
      return {
        found: true,
        command: input.bundledPath,
        source: "bundled",
        version: versionLine(answer, input.name),
      };
    }
  }
  const answer = await run(input.name, ["--version"]);
  if (!answer.missing && answer.failed !== true) {
    return { found: true, command: input.name, source: "PATH", version: versionLine(answer, input.name) };
  }
  return {
    found: false,
    reason:
      broken === null
        ? `this build carries no ${input.name} for this platform, and none is on PATH`
        : `the ${input.name} in this build does not start on this system (${broken}), and none is on PATH`,
    configured: false,
  };
}

/**
 * The version of the language server: the one it reported, or else the one
 * its program prints. Nothing is run in an untrusted workspace, where the
 * server does not start either.
 */
export async function serverVersion(
  input: { trusted: boolean; reported: string | null; command: string | null },
  run: Runner,
): Promise<string | null> {
  if (input.reported !== null) return input.reported;
  if (!input.trusted || input.command === null) return null;
  const probe = await probeProgram(
    {
      trusted: true,
      name: "hmd-lsp",
      setting: "hyperMarkdown.languageServer.path",
      configuredPath: input.command,
      bundledPath: null,
    },
    run,
  );
  return probe.found === true ? probe.version : null;
}

/** Raised by `trustedRunner` in place of running a program. */
export class UntrustedWorkspaceError extends Error {
  constructor(command: string) {
    super(`${command} was not run: the workspace is not trusted.`);
    this.name = "UntrustedWorkspaceError";
  }
}

/**
 * A runner that asks `isTrusted` at the moment of each call and rejects,
 * without running anything, when the workspace is not trusted.
 */
export function trustedRunner(isTrusted: () => boolean, run: Runner): Runner {
  return async (command, args) => {
    if (!isTrusted()) throw new UntrustedWorkspaceError(command);
    return run(command, args);
  };
}

/**
 * Run a program for its version, on the disk. The Doctor reaches it only
 * through `trustedRunner`.
 *
 * In the temporary directory, so a program named without a path is never
 * taken from the workspace.
 */
export const runOnDisk: Runner = (command, args) =>
  new Promise((resolve) => {
    const child = execFile(
      command,
      [...args],
      { cwd: tmpdir(), timeout: VERSION_TIMEOUT_MS, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = error === null ? undefined : (error as NodeJS.ErrnoException).code;
        const missing = code === "ENOENT" || code === "EACCES";
        resolve({ missing, failed: error !== null && !missing, stdout, stderr });
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
