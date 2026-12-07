import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The admin speaks plain Portuguese (JAM-704).
 *
 * Reads every `.ts`/`.tsx` file under `app/admin` and `components/admin`,
 * skipping test files, and looks only at what can reach the screen: string
 * literals, template literals and JSX text. Comments are never read — the
 * parser drops them — so a comment may still say "website".
 */
const SRC = join(import.meta.dirname, "..", "..");
const ROOTS = [join(SRC, "app", "admin"), join(SRC, "components", "admin")];
const AUDIT_PAGE = join(SRC, "app", "admin", "settings", "audit", "page.tsx");

/** English words and patterns no shown text may hold. English only. */
const ENGLISH_WORDS: { name: string; pattern: RegExp }[] = [
  { name: "Full day", pattern: /\bfull day\b/i },
  { name: "(ceremony)", pattern: /\(ceremony\)/i },
  { name: "(reception)", pattern: /\(reception\)/i },
  { name: "website", pattern: /\bwebsite\b/i },
  { name: "refundedAmountCents", pattern: /\brefundedAmountCents\b/ },
];

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(path);
  }
  return found.sort();
}

type ShownText = { text: string; next: ts.Node | undefined; line: number };

/**
 * Every piece of text in a file that can be shown: a string literal, each
 * fixed part of a template literal, and each run of JSX text. `next` is the
 * expression that follows a template part or a JSX text run, if any.
 */
function shownTexts(file: ts.SourceFile): ShownText[] {
  const found: ShownText[] = [];
  const lineOf = (node: ts.Node) =>
    file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      // Import paths are module names, not text.
      if (!ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) {
        found.push({ text: node.text, next: undefined, line: lineOf(node) });
      }
    } else if (ts.isTemplateExpression(node)) {
      found.push({ text: node.head.text, next: node.templateSpans[0]?.expression, line: lineOf(node) });
      node.templateSpans.forEach((span, index) => {
        found.push({
          text: span.literal.text,
          next: node.templateSpans[index + 1]?.expression,
          line: lineOf(span),
        });
      });
    } else if (ts.isJsxText(node)) {
      const siblings = ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)
        ? node.parent.children
        : undefined;
      const index = siblings ? siblings.indexOf(node) : -1;
      const following = index >= 0 ? siblings![index + 1] : undefined;
      found.push({
        text: node.text,
        next: following && ts.isJsxExpression(following) ? following.expression : undefined,
        line: lineOf(node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/** "file:line: what" for each English word or pattern in a file's shown text. */
function findings(path: string): string[] {
  const file = parse(path);
  const where = (line: number) => `${relative(SRC, path)}:${line}`;
  const found: string[] = [];
  for (const { text, next, line } of shownTexts(file)) {
    for (const { name, pattern } of ENGLISH_WORDS) {
      if (pattern.test(text)) found.push(`${where(line)}: ${name}`);
    }
    const following = next?.getText(file) ?? "";
    // "via " then an expression: an English preposition in front of a raw value.
    if (next && /\bvia\s*$/i.test(text)) found.push(`${where(line)}: via {`);
    // "/{row.slug}": a slug shown as an address.
    if (next && /\/\s*$/.test(text) && /\bslug\b/i.test(following)) {
      found.push(`${where(line)}: /{slug}`);
    }
  }
  return found;
}

describe("plain Portuguese in the admin", () => {
  const files = ROOTS.flatMap((root) => sourceFiles(root));

  // Guards the walker: an empty list would make every check below pass.
  it("finds the admin source files", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((path) => path.includes(join("components", "admin")))).toBe(true);
    expect(files).toContain(AUDIT_PAGE);
  });

  it("shows no English word or pattern from the list", () => {
    expect(files.flatMap((path) => findings(path))).toEqual([]);
  });

  it("never dumps JSON in the activity log", () => {
    const file = parse(AUDIT_PAGE);
    const calls: number[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && node.getText(file) === "JSON.stringify") {
        calls.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(calls).toEqual([]);
  });

  // The checks themselves, on text written to fail them.
  it("catches each listed word and pattern", () => {
    const sample = join(SRC, "sample.tsx");
    const file = ts.createSourceFile(
      sample,
      [
        "const a = <p>Full day (ceremony) (reception)</p>;",
        "const b = <span>via {row.source}</span>;",
        "const c = <p>/{row.slug} · website</p>;",
        "const d = `/${entry.slug}`;",
        'const e = "refundedAmountCents";',
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const texts = shownTexts(file);
    const joined = texts.map((entry) => entry.text).join(" ");
    for (const { name, pattern } of ENGLISH_WORDS) {
      expect(pattern.test(joined), name).toBe(true);
    }
    expect(texts.some((entry) => entry.next && /\bvia\s*$/i.test(entry.text))).toBe(true);
    expect(
      texts.filter(
        (entry) =>
          entry.next && /\/\s*$/.test(entry.text) && /\bslug\b/.test(entry.next.getText(file)),
      ),
    ).toHaveLength(2);
  });
});
