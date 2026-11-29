/**
 * Images in the preview (issue 0113).
 *
 * The core keeps an image's path as written, and the webview can read neither
 * that path nor the file behind it. The host rewrites each image from the card
 * it is written in; these tests hold the rules of that rewrite, against the
 * HTML markdown-it really writes.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import * as vscode from "vscode";

import { createMarkdownIt, type Block, type DocumentIR } from "@hypermarkdown/core";

import type { VaultCatalog } from "../src/catalog.js";
import { PreviewController } from "../src/preview/controller.js";
import {
  REFERENCE_DISPLAY_LIMIT,
  classifyImageSrc,
  collectImages,
  decideImage,
  displayReference,
  imagePath,
  placeholderHtml,
  rewriteImageTags,
  rewriteImages,
  type ImageProblem,
  type ImageResolver,
} from "../src/preview/images.js";
import { FILE_CHECK_TTL_MS, ImageFileCheck, remoteImages } from "../src/preview/imagePolicy.js";
import { PreviewPanel, webviewOptions } from "../src/preview/panel.js";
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

  it("tells a secure web address from an insecure one, and keeps a data image", () => {
    expect(classifyImageSrc("https://example.org/a.png")).toEqual({ kind: "web", secure: true });
    expect(classifyImageSrc("HTTPS://example.org/a.png")).toEqual({ kind: "web", secure: true });
    expect(classifyImageSrc("http://example.org/a.png")).toEqual({ kind: "web", secure: false });
    expect(classifyImageSrc("data:image/png;base64,AAAA")).toEqual({ kind: "data" });
  });

  it("refuses every other scheme, naming it", () => {
    for (const [src, scheme] of [
      ["file:///etc/passwd", "file"],
      ["vscode-resource:/x.png", "vscode-resource"],
      ["command:workbench.action.quit", "command"],
      ["javascript:alert(1)", "javascript"],
    ]) {
      expect(classifyImageSrc(src!), src).toEqual({ kind: "refuse", scheme });
    }
  });

  it("refuses a scheme-relative address and a path it cannot decode or read", () => {
    for (const src of ["//example.org/a.png", "%E0%A4%A.png", "a\\b.png", "?only-a-query"]) {
      expect(classifyImageSrc(src), src).toEqual({ kind: "refuse", scheme: null });
    }
  });
});

describe("deciding an image that is not a file", () => {
  const web = "https://example.org/a.png";

  it("blocks a web image while remote images are off, saying so", () => {
    expect(decideImage(web, "off")).toEqual({ reason: "remote-off", url: web });
  });

  it("shows an https image when remote images are on in a trusted workspace", () => {
    expect(decideImage(web, "on")).toBe(web);
  });

  it("blocks a web image in an untrusted workspace even with the setting on", () => {
    expect(decideImage(web, "untrusted")).toEqual({ reason: "remote-untrusted", url: web });
  });

  it("never shows an http image, whatever the setting", () => {
    for (const remote of ["on", "off", "untrusted"] as const) {
      expect(decideImage("http://example.org/a.png", remote)).toEqual({
        reason: "insecure",
        url: "http://example.org/a.png",
      });
    }
  });

  it("always shows a data image", () => {
    expect(decideImage("data:image/png;base64,AAAA", "off")).toBe("data:image/png;base64,AAAA");
  });

  it("names a refused scheme, and leaves a file to the caller", () => {
    expect(decideImage("vscode-resource:/x.png", "on")).toEqual({
      reason: "scheme",
      scheme: "vscode-resource",
    });
    expect(decideImage("//example.org/a.png", "on")).toEqual({ reason: "unreadable" });
    expect(decideImage("chart.png", "on")).toBeNull();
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
  it("rewrites a relative image, keeps its alt text and title, and records the reference", () => {
    const out = rewriteImageTags(html('![chart](chart.png "Q3")'), "notes/a.hmd", tagged);
    expect(out).toContain(
      '<img src="res:notes/a.hmd|chart.png" data-hmd-ref="chart.png" alt="chart" title="Q3">',
    );
  });

  it("hands the resolver the src unescaped, and escapes what comes back", () => {
    const out = rewriteImageTags(html("![x](a&b.png)"), "a.hmd", (_card, src) => `${src}"<`);
    expect(out).toContain('<img src="a&amp;b.png&quot;&lt;" data-hmd-ref="a&amp;b.png"');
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

  it("replaces an image it will not show with a placeholder: alt text, reference, reason", () => {
    const out = rewriteImageTags(html("![chart](img/chart.png)"), "a.hmd", () => ({
      reason: "missing",
      path: "vault/img/chart.png",
    }));
    expect(out).not.toContain("<img");
    expect(out).toContain('class="hmd-image-placeholder" data-hmd-reason="missing"');
    expect(out).toContain('<span class="hmd-image-placeholder-alt">chart</span>');
    expect(out).toContain('<code class="hmd-image-placeholder-src">img/chart.png</code>');
    expect(out).toContain("No file at vault/img/chart.png.");
    // A missing file offers no browser and no setting.
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("<button");
  });

  it("offers a blocked web image to the browser, and the setting that would show it", () => {
    const url = "https://example.org/a.png";
    const out = rewriteImageTags(html(`![logo](${url})`), "a.hmd", () => ({
      reason: "remote-off",
      url,
    }));
    expect(out).toContain('data-hmd-reason="remote-off"');
    expect(out).toContain(`<code class="hmd-image-placeholder-src">${url}</code>`);
    expect(out).toContain("Remote images are off.");
    expect(out).toContain(`<a class="hmd-image-placeholder-action" href="${url}">Open in browser</a>`);
    expect(out).toContain('data-hmd-action="remoteImagesSetting"');
  });

  it("offers no setting where the setting would not help", () => {
    for (const reason of ["remote-untrusted", "insecure"] as const) {
      const out = rewriteImageTags(html("![w](http://example.org/a.png)"), "a.hmd", () => ({
        reason,
        url: "http://example.org/a.png",
      }));
      expect(out, reason).toContain("Open in browser");
      expect(out, reason).not.toContain("remoteImagesSetting");
    }
  });

  it("says why for each kind of image it will not show", () => {
    const cases: [ImageProblem, string][] = [
      [{ reason: "remote-untrusted", url: "https://x/a.png" }, "not trusted"],
      [{ reason: "insecure", url: "http://x/a.png" }, "only over https"],
      [{ reason: "inaccessible", path: "a.png" }, "The file at a.png cannot be read."],
      [{ reason: "folder", path: "img" }, "img is a folder"],
      [{ reason: "outside" }, "outside every workspace folder"],
      [{ reason: "scheme", scheme: "vscode-resource" }, "vscode-resource: addresses"],
      [{ reason: "unreadable" }, "names no file"],
      [{ reason: "load-failed" }, "could not be loaded"],
    ];
    for (const [problem, text] of cases) {
      expect(placeholderHtml("a", "a.png", problem), problem.reason).toContain(text);
    }
  });

  it("escapes the reference, the alt text, and the address in a placeholder", () => {
    const evil = 'https://example.org/"><script>x</script>.png';
    const out = placeholderHtml('<b>"alt"</b>', evil, { reason: "remote-off", url: evil });
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("&lt;b&gt;&quot;alt&quot;&lt;/b&gt;");
    expect(out).toContain('href="https://example.org/&quot;&gt;&lt;script&gt;');
  });

  it("escapes a reference that markdown-it wrote, through the rewrite", () => {
    const out = rewriteImageTags(html('![a "b" <c>](x&y.png)'), "a.hmd", () => ({
      reason: "unreadable",
    }));
    expect(out).toContain('data-hmd-src="x&amp;y.png"');
    expect(out).toContain('<span class="hmd-image-placeholder-alt">a &quot;b&quot; &lt;c&gt;</span>');
  });

  it("shows the reference decoded, as the card wrote it, and shortens a long one", () => {
    expect(displayReference("my%20chart.png")).toBe("my chart.png");
    expect(displayReference("%E0%A4%A.png")).toBe("%E0%A4%A.png");
    const long = `data:image/png;base64,${"A".repeat(500)}`;
    expect(displayReference(long)).toHaveLength(REFERENCE_DISPLAY_LIMIT + 1);
  });

  it("names an image with no alt text as an image", () => {
    expect(placeholderHtml("", "a.png", { reason: "unreadable" })).toContain(
      '<span class="hmd-image-placeholder-alt">Image</span>',
    );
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

type Configuration = ReturnType<typeof vscode.workspace.getConfiguration>;

const stub = vscode as unknown as {
  workspace: {
    workspaceFolders: { uri: vscode.Uri; name: string; index: number }[] | undefined;
    isTrusted: boolean;
    fs: unknown;
    getConfiguration: (section?: string) => Configuration;
  };
};

const defaultConfiguration = stub.workspace.getConfiguration;

/**
 * Set `hyperMarkdown.preview.remoteImages` as the editor would report it: `on`
 * in the user settings, and `workspace` in the workspace settings.
 */
