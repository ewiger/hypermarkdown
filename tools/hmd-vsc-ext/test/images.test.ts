/**
 * Images in the preview (issue 0113).
 *
 * The core keeps an image's path as written, and the webview can read neither
 * that path nor the file behind it. The host rewrites each image from the card
 * it is written in; these tests hold the rules of that rewrite, against the
 * HTML markdown-it really writes.
 */

import { afterEach, describe, expect, it } from "vitest";

import * as vscode from "vscode";

import { createMarkdownIt, type Block, type DocumentIR } from "@hypermarkdown/core";

import type { VaultCatalog } from "../src/catalog.js";
import { PreviewController } from "../src/preview/controller.js";
import {
  classifyImageSrc,
  imagePath,
  rewriteImageTags,
  rewriteImages,
  type ImageResolver,
} from "../src/preview/images.js";
import { webviewOptions } from "../src/preview/panel.js";
import type { Vault } from "../src/vault.js";

const md = createMarkdownIt();

/** A resolver that shows which card each image was read from. */
const tagged: ImageResolver = (card, src) => `res:${card}|${src}`;

function html(markdown: string): string {
  return md.render(markdown);
}

function documentOf(path: string, blocks: Block[]): DocumentIR {
  return {
    irVersion: 4,
    path,
    breadcrumb: [],
    frontmatter: {},
    headings: [],
    anchors: [],
    blocks,
  };
}

function htmlBlock(key: string, markdown: string): Block {
  return { kind: "html", key, html: html(markdown), span: { line: 1 } } as unknown as Block;
}

describe("reading an image's src", () => {
  it("reads a relative path as a file", () => {
    expect(classifyImageSrc("chart.png")).toEqual({ kind: "file", path: "chart.png" });
    expect(classifyImageSrc("../img/chart.png")).toEqual({ kind: "file", path: "../img/chart.png" });
  });

  it("decodes what markdown-it percent-encoded, and drops a query and a fragment", () => {
    expect(classifyImageSrc("my%20chart.svg?v=2#top")).toEqual({
      kind: "file",
      path: "my chart.svg",
    });
  });

  it("keeps a web address and a data image as written", () => {
    expect(classifyImageSrc("https://example.org/a.png")).toEqual({ kind: "keep" });
    expect(classifyImageSrc("HTTP://example.org/a.png")).toEqual({ kind: "keep" });
    expect(classifyImageSrc("data:image/png;base64,AAAA")).toEqual({ kind: "keep" });
  });

  it("refuses every other scheme, and a scheme-relative address", () => {
    for (const src of [
      "file:///etc/passwd",
      "vscode-resource:/x.png",
      "command:workbench.action.quit",
      "javascript:alert(1)",
      "//example.org/a.png",
    ]) {
      expect(classifyImageSrc(src), src).toEqual({ kind: "refuse" });
    }
  });

  it("refuses a path it cannot decode or read", () => {
    expect(classifyImageSrc("%E0%A4%A.png")).toEqual({ kind: "refuse" });
    expect(classifyImageSrc("a\\b.png")).toEqual({ kind: "refuse" });
    expect(classifyImageSrc("?only-a-query")).toEqual({ kind: "refuse" });
  });
});

describe("where an image path points", () => {
  it("reads a relative path from the card's own folder", () => {
    expect(imagePath("notes/alpha.hmd", "chart.png")).toBe("notes/chart.png");
    expect(imagePath("alpha.hmd", "./img/chart.png")).toBe("img/chart.png");
  });

  it("reads a folder note's image from the folder it is the note of", () => {
    expect(imagePath("notes/index.hmd", "chart.png")).toBe("notes/chart.png");
  });

  it("follows `..` out of the card's folder", () => {
    expect(imagePath("notes/deep/alpha.hmd", "../img/chart.png")).toBe("notes/img/chart.png");
  });

  it("keeps a `..` that leaves the vault, for the caller to judge", () => {
    expect(imagePath("alpha.hmd", "../shared/chart.png")).toBe("../shared/chart.png");
    expect(imagePath("notes/alpha.hmd", "../../../x.png")).toBe("../../x.png");
  });

  it("reads a path starting with `/` from the vault root", () => {
    expect(imagePath("notes/deep/alpha.hmd", "/img/chart.png")).toBe("img/chart.png");
  });

  it("names no file for the vault root itself", () => {
    expect(imagePath("alpha.hmd", ".")).toBeNull();
    expect(imagePath("notes/alpha.hmd", "..")).toBeNull();
  });
});

describe("rewriting the HTML markdown-it writes", () => {
  it("rewrites a relative image and keeps its alt text and title", () => {
    const out = rewriteImageTags(html('![chart](chart.png "Q3")'), "notes/a.hmd", tagged);
    expect(out).toContain('<img src="res:notes/a.hmd|chart.png" alt="chart" title="Q3">');
  });

  it("hands the resolver the src unescaped, and escapes what comes back", () => {
    const out = rewriteImageTags(html("![x](a&b.png)"), "a.hmd", (_card, src) => `${src}"<`);
    expect(out).toContain('<img src="a&amp;b.png&quot;&lt;"');
  });

  it("rewrites every image in an island", () => {
    const out = rewriteImageTags(html("![a](a.png) and ![b](b.png)"), "a.hmd", tagged);
    expect(out).toContain('src="res:a.hmd|a.png"');
    expect(out).toContain('src="res:a.hmd|b.png"');
  });

  it("leaves an image the resolver keeps exactly as written", () => {
    const source = html("![w](https://example.org/a.png) ![d](data:image/png;base64,AAAA)");
    expect(rewriteImageTags(source, "a.hmd", (_card, src) => src)).toBe(source);
  });

  it("shows a refused image without a src, naming its address", () => {
    const out = rewriteImageTags(html("![chart](chart.png)"), "a.hmd", () => null);
    expect(out).not.toMatch(/\ssrc=/);
    expect(out).toContain('class="hmd-image-refused"');
    expect(out).toContain('data-hmd-src="chart.png"');
    expect(out).toContain('alt="chart"');
  });

  it("does not touch an image tag the card's own text spells out", () => {
    // `html: false` escapes it, so it is text and never an image.
    const source = html('<img src="chart.png">');
    expect(rewriteImageTags(source, "a.hmd", tagged)).toBe(source);
  });
});

