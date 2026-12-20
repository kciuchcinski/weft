// Mirror of the backend figure JSON contract (backend/app/core/models.py).

export type MetricKey =
  | "identity"
  | "similarity"
  | "coverage"
  | "bitscore"
  | "evalue"
  | "jaccard";

export interface Gene {
  uid: string;
  label: string;
  names: Record<string, string>;
  start: number;
  end: number;
  strand: number;
  translation?: string;
}

export interface Locus {
  uid: string;
  name: string;
  start: number;
  end: number;
  genes: Gene[];
}

export interface Cluster {
  uid: string;
  name: string;
  loci: Locus[];
  metadata?: Record<string, string>;
  reversed?: boolean;
}

export interface LinkMetrics {
  identity?: number;
  similarity?: number;
  coverage?: number;
  bitscore?: number;
  evalue?: number;
  jaccard?: number;
}

export interface Link {
  uid: string;
  query: string;
  target: string;
  metrics: LinkMetrics;
  // Aligned sub-region on each gene as fractions [0,1] of its aligned sequence
  // (protein N→C, or coding DNA 5'→3'). Present for local (partial-similarity) alignments so the ribbon
  // anchors to just the matched region; absent for whole-gene links.
  query_start?: number;
  query_end?: number;
  target_start?: number;
  target_end?: number;
}

/** A shared stretch of sequence between two records (whole-sequence mode). Joins
 * loci, not genes. Coordinates are 0-based, half-open bp on each record's forward
 * strand; strand −1 marks an inverted match (query_start lines up with target_end). */
export interface RegionLink {
  uid: string;
  query: string; // locus uid
  target: string; // locus uid
  query_start: number;
  query_end: number;
  target_start: number;
  target_end: number;
  strand: number;
  metrics: LinkMetrics;
}

export interface Group {
  uid: string;
  label: string;
  genes: string[];
  colour?: string | null;
  hidden?: boolean;
}

/** What a similarity job compared: proteins, or each gene's coding DNA. */
export type Alphabet = "protein" | "dna";

/** How the links were computed. Absent from sessions saved before it existed;
 * figureMethod then infers engine/mode from the links. */
export interface AlignmentInfo {
  engine: string; // "parasail" | "diamond" | "blastn" (whole sequence)
  mode?: string | null; // parasail: "global" | "local"; blastn: the BLAST task
  alphabet?: Alphabet;
  /** Cutoffs the job ran with; absent in older sessions, and the E-value for global alignment. */
  identity_cutoff?: number | null;
  evalue_cutoff?: number | null;
}

export interface FigureData {
  schemaVersion: number;
  clusters: Cluster[];
  links: Link[];
  /** Whole-sequence mode only; `links` then holds the gene pairs these cover. */
  regions?: RegionLink[];
  groups: Group[];
  alignment?: AlignmentInfo | null;
}
