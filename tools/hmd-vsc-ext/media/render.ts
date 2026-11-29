/**
 * IR -> DOM (HMD-0021 §5, §5.1).
 *
 * Pure DOM, no VS Code API, so the whole renderer runs under jsdom in a unit
 * test. The webview entry point wires this to `postMessage`; nothing here knows
 * that an editor exists.
 */

import {
  isDiagramCell,
  type Block,
  type CellBlock,
  type DiagramBlock,
  type DocumentIR,
  type EmbedBlock,
} from "@hypermarkdown/core";

import {
  displayReference,
  imageProblemText,
  type ImageProblem,
} from "../src/preview/images.js";

export interface RenderSettings {
  embeds: "expanded" | "collapsed";
  /**
   * True inside an embed or a cell's output: the blocks belong to another
   * card, or to a run, and a Run button there would run the wrong thing.
   */
  nested?: boolean;
}

/**
 * Patch `container` to match `blocks`.
 *
 * Reuse is keyed on `Block.key`, so an untouched block keeps its element — and
 * with it the scroll position, the collapse state of any embed inside it, and
 * focus (VSX-019). Rebuilding would be simpler and would throw all three away
 * on every keystroke.
 */
export function patchBlocks(
  container: HTMLElement,
  blocks: readonly Block[],
  settings: RenderSettings,
): void {
  const existing = new Map<string, HTMLElement>();
  for (const child of Array.from(container.children)) {
    const key = (child as HTMLElement).dataset["key"];
    if (key !== undefined) existing.set(key, child as HTMLElement);
  }

  const wanted: HTMLElement[] = [];
  for (const block of blocks) {
    const previous = existing.get(block.key);
    if (previous !== undefined && previous.dataset["kind"] === block.kind) {
      wanted.push(updateBlock(previous, block, settings));
      existing.delete(block.key);
    } else {
      wanted.push(createBlock(block, settings));
    }
  }

  for (const orphan of existing.values()) orphan.remove();

  // Reorder in place; nodes already in the right slot are left untouched.
  let cursor: ChildNode | null = container.firstChild;
  for (const element of wanted) {
    if (cursor === element) {
      cursor = element.nextSibling;
      continue;
    }
    container.insertBefore(element, cursor);
  }
  while (cursor !== null) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

/** The HTML each block element was last given, keyed by the element. */
const applied = new WeakMap<HTMLElement, string>();

/**
 * Explain every image under `container` that fails to load.
 *
 * The host replaces each image it will not show with a placeholder, but an
 * image can still fail in the webview: a file that is not an image, a web
 * address that answers with an error, a policy the page was loaded under
 * before the setting changed. The failed image is swapped for the same
 * placeholder the host writes, so no failure is left as a bare broken-image
 * icon. `error` does not bubble, so the listener captures it.
 */
export function explainFailedImages(container: HTMLElement): void {
  container.addEventListener(
    "error",
    (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) return;
      const src = image.getAttribute("src");
      if (src === null || src === "") return;
      // The host keeps the reference as the card wrote it beside the
      // resource address it rewrote it to.
      const reference = image.dataset["hmdRef"] ?? src;
      image.replaceWith(imagePlaceholder(image.alt, reference, { reason: "load-failed" }));
    },
    true,
  );
}

/**
 * The placeholder for an image that is not shown, built with DOM calls.
 *
 * The same shape as `placeholderHtml` in the host, which writes it into the
 * block's HTML. This one is for a failure only the webview sees, and is never
 * built from a string.
 */
export function imagePlaceholder(
  alt: string,
  reference: string,
  problem: ImageProblem,
): HTMLElement {
  const box = document.createElement("span");
  box.className = "hmd-image-placeholder";
  box.dataset["hmdReason"] = problem.reason;
  box.dataset["hmdSrc"] = reference;

  const label = document.createElement("span");
  label.className = "hmd-image-placeholder-alt";
  label.textContent = alt === "" ? "Image" : alt;

  const written = document.createElement("code");
  written.className = "hmd-image-placeholder-src";
  written.textContent = displayReference(reference);

  const reason = document.createElement("span");
  reason.className = "hmd-image-placeholder-reason";
  reason.textContent = imageProblemText(problem);

  box.append(label, " ", written, " ", reason);
  return box;
}

