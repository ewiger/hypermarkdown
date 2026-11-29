/**
 * The host/webview message contract (HMD-0021 §4).
 *
 * Shared by both sides so a change to one is a compile error in the other. The
 * host validates every inbound message against these shapes: the webview is
 * the extension's own code, but the message boundary is still a trust boundary.
 */

import { MAX_SOURCE_BYTES, isDiagramCell, type DocumentIR } from "@hypermarkdown/core";

export type PreviewMode = "rendered" | "graph";

/** Every card in the vault, or one card and its neighbours. */
export type GraphScope = "network" | "card";

/**
 * Which way the card scope looks.
 *
 * `upstream` is the cards this one links to, `downstream` the cards that link
 * to it — the direction the retired backlinks tab showed, and the default for
 * that reason.
 */
export type GraphDirection = "upstream" | "downstream";

export interface GraphView {
  scope: GraphScope;
  direction: GraphDirection;
}

export interface GraphViewNode {
  /** The card's path inside its vault, which is also its node id. */
  path: string;
  /** The card's file name without the suffix, which is what is drawn. */
  label: string;
}

export interface GraphViewEdge {
  source: string;
  target: string;
  /** Link and embed edges are drawn distinctly: quoting is not mentioning. */
  kind: "link" | "embed";
}

export interface GraphPayload {
  view: GraphView;
  /** The card the preview is on, which the card scope is centred on. */
  focus: string | null;
  nodes: GraphViewNode[];
  edges: GraphViewEdge[];
  /** Cards in scope that the node cap left out, so the view can say so. */
  omitted: number;
}

export interface PreviewSettings {
  scrollSync: boolean;
  embeds: "expanded" | "collapsed";
}

export type HostMessage =
  | {
      type: "render";
      irVersion: number;
      /** The vault this card belongs to, which the webview persists with it. */
      vault: string;
      document: DocumentIR;
      mode: PreviewMode;
      settings: PreviewSettings;
      pinned: boolean;
    }
  | { type: "graph"; irVersion: number; graph: GraphPayload }
  | { type: "revealLine"; line: number }
  /** The card's cells being run now; `-1` stands for every cell (HMD-0026). */
  | { type: "running"; cells: number[] }
  | { type: "setMode"; mode: PreviewMode }
  /**
   * Nothing to draw, and why. `action` puts a button under the message: for a
   * card no vault claims, the button initializes one (issue 0116).
   */
  | { type: "error"; message: string; action?: "initVault" };

export type WebviewMessage =
  | { type: "ready" }
  | { type: "openSource"; path: string; line: number }
  | { type: "openTarget"; path: string; fragment: string | null }
  /** A plain Markdown link, `[text](href)`, as written: the host resolves it. */
  | { type: "openHref"; href: string }
  | { type: "createCard"; target: string }
  | { type: "scrolled"; line: number }
  | { type: "modeChanged"; mode: PreviewMode }
  | { type: "graphView"; view: GraphView }
  | { type: "fullScreen"; on: boolean }
  | { type: "runCell"; index: number }
  | { type: "runAllCells" }
  /** Show on a diagram cell: draw this source again (HMD-0030). */
  | { type: "showDiagram"; language: string; source: string }
  /** The button under a "vault not found" message (issue 0116). */
  | { type: "initVault" }
  /**
   * The button on a web image the preview did not load: open the setting
   * that turns remote images on. It names no setting, so it can open no other.
   */
  | { type: "remoteImagesSetting" };

const MODES: readonly PreviewMode[] = ["rendered", "graph"];
const SCOPES: readonly GraphScope[] = ["network", "card"];
const DIRECTIONS: readonly GraphDirection[] = ["upstream", "downstream"];

function isMode(value: unknown): value is PreviewMode {
  return typeof value === "string" && (MODES as readonly string[]).includes(value);
}

function parseView(raw: unknown): GraphView | null {
  if (typeof raw !== "object" || raw === null) return null;
  const view = raw as Record<string, unknown>;
  const scope = view["scope"];
  const direction = view["direction"];
  if (typeof scope !== "string" || !(SCOPES as readonly string[]).includes(scope)) return null;
  if (typeof direction !== "string" || !(DIRECTIONS as readonly string[]).includes(direction)) {
    return null;
  }
  return { scope: scope as GraphScope, direction: direction as GraphDirection };
}

