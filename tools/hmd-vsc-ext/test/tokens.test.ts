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

const BODIES = ["text.html.markdown", "source.yaml", "source.python", "source.c"];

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
