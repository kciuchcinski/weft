import type { FigureData, MetricKey } from "./types";
import { buildScene, isWholeSequence, regionLength, type LayoutConfig, type Scene } from "./render/layout";
import { computeColours, hiddenGeneUids, type ColourBy, type CustomGroup } from "./render/palette";
import { makeConfig, type StyleConfig } from "./render/style";
import { sceneToSVG } from "./render/svg";
import { draw, type View } from "./render/draw";
import { boundsWithGeneLabels, geneLabelEligible, geneLabelOpts, placeGeneLabels } from "./render/labels";
import { saveFile } from "./download";

export interface FigureState {
  data: FigureData | null;
  lanes: string[][];
  clusterOffsets: Record<string, number>;
  activeMetric: MetricKey;
  colourBy: ColourBy;
  paletteName: string;
  overrides: Record<string, string>;
  colourField: string;
  customGroups: CustomGroup[];
  /** Names given to merged rows. Without these an export falls back to the default
   * joined names and silently disagrees with what's drawn on the canvas. */
  rowNames: Record<string, string>;
  /** Clusters treated as circular sequences, keyed by uid. */
  circularClusters: Record<string, boolean>;
  /** Per-cluster origin rotation (whole-CDS steps) for circular clusters. */
  clusterRotation: Record<string, number>;
  clusterSpaceAbove: Record<string, number>;
  /** Clusters left off the figure; every export omits them. */
  hiddenClusters: Record<string, boolean>;
  style: StyleConfig;
}

function sceneFrom(s: FigureState) {
  const cfg = makeConfig(s.style);
  const colours = computeColours(s.data!, s.colourBy, s.paletteName, s.overrides, s.colourField, s.customGroups, s.style.maxLegendEntries, hiddenGeneUids(s.data!, s.hiddenClusters));
  const scene = buildScene(s.data!, s.lanes, cfg, colours.gene, s.activeMetric, s.clusterOffsets, undefined, colours.items, s.rowNames, s.circularClusters, s.clusterRotation, s.hiddenClusters, s.clusterSpaceAbove, s.customGroups);
  return { cfg, scene };
}

/**
 * Zoom at which exports lay out everything the canvas draws at a constant screen
 * size (cluster names, CDS labels, link labels, outline widths), relative to the
 * figure. SVG and PNG share it so their text sizes agree; the PNG's pixel
 * resolution is set separately and does not change these proportions.
 */
const EXPORT_ZOOM = 2;
/** Margin around the figure, in world px. */
const EXPORT_MARGIN = 24;

/** The view both exports render through: the figure plus its CDS labels, framed by a margin. */
function exportView(scene: Scene, cfg: LayoutConfig, eligible: Set<string> | null): View {
  const z = EXPORT_ZOOM;
  const m = EXPORT_MARGIN;
  // Scene bounds leave CDS labels out; place them unpanned to grow the frame around them.
  const geneLabels = placeGeneLabels(scene.genes, { zoom: z, panX: 0, panY: 0, cssW: 0 }, geneLabelOpts(cfg, eligible));
  const b = boundsWithGeneLabels(scene.bounds, geneLabels, z);
  return {
    dpr: 1,
    cssW: Math.max(1, Math.ceil((b.maxX - b.minX + 2 * m) * z)),
    cssH: Math.max(1, Math.ceil((b.maxY - b.minY + 2 * m) * z)),
    zoom: z,
    panX: (m - b.minX) * z,
    panY: (m - b.minY) * z,
  };
}

export async function exportSVG(s: FigureState): Promise<boolean> {
  if (!s.data) return false;
  const { cfg, scene } = sceneFrom(s);
  const eligible = geneLabelEligible(s.style.geneLabelScope, s.customGroups, scene.genes);
  const view = exportView(scene, cfg, eligible);
  return saveFile(new Blob([sceneToSVG(scene, cfg, view, eligible)], { type: "image/svg+xml" }), "weft.svg");
}

/** `scale` is output pixels per world px. */
export async function exportPNG(s: FigureState, scale = 2): Promise<boolean> {
  if (!s.data) return false;
  const { cfg, scene } = sceneFrom(s);
  const eligible = geneLabelEligible(s.style.geneLabelScope, s.customGroups, scene.genes);
  const view = { ...exportView(scene, cfg, eligible), dpr: scale / EXPORT_ZOOM };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(view.cssW * view.dpr));
  canvas.height = Math.max(1, Math.round(view.cssH * view.dpr));
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  draw(ctx, scene, view, cfg, eligible);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res));
  return blob ? saveFile(blob, "weft.png") : false;
}

/** Record (locus) uid → its name and owning cluster, for visible clusters only. */
function visibleLoci(s: FigureState): Map<string, { name: string; cluster: string }> {
  const out = new Map<string, { name: string; cluster: string }>();
  for (const c of s.data?.clusters ?? []) {
    if (s.hiddenClusters[c.uid]) continue;
    for (const l of c.loci) out.set(l.uid, { name: l.name, cluster: c.name });
  }
  return out;
}

/** Gene uid → its label, record and owning cluster, for visible clusters only. */
function visibleGenes(s: FigureState): Map<string, { label: string; record: string; cluster: string }> {
  const out = new Map<string, { label: string; record: string; cluster: string }>();
  for (const c of s.data?.clusters ?? []) {
    if (s.hiddenClusters[c.uid]) continue;
    for (const l of c.loci) for (const g of l.genes) out.set(g.uid, { label: g.label, record: l.name, cluster: c.name });
  }
  return out;
}

