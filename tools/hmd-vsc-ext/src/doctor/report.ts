/**
 * The Doctor's report as text (issue 0119).
 *
 * One line for each check: the check, the outcome, what was found, and the
 * fix when there is one. A Failed or a Warning line says what failed, why it
 * matters, and how to resolve it. The report is Markdown, so it reads the
 * same pasted into a bug report as it does in the editor, and every line says
 * in words what its button does.
 */

import type { CheckResult, Outcome } from "./checks.js";

const LABELS: Record<Outcome, string> = {
  passed: "PASSED",
  warning: "WARNING",
  failed: "FAILED",
  information: "INFORMATION",
  skipped: "SKIPPED",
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

/** What a result says after its outcome, without the fix. */
export function describeResult(result: CheckResult): string {
  switch (result.outcome) {
    case "passed":
    case "information":
      return result.detail;
    case "failed":
    case "warning":
      return `${result.what} Why it matters: ${result.why} To resolve it: ${result.resolve}`;
    case "skipped":
      return result.resolve === null ? result.reason : `${result.reason} To run it: ${result.resolve}`;
  }
}

function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** The sentence under the heading: how many checks failed, warned, or were skipped. */
function summary(results: readonly CheckResult[]): string {
  const of = (outcome: Outcome): number => results.filter((r) => r.outcome === outcome).length;
  const parts = [
    of("failed") > 0 ? `${count(of("failed"), "check", "checks")} failed` : "",
    of("warning") > 0 ? `${count(of("warning"), "check", "checks")} warned` : "",
    of("skipped") > 0
      ? `${count(of("skipped"), "check was", "checks were")} skipped`
      : "",
  ].filter((part) => part !== "");
  if (parts.length === 0) return "No check failed, warned, or was skipped.";
  const last = parts.pop()!;
  return `${parts.length === 0 ? last : `${parts.join(", ")} and ${last}`}.`.replace(/^./, (c) =>
    c.toUpperCase(),
  );
}

export function formatReport(results: readonly CheckResult[], when: Date): Report {
  const lines = [
    "# HyperMarkDown Doctor",
    "",
    `Run at ${stamp(when)}. ${summary(results)} This document is read-only; copy it whole into a bug report.`,
    "",
  ];
  const rows: Report["rows"] = [];
  for (const result of results) {
    rows.push({ line: lines.length, result });
    // Information is a valid state, so its button is an offer, not a fix.
    const word = result.outcome === "information" ? "Action" : "Fix";
    const fix = result.fix === null ? "" : ` ${word}: ${result.fix.label}.`;
    lines.push(`- **${result.check}**: ${LABELS[result.outcome]}. ${describeResult(result)}${fix}`);
  }
  lines.push("");
  return { text: lines.join("\n"), rows };
}