function createBlock(block: Block, settings: RenderSettings): HTMLElement {
  const element = document.createElement(block.kind === "html" ? "div" : "section");
  element.dataset["key"] = block.key;
  element.dataset["kind"] = block.kind;
  return updateBlock(element, block, settings, true);
}

/**
 * A rendered diagram, or its source with the reason there isn't one (HMD-0022).
 *
 * The SVG arrives as a `data:` URI on an `<img>`, which executes no script — so
 * diagram source from a cloned repository cannot run code in the webview.
 */
function renderDiagram(element: HTMLElement, block: DiagramBlock): void {
  if (isDiagramCell(block.language)) {
    renderDiagramCell(element, block);
    return;
  }
  const rendered = block.dataUri !== null;
  const zoom = zoomOf(element);
  element.className = rendered ? "hmd-diagram" : "hmd-diagram is-unrendered";
  element.dataset["line"] = String(block.span.line);
  element.textContent = "";

  if (rendered) {
    element.append(diagramView(block.dataUri!, `${block.language} diagram`, zoom));
    return;
  }

  // A diagram that is merely not drawn is not a defect in the card, so the
  // source is shown as source and the reason sits beside it.
  const notice = document.createElement("div");
  notice.className = "hmd-diagram-notice";
  notice.textContent = block.failure ?? `${block.language} diagram not rendered`;
  element.append(notice);

  const pre = document.createElement("pre");
  pre.className = "hmd-diagram-source";
  const code = document.createElement("code");
  code.textContent = block.source;
  pre.append(code);
  element.append(pre);
}

/**
 * A diagram cell (HMD-0030): the drawing, with its source one click away.
 *
 * Laid out as an HQL cell is, with Show where that has Run. The drawing is what
 * a reader opened the card for, so it is shown and the source is not, until the
 * reader asks. That choice is the reader's and survives a new drawing: it is
 * read off the element before anything is rebuilt.
 *
 * The drawing follows the source as it is typed. When the source stops
 * drawing — a syntax error in the middle of an edit — the last drawing stays,
 * marked stale, with the reason under it.
 */
function renderDiagramCell(element: HTMLElement, block: DiagramBlock): void {
  const codeShown = element.classList.contains("is-code-shown");
  const state = diagramState(block);

  element.className = `hmd-cell hmd-diagram-cell is-${state.kind}`;
  element.classList.toggle("is-code-shown", codeShown);
  element.dataset["line"] = String(block.span.line);
  element.dataset["language"] = block.language;

  let bar = element.querySelector<HTMLElement>(":scope > .hmd-cell-bar");
  let source = element.querySelector<HTMLElement>(":scope > .hmd-cell-source");
  let body = element.querySelector<HTMLElement>(":scope > .hmd-cell-output");
  if (bar === null || source === null || body === null) {
    element.textContent = "";
    bar = document.createElement("div");
    bar.className = "hmd-cell-bar";
    source = document.createElement("pre");
    source.className = "hmd-cell-source";
    body = document.createElement("div");
    body.className = "hmd-cell-output";
    element.append(bar, source, body);
  }

  bar.textContent = "";
  const kind = document.createElement("span");
  kind.className = "hmd-cell-kind";
  kind.textContent = block.language;
  const badge = document.createElement("span");
  badge.className = "hmd-cell-state";
  badge.textContent = state.label;
  badge.title = state.title;
  const spacer = document.createElement("span");
  spacer.className = "hmd-cell-spacer";
  bar.append(kind, badge, spacer);
  bar.append(cellButton("hmd-cell-code", codeShown ? "Hide code" : "Code", "Show or hide this diagram's source", codeShown));
  bar.append(cellButton("hmd-cell-edit", "Edit", "Edit this diagram in the source"));
  // Offered inside an embed too: Show writes nothing, so drawing another
  // card's diagram touches no file.
  bar.append(cellButton("hmd-cell-show", "Show", "Draw this diagram again"));

  const code = document.createElement("code");
  code.textContent = block.source;
  source.textContent = "";
  source.append(code);
  source.hidden = !codeShown;

  const zoom = zoomOf(body);
  body.textContent = "";
  body.classList.remove("is-empty");
  if (block.dataUri !== null) {
    body.append(diagramView(block.dataUri, `${block.language} diagram`, zoom));
  }
  if (!block.current) {
    const notice = document.createElement("div");
    notice.className = "hmd-diagram-notice";
    notice.textContent = block.failure ?? `${block.language} diagram not drawn`;
    body.append(notice);
    if (block.dataUri === null && !codeShown) {
      // Nothing is drawn, so the source is what there is to read: a cell that
      // shows only a reason would hide what the author has to fix.
      const pre = document.createElement("pre");
      pre.className = "hmd-diagram-source";
      const shown = document.createElement("code");
      shown.textContent = block.source;
      pre.append(shown);
      body.append(pre);
    }
  }
}

