/**
 * The message boundary and the shell (HMD-0021 §4, §11).
 */

import { describe, expect, it } from "vitest";

import { buildShell, makeNonce } from "../src/preview/html.js";
import { classifyHref, isSafeRelativePath, parseWebviewMessage } from "../src/protocol.js";

describe("inbound messages", () => {
  it("accepts the shapes the webview sends", () => {
    expect(parseWebviewMessage({ type: "ready" })).toEqual({ type: "ready" });
    expect(parseWebviewMessage({ type: "initVault" })).toEqual({ type: "initVault" });
    // It carries no setting name, so whatever else arrives with it is dropped.
    expect(parseWebviewMessage({ type: "remoteImagesSetting", setting: "x" })).toEqual({
      type: "remoteImagesSetting",
    });
    expect(parseWebviewMessage({ type: "scrolled", line: 12 })).toEqual({
      type: "scrolled",
      line: 12,
    });
    expect(parseWebviewMessage({ type: "openTarget", path: "a.hmd", fragment: "x" })).toEqual({
      type: "openTarget",
      path: "a.hmd",
      fragment: "x",
    });
    expect(parseWebviewMessage({ type: "modeChanged", mode: "graph" })).toEqual({
      type: "modeChanged",
      mode: "graph",
    });
    expect(
      parseWebviewMessage({
        type: "graphView",
        view: { scope: "network", direction: "upstream" },
      }),
    ).toEqual({ type: "graphView", view: { scope: "network", direction: "upstream" } });
    expect(parseWebviewMessage({ type: "fullScreen", on: true })).toEqual({
      type: "fullScreen",
      on: true,
    });
  });

  it("rejects anything malformed rather than throwing", () => {
    for (const bad of [
      null,
      undefined,
      42,
      "ready",
      {},
      { type: "nope" },
      { type: "openSource", path: 5, line: 1 },
      { type: "scrolled", line: "twelve" },
      // The backlinks tab is gone, and a message from a webview that predates
      // its removal names a mode this build does not have.
      { type: "modeChanged", mode: "backlinks" },
      { type: "createCard" },
      { type: "graphView" },
      { type: "graphView", view: { scope: "network" } },
      { type: "graphView", view: { scope: "everything", direction: "upstream" } },
      { type: "fullScreen" },
      { type: "fullScreen", on: "yes" },
    ]) {
      expect(parseWebviewMessage(bad)).toBeNull();
    }
  });

  it("accepts Show for a diagram cell, and for nothing else", () => {
    const show = { type: "showDiagram", language: "mermaid#show", source: "flowchart LR\n" };
    expect(parseWebviewMessage(show)).toEqual(show);
    expect(parseWebviewMessage({ ...show, language: "d2#show" })).not.toBeNull();

    for (const bad of [
      { ...show, language: "mermaid" },
      { ...show, language: "d2" },
      { ...show, language: "hql#eval" },
      { ...show, language: "Mermaid#show" },
      { ...show, language: 7 },
      { ...show, source: 7 },
      { type: "showDiagram", language: "d2#show" },
      // Over the size bound of a render: a card's own fence would be refused.
      { ...show, source: "x".repeat(64 * 1024 + 1) },
    ]) {
      expect(parseWebviewMessage(bad)).toBeNull();
    }
  });
});

describe("path safety", () => {
  it("accepts a root-relative card path", () => {
    expect(isSafeRelativePath("specs/auth/login.hmd")).toBe(true);
  });

  it("rejects traversal, absolutes, and separators that are not '/'", () => {
    for (const bad of [
      "",
      "/etc/passwd",
      "../secrets.hmd",
      "specs/../../out.hmd",
      "specs\\auth.hmd",
      "a\0b.hmd",
    ]) {
      expect(isSafeRelativePath(bad)).toBe(false);
    }
  });
});