function setRemoteImages(on: boolean | undefined, workspace?: boolean): void {
  const mine = (section?: string, key?: string) =>
    section === "hyperMarkdown" && key === "preview.remoteImages";
  stub.workspace.getConfiguration = (section?: string) =>
    ({
      ...defaultConfiguration(section),
      get: <T>(key: string, fallback: T): T =>
        mine(section, key) && (workspace ?? on) !== undefined ? ((workspace ?? on) as T) : fallback,
      inspect: <T>(key: string) =>
        mine(section, key)
          ? ({ key, defaultValue: false, globalValue: on, workspaceValue: workspace } as unknown as {
              key: string;
              globalValue?: T;
            })
          : undefined,
    }) as Configuration;
}

/** A file system that holds exactly these paths, and counts its stats. */
function fakeFiles(files: Record<string, "file" | "folder" | "denied">): { stats: string[] } {
  const stats: string[] = [];
  stub.workspace.fs = {
    stat: async (uri: vscode.Uri) => {
      stats.push(uri.path);
      const kind = files[uri.path];
      if (kind === undefined) throw Object.assign(new Error("no file"), { code: "FileNotFound" });
      if (kind === "denied") throw Object.assign(new Error("denied"), { code: "NoPermissions" });
      return { type: kind === "folder" ? vscode.FileType.Directory : vscode.FileType.File };
    },
  };
  return { stats };
}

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