const csvField = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export async function exportAlignmentTableCSV(s: FigureState): Promise<boolean> {
  if (!s.data) return false;
  if (isWholeSequence(s.data)) {
    // One row per shared region, in 1-based inclusive coordinates like BLAST's own.
    const loci = visibleLoci(s);
    const rows = [
      "query_cluster,query_record,query_start,query_end,target_cluster,target_record,target_start,target_end,strand,length,identity,bitscore,evalue",
    ];
    for (const r of s.data.regions ?? []) {
      const q = loci.get(r.query);
      const t = loci.get(r.target);
      if (!q || !t) continue;
      const [ts, te] = r.strand < 0 ? [r.target_end, r.target_start + 1] : [r.target_start + 1, r.target_end];
      rows.push([
        csvField(q.cluster), csvField(q.name), r.query_start + 1, r.query_end,
        csvField(t.cluster), csvField(t.name), ts, te,
        r.strand < 0 ? "-" : "+",
        regionLength(r),
        r.metrics.identity ?? "",
        r.metrics.bitscore ?? "",
        r.metrics.evalue ?? "",
      ].join(","));
    }
    return saveFile(new Blob([rows.join("\n")], { type: "text/csv" }), "weft-alignment-table.csv");
  }
  // One row per link, naming each gene by its label, sequence and record. The
  // ids at the end are the genes' uids, for joining with a saved session.
  const genes = visibleGenes(s);
  const rows = [
    "query_cluster,query_record,query_gene,target_cluster,target_record,target_gene,identity,similarity,coverage,bitscore,evalue,query_id,target_id",
  ];
  for (const l of s.data.links) {
    const q = genes.get(l.query);
    const t = genes.get(l.target);
    if (!q || !t) continue;
    rows.push([
      csvField(q.cluster), csvField(q.record), csvField(q.label),
      csvField(t.cluster), csvField(t.record), csvField(t.label),
      l.metrics.identity ?? "",
      l.metrics.similarity ?? "",
      l.metrics.coverage ?? "",
      l.metrics.bitscore ?? "",
      l.metrics.evalue ?? "",
      l.query,
      l.target,
    ].join(","));
  }
  return saveFile(new Blob([rows.join("\n")], { type: "text/csv" }), "weft-alignment-table.csv");
}

/** Whole-sequence matrix: bp of the row sequence covered by regions shared with
 * the column sequence (overlapping regions counted once), so it isn't symmetric. */
function regionMatrixCSV(s: FigureState): string {
  const clusters = (s.data?.clusters ?? []).filter((c) => !s.hiddenClusters[c.uid]);
  const loci = visibleLoci(s);
  const spans = new Map<string, [number, number][]>(); // "row\tcol\trecord" → intervals
  const add = (row: string, col: string, locus: string, a: number, b: number) => {
    const key = `${row}\t${col}\t${locus}`;
    const list = spans.get(key);
    if (list) list.push([a, b]);
    else spans.set(key, [[a, b]]);
  };
  for (const r of s.data?.regions ?? []) {
    const q = loci.get(r.query);
    const t = loci.get(r.target);
    if (!q || !t || q.cluster === t.cluster) continue;
    add(q.cluster, t.cluster, r.query, r.query_start, r.query_end);
    add(t.cluster, q.cluster, r.target, r.target_start, r.target_end);
  }
  const covered = new Map<string, number>();
  for (const [key, list] of spans) {
    const cell = key.split("\t").slice(0, 2).join("\t");
    let total = 0;
    let end = -Infinity;
    for (const [a, b] of list.sort((x, y) => x[0] - y[0])) {
      if (b <= end) continue;
      total += b - Math.max(a, end);
      end = b;
    }
    covered.set(cell, (covered.get(cell) ?? 0) + total);
  }
  const names = clusters.map((c) => c.name);
  const lines = [["bp of row shared with column", ...names.map(csvField)].join(",")];
  for (const row of names) {
    lines.push([csvField(row), ...names.map((col) => (row === col ? "" : String(covered.get(`${row}\t${col}`) ?? 0)))].join(","));
  }
  return lines.join("\n");
}

export async function exportSimilarityMatrixCSV(s: FigureState): Promise<boolean> {
  if (!s.data) return false;
  if (isWholeSequence(s.data)) {
    return saveFile(new Blob([regionMatrixCSV(s)], { type: "text/csv" }), "weft-similarity-matrix.csv");
  }
  // Hidden clusters are left out, so links touching them fall to the guard below.
  const clusters = s.data.clusters.filter((c) => !s.hiddenClusters[c.uid]);
  const clusterByGene = new Map<string, string>();
  for (const c of clusters) {
    for (const l of c.loci) {
      for (const g of l.genes) clusterByGene.set(g.uid, c.name);
    }
  }
  const names = clusters.map((c) => c.name);
  const matrix = new Map<string, number>();
  for (const a of names) for (const b of names) matrix.set(`${a}\t${b}`, 0);
  for (const link of s.data.links) {
    const a = clusterByGene.get(link.query);
    const b = clusterByGene.get(link.target);
    if (!a || !b || a === b) continue;
    matrix.set(`${a}\t${b}`, (matrix.get(`${a}\t${b}`) ?? 0) + 1);
    matrix.set(`${b}\t${a}`, (matrix.get(`${b}\t${a}`) ?? 0) + 1);
  }
  const lines: string[] = [];
  lines.push(["cluster", ...names].join(","));
  for (const row of names) {
    lines.push([row, ...names.map((col) => String(matrix.get(`${row}\t${col}`) ?? 0))].join(","));
  }
  return saveFile(new Blob([lines.join("\n")], { type: "text/csv" }), "weft-similarity-matrix.csv");
}
