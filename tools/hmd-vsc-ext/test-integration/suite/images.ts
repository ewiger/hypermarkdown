/**
 * What the vault fixture's `index.hmd` must show for each of its four images,
 * under each state of the remote-images setting. Shared by every suite that
 * opens the vault fixture.
 */

import * as assert from "node:assert/strict";
import * as path from "node:path";

import { imgSrcPolicy, imagesOf, workspaceRoot } from "./helpers.js";

const WEB = "https://example.com/x.png";
const PLAIN = "http://example.com/y.png";

/** `off`: the setting is off. `on`: on, in a trusted window. `untrusted`: on, in Restricted Mode. */
export type RemoteState = "off" | "on" | "untrusted";

/** Check the images of a render of the vault fixture's `index.hmd`. */
export function assertFixtureImages(document: unknown, remote: RemoteState): void {
  const { sources, placeholders } = imagesOf(document);
  const byRef = new Map(placeholders.map((p) => [p.src, p]));

  // A file next to the card: a webview resource for that file.
  const local = sources.find((src) => src.endsWith("/img.png"));
  assert.ok(local, `no image ending in /img.png among ${JSON.stringify(sources)}`);
  assert.match(local, /vscode-resource/, "img.png is not a webview resource URI");
  const localPath = decodeURIComponent(new URL(local).pathname);
  assert.ok(
    localPath.endsWith(`${path.basename(workspaceRoot())}/img.png`),
    `${localPath} is not the fixture's img.png`,
  );

  // A file that is not there: a placeholder that names it.
  expectPlaceholder(byRef.get("gone.png"), "gone.png", "missing");
  assert.match(byRef.get("gone.png")!.why, /gone\.png/);

  // An https image: shown only when the setting is on and the window trusted.
  if (remote === "on") {
    assert.ok(sources.includes(WEB), `${WEB} is not shown, with the setting on`);
    assert.equal(byRef.get(WEB), undefined);
  } else {
    expectPlaceholder(byRef.get(WEB), WEB, remote === "off" ? "remote-off" : "remote-untrusted");
    assert.ok(!sources.includes(WEB), `${WEB} is shown with remote images ${remote}`);
  }

  // An http image: never shown, whatever the setting says.
  expectPlaceholder(byRef.get(PLAIN), PLAIN, "insecure");
  assert.ok(!sources.includes(PLAIN), `${PLAIN} is shown`);

  assert.equal(placeholders.length, remote === "on" ? 2 : 3, JSON.stringify(placeholders));
}

function expectPlaceholder(
  placeholder: ReturnType<typeof imagesOf>["placeholders"][number] | undefined,
  ref: string,
  reason: string,
): void {
  assert.ok(placeholder, `no placeholder for ${ref}`);
  assert.equal(placeholder.reason, reason, `the reason for ${ref}`);
  assert.equal(placeholder.src, ref, "the placeholder keeps the reference as written");
  assert.equal(placeholder.shown, ref, "the placeholder shows the reference");
  assert.ok(placeholder.why.trim().length > 10, `no reason is given for ${ref}`);
}

/** Check that the preview page lets `https:` images load only when it should. */
export async function assertImagePolicy(remote: RemoteState): Promise<void> {
  const sources = await imgSrcPolicy();
  assert.equal(
    sources.includes("https:"),
    remote === "on",
    `img-src is ${sources.join(" ")} with remote images ${remote}`,
  );
  assert.ok(!sources.includes("http:"), `img-src allows http: (${sources.join(" ")})`);
  assert.ok(!sources.includes("*"), `img-src allows everything (${sources.join(" ")})`);
}