// -- diagram zoom --------------------------------------------------------

/** The zoom steps a reader moves through, and the bounds they stop at. */
const ZOOM_STEP = 1.25;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 8;

export type ZoomAction = "in" | "out" | "reset";

/**
 * A drawing with its zoom buttons.
 *
 * A drawing is an SVG, so it stays sharp at any size, and a diagram of any
 * size has labels too small to read at the width of a preview. The drawing
 * sits in a box that scrolls, with three small buttons at its edge: smaller,
 * the current size (which resets it), and larger.
 *
 * The drawing arrives as a `data:` URI on an `<img>`, which executes no
 * script — so diagram source from a cloned repository cannot run code in the
 * webview. Zoom changes the size of that image and nothing inside it.
 */
function diagramView(dataUri: string, alt: string, zoom: number): HTMLElement {
  const view = document.createElement("div");
  view.className = "hmd-diagram-view";

  const scroll = document.createElement("div");
  scroll.className = "hmd-diagram-scroll";
  const image = document.createElement("img");
  image.className = "hmd-diagram-image";
  image.src = dataUri;
  image.alt = alt;
  scroll.append(image);

  const controls = document.createElement("div");
  controls.className = "hmd-diagram-zoom";
  controls.append(
    zoomButton("out", "−", "Zoom out"),
    zoomButton("reset", "100%", "Reset zoom"),
    zoomButton("in", "+", "Zoom in"),
  );

  view.append(scroll, controls);
  applyZoom(view, zoom);
  return view;
}

function zoomButton(action: ZoomAction, label: string, title: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `hmd-diagram-zoom-button hmd-diagram-zoom-${action}`;
  button.dataset["zoom"] = action;
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  return button;
}

/**
 * The zoom of the drawing inside `element`, or 1 when it shows none.
 *
 * Read before a block is rebuilt, as the Code choice is: the size a reader
 * chose survives a new drawing of the same cell.
 */
function zoomOf(element: HTMLElement): number {
  const zoom = Number(element.querySelector<HTMLElement>(".hmd-diagram-view")?.dataset["zoom"]);
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

function applyZoom(view: HTMLElement, zoom: number): void {
  const image = view.querySelector<HTMLImageElement>(".hmd-diagram-image");
  const reset = view.querySelector<HTMLElement>(".hmd-diagram-zoom-reset");
  view.dataset["zoom"] = String(zoom);
  view.classList.toggle("is-zoomed", zoom !== 1);
  if (image !== null) {
    // At 1 the stylesheet sizes the image: as wide as the preview, at most.
    image.style.width = zoom === 1 ? "" : `${Math.round(zoom * 100)}%`;
    image.style.maxWidth = zoom === 1 ? "" : "none";
  }
  if (reset !== null) reset.textContent = `${Math.round(zoom * 100)}%`;
}

/** Make the drawing in `view` larger or smaller, or put it back. */
export function zoomDiagram(view: HTMLElement, action: ZoomAction): number {
  const current = Number(view.dataset["zoom"]) || 1;
  const wanted =
    action === "reset" ? 1 : action === "in" ? current * ZOOM_STEP : current / ZOOM_STEP;
  // Snap to 1 when a step lands beside it, so in-then-out is exactly a reset.
  const snapped = Math.abs(wanted - 1) < 0.01 ? 1 : wanted;
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, snapped));
  applyZoom(view, zoom);
  return zoom;
}

