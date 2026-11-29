// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { grammars as catalog } from "tm-grammars";
import { loadWASM, OnigScanner, OnigString } from "vscode-oniguruma";
import { INITIAL, Registry, type IGrammar, type IRawGrammar } from "vscode-textmate";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * The card grammar run through the editor's own tokenizer, outside the
 * editor: `vscode-textmate` on `vscode-oniguruma`, with VS Code's Markdown
 * grammar as `tm-grammars` ships it. A body grammar that is not in `BODIES`
 * is not installed here, and the tokenizer drops a rule that includes it, as
 * the editor does.
 */
const require = createRequire(__filename);

const OWN: Record<string, string> = {
  "source.hmd": "../syntaxes/hmd.tmLanguage.json",
  "source.hmd.fences": "../syntaxes/hmd-fences.tmLanguage.json",
  "source.hql": "../syntaxes/hql.tmLanguage.json",
};

const BODIES = [
  "text.html.markdown",
  "text.html.derivative",
  "text.html.basic",
  "source.js",
  "source.css",
  "source.yaml",
  "source.python",
  "source.c",
];

let card: IGrammar;

beforeAll(async () => {
  await loadWASM(readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm")));
  const registry = new Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (sources: string[]) => new OnigScanner(sources),
      createOnigString: (text: string) => new OnigString(text),
    }),
    loadGrammar: async (scopeName: string): Promise<IRawGrammar | null> => {
      const own = OWN[scopeName];
      if (own) return JSON.parse(readFileSync(join(__dirname, own), "utf8"));
      if (!BODIES.includes(scopeName)) return null;
      const entry = catalog.find((grammar) => grammar.scopeName === scopeName)!;
      return require(`tm-grammars/grammars/${entry.name}.json`);
    },
  });
  card = (await registry.loadGrammar("source.hmd"))!;
});

interface Token {
  line: number;
  text: string;
  scopes: string[];
}

/** Every token of a card, with the line it is on. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let state = INITIAL;
  source.split("\n").forEach((line, index) => {
    const result = card.tokenizeLine(line, state);
    for (const token of result.tokens) {
      tokens.push({
        line: index,
        text: line.slice(token.startIndex, token.endIndex),
        scopes: token.scopes,
      });
    }
    state = result.ruleStack;
  });
  return tokens;
}

/** The scopes of the first token whose text is `text`, on `line` if given. */
function scopesOf(tokens: Token[], text: string, line?: number): string[] {
  const token = tokens.find(
    (candidate) => candidate.text === text && (line === undefined || candidate.line === line),
  );
  expect(token, `a token "${text}"`).toBeDefined();
  return token!.scopes;
}

const REFERENCE = "entity.name.reference.hmd";

describe("a link, from the grammar", () => {
  it("is a link on a line of its own", () => {
    expect(scopesOf(tokenize("[[alpha]]"), "alpha")).toContain(REFERENCE);
  });

  it("is a link in the middle of a sentence", () => {
    const tokens = tokenize("See [[alpha#intro|the intro]] for more.");
    expect(scopesOf(tokens, "alpha")).toContain(REFERENCE);
    expect(scopesOf(tokens, "intro")).toContain("entity.other.attribute-name.fragment.hmd");
    expect(scopesOf(tokens, "the intro")).toContain("string.other.link.title.hmd");
  });

  it("is a link in a list item", () => {
    const tokens = tokenize("- first [[alpha]] item\n  1. nested [[beta]]");
    expect(scopesOf(tokens, "alpha")).toContain(REFERENCE);
    expect(scopesOf(tokens, "beta")).toContain(REFERENCE);
  });

  it("is a link in a block quote", () => {
    expect(scopesOf(tokenize("> quoted [[alpha]] text"), "alpha")).toContain(REFERENCE);
  });

  it("is a link in a heading and in emphasis", () => {
    expect(scopesOf(tokenize("## About [[alpha]]"), "alpha")).toContain(REFERENCE);
    expect(scopesOf(tokenize("Read **[[alpha]]** first."), "alpha")).toContain(REFERENCE);
  });

  it("is an embed in a list item", () => {
    const scopes = scopesOf(tokenize("- shown: ![[alpha]]"), "alpha");
    expect(scopes).toContain(REFERENCE);
    expect(scopes).toContain("meta.embed.wiki.hmd");
  });

  it("is an anchor at the end of a sentence", () => {
    expect(scopesOf(tokenize("A claim to cite. ^claim-1"), "claim-1")).toContain(
      "entity.name.label.hmd",
    );
  });

  it("is not a link inside a code span", () => {
    const tokens = tokenize("Write `[[alpha]]` to link.");
    expect(tokens.some((token) => token.scopes.includes(REFERENCE))).toBe(false);
    expect(scopesOf(tokens, "[[alpha]]").join(" ")).toContain("markup.inline.raw");
  });

  it("is not a link inside a fenced block", () => {
    const tokens = tokenize("```text\n[[alpha]]\n```\n\n- item\n  ```python\n  x = '[[beta]]'\n  ```");
    expect(tokens.some((token) => token.scopes.includes(REFERENCE))).toBe(false);
  });

  it("is not a link inside a cell or the frontmatter", () => {
    const tokens = tokenize("---\ntitle: '[[alpha]]'\n---\n\n```hql#eval\n[[beta]]\n```");
    expect(tokens.some((token) => token.scopes.includes(REFERENCE))).toBe(false);
  });

  it("is not a link inside an HTML comment", () => {
    const tokens = tokenize("<!-- [[alpha]] -->");
    expect(tokens.some((token) => token.scopes.includes(REFERENCE))).toBe(false);
  });
});

