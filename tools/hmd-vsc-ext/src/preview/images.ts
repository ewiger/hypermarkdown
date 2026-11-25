/**
 * Images in the preview (issue 0113).
 *
 * The core renders `![chart](chart.png)` with markdown-it and keeps the path as
 * written. In the webview that path would resolve against the webview's own
 * address, and the webview may read only the files it is told it may read. So
 * the host rewrites each image before the IR is posted: a path becomes a
 * webview resource URI for the file next to the card it is written in, a
 * `data:` image is left alone, and a web image is left alone only when the
 * reader turned remote images on.
 *
 * Every image the preview does not show is replaced by a placeholder that
 * says which image it is, as the card wrote it, and why it is not shown. An
 * unexplained broken-image icon tells the author nothing they can act on.
 *
 * Everything here is pure, so the rules can be tested without an editor, and
 * the webview imports the wording from here so that a failure it meets at
 * runtime reads the same as one the host found.
 */

import type { Block, DocumentIR } from "@hypermarkdown/core";

/** What the host does with one image's `src`. */
export type ImageSource =
  /** A `data:` image: posted as written. */
  | { kind: "data" }
  /** A web address. Only `https:` can ever be shown, and only when allowed. */
  | { kind: "web"; secure: boolean }
  /** A file, as a percent-decoded path, relative or starting with `/`. */
  | { kind: "file"; path: string }
  /** Any other scheme, or a path that cannot be read. `scheme` is null for a path. */
  | { kind: "refuse"; scheme: string | null };

/**
 * Why one image is not shown.
 *
 * Each reason is one fact the author can act on, so two different facts never
 * share a reason.
 */
export type ImageProblem =
  /** A web image, and the reader has not turned remote images on. */
  | { reason: "remote-off"; url: string }
  /** A web image, and remote images are on, but the workspace is not trusted. */
  | { reason: "remote-untrusted"; url: string }
  /** An `http:` image, which the preview never loads. */
  | { reason: "insecure"; url: string }
  /** The path resolves to a place where no file exists. */
  | { reason: "missing"; path: string }
  /** A file is there, and reading it failed: a permission, a broken link. */
  | { reason: "inaccessible"; path: string }
  /** The path resolves to a folder. */
  | { reason: "folder"; path: string }
  /** The path leaves every workspace folder, which the webview cannot read. */
  | { reason: "outside" }
  /** A scheme the preview does not load images from. */
  | { reason: "scheme"; scheme: string }
  /** A path that names no file: undecodable, a backslash, or the vault root. */
  | { reason: "unreadable" }
  /** The webview tried to load the image and failed. */
  | { reason: "load-failed" };

/** The setting that lets the preview load `https:` images. */
export const REMOTE_IMAGES_SETTING = "hyperMarkdown.preview.remoteImages";

/**
 * Whether the preview may load `https:` images right now.
 *
 * `untrusted` is the setting turned on in a workspace that is not trusted,
 * which counts as off: a cloned repository must not be able to make the
 * preview fetch from the network.
 */
export type RemoteImages = "on" | "off" | "untrusted";

