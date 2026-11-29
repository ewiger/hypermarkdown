/**
 * Launch the Extension Host integration suite: one VS Code window per suite,
 * each on a fresh copy of its fixture workspace.
 *
 *   node test-integration/run.mjs              # every suite
 *   node test-integration/run.mjs vault doctor # only the suites named
 *
 * `@vscode/test-electron` downloads VS Code into `.vscode-test/` on the first
 * run (about 300 MB) and reuses it after. `HMD_VSCODE_VERSION` picks the build:
 * `stable` (the default), `insiders`, or a version such as `1.106.0`.
 *
 * The window is spawned here rather than through `runTests`, because
 * `runTests` always passes `--disable-workspace-trust`, and the `untrusted`
 * suite needs a window in Restricted Mode. Every other suite gets that flag,
 * exactly as `runTests` would pass it.
 */

import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const extensionRoot = resolve(here, "..");
const outDir = join(extensionRoot, "out", "test-integration");
const cacheDir = join(extensionRoot, ".vscode-test");

/** The user setting that lets the preview load `https:` images. */
const REMOTE_IMAGES = { "hyperMarkdown.preview.remoteImages": true };

/**
 * Each suite: the fixture it opens, whether the window trusts it, and any user
 * settings of its own.
 */
const SUITES = {
  vault: { fixture: "vault", trusted: true },
  association: { fixture: "association", trusted: true },
  novault: { fixture: "novault", trusted: true },
  untrusted: { fixture: "vault", trusted: false },
  remote: { fixture: "vault", trusted: true, settings: REMOTE_IMAGES },
  "remote-untrusted": { fixture: "vault", trusted: false, settings: REMOTE_IMAGES },
};

/** User settings for every window: no prompts, no network, no surprises. */
const USER_SETTINGS = {
  "workbench.startupEditor": "none",
  "workbench.enableExperiments": false,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoCheckUpdates": false,
  "extensions.autoUpdate": false,
  "git.enabled": false,
  "chat.disableAIFeatures": true,
  // Restricted Mode without the modal that would otherwise wait for a click.
  "security.workspace.trust.startupPrompt": "never",
  "security.workspace.trust.banner": "never",
  "security.workspace.trust.emptyWindow": false,
};

const requested = process.argv.slice(2);
for (const name of requested) {
  if (!(name in SUITES)) {
    console.error(`Unknown suite ${name}. Suites: ${Object.keys(SUITES).join(", ")}.`);
    process.exit(2);
  }
}
const suites = requested.length > 0 ? requested : Object.keys(SUITES);

await bundleTests();

const version = process.env["HMD_VSCODE_VERSION"] || "stable";
const executable = await downloadAndUnzipVSCode({ version, cachePath: cacheDir });
console.log(`VS Code: ${executable}`);

const failed = [];
for (const name of suites) {
  console.log(`\n=== suite: ${name} ===`);
  const code = await runSuite(name, SUITES[name]);
  if (code !== 0) failed.push(`${name} (exit ${code})`);
}

if (failed.length > 0) {
  console.error(`\nFailed: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`\nEvery suite passed: ${suites.join(", ")}.`);

/** Bundle the suite entry and each test file, with `vscode` and mocha left to the host. */
async function bundleTests() {
  rmSync(outDir, { recursive: true, force: true });
  await build({
    entryPoints: [
      join(here, "suite", "index.ts"),
      ...Object.keys(SUITES).map((name) => join(here, "suite", `${name}.test.ts`)),
    ],
    outdir: outDir,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    sourcemap: true,
    external: ["vscode", "mocha"],
    logLevel: "warning",
  });
}

async function runSuite(name, { fixture, trusted, settings = {} }) {
  // A copy, because the suites write: a created card, a removed association.
  // `realpath`, because macOS's temporary directory is behind a symbolic link
  // and VS Code reports the resolved path.
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), `hmd-it-${name}-`)));
  cpSync(join(here, "fixtures", fixture), workspace, { recursive: true });

  // Not under `.vscode-test/`: VS Code puts its IPC socket in the user data
  // directory, and a socket path longer than 103 characters fails on macOS.
  const userData = mkdtempSync(join(tmpdir(), `hmd-ud-`));
  mkdirSync(join(userData, "User"), { recursive: true });
  writeFileSync(join(userData, "User", "settings.json"), JSON.stringify({ ...USER_SETTINGS, ...settings }, null, 2));
  const extensions = join(cacheDir, "extensions");
  mkdirSync(extensions, { recursive: true });

  const args = [
    workspace,
    // The flags `runTests` passes, for the same reasons.
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--disable-updates",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-cached-data",
    ...(trusted ? ["--disable-workspace-trust"] : []),
    "--disable-extensions",
    `--user-data-dir=${userData}`,
    `--extensions-dir=${extensions}`,
    `--extensionDevelopmentPath=${extensionRoot}`,
    `--extensionTestsPath=${join(outDir, "index.js")}`,
  ];

  // A terminal inside VS Code exports variables that would make the new
  // window run as Node, or hand its arguments to the editor it runs in.
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key === "ELECTRON_RUN_AS_NODE" || key.startsWith("VSCODE_")) delete env[key];
  }
  Object.assign(env, {
    HMD_EXTENSION_TEST: "1",
    HMD_TEST_SUITE: name,
    HMD_TEST_WORKSPACE: workspace,
  });

  try {
    return await new Promise((resolveExit) => {
      const child = spawn(executable, args, { env, stdio: ["ignore", "inherit", "inherit"] });
      child.on("error", (error) => {
        console.error(`Could not start VS Code: ${error.message}`);
        resolveExit(1);
      });
      child.on("exit", (code, signal) => resolveExit(code ?? (signal === null ? 1 : `signal ${signal}`)));
    });
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(userData, { recursive: true, force: true });
  }
}
