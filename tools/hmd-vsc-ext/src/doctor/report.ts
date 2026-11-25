/**
 * The Doctor's report as text (issue 0119).
 *
 * One line for each check: the check, the result, what was found, and the fix
 * when there is one. The report is Markdown, so it reads the same pasted
 * into a bug report as it does in the editor, and every line says in words
 * what its button does.
 */

import type { CheckResult, Outcome } from "./checks.js";

const LABELS: Record<Outcome, string> = {
  pass: "PASS",
  warn: "WARN",
  fail: "FAIL",
  info: "INFO",
};

export interface Report {
  text: string;
  /** The line each result is on, for the buttons beside it. */
  rows: { line: number; result: CheckResult }[];
}

/** `2026-11-25 21:30 UTC`. */
function stamp(when: Date): string {
  return `${when.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function formatReport(results: readonly CheckResult[], when: Date): Report {
  const failed = results.filter((result) => result.outcome === "fail").length;
  const lines = [
    "# HyperMarkDown Doctor",
    "",
    `Run at ${stamp(when)}. ${
      failed === 0
        ? "Every check passed."
        : `${failed} ${failed === 1 ? "check" : "checks"} failed.`
    } This document is read-only; copy it whole into a bug report.`,
    "",
  ];
  const rows: Report["rows"] = [];
  for (const result of results) {
    rows.push({ line: lines.length, result });
    const fix = result.fix === null ? "" : ` Fix: ${result.fix.label}.`;
    lines.push(`- **${result.check}**: ${LABELS[result.outcome]}. ${result.detail}${fix}`);
  }
  lines.push("");
  return { text: lines.join("\n"), rows };
}