/** Read an image's `src`, as markdown-it wrote it. */
export function classifyImageSrc(src: string): ImageSource {
  // markdown-it has already dropped `javascript:`, `vbscript:`, `file:`, and any
  // `data:` that is not a raster image, so a refused scheme here is one it let
  // through: `vscode-resource:`, `command:`, or a scheme a later version of it
  // admits. A path is percent-decoded, because markdown-it percent-encodes it,
  // and loses its query and fragment, which name nothing on a file system.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1]?.toLowerCase();
  if (scheme !== undefined) {
    if (scheme === "data") return { kind: "data" };
    if (scheme === "https") return { kind: "web", secure: true };
    if (scheme === "http") return { kind: "web", secure: false };
    return { kind: "refuse", scheme };
  }
  // `//host/x.png` is a web address without its scheme, which the webview
  // would fetch over its own: refused rather than guessed at.
  if (src.startsWith("//")) return { kind: "refuse", scheme: null };

  const raw = src.split(/[?#]/, 1)[0] ?? "";
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return { kind: "refuse", scheme: null };
  }
  if (path === "" || path.includes("\\") || path.includes("\0")) {
    return { kind: "refuse", scheme: null };
  }
  return { kind: "file", path };
}

/**
 * Decide what the webview gets for an image that is not a file.
 *
 * Returns the `src` to post, a problem to explain, or null for a file, which
 * the caller resolves because only it can see the workspace. `http:` is never
 * shown, whatever the setting says: it is the one case where turning the
 * setting on would still mean an insecure fetch.
 */
export function decideImage(src: string, remote: RemoteImages): string | ImageProblem | null {
  const target = classifyImageSrc(src);
  switch (target.kind) {
    case "data":
      return src;
    case "web":
      if (!target.secure) return { reason: "insecure", url: src };
      if (remote === "on") return src;
      return { reason: remote === "untrusted" ? "remote-untrusted" : "remote-off", url: src };
    case "refuse":
      return target.scheme === null
        ? { reason: "unreadable" }
        : { reason: "scheme", scheme: target.scheme };
    case "file":
      return null;
  }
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

/** The sentence a placeholder shows for one problem. */
export function imageProblemText(problem: ImageProblem): string {
  switch (problem.reason) {
    case "remote-off":
      return "Remote images are off.";
    case "remote-untrusted":
      return "Remote images are off in a workspace that is not trusted.";
    case "insecure":
      return "The preview loads web images only over https, never over http.";
    case "missing":
      return `No file at ${problem.path}.`;
    case "inaccessible":
      return `The file at ${problem.path} cannot be read.`;
    case "folder":
      return `${problem.path} is a folder, not an image.`;
    case "outside":
      return "The file is outside every workspace folder, and the preview reads only inside them.";
    case "scheme":
      return `The preview does not load images from ${problem.scheme}: addresses.`;
    case "unreadable":
      return "The address names no file the preview can read.";
    case "load-failed":
      return "The image could not be loaded.";
  }
}

/** The web address a placeholder offers to open in the browser, if any. */
export function imageProblemUrl(problem: ImageProblem): string | null {
  switch (problem.reason) {
    case "remote-off":
    case "remote-untrusted":
    case "insecure":
      return problem.url;
    default:
      return null;
  }
}

/** True when the placeholder offers the remote-images setting. */
export function imageProblemOffersSetting(problem: ImageProblem): boolean {
  return problem.reason === "remote-off";
}

/** The longest reference a placeholder shows: a `data:` URI can run to megabytes. */
export const REFERENCE_DISPLAY_LIMIT = 200;

/**
 * The reference as the card wrote it, as near as the HTML still says.
 *
 * markdown-it percent-encodes what it writes into `src`, so `my chart.png`
 * arrives as `my%20chart.png`; decoding it gives the author back the text
 * they typed.
 */
export function displayReference(src: string): string {
  let text: string;
  try {
    text = decodeURI(src);
  } catch {
    text = src;
  }
  return text.length > REFERENCE_DISPLAY_LIMIT
    ? `${text.slice(0, REFERENCE_DISPLAY_LIMIT)}…`
    : text;
}

/**
 * Turn one image's `src` into what the webview gets.
 *
 * `card` is the vault-relative path of the card the image is written in;
 * `src` is the attribute as written, entities decoded. Return the new `src`,
 * or the problem that keeps the image off the screen.
 */
export type ImageResolver = (card: string, src: string) => string | ImageProblem;

/**
 * markdown-it writes every image as `<img src="…" alt="…"…>`, `src` first, and
 * with `html: false` no other `<img` can reach the HTML: one in the card's text
 * arrives escaped. Every attribute value is escaped, so no `>` can occur
 * inside the tag. That makes the tag regular enough to rewrite in place.
 */
const IMG_TAG = /<img src="([^"]*)"([^>]*)>/g;
const ALT = /\salt="([^"]*)"/;

/** Rewrite every image in a document, each from the card it is written in. */
export function rewriteImages(ir: DocumentIR, resolve: ImageResolver): DocumentIR {
  return { ...ir, blocks: rewriteBlocks(ir.blocks, ir.path, resolve) };
}

/**
 * Every image in a document, with the card it is written in.
 *
 * The host checks each file on disk before it rewrites the document, and the
 * check is asynchronous where the rewrite is not.
 */
export function collectImages(ir: DocumentIR): { card: string; src: string }[] {
  const found: { card: string; src: string }[] = [];
  rewriteImages(ir, (card, src) => {
    found.push({ card, src });
    return src;
  });
  return found;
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
  return html.replace(IMG_TAG, (tag, written: string, rest: string) => {
    const src = unescapeHtml(written);
    const resolved = resolve(card, src);
    if (typeof resolved === "string") {
      if (resolved === src) return tag;
      // The reference as written stays on the tag, so a failure the webview
      // meets at runtime can still name it.
      return `<img src="${escapeHtml(resolved)}" data-hmd-ref="${escapeHtml(src)}"${rest}>`;
    }
    const alt = unescapeHtml(ALT.exec(rest)?.[1] ?? "");
    return placeholderHtml(alt, src, resolved);
  });
}

/**
 * The placeholder for an image that is not shown, as HTML.
 *
 * Inline elements only, because an image sits inside a paragraph. Every
 * value is escaped here, and the webview builds the same shape with DOM calls
 * for a failure it meets itself (see `media/render.ts`).
 */
export function placeholderHtml(alt: string, src: string, problem: ImageProblem): string {
  const reference = displayReference(src);
  const parts = [
    `<span class="hmd-image-placeholder" data-hmd-reason="${problem.reason}" data-hmd-src="${escapeHtml(src)}">`,
    `<span class="hmd-image-placeholder-alt">${escapeHtml(alt === "" ? "Image" : alt)}</span> `,
    `<code class="hmd-image-placeholder-src">${escapeHtml(reference)}</code> `,
    `<span class="hmd-image-placeholder-reason">${escapeHtml(imageProblemText(problem))}</span>`,
  ];
  const url = imageProblemUrl(problem);
  if (url !== null) {
    // An ordinary link: the webview hands every link to the host, which opens
    // a web address in the browser and refuses any other scheme.
    parts.push(` <a class="hmd-image-placeholder-action" href="${escapeHtml(url)}">Open in browser</a>`);
  }
  if (imageProblemOffersSetting(problem)) {
    parts.push(
      ' <button type="button" class="hmd-image-placeholder-action" data-hmd-action="remoteImagesSetting">Remote images setting</button>',
    );
  }
  parts.push("</span>");
  return parts.join("");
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
