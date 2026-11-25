/**
 * The entry VS Code calls inside the Extension Host, as `--extensionTestsPath`.
 *
 * One window runs one suite, named by `HMD_TEST_SUITE`, because each suite
 * needs its own workspace: a vault, a vault with an association, a folder
 * with no vault, and a window in Restricted Mode.
 */

import * as path from "node:path";

import Mocha from "mocha";

export async function run(): Promise<void> {
  const suite = process.env["HMD_TEST_SUITE"];
  if (suite === undefined || suite === "") throw new Error("HMD_TEST_SUITE is not set.");

  const mocha = new Mocha({ ui: "bdd", color: true, timeout: 60_000 });
  mocha.addFile(path.join(__dirname, `${suite}.test.js`));

  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) reject(new Error(`${failures} test(s) failed in the ${suite} suite.`));
      else resolve();
    });
  });
}