interface DiagramState {
  kind: "current" | "stale" | "none";
  label: string;
  title: string;
}

function diagramState(block: DiagramBlock): DiagramState {
  if (block.current) {
    return { kind: "current", label: "drawn", title: "This drawing came from the source as it stands" };
  }
  if (block.dataUri !== null) {
    return {
      kind: "stale",
      label: "stale",
      title: "The source changed and no longer draws. This is the last drawing.",
    };
  }
  return { kind: "none", label: "not drawn", title: "There is no drawing of this source" };
}

function updateBlock(
  element: HTMLElement,
  block: Block,
  settings: RenderSettings,
  fresh = false,
): HTMLElement {
  element.dataset["key"] = block.key;
  element.dataset["kind"] = block.kind;

  if (block.kind === "html") {
    element.className = "hmd-block";
    element.dataset["line"] = String(block.span.line);
    // The only innerHTML in the renderer, and only for content the core
    // produced with `html: false` (HMD-0021, rendering the IR). Compared with
    // what was last written rather than with the live DOM, because an image
    // that failed to load has been swapped for its placeholder since, and
    // writing the block again would only fail it again.
    if (applied.get(element) !== block.html) {
      element.innerHTML = block.html;
      applied.set(element, block.html);
    }
    return element;
  }

  if (block.kind === "diagram") {
    renderDiagram(element, block);
    return element;
  }

  if (block.kind === "cell") {
    renderCell(element, block, settings);
    return element;
  }

  renderEmbed(element, block, settings, fresh);
  return element;
}

function renderEmbed(
  element: HTMLElement,
  block: EmbedBlock,
  settings: RenderSettings,
  fresh: boolean,
): void {
  // Read the collapse state before touching className, which would erase it —
  // and with it the reader's decision to fold this card away (VSX-019).
  const collapsed = fresh
    ? settings.embeds === "collapsed"
    : element.classList.contains("is-collapsed");

  element.className = "hmd-embed";
  element.dataset["line"] = String(block.span.line);
  element.dataset["depth"] = String(block.depth);

  let header = element.querySelector<HTMLElement>(":scope > .hmd-embed-header");
  let body = element.querySelector<HTMLElement>(":scope > .hmd-embed-body");

  if (header === null || body === null) {
    element.textContent = "";
    header = document.createElement("header");
    header.className = "hmd-embed-header";
    body = document.createElement("div");
    body.className = "hmd-embed-body";
    element.append(header, body);
  }

  const label = block.resolution.path ?? block.target.page;
  const fragment = block.target.fragment;
  const suffix = fragment === null ? "" : `#${fragment.kind === "block" ? "^" : ""}${fragment.value}`;

  header.textContent = "";

  const toggle = document.createElement("button");
  toggle.className = "hmd-embed-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.textContent = collapsed ? "▸" : "▾";
  element.classList.toggle("is-collapsed", collapsed);

  const source = document.createElement("a");
  source.className = "hmd-embed-source";
  source.textContent = `${label}${suffix}`;
  // The header navigates to the EMBEDDED card, not the embedding one (VSX-022).
  if (block.resolution.path !== null) {
    source.dataset["hmdPath"] = block.resolution.path;
    if (fragment !== null) source.dataset["hmdFragment"] = fragment.value;
  }

  const badge = document.createElement("span");
  badge.className = "hmd-embed-badge";
  badge.textContent = "embed";

  header.append(toggle, source, badge);

  body.textContent = "";
  if (block.document !== null) {
    const inner = document.createElement("div");
    inner.className = "hmd-embed-inner";
    patchBlocks(inner, block.document.blocks, { ...settings, nested: true });
    body.append(inner);
    return;
  }

  // An embed that renders as nothing is the worst available outcome: the
  // document reads as complete and is not (HMD-0021 §5).
  const failure = document.createElement("div");
  failure.className = "hmd-embed-failure";
  failure.textContent = block.failure ?? "This embed does not resolve.";
  body.append(failure);
}