interface ControllerInternals {
  imageSource(vault: Vault, card: string, src: string): string | ImageProblem;
  imageFiles: ImageFileCheck;
  imageFilesOf(vault: Vault, document: DocumentIR): vscode.Uri[];
}

/** Ask a fresh controller for one image, after it checked the files it needs. */
async function imageSource(card: string, src: string): Promise<string | ImageProblem> {
  const preview = controller();
  const internals = preview as unknown as ControllerInternals;
  try {
    // The batch the controller would check before a render, from the HTML
    // markdown-it really writes for this image.
    const ir = documentOf(card, [htmlBlock("p", `![x](${src})`)]);
    expect(collectImages(ir)).toEqual([{ card, src: expect.any(String) }]);
    await internals.imageFiles.check(internals.imageFilesOf(vault, ir));
    return internals.imageSource(vault, card, src);
  } finally {
    preview.dispose();
  }
}

describe("the host's image source", () => {
  afterEach(() => {
    stub.workspace.workspaceFolders = undefined;
    stub.workspace.isTrusted = true;
    stub.workspace.fs = undefined;
    stub.workspace.getConfiguration = defaultConfiguration;
  });

  it("serves a file in the workspace as a webview resource", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    fakeFiles({ "/ws/vault/notes/chart.png": "file", "/ws/shared/x.svg": "file" });
    expect(await imageSource("notes/index.hmd", "chart.png")).toBe(
      "https://webview/ws/vault/notes/chart.png",
    );
    expect(await imageSource("notes/a.hmd", "../../shared/x.svg")).toBe(
      "https://webview/ws/shared/x.svg",
    );
  });

  it("explains a file that is not there, naming where it looked", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    fakeFiles({});
    expect(await imageSource("notes/a.hmd", "chart.png")).toEqual({
      reason: "missing",
      path: "vault/notes/chart.png",
    });
  });

  it("explains a file it cannot read, and a folder", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    fakeFiles({ "/ws/vault/secret.png": "denied", "/ws/vault/img": "folder" });
    expect(await imageSource("a.hmd", "secret.png")).toEqual({
      reason: "inaccessible",
      path: "vault/secret.png",
    });
    expect(await imageSource("a.hmd", "img")).toEqual({ reason: "folder", path: "vault/img" });
  });

  it("names the workspace folder when the window has several", async () => {
    stub.workspace.workspaceFolders = [
      { uri: workspaceUri, name: "ws", index: 0 },
      { uri: vscode.Uri.file("/other"), name: "other", index: 1 },
    ];
    fakeFiles({});
    expect(await imageSource("a.hmd", "chart.png")).toEqual({
      reason: "missing",
      path: "ws/vault/chart.png",
    });
  });

  it("explains a file outside every workspace folder", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    const { stats } = fakeFiles({ "/etc/x.png": "file" });
    expect(await imageSource("a.hmd", "../../etc/x.png")).toEqual({ reason: "outside" });
    // Nothing outside the workspace is even looked at.
    expect(stats).toEqual([]);
  });

  it("explains a refused scheme, naming it", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    expect(await imageSource("a.hmd", "vscode-resource:/ws/vault/a.png")).toEqual({
      reason: "scheme",
      scheme: "vscode-resource",
    });
  });

  it("explains a path that names the vault root", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    expect(await imageSource("notes/a.hmd", "..")).toEqual({ reason: "unreadable" });
  });

  it("passes a data image through untouched", async () => {
    expect(await imageSource("a.hmd", "data:image/png;base64,AAAA")).toBe(
      "data:image/png;base64,AAAA",
    );
  });

  it("blocks a web image by default", async () => {
    expect(await imageSource("a.hmd", "https://example.org/a.png")).toEqual({
      reason: "remote-off",
      url: "https://example.org/a.png",
    });
  });

  it("shows an https image with the setting on in a trusted workspace", async () => {
    setRemoteImages(true);
    expect(await imageSource("a.hmd", "https://example.org/a.png")).toBe(
      "https://example.org/a.png",
    );
  });

  it("blocks an https image in an untrusted workspace, setting or not", async () => {
    setRemoteImages(true);
    stub.workspace.isTrusted = false;
    expect(await imageSource("a.hmd", "https://example.org/a.png")).toEqual({
      reason: "remote-untrusted",
      url: "https://example.org/a.png",
    });
  });

  it("never shows an http image, even with the setting on", async () => {
    setRemoteImages(true);
    expect(await imageSource("a.hmd", "http://example.org/a.png")).toEqual({
      reason: "insecure",
      url: "http://example.org/a.png",
    });
  });
});