describe("content security policy", () => {
  const shell = buildShell({
    scriptUri: "vscode-resource://media/webview.js",
    styleUri: "vscode-resource://media/webview.css",
    katexUri: "vscode-resource://media/katex/katex.min.css",
    cspSource: "vscode-resource://self",
    nonce: "deadbeef",
  });

  it("forbids everything by default and grants no network access", () => {
    expect(shell).toContain("default-src 'none'");
    expect(shell).not.toContain("connect-src");
  });

  /** The `img-src` directive of a shell built with these remote-image rules. */
  function imgSrc(remoteImages?: "on" | "off" | "untrusted"): string {
    const built = buildShell({
      scriptUri: "s",
      styleUri: "c",
      katexUri: "k",
      cspSource: "vscode-resource://self",
      nonce: "n",
      ...(remoteImages === undefined ? {} : { remoteImages }),
    });
    return /img-src ([^;"]*)/.exec(built)?.[1] ?? "";
  }

  it("loads images only from the extension and data: unless remote images are on", () => {
    expect(imgSrc()).toBe("vscode-resource://self data:");
    expect(imgSrc("off")).toBe("vscode-resource://self data:");
    expect(imgSrc("untrusted")).toBe("vscode-resource://self data:");
  });

  it("adds https: and nothing else when remote images are on", () => {
    expect(imgSrc("on")).toBe("vscode-resource://self data: https:");
  });

  it("never admits http:, a wildcard, or any other directive for remote images", () => {
    for (const remote of ["on", "off", "untrusted"] as const) {
      const built = buildShell({
        scriptUri: "s",
        styleUri: "c",
        katexUri: "k",
        cspSource: "vscode-resource://self",
        nonce: "n",
        remoteImages: remote,
      });
      const csp = /content="([^"]*)"/.exec(built)?.[1] ?? "";
      expect(csp, remote).not.toMatch(/http:|\*/);
      expect(csp, remote).not.toContain("connect-src");
      // `https:` appears in `img-src` alone.
      expect(csp.replace(/img-src [^;]*/, ""), remote).not.toContain("https:");
    }
  });

  it("admits script only under the nonce, and stamps every script tag with it", () => {
    expect(shell).toContain("script-src 'nonce-deadbeef'");
    const scripts = [...shell.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain('nonce="deadbeef"');
  });

  it("carries a tab strip of exactly the tabs this build has", () => {
    expect(shell).toContain('data-mode="rendered"');
    expect(shell).toContain('data-mode="graph"');
    // Backlinks is one direction of the card scope, and a strip offering both
    // would offer the same thing twice (HMD-0025).
    expect(shell).not.toContain("backlinks");
  });

  it("carries the elements the graph tab wires itself to", () => {
    // The tab reaches into the shell by selector, so the two are one contract:
    // a renamed class here is a tab that silently never draws.
    const shellDocument = new DOMParser().parseFromString(shell, "text/html");
    const graph = shellDocument.getElementById("hmd-graph");

    expect(graph?.querySelector(".hmd-graph-canvas")).not.toBeNull();
    expect(graph?.querySelector(".hmd-graph-note")).not.toBeNull();
    expect(
      Array.from(graph!.querySelectorAll(`[data-scope]`), (node) =>
        node.getAttribute("data-scope"),
      ),
    ).toEqual(["card", "network"]);
    expect(
      Array.from(graph!.querySelectorAll(`[data-direction]`), (node) =>
        node.getAttribute("data-direction"),
      ),
    ).toEqual(["upstream", "downstream"]);
    expect(
      Array.from(graph!.querySelectorAll(`[data-action]`), (node) =>
        node.getAttribute("data-action"),
      ),
    ).toEqual(["zoom-in", "zoom-out", "fit", "layout", "fullscreen"]);
  });

  it("mints a fresh nonce per load", () => {
    expect(makeNonce()).not.toBe(makeNonce());
    expect(makeNonce()).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("plain Markdown links", () => {
  it("carries the href as written", () => {
    expect(parseWebviewMessage({ type: "openHref", href: "../foo/bar.md" })).toEqual({
      type: "openHref",
      href: "../foo/bar.md",
    });
    expect(parseWebviewMessage({ type: "openHref", href: "" })).toBeNull();
    expect(parseWebviewMessage({ type: "openHref", href: 3 })).toBeNull();
  });

  it("reads a relative path, leaving .. for the host to resolve", () => {
    expect(classifyHref("../foo/bar.md")).toEqual({
      kind: "file",
      path: "../foo/bar.md",
      fragment: null,
    });
    expect(classifyHref("notes/a%20card.hmd#Some%20heading")).toEqual({
      kind: "file",
      path: "notes/a card.hmd",
      fragment: "Some heading",
    });
    expect(classifyHref("/top.hmd?x=1")).toEqual({ kind: "file", path: "/top.hmd", fragment: null });
  });

  it("hands the web and mail to the system, and refuses every other scheme", () => {
    expect(classifyHref("https://hql-lang.org/")).toEqual({
      kind: "external",
      url: "https://hql-lang.org/",
    });
    expect(classifyHref("MAILTO:a@example.org")).toEqual({
      kind: "external",
      url: "MAILTO:a@example.org",
    });
    for (const bad of [
      "command:workbench.action.terminal.new",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "vscode://settings",
      "//example.org/x",
      "%E0%A4%A",
      "a\\b.md",
    ]) {
      expect(classifyHref(bad), bad).toBeNull();
    }
  });
});
