// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";
import * as oniguruma from "vscode-oniguruma";
import * as textmate from "vscode-textmate";

/**
 * The D2 grammar, run through the tokenizer VS Code uses. A grammar this
 * extension does not carry, such as Markdown's or the shell's, is missing
 * here as it is in an editor without it: the rule that includes it is
 * dropped, and the rest still applies.
 */
function read(relative: string): string {
  return readFileSync(join(__dirname, relative), "utf8");
}

const FILES: Record<string, string> = {
  "source.hmd": "../syntaxes/hmd.tmLanguage.json",
  "source.hmd.fences": "../syntaxes/hmd-fences.tmLanguage.json",
  "source.d2": "../syntaxes/d2.tmLanguage.json",
};

let registry: textmate.Registry;

beforeAll(async () => {
  const require = createRequire(__filename);
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  registry = new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
      createOnigString: (text) => new oniguruma.OnigString(text),
    }),
    loadGrammar: async (scope) => {
      const file = FILES[scope];
      return file ? textmate.parseRawGrammar(read(file), join(__dirname, file)) : null;
    },
  });
});

interface Token {
  text: string;
  scopes: string[];
}

async function tokenize(scope: string, source: string): Promise<Token[][]> {
  const grammar = (await registry.loadGrammar(scope))!;
  let state = textmate.INITIAL;
  return source.split("\n").map((line) => {
    const result = grammar.tokenizeLine(line, state);
    state = result.ruleStack;
    return result.tokens.map((token) => ({
      text: line.slice(token.startIndex, token.endIndex),
      scopes: token.scopes,
    }));
  });
}

/**
 * The scopes of the first token whose text is `text`, on any line. An
 * unquoted D2 key keeps the space after it, so the text is compared trimmed.
 */
function scopesOf(lines: Token[][], text: string): string[] {
  const token = lines.flat().find((candidate) => candidate.text.trim() === text);
  expect(token, `a token "${text}"`).toBeDefined();
  return token!.scopes;
}

const DIAGRAM = [
  "# The request path",
  "direction: right",
  'client -> server: "GET /" {',
  "  style.stroke-dash: 3",
  "}",
  "server <-> db",
  "cache -- db",
  "server.shape: cylinder",
  "note: |md",
  "  # Hello",
  "|",
  "done: true",
].join("\n");

describe("the D2 grammar", () => {
  it("is the upstream file named in the notice beside it", () => {
    const notice = read("../syntaxes/d2.LICENSE.txt");
    for (const [file, path] of [
      ["d2.tmLanguage.json", "../syntaxes/d2.tmLanguage.json"],
      ["d2.language-configuration.json", "../d2.language-configuration.json"],
    ] as const) {
      const sum = createHash("sha256").update(readFileSync(join(__dirname, path))).digest("hex");
      expect(notice).toContain(`${sum}  ${file}`);
    }
    expect(notice).toContain("Copyright 2022 Terrastruct, Inc.");
    expect(notice).toMatch(/Commit: +[0-9a-f]{40}/);
  });

  it("tokenizes a .d2 file", async () => {
    const lines = await tokenize("source.d2", DIAGRAM);
    expect(scopesOf(lines, "# The request path")).toContain("comment.line.number-sign.d2");
    expect(scopesOf(lines, "direction")).toContain("keyword.reserved.d2");
    expect(scopesOf(lines, "client")).toContain("entity.name.tag.unquoted.d2");
    expect(scopesOf(lines, "->")).toContain("punctuation.edge.d2");
    expect(scopesOf(lines, "<->")).toContain("punctuation.edge.d2");
    expect(scopesOf(lines, "--")).toContain("punctuation.edge.d2");
    expect(scopesOf(lines, "GET /")).toContain("string.quoted.double.d2");
    expect(scopesOf(lines, "{")).toContain("punctuation.map.d2");
    expect(scopesOf(lines, "3")).toContain("constant.numeric.decimal.d2");
    expect(scopesOf(lines, "shape")).toContain("keyword.reserved.d2");
    expect(scopesOf(lines, "true")).toContain("constant.language.boolean.d2");
    expect(scopesOf(lines, "|md")).toContain("punctuation.block.d2");
    expect(scopesOf(lines, "# Hello")).not.toContain("comment.line.number-sign.d2");
    // The block string closes, so the line after it is a key again.
    expect(scopesOf(lines, "done")).toContain("entity.name.tag.unquoted.d2");
    expect(lines.flat().some((token) => token.scopes.some((s) => s.startsWith("invalid")))).toBe(
      false,
    );
  });

  for (const info of ["d2", "d2#show", "d2lang"]) {
    it(`colours the body of a \`${info}\` fence in a card as D2`, async () => {
      const card = ["Text before.", "", "```" + info, DIAGRAM, "```", "", "Text after."].join(
        "\n",
      );
      const lines = await tokenize("source.hmd", card);
      const edge = scopesOf(lines, "->");
      expect(edge).toContain("meta.embedded.block.d2");
      expect(edge).toContain("punctuation.edge.d2");
      expect(scopesOf(lines, "# The request path")).toContain("comment.line.number-sign.d2");
      expect(scopesOf(lines, "client")).toContain("source.hmd");
      // The closing fence ends the body.
      expect(scopesOf(lines, "Text after.")).not.toContain("meta.embedded.block.d2");
    });
  }

  it("is registered as the language d2, for .d2 files, with its configuration", () => {
    const manifest = JSON.parse(read("../package.json")) as {
      contributes: {
        languages: { id: string; extensions?: string[]; configuration?: string }[];
        grammars: { language?: string; scopeName: string; embeddedLanguages?: object }[];
      };
    };
    const d2 = manifest.contributes.languages.find((entry) => entry.id === "d2")!;
    expect(d2.extensions).toEqual([".d2"]);
    const configuration = JSON.parse(read(`../${d2.configuration}`)) as {
      comments: { lineComment: string };
    };
    expect(configuration.comments.lineComment).toBe("#");
    const grammar = manifest.contributes.grammars.find((entry) => entry.language === "d2")!;
    expect(grammar.scopeName).toBe("source.d2");
  });

  it("ships in the package", () => {
    const ignored = read("../.vscodeignore")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    const glob = (pattern: string): RegExp =>
      new RegExp(
        "^" +
          pattern
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*\*\/?/g, "\u0000")
            .replace(/\*/g, "[^/]*")
            .replace(/\u0000/g, ".*") +
          "$",
      );
    for (const file of [
      "syntaxes/d2.tmLanguage.json",
      "syntaxes/d2.LICENSE.txt",
      "d2.language-configuration.json",
    ]) {
      expect(ignored.filter((pattern) => glob(pattern).test(file)), file).toEqual([]);
    }
  });
});