describe("the remote-images setting", () => {
  afterEach(() => {
    stub.workspace.isTrusted = true;
    stub.workspace.getConfiguration = defaultConfiguration;
  });

  it("is off when nobody set it", () => {
    expect(remoteImages()).toBe("off");
  });

  it("is on only when set and the workspace is trusted", () => {
    setRemoteImages(true);
    expect(remoteImages()).toBe("on");
    stub.workspace.isTrusted = false;
    expect(remoteImages()).toBe("untrusted");
    setRemoteImages(false);
    expect(remoteImages()).toBe("off");
  });

  it("ignores a value that a workspace's settings write", () => {
    setRemoteImages(undefined, true);
    expect(remoteImages()).toBe("off");
    setRemoteImages(false, true);
    expect(remoteImages()).toBe("off");
  });

  it("is declared off by default, window-scoped, and restricted in untrusted workspaces", () => {
    const manifest = JSON.parse(
      readFileSync(join(__dirname, "../package.json"), "utf8"),
    ) as {
      capabilities: { untrustedWorkspaces: { restrictedConfigurations?: string[] } };
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    const setting = manifest.contributes.configuration.properties["hyperMarkdown.preview.remoteImages"];
    expect(setting).toMatchObject({ type: "boolean", default: false, scope: "application" });
    expect(manifest.capabilities.untrustedWorkspaces.restrictedConfigurations).toContain(
      "hyperMarkdown.preview.remoteImages",
    );
  });
});

describe("checking image files", () => {
  afterEach(() => {
    stub.workspace.fs = undefined;
  });

  it("checks each file once, and again once the answer is stale", async () => {
    const { stats } = fakeFiles({ "/ws/a.png": "file" });
    let now = 0;
    const check = new ImageFileCheck(() => undefined, () => now);
    const a = vscode.Uri.file("/ws/a.png");
    const b = vscode.Uri.file("/ws/b.png");

    await check.check([a, b, a]);
    expect(stats).toEqual(["/ws/a.png", "/ws/b.png"]);
    expect(check.state(a)).toBe("file");
    expect(check.state(b)).toBe("missing");

    await check.check([a, b]);
    expect(stats).toHaveLength(2);

    now = FILE_CHECK_TTL_MS + 1;
    expect(check.state(a)).toBeUndefined();
    await check.check([a]);
    expect(stats).toHaveLength(3);
    check.dispose();
  });

  it("forgets a file the watcher reports created, and asks for a new render", async () => {
    fakeFiles({});
    let renders = 0;
    const watchers: { fireCreate(uri: vscode.Uri): void }[] = [];
    const original = vscode.workspace.createFileSystemWatcher;
    (vscode.workspace as { createFileSystemWatcher: unknown }).createFileSystemWatcher = (
      pattern: string,
    ) => {
      const watcher = original(pattern) as unknown as {
        created: { fire(uri: vscode.Uri): void };
      };
      watchers.push({ fireCreate: (uri) => watcher.created.fire(uri) });
      return watcher;
    };
    try {
      const check = new ImageFileCheck(() => (renders += 1));
      const a = vscode.Uri.file("/ws/a.png");
      await check.check([a]);
      expect(check.state(a)).toBe("missing");

      watchers[0]!.fireCreate(vscode.Uri.file("/ws/unrelated.png"));
      expect(renders).toBe(0);
      watchers[0]!.fireCreate(a);
      expect(renders).toBe(1);
      expect(check.state(a)).toBeUndefined();
      check.dispose();
    } finally {
      (vscode.workspace as { createFileSystemWatcher: unknown }).createFileSystemWatcher = original;
    }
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

// -- a whole render, and the page's policy --------------------------------

function quietCatalog(extra: Record<string, unknown> = {}): VaultCatalog {
  return {
    ready: false,
    onDidChange: () => ({ dispose: () => undefined }),
    cells: { onDidChange: () => ({ dispose: () => undefined }), runningIn: () => [] },
    ...extra,
  } as unknown as VaultCatalog;
}

describe("a render with images the preview does not show", () => {
  afterEach(() => {
    stub.workspace.workspaceFolders = undefined;
    stub.workspace.fs = undefined;
    stub.workspace.getConfiguration = defaultConfiguration;
  });

  it("posts a placeholder for each, and a resource address for the file that is there", async () => {
    stub.workspace.workspaceFolders = [{ uri: workspaceUri, name: "ws", index: 0 }];
    const { stats } = fakeFiles({ "/ws/vault/notes/here.png": "file" });
    const ir = documentOf("notes/a.hmd", [
      htmlBlock(
        "p",
        "![here](here.png) ![gone](gone.png) ![web](https://example.org/w.png) ![out](../../../x.png)",
      ),
    ]);
    const posted: unknown[] = [];
    const card = { vault: { ...vault, render: () => ir }, rel: "notes/a.hmd" };
    const catalog = quietCatalog({
      ready: true,
      attachDiagrams: async (document: DocumentIR) => document,
    });
    const webview = {
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      postMessage: async (message: unknown) => posted.push(message),
      asWebviewUri: (uri: vscode.Uri) => ({ toString: () => `https://webview${uri.path}` }),
    } as unknown as vscode.Webview;
    const preview = new PreviewController(catalog, webview);
    try {
      preview.show(card as never);
      await vi.waitFor(() => expect(posted).toHaveLength(1));
    } finally {
      preview.dispose();
    }

    const message = posted[0] as { document: DocumentIR };
    const block = message.document.blocks[0] as { html: string };
    expect(block.html).toContain(
      'src="https://webview/ws/vault/notes/here.png" data-hmd-ref="here.png"',
    );
    expect(block.html).toContain('data-hmd-reason="missing"');
    expect(block.html).toContain("No file at vault/notes/gone.png.");
    expect(block.html).toContain('data-hmd-reason="remote-off"');
    expect(block.html).toContain('data-hmd-reason="outside"');
    // The two files in the workspace were checked together; the one outside
    // it, and the web image, were not looked at.
    expect(stats.sort()).toEqual(["/ws/vault/notes/gone.png", "/ws/vault/notes/here.png"]);
  });

  it("opens the remote-images setting, and only that one, when the webview asks", () => {
    const listeners: ((raw: unknown) => void)[] = [];
    const webview = {
      onDidReceiveMessage: (listener: (raw: unknown) => void) => {
        listeners.push(listener);
        return { dispose: () => undefined };
      },
      postMessage: async () => true,
    } as unknown as vscode.Webview;
    const executed: unknown[][] = [];
    const commands = vscode.commands as unknown as { executeCommand: unknown };
    const original = commands.executeCommand;
    commands.executeCommand = async (...args: unknown[]) => {
      executed.push(args);
      return undefined;
    };
    const preview = new PreviewController(quietCatalog(), webview);
    try {
      listeners[0]!({ type: "remoteImagesSetting", setting: "terminal.integrated.shell" });
      expect(executed).toEqual([
        ["workbench.action.openSettings", "hyperMarkdown.preview.remoteImages"],
      ]);
    } finally {
      preview.dispose();
      commands.executeCommand = original;
    }
  });
});

describe("the page's policy follows the setting", () => {
  const panels = (
    vscode as unknown as {
      createdPanels: { panel: { webview: { html: string }; dispose(): void } }[];
    }
  ).createdPanels;
  const events = vscode.workspace as unknown as {
    configurationChanged: { fire(event: { affectsConfiguration(section: string): boolean }): void };
    trustGranted: { fire(value: void): void };
  };
  const changed = (setting: string) => ({
    affectsConfiguration: (section: string) => setting === section || setting.startsWith(`${section}.`),
  });

  function imgSrcOf(html: string): string {
    return /img-src ([^;"]*)/.exec(html)?.[1] ?? "";
  }

  function open(): { webview: { html: string } } {
    PreviewPanel.open(quietCatalog(), vscode.Uri.file("/ext"), {
      column: vscode.ViewColumn.Active,
    });
    return panels.at(-1)!.panel;
  }

  afterEach(() => {
    for (const created of panels.splice(0)) created.panel.dispose();
    stub.workspace.isTrusted = true;
    stub.workspace.getConfiguration = defaultConfiguration;
  });

  it("reloads the page with https: allowed when the setting is turned on, and without when off", () => {
    const panel = open();
    expect(imgSrcOf(panel.webview.html)).not.toContain("https:");

    setRemoteImages(true);
    events.configurationChanged.fire(changed("hyperMarkdown.preview.remoteImages"));
    expect(imgSrcOf(panel.webview.html)).toContain("https:");

    setRemoteImages(false);
    events.configurationChanged.fire(changed("hyperMarkdown.preview.remoteImages"));
    expect(imgSrcOf(panel.webview.html)).not.toContain("https:");
  });

  it("leaves the page alone when another setting changes", () => {
    const panel = open();
    const before = panel.webview.html;
    events.configurationChanged.fire(changed("hyperMarkdown.preview.embeds"));
    expect(panel.webview.html).toBe(before);
  });

  it("keeps https: out of an untrusted workspace, and lets it in once trust is granted", () => {
    setRemoteImages(true);
    stub.workspace.isTrusted = false;
    const panel = open();
    expect(imgSrcOf(panel.webview.html)).not.toContain("https:");

    stub.workspace.isTrusted = true;
    events.trustGranted.fire();
    expect(imgSrcOf(panel.webview.html)).toContain("https:");
  });
});
