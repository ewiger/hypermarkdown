/**
 * The vault fixture in Restricted Mode, with `hyperMarkdown.preview.remoteImages`
 * on in the user settings: trust still keeps `https:` images out.
 */

import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { closeAllEditors, openFile, previewTabs, waitFor, waitForRender } from "./helpers.js";
import { assertFixtureImages, assertImagePolicy } from "./images.js";

describe("remote-untrusted: remote images on, in Restricted Mode", () => {
  it("is not trusted, and the user setting is on", () => {
    assert.equal(vscode.workspace.isTrusted, false);
    assert.equal(
      vscode.workspace.getConfiguration("hyperMarkdown").get("preview.remoteImages"),
      true,
    );
  });

  it("shows a placeholder for the https image that names trust as the reason", async () => {
    await openFile("index.hmd");
    await vscode.commands.executeCommand("hyperMarkdown.openPreview");
    await waitFor("a preview tab", () => previewTabs().length > 0);
    const render = await waitForRender("index.hmd");
    assertFixtureImages(render["document"], "untrusted");
  });

  it("keeps https: out of the page's image policy", async () => {
    await assertImagePolicy("untrusted");
  });

  after(closeAllEditors);
});
