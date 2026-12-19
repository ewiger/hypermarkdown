// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";
import * as oniguruma from "vscode-oniguruma";
import * as textmate from "vscode-textmate";

/**
 * The LEN grammar, run through the tokenizer VS Code uses.
 *
 * The grammar marks what the language fixes: the reserved words, comments,
 * strings, numbers, and names by their shape. A module declares its own
 * syntax with `form`, and the words of a form are known only to the checker,
 * so the grammar leaves them in the plain colour.
 */
function read(relative: string): string {
  return readFileSync(join(__dirname, relative), "utf8");
}

const FILES: Record<string, string> = {
  "source.hmd": "../syntaxes/hmd.tmLanguage.json",
  "source.hmd.fences": "../syntaxes/hmd-fences.tmLanguage.json",
  "source.len": "../syntaxes/len.tmLanguage.json",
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

/** The scopes of the token whose text is `text`, on the line that holds `on`. */
function scopesOf(lines: Token[][], on: string, text: string): string[] {
  const line = lines.find((tokens) => tokens.map((token) => token.text).join("").includes(on));
  expect(line, `a line with "${on}"`).toBeDefined();
  const token = line!.find((candidate) => candidate.text === text);
  expect(token, `a token "${text}" on the line with "${on}"`).toBeDefined();
  return token!.scopes;
}

const MODULE = [
  "// Satisfaction in two structures.",
  "module formal.satisfaction",
  "import std.knowledge as k",
  "from ontology.membership import Person",
  "",
  "type Structure",
  "private type Hidden",
  "const Founded, Looped: Structure",
  "",
  "/// Every membership that holds.",
  "rel member(m: Structure, x: Element, y: Element) {",
  "    form within: m has x ∈ y",
  "}",
  "fact Founded has Zero ∈ One",
  "fn intersection(a: Interval, b: Interval) -> Interval {",
  "rel realizes(f: Fn(Seq) -> Seq, r: Rel(Seq, Seq))",
  "rule Atom {",
  "    forall m: Structure, s: Sentence {",
  "        s = x ε y and m has x ∈ y implies m ⊨ s",
  "    }",
  "}",
  'decl Horn: r.Backend { name: "horn\\n" retries: 2 open: true }',
  "fact r.premises(Tarski, element)",
  "fact (Ada)-[:LIVES_IN]->(Minsk)",
  "?- not ancestor(Alice, Bob)",
].join("\n");

describe("the LEN grammar", () => {
  it("resolves every rule it includes", () => {
    const grammar = JSON.parse(read("../syntaxes/len.tmLanguage.json")) as {
      patterns: unknown[];
      repository: Record<string, unknown>;
    };
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node === null || typeof node !== "object") return;
      const rule = node as { include?: string };
      if (rule.include?.startsWith("#")) {
        expect(grammar.repository).toHaveProperty(rule.include.slice(1));
      }
      Object.values(node).forEach(visit);
    };
    visit(grammar.patterns);
    visit(grammar.repository);
  });

  it("marks comments, and a doc comment apart from a plain one", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(lines[0]!.at(-1)!.scopes).toContain("comment.line.double-slash.len");
    expect(lines[9]!.at(-1)!.scopes).toContain("comment.line.documentation.len");
  });

  it("marks the module, its imports and their aliases", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "module formal", "module")).toContain("keyword.other.module.len");
    expect(scopesOf(lines, "module formal", "formal.satisfaction")).toContain(
      "entity.name.namespace.len",
    );
    expect(scopesOf(lines, "import std", "import")).toContain("keyword.control.import.len");
    expect(scopesOf(lines, "import std", "std.knowledge")).toContain("entity.name.namespace.len");
    expect(scopesOf(lines, "import std", "as")).toContain("keyword.control.import.len");
    expect(scopesOf(lines, "import std", "k")).toContain("entity.name.namespace.len");
    expect(scopesOf(lines, "from ontology", "from")).toContain("keyword.control.import.len");
    expect(scopesOf(lines, "from ontology", "import")).toContain("keyword.control.import.len");
    expect(scopesOf(lines, "from ontology", "Person")).toContain("variable.other.constant.len");
  });

  it("marks a declaration and the name it gives", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "type Structure", "type")).toContain("storage.type.len");
    expect(scopesOf(lines, "type Structure", "Structure")).toContain("entity.name.type.len");
    expect(scopesOf(lines, "private type", "private")).toContain("storage.modifier.len");
    expect(scopesOf(lines, "private type", "Hidden")).toContain("entity.name.type.len");
    expect(scopesOf(lines, "const Founded", "const")).toContain("storage.type.len");
    expect(scopesOf(lines, "const Founded", "Founded")).toContain("variable.other.constant.len");
    expect(scopesOf(lines, "const Founded", "Structure")).toContain("entity.name.type.len");
    expect(scopesOf(lines, "rel member", "rel")).toContain("storage.type.function.len");
    expect(scopesOf(lines, "rel member", "member")).toContain("entity.name.function.len");
    expect(scopesOf(lines, "rel member", "Element")).toContain("entity.name.type.len");
    expect(scopesOf(lines, "fn intersection", "intersection")).toContain(
      "entity.name.function.len",
    );
    expect(scopesOf(lines, "rule Atom", "Atom")).toContain("entity.name.function.statement.len");
    expect(scopesOf(lines, "decl Horn", "decl")).toContain("storage.type.len");
    expect(scopesOf(lines, "decl Horn", "r")).toContain("entity.name.namespace.len");
    expect(scopesOf(lines, "decl Horn", "Backend")).toContain("entity.name.type.len");
  });

  it("marks the name of a form, and leaves its words plain", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "form within", "form")).toContain("storage.type.form.len");
    expect(scopesOf(lines, "form within", "within")).toContain("entity.name.tag.form.len");
    expect(scopesOf(lines, "form within", "∈")).toContain("keyword.operator.len");
    // `has` means something only because the form declared it.
    const fact = lines.find((tokens) => tokens[0]?.text === "fact")!;
    const plain = fact.find((token) => token.text.includes("has"))!;
    expect(plain.scopes).toEqual(["source.len"]);
    expect(scopesOf(lines, "fact Founded has", "fact")).toContain("storage.type.len");
    expect(scopesOf(lines, "fact Founded has", "Zero")).toContain("variable.other.constant.len");
  });

  it("marks the words of a proposition", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "forall m", "forall")).toContain("keyword.other.quantifier.len");
    expect(scopesOf(lines, "implies", "and")).toContain("keyword.operator.logical.len");
    expect(scopesOf(lines, "implies", "implies")).toContain("keyword.operator.logical.len");
    expect(scopesOf(lines, "implies", "⊨")).toContain("keyword.operator.len");
    expect(scopesOf(lines, "?- not", "?-")).toContain("keyword.other.query.len");
    expect(scopesOf(lines, "?- not", "not")).toContain("keyword.operator.logical.len");
    expect(scopesOf(lines, "?- not", "ancestor")).toContain("entity.name.function.len");
  });

  it("marks strings, numbers, truth values and the types the language names", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "decl Horn", "horn")).toContain("string.quoted.double.len");
    expect(scopesOf(lines, "decl Horn", "\\n")).toContain("constant.character.escape.len");
    expect(scopesOf(lines, "decl Horn", "2")).toContain("constant.numeric.len");
    expect(scopesOf(lines, "decl Horn", "true")).toContain("constant.language.boolean.len");
    expect(scopesOf(lines, "rel realizes", "Fn")).toContain("support.type.len");
    expect(scopesOf(lines, "rel realizes", "Rel")).toContain("support.type.len");
    expect(scopesOf(lines, "rel realizes", "->")).toContain("keyword.operator.len");
  });

  it("reads a qualified name, and a colon that belongs to a form", async () => {
    const lines = await tokenize("source.len", MODULE);
    expect(scopesOf(lines, "r.premises", "r")).toContain("entity.name.namespace.len");
    expect(scopesOf(lines, "r.premises", "premises")).toContain("entity.name.function.len");
    // The colon of -[:LIVES_IN]-> annotates nothing.
    expect(scopesOf(lines, "LIVES_IN", "LIVES_IN")).toContain("variable.other.constant.len");
    expect(scopesOf(lines, "LIVES_IN", "LIVES_IN")).not.toContain("entity.name.type.len");
  });

  it("reserves the words the checker reserves", () => {
    // `is_reserved` in LEN's `src/syntax.rs`. A word added there is added here.
    const source = read("../syntaxes/len.tmLanguage.json");
    for (const word of [
      ...["module", "import", "from", "as", "except", "type", "const", "rel", "form", "fact"],
      ...["rule", "query", "private", "internal", "fn", "decl", "claim", "goal"],
      ...["and", "or", "not", "implies", "forall", "exists"],
      ...["ClaimRef", "RuleRef", "TypeRef", "GoalRef", "RelationRef"],
      ...["String", "Integer", "Boolean", "Prop", "true", "false"],
    ]) {
      expect(source, word).toMatch(new RegExp(`[(|:]${word}[|)]`));
    }
  });

  for (const info of ["len", "len#show"]) {
    it(`colours the body of a \`${info}\` fence in a card as LEN`, async () => {
      const card = ["Text before.", "", "```" + info, MODULE, "```", "", "Text after."].join("\n");
      const lines = await tokenize("source.hmd", card);
      const keyword = scopesOf(lines, "module formal", "module");
      expect(keyword).toContain("source.hmd");
      expect(keyword).toContain("meta.embedded.block.len");
      expect(keyword).toContain("keyword.other.module.len");
      // The closing fence ends the body.
      const after = lines.at(-1)!.at(-1)!;
      expect(after.text).toBe("Text after.");
      expect(after.scopes).not.toContain("meta.embedded.block.len");
    });
  }

  it("is registered as the language len, for .len files, with its configuration", () => {
    const manifest = JSON.parse(read("../package.json")) as {
      contributes: {
        languages: { id: string; extensions?: string[]; configuration?: string }[];
        grammars: { language?: string; scopeName: string }[];
      };
    };
    const len = manifest.contributes.languages.find((entry) => entry.id === "len")!;
    expect(len.extensions).toEqual([".len"]);
    const configuration = JSON.parse(read(`../${len.configuration}`)) as {
      comments: { lineComment: string };
    };
    expect(configuration.comments.lineComment).toBe("//");
    const grammar = manifest.contributes.grammars.find((entry) => entry.language === "len")!;
    expect(grammar.scopeName).toBe("source.len");
  });
});