/** Whether any token of `tokens`, on `line` if given, is a link. */
function hasLink(tokens: Token[], line?: number): boolean {
  return tokens.some(
    (token) => token.scopes.includes(REFERENCE) && (line === undefined || token.line === line),
  );
}

/**
 * Math, as the preview reads it (the core's math rule, `arithmatex`'s smart
 * dollar): a `$$` line opens a block that the next `$$` line closes, and
 * `$…$` or `$$…$$` on one line is inline math when the opening delimiter is
 * followed, and the closing one preceded, by a character other than a space
 * or a tab. The preview does not render a link inside math as a link.
 */
describe("math, from the grammar", () => {
  const BLOCK = "markup.math.block.hmd";
  const INLINE = "markup.math.inline.hmd";

  it("is a block between two $$ lines, with no link inside", () => {
    const tokens = tokenize("$$\na [[alpha]] b ^id\n![[beta]]\n$$");
    expect(hasLink(tokens)).toBe(false);
    expect(tokens.filter((token) => token.line === 1).every((token) => token.scopes.includes(BLOCK))).toBe(true);
    expect(tokens.some((token) => token.scopes.includes("entity.name.label.hmd"))).toBe(false);
  });

  it("is a block with a blank line inside", () => {
    expect(hasLink(tokenize("$$\na\n\n[[alpha]]\n$$"))).toBe(false);
  });

  it("is a block in a list item and in a block quote", () => {
    expect(hasLink(tokenize("- item\n\n  $$\n  [[alpha]]\n  $$\n- next [[beta]]"), 3)).toBe(false);
    expect(hasLink(tokenize("- item\n\n  $$\n  [[alpha]]\n  $$\n- next [[beta]]"), 5)).toBe(true);
    expect(hasLink(tokenize("> $$\n> [[alpha]]\n> $$\n\n[[beta]]"), 1)).toBe(false);
    expect(hasLink(tokenize("> $$\n> [[alpha]]\n> $$\n\n[[beta]]"), 4)).toBe(true);
  });

  it("is a block right after a paragraph line", () => {
    const tokens = tokenize("para [[alpha]]\n$$\n[[beta]]\n$$");
    expect(hasLink(tokens, 0)).toBe(true);
    expect(hasLink(tokens, 2)).toBe(false);
  });

  it("ends at the closing $$ line, and a link after it is a link", () => {
    const tokens = tokenize("$$\nx\n$$\n[[alpha]] right after");
    expect(hasLink(tokens, 3)).toBe(true);
    expect(scopesOf(tokens, "alpha")).not.toContain(BLOCK);
  });

  it("runs to the end of the card when it is not closed", () => {
    expect(hasLink(tokenize("$$\nx\n\n[[alpha]]"))).toBe(false);
  });

  it("is not a block inside a fence", () => {
    const tokens = tokenize("```text\n$$\n```\n\n[[alpha]]");
    expect(hasLink(tokens, 4)).toBe(true);
    expect(tokens.some((token) => token.scopes.includes(BLOCK))).toBe(false);
  });

  it("is inline display math on one line, with no link inside", () => {
    const tokens = tokenize("$$a [[alpha]] b$$ then [[beta]]");
    expect(scopesOf(tokens, "beta")).toContain(REFERENCE);
    expect(tokens.some((token) => token.text.includes("alpha") && token.scopes.includes(REFERENCE))).toBe(false);
  });

  it("is inline math, with no link inside", () => {
    const tokens = tokenize("Inline $a [[alpha]] b$ end, and $x$ [[beta]].");
    expect(scopesOf(tokens, "beta")).toContain(REFERENCE);
    expect(tokens.some((token) => token.text.includes("alpha") && token.scopes.includes(REFERENCE))).toBe(false);
    expect(scopesOf(tokens, "x").join(" ")).toContain(INLINE);
  });

  it("is inline math in a list item, a block quote and a heading", () => {
    for (const source of ["- $a [[alpha]]$", "> $a [[alpha]]$", "## $a [[alpha]]$"]) {
      expect(hasLink(tokenize(source)), source).toBe(false);
    }
  });

  it("takes a whole link inside and closes after it", () => {
    expect(hasLink(tokenize("$x [[alpha]]$"))).toBe(false);
    // The preview reads the link first, so the `$` inside it closes nothing.
    expect(hasLink(tokenize("$a [[alpha$ b]] c"))).toBe(true);
  });

  it("leaves prose about money alone", () => {
    const tokens = tokenize("$5 and [[alpha]] $10");
    expect(scopesOf(tokens, "alpha")).toContain(REFERENCE);
    expect(tokens.some((token) => token.scopes.join(" ").includes("markup.math"))).toBe(false);
    expect(hasLink(tokenize("I have $2.00, Bob has 3$ and [[alpha]]."))).toBe(true);
  });

  it("is math when a money amount meets a closing dollar, as in the preview", () => {
    expect(hasLink(tokenize("$5 and [[alpha]] costs$ more"))).toBe(false);
  });

  it("is not math after an escaped dollar", () => {
    expect(hasLink(tokenize("\\$a [[alpha]] b$"))).toBe(true);
  });

  it("is not math with a space inside a delimiter", () => {
    expect(hasLink(tokenize("$ a [[alpha]] b$"))).toBe(true);
    expect(hasLink(tokenize("$a [[alpha]] $"))).toBe(true);
    expect(hasLink(tokenize("$$ a [[alpha]] b$$"))).toBe(true);
  });

  it("is not math across a line break", () => {
    expect(hasLink(tokenize("$a\n[[alpha]] b$"))).toBe(true);
  });

  it("is not math inside a code span", () => {
    const tokens = tokenize("`$a` [[alpha]] `b$`");
    expect(hasLink(tokens)).toBe(true);
    expect(tokens.some((token) => token.scopes.join(" ").includes("markup.math"))).toBe(false);
  });

  it("is inline math in brackets and in the text of a Markdown link", () => {
    const tokens = tokenize("A[$i$] and [see $x$](u) and [$y [[alpha]]$]");
    expect(scopesOf(tokens, "i").join(" ")).toContain(INLINE);
    expect(scopesOf(tokens, "x").join(" ")).toContain(INLINE);
    expect(hasLink(tokens)).toBe(false);
    expect(scopesOf(tokenize("[label][ref]"), "label")).toContain("string.other.link.title.markdown");
  });

  it("is not math across the cells of a table", () => {
    expect(hasLink(tokenize("| $a | [[alpha]] b$ |\n|---|---|"))).toBe(true);
  });

  it("skips an escaped dollar inside", () => {
    expect(hasLink(tokenize("$a \\$ [[alpha]]$"))).toBe(false);
  });
});

