import type { PanelTab } from "./state/ui";
import type { FigureData } from "./types";
import { hasPartialSpans, isWholeSequence } from "./render/layout";
import { usesEvalue } from "./method";

/**
 * Every control in the panel the command palette can jump to. `label` matches the
 * control's `data-setting` (its `setting` prop, or its visible label when that is
 * unambiguous); `sub` is the card it lives in, which opens itself on a reveal.
 * Keep in step with LeftPanel when adding a control.
 */
export interface SettingEntry {
  label: string;
  tab: PanelTab;
  sub: string;
  keywords?: string;
  /** For a control the panel hides in some comparison modes: whether it is shown,
   * so the palette doesn't offer to jump to something that isn't there. */
  shown?: (ctx: SettingContext) => boolean;
}

/** What decides which controls are on screen: the loaded figure, and the engine
 * and mode picked for the next run. */
export interface SettingContext {
  data: FigureData | null;
  engine: string;
  mode: string;
}

/** Whether the panel shows a setting's control. Whole-sequence figures have no
 * gene colours, so nothing on the Colours tab is shown for them. */
export function settingShown(s: SettingEntry, ctx: SettingContext): boolean {
  if (s.tab === "colours" && isWholeSequence(ctx.data)) return false;
  return !s.shown || s.shown(ctx);
}

// The Links tab's mode-dependent controls; LeftPanel applies the same tests.
const geneLinks = ({ data }: SettingContext) => !isWholeSequence(data);
const spannedLinks = ({ data }: SettingContext) => isWholeSequence(data) || hasPartialSpans(data);
const anchorableLinks = ({ data }: SettingContext) => !isWholeSequence(data) && hasPartialSpans(data);

export const TAB_LABEL: Record<PanelTab, string> = {
  data: "Data",
  sequences: "Sequences",
  links: "Links",
  colours: "Colours",
  style: "Style",
};

export const SETTINGS: SettingEntry[] = [
  { label: "Input files", tab: "data", sub: "Input files", keywords: "upload genbank gff fasta folder drop add" },
  { label: "Compare", tab: "data", sub: "Alignment (next run)", keywords: "protein dna nucleotide amino acid cds whole sequence megablast alphabet" },
  { label: "Alignment method", tab: "data", sub: "Alignment (next run)", keywords: "engine parasail diamond blast blastn megablast global local whole sequence" },
  { label: "Identity cutoff", tab: "data", sub: "Alignment (next run)", keywords: "threshold minimum percent" },
  { label: "Max E-value", tab: "data", sub: "Alignment (next run)", keywords: "evalue significance", shown: ({ engine, mode }) => usesEvalue(engine, mode) },

  { label: "Sequence list", tab: "sequences", sub: "Sequence list", keywords: "hide show visible circular origin rotate plasmid" },
  { label: "Scale (px/kb)", tab: "sequences", sub: "Layout", keywords: "zoom width length kb" },
  { label: "Row spacing", tab: "sequences", sub: "Layout", keywords: "gap vertical distance" },
  { label: "Manually adjust spacing", tab: "sequences", sub: "Layout", keywords: "row space above" },
  { label: "Prevent sequence overlap", tab: "sequences", sub: "Layout", keywords: "collision" },

  { label: "Metric", tab: "links", sub: "Filtering", keywords: "identity similarity coverage bitscore evalue" },
  { label: "Link threshold", tab: "links", sub: "Filtering", keywords: "hide links below above filter cutoff" },
  { label: "Minimum matching region", tab: "links", sub: "Filtering", keywords: "fragment length aa nt bp", shown: spannedLinks },
  { label: "Show links", tab: "links", sub: "Appearance", keywords: "ribbons" },
  { label: "Use gene colours", tab: "links", sub: "Appearance", keywords: "ribbon colour", shown: geneLinks },
  { label: "Draw straight links", tab: "links", sub: "Appearance", keywords: "curved ribbons" },
  { label: "Show link values", tab: "links", sub: "Appearance", keywords: "labels identity numbers" },
  { label: "Show link key", tab: "links", sub: "Appearance", keywords: "legend scale ramp strength" },
  { label: "Use aligned region only", tab: "links", sub: "Appearance", keywords: "partial local anchor", shown: anchorableLinks },
  { label: "Link opacity", tab: "links", sub: "Appearance", keywords: "transparency alpha" },

  { label: "Colour by", tab: "colours", sub: "Colour mapping", keywords: "group sequence field custom" },
  { label: "GenBank field", tab: "colours", sub: "Colour mapping", keywords: "qualifier product function" },
  { label: "Palette", tab: "colours", sub: "Colour mapping", keywords: "colours scheme" },
  { label: "Show colour legend", tab: "colours", sub: "Legend", keywords: "key" },
  { label: "Maximum legend entries", tab: "colours", sub: "Legend", keywords: "other limit" },
  { label: "Legend text size", tab: "colours", sub: "Legend", keywords: "font" },
  { label: "Legend entry spacing", tab: "colours", sub: "Legend", keywords: "gap" },

  { label: "Gene shape", tab: "style", sub: "Genes & backbone", keywords: "arrow triangle box rounded" },
  { label: "Gene height", tab: "style", sub: "Genes & backbone", keywords: "track thickness" },
  { label: "Arrow-tip length", tab: "style", sub: "Genes & backbone", keywords: "head" },
  { label: "Outline width", tab: "style", sub: "Genes & backbone", keywords: "stroke border" },
  { label: "Outline colour", tab: "style", sub: "Genes & backbone", keywords: "stroke border" },
  { label: "Backbone colour", tab: "style", sub: "Genes & backbone", keywords: "line" },
  { label: "Backbone width", tab: "style", sub: "Genes & backbone", keywords: "line thickness" },
  { label: "Backbone opacity", tab: "style", sub: "Genes & backbone", keywords: "line transparency" },
  { label: "Show sequence names", tab: "style", sub: "Sequence names", keywords: "labels titles" },
  { label: "Sequence name size", tab: "style", sub: "Sequence names", keywords: "font text" },
  { label: "Sequence name position", tab: "style", sub: "Sequence names", keywords: "above beside" },
  { label: "Sequence name side", tab: "style", sub: "Sequence names", keywords: "left right" },
  { label: "Pin names to canvas edge", tab: "style", sub: "Sequence names", keywords: "sticky" },
  { label: "Show gene labels", tab: "style", sub: "Gene labels", keywords: "names auto always never" },
  { label: "Gene label field", tab: "style", sub: "Gene labels", keywords: "locus tag product" },
  { label: "Gene label scope", tab: "style", sub: "Gene labels", keywords: "top sequence custom" },
  { label: "Gene label position", tab: "style", sub: "Gene labels", keywords: "above on" },
  { label: "Gene label rotation", tab: "style", sub: "Gene labels", keywords: "angle diagonal vertical" },
  { label: "Gene label size", tab: "style", sub: "Gene labels", keywords: "font text" },
  { label: "Show scale bar", tab: "style", sub: "Scale bar & background", keywords: "kb ruler" },
  { label: "Scale bar length", tab: "style", sub: "Scale bar & background", keywords: "kb" },
  { label: "Scale bar thickness", tab: "style", sub: "Scale bar & background", keywords: "width" },
  { label: "Scale text size", tab: "style", sub: "Scale bar & background", keywords: "font" },
  { label: "Background colour", tab: "style", sub: "Scale bar & background", keywords: "canvas white transparent" },
];