/**
 * An HQL cell (HMD-0026): what it last produced, with its code one click away.
 *
 * The output is what a reader opened the card for — a table of contents, not
 * the query that builds one — so it is shown and the code is not, until the
 * reader asks. That choice is the reader's and survives a new output: it is
 * read off the element before anything is rebuilt, as an embed's fold is.
 */
function renderCell(element: HTMLElement, block: CellBlock, settings: RenderSettings): void {
  const codeShown = element.classList.contains("is-code-shown");
  const running = element.classList.contains("is-running");
  const output = block.output;
  const state = cellState(block);

  element.className = `hmd-cell is-${state.kind}`;
  element.classList.toggle("is-code-shown", codeShown);
  element.classList.toggle("is-running", running);
  element.dataset["line"] = String(block.span.line);
  element.dataset["index"] = String(block.index);

  let bar = element.querySelector<HTMLElement>(":scope > .hmd-cell-bar");
  let source = element.querySelector<HTMLElement>(":scope > .hmd-cell-source");
  let body = element.querySelector<HTMLElement>(":scope > .hmd-cell-output");
  if (bar === null || source === null || body === null) {
    element.textContent = "";
    bar = document.createElement("div");
    bar.className = "hmd-cell-bar";
    source = document.createElement("pre");
    source.className = "hmd-cell-source";
    body = document.createElement("div");
    body.className = "hmd-cell-output";
    element.append(bar, source, body);
  }

  bar.textContent = "";
  const kind = document.createElement("span");
  kind.className = "hmd-cell-kind";
  kind.textContent = block.id === null ? block.language : `${block.language} · ${block.id}`;
  const badge = document.createElement("span");
  badge.className = "hmd-cell-state";
  badge.textContent = state.label;
  badge.title = state.title;
  const spacer = document.createElement("span");
  spacer.className = "hmd-cell-spacer";
  bar.append(kind, badge, spacer);
  bar.append(cellButton("hmd-cell-code", codeShown ? "Hide code" : "Code", "Show or hide this cell's HQL", codeShown));
  bar.append(cellButton("hmd-cell-edit", "Edit", "Edit this cell in the source"));
  if (settings.nested !== true) {
    const run = cellButton("hmd-cell-run", running ? "Running…" : "▶ Run", "Run this cell and the cells it reads");
    run.disabled = running;
    bar.append(run);
  }

  const code = document.createElement("code");
  code.className = "language-hql";
  code.textContent = block.source;
  source.textContent = "";
  source.append(code);
  source.hidden = !codeShown;

  if (output !== null && output.blocks.length > 0) {
    body.classList.remove("is-empty");
    patchBlocks(body, output.blocks, { ...settings, nested: true });
    return;
  }
  body.textContent = "";
  body.classList.add("is-empty");
  body.textContent = block.hidden
    ? "A hidden cell: it runs so other cells can read its value, and shows nothing."
    : output === null
      ? "Not run yet. Run the cell to see its output here."
      : "The cell ran and produced nothing.";
}

function cellButton(className: string, label: string, title: string, pressed?: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `hmd-cell-button ${className}`;
  button.textContent = label;
  button.title = title;
  if (pressed !== undefined) button.setAttribute("aria-pressed", String(pressed));
  return button;
}

interface CellState {
  kind: "current" | "stale" | "error" | "none" | "hidden";
  label: string;
  title: string;
}