/**
 * Narrow an untrusted `postMessage` payload, or return null.
 *
 * Returning null rather than throwing keeps one malformed message from taking
 * down the message listener for the rest of the session.
 */
export function parseWebviewMessage(raw: unknown): WebviewMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const message = raw as Record<string, unknown>;

  switch (message["type"]) {
    case "ready":
      return { type: "ready" };
    case "openSource":
      return typeof message["path"] === "string" && Number.isFinite(message["line"])
        ? { type: "openSource", path: message["path"], line: Number(message["line"]) }
        : null;
    case "openTarget":
      return typeof message["path"] === "string"
        ? {
            type: "openTarget",
            path: message["path"],
            fragment: typeof message["fragment"] === "string" ? message["fragment"] : null,
          }
        : null;
    case "openHref":
      return typeof message["href"] === "string" && message["href"] !== ""
        ? { type: "openHref", href: message["href"] }
        : null;
    case "createCard":
      return typeof message["target"] === "string"
        ? { type: "createCard", target: message["target"] }
        : null;
    case "scrolled":
      return Number.isFinite(message["line"])
        ? { type: "scrolled", line: Number(message["line"]) }
        : null;
    case "modeChanged":
      return isMode(message["mode"]) ? { type: "modeChanged", mode: message["mode"] } : null;
    case "graphView": {
      const view = parseView(message["view"]);
      return view === null ? null : { type: "graphView", view };
    }
    case "runCell":
      return Number.isInteger(message["index"]) && Number(message["index"]) >= 0
        ? { type: "runCell", index: Number(message["index"]) }
        : null;
    case "runAllCells":
      return { type: "runAllCells" };
    case "showDiagram": {
      // The source is drawn, so it is held to what a card's own fence is held
      // to: a diagram cell's kind, and the size bound of a render.
      const language = message["language"];
      const source = message["source"];
      return typeof language === "string" &&
        isDiagramCell(language) &&
        typeof source === "string" &&
        new TextEncoder().encode(source).length <= MAX_SOURCE_BYTES
        ? { type: "showDiagram", language, source }
        : null;
    }
    case "initVault":
      return { type: "initVault" };
    case "remoteImagesSetting":
      return { type: "remoteImagesSetting" };
    case "fullScreen":
      return typeof message["on"] === "boolean"
        ? { type: "fullScreen", on: message["on"] }
        : null;
    default:
      return null;
  }
}

/**
 * Reject a path that leaves the namespace root.
 *
 * The renderer only ever sends paths the core produced, so this can only fire
 * on a defect — which is exactly when a file-read primitive would be worth
 * having, and exactly why the check is here.
 */
export function isSafeRelativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) return false;
  if (path.includes("\0")) return false;
  return !path.split("/").includes("..");
}

/** Where a plain Markdown link goes, once the host has read its `href`. */
export type HrefTarget =
  | { kind: "external"; url: string }
  | { kind: "file"; path: string; fragment: string | null };

/** The schemes a link may hand to the system browser or mail client. */
const EXTERNAL_SCHEMES: readonly string[] = ["http", "https", "mailto"];

/**
 * Read a plain link's `href`, or return null for one the preview must not follow.
 *
 * A path is percent-decoded and kept as written, `..` included: the host
 * resolves it against the card's own folder, as a Markdown reader does, and
 * decides there whether it may go. Any scheme outside `EXTERNAL_SCHEMES` is
 * refused, `command:` above all, which would otherwise run a command from a
 * card's text.
 */
export function classifyHref(href: string): HrefTarget | null {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  if (scheme !== undefined) {
    return EXTERNAL_SCHEMES.includes(scheme) ? { kind: "external", url: href } : null;
  }
  if (href.startsWith("//")) return null;

  const hash = href.indexOf("#");
  const rawPath = (hash === -1 ? href : href.slice(0, hash)).split("?")[0] ?? "";
  const rawFragment = hash === -1 ? "" : href.slice(hash + 1);
  let path: string;
  let fragment: string;
  try {
    path = decodeURIComponent(rawPath);
    fragment = decodeURIComponent(rawFragment);
  } catch {
    return null;
  }
  if (path === "" || path.includes("\\") || path.includes("\0")) return null;
  return { kind: "file", path, fragment: fragment === "" ? null : fragment };
}