/**
 * Raw HTML, as the preview reads it: the core renders with `html: false`, so
 * a tag is escaped and shown as text, and a link around it, inside it, or
 * inside an HTML block is a link. An HTML comment is masked by the scanner,
 * and a link inside one is not.
 */
describe("a link and raw HTML, from the grammar", () => {
  it("is a link inside an HTML block", () => {
    const tokens = tokenize("<div>\n[[alpha]] in a div\n</div>\n\n[[beta]] after");
    expect(scopesOf(tokens, "alpha")).toContain(REFERENCE);
    expect(scopesOf(tokens, "beta")).toContain(REFERENCE);
  });

  it("is a link inside a one-line HTML block", () => {
    expect(scopesOf(tokenize("<div>[[alpha]]</div>"), "alpha")).toContain(REFERENCE);
  });

  it("is a link inside an inline tag", () => {
    expect(scopesOf(tokenize("text <span>[[alpha]]</span> more"), "alpha")).toContain(REFERENCE);
  });

  it("is a link on the line after an HTML block", () => {
    const tokens = tokenize("<div>\n</div>\n[[alpha]] next line");
    expect(scopesOf(tokens, "alpha")).toContain(REFERENCE);
  });

  it("is a link inside a script or style block", () => {
    expect(hasLink(tokenize("<script>\nlet a = '[[alpha]]';\n</script>"))).toBe(true);
    expect(hasLink(tokenize("<style>\n/* [[alpha]] */\n</style>"))).toBe(true);
  });

  it("is not a link inside an HTML comment", () => {
    expect(hasLink(tokenize("<!--\n[[alpha]]\n-->\n\n[[beta]]"), 1)).toBe(false);
    expect(hasLink(tokenize("text <!-- [[alpha]] --> more"))).toBe(false);
  });

  it("is not math inside an HTML comment", () => {
    const tokens = tokenize("<!-- $$ -->\n[[alpha]]");
    expect(hasLink(tokens, 1)).toBe(true);
  });
});