function cellState(block: CellBlock): CellState {
  if (block.hidden && block.output === null) {
    return { kind: "hidden", label: "hidden", title: "Runs for the cells that read it" };
  }
  const output = block.output;
  if (output === null) return { kind: "none", label: "not run", title: "No output is saved in the card" };
  if (!output.current) {
    return {
      kind: "stale",
      label: "stale",
      title: "The code changed since this output was written. Run the cell to bring it up to date.",
    };
  }
  if (output.status === "error") return { kind: "error", label: "error", title: "The last run failed" };
  if (output.status === "skipped") {
    return { kind: "error", label: "skipped", title: "A cell this one reads failed" };
  }
  return { kind: "current", label: "current", title: "This output came from the code as it stands" };
}

/** Mark the cells being run, by index; `-1` marks every cell of the card. */
export function markRunning(container: HTMLElement, cells: readonly number[]): void {
  const all = cells.includes(-1);
  // A diagram cell shares the layout and has nothing to run.
  const hqlCells = container.querySelectorAll<HTMLElement>(":scope > .hmd-cell[data-kind='cell']");
  for (const element of Array.from(hqlCells)) {
    const running = all || cells.includes(Number(element.dataset["index"]));
    element.classList.toggle("is-running", running);
    const run = element.querySelector<HTMLButtonElement>(":scope > .hmd-cell-bar > .hmd-cell-run");
    if (run !== null) {
      run.disabled = running;
      run.textContent = running ? "Running…" : "▶ Run";
    }
  }
}

export function renderBreadcrumb(container: HTMLElement, ir: DocumentIR): void {
  container.textContent = "";
  const segments = [...ir.breadcrumb, basename(ir.path)];
  segments.forEach((segment, index) => {
    if (index > 0) {
      const separator = document.createElement("span");
      separator.className = "hmd-crumb-sep";
      separator.textContent = "/";
      container.append(separator);
    }
    const crumb = document.createElement("span");
    crumb.className = "hmd-crumb";
    crumb.textContent = segment;
    container.append(crumb);
  });
}

// -- scroll sync ---------------------------------------------------------

export interface Anchor {
  line: number;
  top: number;
}

/** Every `data-line` in document order, with its offset from the container. */
export function collectAnchors(container: HTMLElement): Anchor[] {
  const anchors: Anchor[] = [];
  for (const element of Array.from(container.querySelectorAll<HTMLElement>("[data-line]"))) {
    const line = Number(element.dataset["line"]);
    if (!Number.isFinite(line)) continue;
    anchors.push({ line, top: element.offsetTop });
  }
  anchors.sort((a, b) => a.line - b.line || a.top - b.top);
  return anchors;
}

/** Interpolate a scroll offset for a source line. */
export function offsetForLine(anchors: readonly Anchor[], line: number): number {
  if (anchors.length === 0) return 0;
  const first = anchors[0]!;
  if (line <= first.line) return first.top;
  const last = anchors[anchors.length - 1]!;
  if (line >= last.line) return last.top;

  for (let i = 1; i < anchors.length; i += 1) {
    const previous = anchors[i - 1]!;
    const next = anchors[i]!;
    if (line > next.line) continue;
    const span = next.line - previous.line;
    const progress = span === 0 ? 0 : (line - previous.line) / span;
    return previous.top + progress * (next.top - previous.top);
  }
  return last.top;
}

/** Interpolate a source line for a scroll offset. */
export function lineForOffset(anchors: readonly Anchor[], offset: number): number {
  if (anchors.length === 0) return 1;
  const first = anchors[0]!;
  if (offset <= first.top) return first.line;
  const last = anchors[anchors.length - 1]!;
  if (offset >= last.top) return last.line;

  for (let i = 1; i < anchors.length; i += 1) {
    const previous = anchors[i - 1]!;
    const next = anchors[i]!;
    if (offset > next.top) continue;
    const span = next.top - previous.top;
    const progress = span === 0 ? 0 : (offset - previous.top) / span;
    return Math.round(previous.line + progress * (next.line - previous.line));
  }
  return last.line;
}

function basename(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? path : path.slice(cut + 1);
}
