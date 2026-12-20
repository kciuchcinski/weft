import type { Alphabet, FigureData } from "./types";

/**
 * The one set of words for an alignment method. The method picker, the top bar's
 * method chip and the Data tab's "figure was made with" line all use these, so the
 * figure on screen and the next-run settings are always described alike.
 */

export type Comparison = "cds-aa" | "cds-nt" | "whole";

/** True when the figure compares whole records (BLASTn regions) rather than genes. */
export function isWholeSequence(data: FigureData | null): boolean {
  return data?.alignment?.engine === "blastn";
}

export const comparisonOf = (s: { alphabet: Alphabet; engine: string }): Comparison =>
  s.engine === "blastn" ? "whole" : s.alphabet === "dna" ? "cds-nt" : "cds-aa";

/** Short label (picker segments, chip) and a spelled-out one (tooltips). */
export const COMPARISON_LABEL: Record<Comparison, { short: string; long: string }> = {
  "cds-aa": { short: "CDS · AA", long: "Proteins (coding sequences, translated)" },
  "cds-nt": { short: "CDS · NT", long: "Coding DNA (coding sequences as nucleotides)" },
  whole: { short: "Whole seq.", long: "Whole records as DNA, intergenic regions included" },
};

/** The picker's value for an engine and mode: parasail's two modes are separate methods. */
export type MethodKey = "parasail-global" | "parasail-local" | "diamond" | "blastn";

export function methodKeyOf(engine: string, mode: string | null | undefined): MethodKey {
  if (engine === "diamond") return "diamond";
  if (engine === "blastn") return "blastn";
  return mode === "local" ? "parasail-local" : "parasail-global";
}

/** Whether a method filters by E-value: DIAMOND and whole-sequence hits, and
 * local alignment's regions. Global alignment keeps every pair above the
 * identity cutoff, with no E-value. */
export function usesEvalue(engine: string, mode: string | null | undefined): boolean {
  return engine === "diamond" || engine === "blastn" || (engine === "parasail" && mode === "local");
}

/** `name` is what the method is called everywhere; `algorithm` qualifies it;
 * `tool` is the program that runs it. */
export const METHOD_LABEL: Record<MethodKey, { name: string; algorithm: string; tool: string }> = {
  "parasail-global": { name: "Global", algorithm: "Needleman–Wunsch", tool: "parasail" },
  "parasail-local": { name: "Local", algorithm: "Smith–Waterman", tool: "parasail" },
  diamond: { name: "DIAMOND", algorithm: "blastp", tool: "DIAMOND" },
  blastn: { name: "Megablast", algorithm: "BLAST+ blastn", tool: "BLAST+" },
};

/** "Global — Needleman–Wunsch": the method's full label. */
export const methodTitle = (k: MethodKey): string => `${METHOD_LABEL[k].name} — ${METHOD_LABEL[k].algorithm}`;

/** Cutoffs as the panel shows them: identity as a 0–1 fraction, E-value in exponent form. */
export const formatIdentity = (v: number): string => String(+v.toFixed(2));
export const formatEvalue = (v: number): string => v.toExponential(0);

/** How a figure's alignment was made, as far as it can be told. */
export interface FigureMethod {
  engine: string;
  /** parasail: global | local. blastn: the BLAST task (older sessions may differ). */
  mode: string | null;
  alphabet: Alphabet;
  identityCutoff: number | null;
  evalueCutoff: number | null;
  /** False when the session predates recorded alignment info and this was
   * inferred from its links. */
  recorded: boolean;
}

/** Everything the UI says about one method, built from a figure's or the
 * next run's settings. */
export interface MethodDescription {
  comparison: Comparison;
  comparisonShort: string;
  comparisonLong: string;
  key: MethodKey;
  /** "Global", "DIAMOND", "Megablast"; a non-default BLAST task in an older session is named as such. */
  name: string;
  /** "Global — Needleman–Wunsch" */
  title: string;
  tool: string;
  /** "identity ≥ 0.3", plus "E ≤ 1e-3" where it applies; null when unknown. */
  cutoffs: string | null;
  /** The whole description on one line. */
  line: string;
}

export function describeMethod(m: {
  engine: string;
  mode: string | null | undefined;
  alphabet: Alphabet;
  identityCutoff?: number | null;
  evalueCutoff?: number | null;
}): MethodDescription {
  const comparison = comparisonOf(m);
  const key = methodKeyOf(m.engine, m.mode);
  const label = METHOD_LABEL[key];
  // Sessions from before whole-sequence mode was fixed to megablast may have run
  // another task: name the one they ran, not the one the picker offers now.
  const oldTask = key === "blastn" && m.mode && m.mode !== "megablast" ? m.mode : null;
  const name = oldTask ?? label.name;
  const title = oldTask ? `${oldTask} — ${label.algorithm}` : methodTitle(key);
  const cut: string[] = [];
  if (m.identityCutoff != null) cut.push(`identity ≥ ${formatIdentity(m.identityCutoff)}`);
  if (m.evalueCutoff != null && usesEvalue(m.engine, m.mode)) cut.push(`E ≤ ${formatEvalue(m.evalueCutoff)}`);
  const cutoffs = cut.length ? cut.join(", ") : null;
  const short = COMPARISON_LABEL[comparison].short;
  return {
    comparison,
    comparisonShort: short,
    comparisonLong: COMPARISON_LABEL[comparison].long,
    key,
    name,
    title,
    tool: label.tool,
    cutoffs,
    line: [short, title, cutoffs].filter(Boolean).join(" · "),
  };
}
