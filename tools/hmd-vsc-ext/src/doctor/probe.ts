/**
 * Finding a program the way the extension would, and asking its version
 * (issue 0119).
 *
 * `d2` and `hql` are looked for in one order: the setting, which never falls
 * through; the build's own toolchain; `PATH`. The engines find a program by
 * running it on real input. The Doctor runs `--version` instead, in the same
 * order, and stops where the engine would have stopped.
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
  stdout: string;
  stderr: string;
}

export type Runner = (command: string, args: readonly string[]) => Promise<RunAnswer>;

export interface ProbeInput {
  /** The program's name on `PATH`. */
  name: string;
  /** The setting's name, for the message when the path it holds is wrong. */
  setting: string;
  /** The setting's value, or null when it is empty. */
  configuredPath: string | null;
  /** The program in this build's toolchain, or null when the build carries none. */
  bundledPath: string | null;
}

/** The first line of what the program printed, without its own name in front. */
export function versionLine(answer: RunAnswer, name: string): string | null {
  const first = (answer.stdout.trim() || answer.stderr.trim()).split(/\r?\n/)[0]?.trim() ?? "";
  if (first === "") return null;
  const prefix = new RegExp(`^${name.replace(/[^a-z0-9]/gi, "\\$&")}(?:\\s+version)?\\s+`, "i");
  return first.replace(prefix, "");
}

export async function probeProgram(input: ProbeInput, run: Runner): Promise<Probe> {
  const configured = input.configuredPath?.trim() ?? "";
  if (configured !== "") {
    const answer = await run(configured, ["--version"]);
    return answer.missing
      ? { found: false, reason: `${input.setting} names ${configured}, which is not an executable` }
      : {
          found: true,
          command: configured,
          source: "setting",
          version: versionLine(answer, input.name),
        };
  }
  if (input.bundledPath !== null) {
    const answer = await run(input.bundledPath, ["--version"]);
    if (!answer.missing) {
      return {
        found: true,
        command: input.bundledPath,
        source: "bundled",
        version: versionLine(answer, input.name),
      };
    }
  }
  const answer = await run(input.name, ["--version"]);
  if (!answer.missing) {
    return { found: true, command: input.name, source: "PATH", version: versionLine(answer, input.name) };
  }
  return {
    found: false,
    reason: `this build carries no ${input.name} for this platform, and none is on PATH`,
  };
}

/**
 * Run a program for its version, on the disk.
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
        resolve({ missing: code === "ENOENT" || code === "EACCES", stdout, stderr });
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