describe("rewriting a document", () => {
  it("reads an embedded card's images from the embedded card", () => {
    const child = documentOf("shared/chart-card.hmd", [htmlBlock("c", "![c](chart.png)")]);
    const ir = documentOf("notes/index.hmd", [
      htmlBlock("p", "![p](cover.png)"),
      {
        kind: "embed",
        key: "e",
        target: {} as never,
        resolution: { state: "resolved", path: child.path, candidates: [] },
        document: child,
        failure: null,
        depth: 1,
        span: { line: 2 },
      } as unknown as Block,
    ]);

    const out = rewriteImages(ir, tagged);
    const [parent, embed] = out.blocks;
    expect(parent?.kind === "html" && parent.html).toContain('src="res:notes/index.hmd|cover.png"');
    expect(embed?.kind === "embed" && embed.document?.blocks[0]).toMatchObject({
      html: expect.stringContaining('src="res:shared/chart-card.hmd|chart.png"'),
    });
  });

  it("reads a cell's output images from the card that holds the cell", () => {
    const ir = documentOf("notes/a.hmd", [
      {
        kind: "cell",
        key: "k",
        output: { status: "ok", hash: null, current: true, blocks: [htmlBlock("o", "![o](out.png)")] },
      } as unknown as Block,
    ]);
    const cell = rewriteImages(ir, tagged).blocks[0];
    expect(cell?.kind === "cell" && cell.output?.blocks[0]).toMatchObject({
      html: expect.stringContaining('src="res:notes/a.hmd|out.png"'),
    });
  });

  it("returns a block with no image as it was", () => {
    const block = htmlBlock("p", "no pictures here");
    expect(rewriteImages(documentOf("a.hmd", [block]), tagged).blocks[0]).toBe(block);
  });
});

// -- the host's half: files, the workspace, and the webview ------------------

const stub = vscode as unknown as {
  workspace: { workspaceFolders: { uri: vscode.Uri; name: string; index: number }[] | undefined };
};

const workspaceUri = vscode.Uri.file("/ws");
const vault = { key: "file:///ws/vault", root: vscode.Uri.file("/ws/vault") } as unknown as Vault;

function controller(): PreviewController {
  const catalog = {
    ready: false,
    onDidChange: () => ({ dispose: () => undefined }),
    cells: { onDidChange: () => ({ dispose: () => undefined }), runningIn: () => [] },
  } as unknown as VaultCatalog;
  const webview = {
    onDidReceiveMessage: () => ({ dispose: () => undefined }),
    postMessage: async () => true,
    asWebviewUri: (uri: vscode.Uri) => ({ toString: () => `https://webview${uri.path}` }),
  } as unknown as vscode.Webview;
  return new PreviewController(catalog, webview);
}

function imageSource(card: string, src: string): string | null {
  const preview = controller();
  try {
    return (
      preview as unknown as {
        imageSource(vault: Vault, card: string, src: string): string | null;
      }
    ).imageSource(vault, card, src);
  } finally {
    preview.dispose();
  }
}

describe("the host's image source", () => {
  afterEach(() => {
    stub.workspace.workspaceFolders = undefined;
  });

  it("serves a file in the workspace as a webview resource", () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    expect(imageSource("notes/index.hmd", "chart.png")).toBe("https://webview/ws/vault/notes/chart.png");
    expect(imageSource("notes/a.hmd", "../../shared/x.svg")).toBe("https://webview/ws/shared/x.svg");
  });

  it("refuses a file outside every workspace folder", () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    expect(imageSource("a.hmd", "../../etc/x.png")).toBeNull();
  });

  it("passes a web image and a data image through untouched", () => {
    expect(imageSource("a.hmd", "https://example.org/a.png")).toBe("https://example.org/a.png");
    expect(imageSource("a.hmd", "data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  });

  it("refuses another scheme", () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    expect(imageSource("a.hmd", "vscode-resource:/ws/vault/a.png")).toBeNull();
  });
});

describe("what the webview may read", () => {
  afterEach(() => {
    stub.workspace.workspaceFolders = undefined;
  });

  it("is the extension's media folder and the workspace folders, and nothing else", () => {
    stub.workspace.workspaceFolders = [
      { uri: workspaceUri, name: "ws", index: 0 },
      { uri: vscode.Uri.file("/other"), name: "other", index: 1 },
    ];
    const roots = webviewOptions(vscode.Uri.file("/ext")).localResourceRoots ?? [];
    expect(roots.map((root) => root.path)).toEqual(["/ext/media", "/ws", "/other"]);
  });

  it("is the media folder alone in a window with no folder", () => {
    const roots = webviewOptions(vscode.Uri.file("/ext")).localResourceRoots ?? [];
    expect(roots.map((root) => root.path)).toEqual(["/ext/media"]);
  });
});
