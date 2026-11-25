/**
 * `files.associations` entries that take a card away from the `hmd` language
 * (issue 0119).
 *
 * An entry such as `"*.hmd": "markdown"` makes VS Code open a card with the
 * language id `markdown`. Everything the extension adds to an editor is keyed
 * on the language id `hmd`, so the card then gets no colours, no hover, no
 * cell lens and no language server, and nothing says why.
 *
 * Free of the `vscode` API, so the matching is tested: which patterns match a
 * `.hmd` file, and at which scope each one is set.
 */

/** Where a setting is written, as `WorkspaceConfiguration.inspect` reports it. */
export type Scope = "default" | "user" | "workspace" | "workspaceFolder";

/** One entry that maps a `.hmd` file to another language. */
export interface Association {
  scope: Scope;
  pattern: string;
  language: string;
}

/** The value of `files.associations` at each scope, as `inspect` returns it. */
export interface AssociationScopes {
  default?: Record<string, unknown> | undefined;
  user?: Record<string, unknown> | undefined;
  workspace?: Record<string, unknown> | undefined;
  workspaceFolder?: Record<string, unknown> | undefined;
}

/** The language id the extension registers for `.hmd` files. */
export const HMD_LANGUAGE = "hmd";

/** The warning's button. It leads to the same confirmation as the command. */
export const REMOVE_ASSOCIATION = "Remove the Association…";
/** The button of the confirmation, the one answer that changes the settings. */
export const CHANGE_SETTINGS = "Change the Settings";
export const RUN_DOCTOR = "Run Doctor";

/** The command that removes the entries, from the warning or the report. */
export const REMOVE_ASSOCIATION_COMMAND = "hyperMarkdown.removeAssociation";
export const DOCTOR_COMMAND = "hyperMarkdown.doctor";

/** The file name every `.hmd` pattern is tried against when no card is open. */
const SAMPLE = "/card.hmd";

/** The scopes in the order the report names them, the one that wins first. */
const ORDER: readonly Scope[] = ["workspaceFolder", "workspace", "user", "default"];

/** What a scope is called in a message. */
export function scopeName(scope: Scope): string {
  switch (scope) {
    case "workspaceFolder":
      return "the workspace folder settings";
    case "workspace":
      return "the workspace settings";
    case "user":
      return "the user settings";
    default:
      return "the default settings of another extension";
  }
}

/**
 * A VS Code glob as a regular expression.
 *
 * Covers what an association pattern is written with: `**`, `*`, `?`,
 * `{a,b}` and `[...]`. VS Code compares in lower case, and so does this.
 */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        // `**/` matches any number of directories, including none.
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "{") {
      braces += 1;
      out += "(?:";
    } else if (ch === "}" && braces > 0) {
      braces -= 1;
      out += ")";
    } else if (ch === "," && braces > 0) {
      out += "|";
    } else if (ch === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close === -1) {
        out += "\\[";
      } else {
        const body = glob.slice(i + 1, close).replace(/^!/, "^").replace(/\\/g, "\\\\");
        out += `[${body}]`;
        i = close;
      }
    } else {
      out += ch.replace(/[.+^$()|\\/]/g, (c) => `\\${c}`);
    }
  }
  return new RegExp(`^${out}$`, "i");
}

/**
 * Whether an association pattern applies to a file, the way VS Code decides.
 *
 * A pattern with a `/` in it is matched against the whole path; any other
 * pattern against the file name alone.
 */
export function associationMatches(pattern: string, path: string): boolean {
  const posix = path.replace(/\\/g, "/");
  const target = pattern.includes("/") ? posix : posix.slice(posix.lastIndexOf("/") + 1);
  try {
    return globToRegExp(pattern.toLowerCase()).test(target.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Every entry at every scope that maps a `.hmd` file to another language.
 *
 * An entry is tried against `path`, the open card, when there is one, and
 * always against a plain `card.hmd`, so `"*.hmd"` is found whether or not a
 * card is open, and `"doc/**\/*.hmd"` is found when the open card is under it.
 * An entry that maps to `hmd` is harmless and is not returned.
 */
export function findHmdAssociations(
  scopes: AssociationScopes,
  path: string | null = null,
): Association[] {
  const found: Association[] = [];
  for (const scope of ORDER) {
    const value = scopes[scope];
    if (value === undefined || value === null || typeof value !== "object") continue;
    for (const [pattern, language] of Object.entries(value)) {
      if (typeof language !== "string" || language === HMD_LANGUAGE) continue;
      const applies =
        associationMatches(pattern, SAMPLE) || (path !== null && associationMatches(pattern, path));
      if (applies) found.push({ scope, pattern, language });
    }
  }
  return found;
}

/**
 * The value a scope's `files.associations` takes once `remove` is gone from it.
 *
 * `undefined` when nothing is left, so the setting is deleted rather than left
 * as an empty object in the user's `settings.json`.
 */
export function withoutAssociations(
  value: Record<string, unknown> | undefined,
  remove: readonly string[],
): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  const kept = Object.fromEntries(Object.entries(value).filter(([key]) => !remove.includes(key)));
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/** One phrase naming the entries, for a message: `"*.hmd": "markdown" in the user settings`. */
export function describeAssociations(found: readonly Association[]): string {
  return found
    .map((entry) => `"${entry.pattern}": "${entry.language}" in ${scopeName(entry.scope)}`)
    .join(", and ");
}

/** A scope the extension can write: every scope but the defaults. */
export type WritableScope = Exclude<Scope, "default">;

/** One write of `files.associations`, at one scope. */
export interface PlannedWrite {
  scope: WritableScope;
  /** The new value; `undefined` deletes the setting. */
  value: Record<string, unknown> | undefined;
}

export interface RemovalPlan {
  /** One sentence for each change, for the confirmation. */
  changes: string[];
  writes: PlannedWrite[];
}

/** The order the writes are made in. */
const WRITE_ORDER: readonly WritableScope[] = ["user", "workspace", "workspaceFolder"];

/** What happens to one entry, in a sentence. */
export function describeChange(entry: Association): string {
  return entry.scope === "default"
    ? `Add "${entry.pattern}": "${HMD_LANGUAGE}" to the user settings, to override "${entry.pattern}": "${entry.language}" that another extension sets by default.`
    : `Remove "${entry.pattern}": "${entry.language}" from ${scopeName(entry.scope)}.`;
}

/**
 * The writes that take `found` out of the settings, and nothing else.
 *
 * Each entry is removed from the scope that holds it, by its exact pattern,
 * and every other entry at that scope is kept, including one that maps a
 * `.hmd` pattern to `hmd`. An entry another extension sets by default is in
 * no file the user owns, so it is overridden in the user settings instead.
 * Each scope is written at most once, so the override and a removal at the
 * user scope do not read a stale value between them.
 */
export function planRemoval(found: readonly Association[], scopes: AssociationScopes): RemovalPlan {
  const writes: PlannedWrite[] = [];
  const overrides = found.filter((entry) => entry.scope === "default");
  for (const scope of WRITE_ORDER) {
    const patterns = found.filter((entry) => entry.scope === scope).map((entry) => entry.pattern);
    const override = scope === "user" ? overrides : [];
    if (patterns.length === 0 && override.length === 0) continue;
    let value = withoutAssociations(scopes[scope], patterns);
    if (override.length > 0) {
      value = { ...(value ?? {}) };
      for (const entry of override) value[entry.pattern] = HMD_LANGUAGE;
    }
    writes.push({ scope, value });
  }
  return { changes: found.map(describeChange), writes };
}
