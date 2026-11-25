/**
 * Images in the preview (issue 0113).
 *
 * The core renders `![chart](chart.png)` with markdown-it and keeps the path as
 * written. In the webview that path would resolve against the webview's own
 * address, and the webview may read only the files it is told it may read. So
 * the host rewrites each image before the IR is posted: a path becomes a
 * webview resource URI for the file next to the card it is written in, a web
 * address or a `data:` image is left alone, and anything else loses its `src`.
 *
 * Everything here is pure, so the rules can be tested without an editor. The
 * controller supplies the one step that needs one: turning a file into a
 * webview URI.
 */

import type { Block, DocumentIR } from "@hypermarkdown/core";

/** What the host does with one image's `src`. */
export type ImageSource =
  /** A web address or a `data:` image: posted as written. */
  | { kind: "keep" }
  /** A file, as a percent-decoded path, relative or starting with `/`. */
  | { kind: "file"; path: string }
  /** Any other scheme, or a path that cannot be read: the image gets no `src`. */
  | { kind: "refuse" };

/** Schemes whose images are posted as written. */
const KEPT_SCHEMES: readonly string[] = ["http", "https", "data"];

/**
 * Read an image's `src`, as markdown-it wrote it.
 *
 * markdown-it has already dropped `javascript:`, `vbscript:`, `file:`, and any
 * `data:` that is not a raster image, so a refused scheme here is one it let
 * through: `vscode-resource:`, `command:`, or a scheme a later version of it
 * admits. A path is percent-decoded, because markdown-it percent-encodes it,
 * and loses its query and fragment, which name nothing on a file system.
 */
export function classifyImageSrc(src: string): ImageSource {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1]?.toLowerCase();
  if (scheme !== undefined) {
    return KEPT_SCHEMES.includes(scheme) ? { kind: "keep" } : { kind: "refuse" };
  }
  // `//host/x.png` is a web address without its scheme, which the webview
  // would fetch over its own: refused rather than guessed at.
  if (src.startsWith("//")) return { kind: "refuse" };

  const raw = src.split(/[?#]/, 1)[0] ?? "";
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return { kind: "refuse" };
  }
  if (path === "" || path.includes("\\") || path.includes("\0")) return { kind: "refuse" };
  return { kind: "file", path };
}

/**
 * Where an image path points, relative to the vault root.
 *
 * A relative path is read from the folder of the card it is written in, so a
 * folder note, `notes/index.hmd`, reads `chart.png` as `notes/chart.png`. A
 * path starting with `/` is read from the vault root. The result is
 * normalised and keeps a leading `..` when the path leaves the vault: an image
 * may do that, and the caller decides whether it may leave the workspace.
 * Returns null for a path that names the vault root itself, which is no file.
 */
export function imagePath(card: string, path: string): string | null {
  const from = path.startsWith("/") ? [] : card.split("/").slice(0, -1);
  const segments: string[] = [];
  for (const segment of [...from, ...path.split("/")]) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && segments.length > 0 && segments.at(-1) !== "..") {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.length === 0 ? null : segments.join("/");
}

/**
 * Turn one image's `src` into what the webview gets.
 *
 * `card` is the vault-relative path of the card the image is written in;
 * `src` is the attribute as written, entities decoded. Return the new `src`,
 * or null to show the image without one.
 */
export type ImageResolver = (card: string, src: string) => string | null;

/**
 * markdown-it writes every image as `<img src="…" alt="…"…>`, `src` first, and
 * with `html: false` no other `<img` can reach the HTML: one in the card's text
 * arrives escaped. That makes the tag regular enough to rewrite in place.
 */
const IMG_SRC = /<img src="([^"]*)"/g;

/** Rewrite every image in a document, each from the card it is written in. */
export function rewriteImages(ir: DocumentIR, resolve: ImageResolver): DocumentIR {
  return { ...ir, blocks: rewriteBlocks(ir.blocks, ir.path, resolve) };
}

function rewriteBlocks(
  blocks: readonly Block[],
  card: string,
  resolve: ImageResolver,
): Block[] {
  return blocks.map((block): Block => {
    switch (block.kind) {
      case "html": {
        const html = rewriteImageTags(block.html, card, resolve);
        return html === block.html ? block : { ...block, html };
      }
      case "embed":
        // The embedded card's images are read from its own folder: the
        // preview keeps the embed boundary, and so does this.
        return block.document === null
          ? block
          : { ...block, document: rewriteImages(block.document, resolve) };
      case "cell":
        // A cell's output is saved in the card that holds the cell.
        return block.output === null
          ? block
          : {
              ...block,
              output: { ...block.output, blocks: rewriteBlocks(block.output.blocks, card, resolve) },
            };
      default:
        return block;
    }
  });
}

/** Rewrite the images in one HTML island. */
export function rewriteImageTags(html: string, card: string, resolve: ImageResolver): string {
  if (!html.includes("<img ")) return html;
  return html.replace(IMG_SRC, (_tag, written: string) => {
    const src = unescapeHtml(written);
    const resolved = resolve(card, src);
    if (resolved === null) {
      // No `src` at all, so the webview fetches nothing and shows the alt text;
      // the address stays on the tag for anyone who inspects it.
      return `<img class="hmd-image-refused" data-hmd-src="${escapeHtml(src)}" title="Image not shown: ${escapeHtml(src)}"`;
    }
    return `<img src="${escapeHtml(resolved)}"`;
  });
}

/** The inverse of markdown-it's `escapeHtml`, for an attribute it wrote. */
function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
