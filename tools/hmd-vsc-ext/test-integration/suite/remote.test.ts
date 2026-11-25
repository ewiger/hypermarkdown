/**
 * The vault fixture, trusted, with `hyperMarkdown.preview.remoteImages` on in
 * the user settings: `https:` images load, and `http:` ones still do not.
 */

import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { closeAllEditors, openFile, previewTabs, waitFor, waitForRender } from "./helpers.js";
import { assertFixtureImages, assertImagePolicy } from "./images.js";

describe("remote: remote images on, in a trusted window", () => {
  it("is trusted and has the setting on", () => {
    assert.equal(vscode.workspace.isTrusted, true);
    assert.equal(
      vscode.workspace.getConfiguration("hyperMarkdown").get("preview.remoteImages"),
      true,
    );
  });

  it("shows the https image, and still a placeholder for the http one", async () => {
    await openFile("index.hmd");
    await vscode.commands.executeCommand("hyperMarkdown.openPreview");
    await waitFor("a preview tab", () => previewTabs().length > 0);
    const render = await waitForRender("index.hmd");
    assertFixtureImages(render["document"], "on");
  });

  it("puts https:, and nothing wider, into the page's image policy", async () => {
    await assertImagePolicy("on");
  });

  after(closeAllEditors);
});