describe("a cell fence, from the grammar", () => {
  const CELL_MODE = "keyword.control.cell-mode.hmd";

  it("is a cell at the top level", () => {
    const tokens = tokenize("```python#eval id=plot\nx = 1\n```");
    expect(scopesOf(tokens, "eval")).toContain(CELL_MODE);
    expect(scopesOf(tokens, "x", 1)).toContain("meta.embedded.block.python");
    expect(scopesOf(tokens, "=", 1)).toContain("keyword.operator.assignment.python");
  });

  it("is a cell in a list item", () => {
    const tokens = tokenize("- a step:\n\n  ```python#eval\n  x = 1\n  ```\n- next");
    expect(scopesOf(tokens, "eval")).toContain(CELL_MODE);
    expect(scopesOf(tokens, "x", 3)).toContain("meta.embedded.block.python");
    expect(scopesOf(tokens, "=", 3)).toContain("keyword.operator.assignment.python");
    expect(scopesOf(tokens, "next", 5)).not.toContain("markup.fenced_code.block.markdown");
  });

  it("is a cell in a block quote", () => {
    const tokens = tokenize("> ```hql#query id=todo\n> from cards\n> ```\n\nafter");
    expect(scopesOf(tokens, "query")).toContain(CELL_MODE);
    expect(scopesOf(tokens, "todo")).toContain("string.unquoted.attribute-value.cell.hmd");
    expect(scopesOf(tokens, "after", 4)).not.toContain("markup.fenced_code.block.markdown");
  });

  it("is a fence in a Linguist language in a list item", () => {
    // `c` is a body grammar here; `kotlin` is not installed, so its fence is
    // taken by the catch-all rule.
    const tokens = tokenize("1. step\n\n   ```c#eval\n   int x;\n   ```\n2. ```kt\n   val x = 1\n   ```");
    expect(scopesOf(tokens, "eval")).toContain(CELL_MODE);
    expect(scopesOf(tokens, "int", 3).join(" ")).toContain("meta.embedded.block.c");
    expect(scopesOf(tokens, "kt").join(" ")).toContain("fenced_code.block.language");
  });

  it("is a cell output marker in a list item", () => {
    const tokens = tokenize("- result:\n  <!-- hql:output id=books status=ok -->\n  <!-- /hql:output -->");
    expect(scopesOf(tokens, "hql:output")).toContain("keyword.other.cell-output.hmd");
    expect(scopesOf(tokens, "/hql:output")).toContain("keyword.other.cell-output.hmd");
  });

  it("is a cell output marker at the top level", () => {
    const tokens = tokenize("<!-- hql:output id=books -->\n| a |\n<!-- /hql:output -->");
    expect(scopesOf(tokens, "hql:output")).toContain("keyword.other.cell-output.hmd");
  });

  it("leaves a plain Markdown fence to the Markdown grammar", () => {
    const tokens = tokenize("- item\n\n  ```python:title\n  x = 1\n  ```");
    expect(scopesOf(tokens, "x", 3).join(" ")).toContain("markup.fenced_code.block.markdown");
  });

  it("does not open a fence in the middle of a sentence", () => {
    const tokens = tokenize("Type ```python#eval to start a cell.\n\nafter");
    expect(tokens.some((token) => token.scopes.includes(CELL_MODE))).toBe(false);
    expect(scopesOf(tokens, "after", 2)).not.toContain("markup.fenced_code.block.markdown");
  });
});
