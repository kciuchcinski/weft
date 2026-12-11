import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "../state/store";
import { useUi, type PanelTab } from "../state/ui";
import { GENBANK_RE, INPUT_ACCEPT, useUpload } from "../state/useUpload";
import { afterStaging, chooseInputFiles, loadExample, MOD } from "../actions";
import { availableFields, computeColours, hiddenGeneUids, OTHER_ID, PALETTE_NAMES, type ColourBy } from "../render/palette";
import { alignmentAlphabet, availableMetrics, CUSTOM_GROUP_LABEL_FIELD, effectiveLanes, geneResidueLengths, hasPartialSpans, linkFragmentLength, METRIC_TITLE, metricLowerIsBetter, type GeneShapeKind, isWholeSequence, regionLength, ribbonSources, settingsChanged } from "../render/layout";
import { saveFile } from "../download";
import type { FigureData, MetricKey } from "../types";
import { TAB_LABEL } from "../settingsIndex";
import { CheckField, ColourField, ColourSwatch, fitScrollPad, Hint, Segmented, SelectField, SliderField, Subsection } from "./controls";
import MethodPicker from "./MethodPicker";
import { TabIcon } from "./icons";

const GENE_SHAPES: { value: GeneShapeKind; label: string }[] = [
  { value: "triangle", label: "Triangle" },
  { value: "arrow", label: "Arrow" },
  { value: "rounded", label: "Rounded block" },
  { value: "box", label: "Box" },
];

// One-line explanation of each similarity metric, shown under the selector.
const METRIC_INFO: Record<MetricKey, string> = {
  identity: "Fraction of identical residues across the aligned region (0–1). Higher = closer match.",
  similarity: "Fraction of identical or chemically similar residues (0–1). Higher = closer match.",
  coverage: "Fraction of the sequence length spanned by the alignment (0–1). Higher = more complete hit.",
  bitscore: "Length- and substitution-aware alignment score. Higher = stronger match (unbounded).",
  evalue: "Expected number of hits this strong by chance. Lower (nearer 0) = more significant.",
  jaccard: "Jaccard index of shared content (0–1). Higher = more similar.",
};

// Segment captions for "Colour by". The "cluster" mode colours each row, which the
// UI calls a sequence everywhere else.
const COLOUR_BY_LABEL: Record<ColourBy, string> = { group: "Group", cluster: "Sequence", field: "Field", custom: "Custom" };

const METRIC_LABEL: Record<MetricKey, string> = {
  identity: "identity",
  similarity: "similarity",
  coverage: "coverage",
  bitscore: "bit score",
  evalue: "E-value",
  jaccard: "Jaccard",
};

// Capitalised labels for the metric dropdown.
const METRIC_OPTION_LABEL = METRIC_TITLE;

const TABS: PanelTab[] = ["data", "sequences", "links", "colours", "style"];

/**
 * Slider bounds for the link threshold in the active metric's own units.
 * Fraction metrics are fixed to 0–1; bitscore/E-value ranges are derived from
 * the loaded links so the slider spans what the data actually contains.
 */
function metricRange(metric: MetricKey, data: FigureData | null) {
  const lower = metricLowerIsBetter(metric);
  const bounded01 = metric === "identity" || metric === "similarity" || metric === "coverage" || metric === "jaccard";
  let lo = 0;
  let hi = 1;
  if (!bounded01) {
    let dmin = Infinity;
    let dmax = -Infinity;
    for (const l of data ? ribbonSources(data) : []) {
      const v = l.metrics[metric];
      if (typeof v === "number") {
        if (v < dmin) dmin = v;
        if (v > dmax) dmax = v;
      }
    }
    if (isFinite(dmin) && isFinite(dmax) && dmax > dmin) {
      lo = Math.min(0, dmin);
      hi = dmax;
    } else {
      lo = 0;
      hi = metric === "bitscore" ? 1000 : 1;
    }
  }
  const span = hi - lo || 1;
  const step = bounded01 ? 0.01 : metric === "bitscore" ? Math.max(1, Math.round(span / 100)) : span / 100;
  // "Show everything" sits at the permissive end of the range.
  const showAll = lower ? hi : lo;
  return { lo, hi, step, lower, showAll };
}

// Editor for hand-built colour groups. Users create groups here, make one active,
// then click genes on the figure (CanvasView) to add/remove them. Each group owns
// its colour directly, so there are no palette/override rows in this mode.
function CustomColourEditor() {
  const customGroups = useStore((s) => s.customGroups);
  const activeCustomGroup = useStore((s) => s.activeCustomGroup);
  const addCustomGroup = useStore((s) => s.addCustomGroup);
  const renameCustomGroup = useStore((s) => s.renameCustomGroup);
  const setCustomGroupColour = useStore((s) => s.setCustomGroupColour);
  const removeCustomGroup = useStore((s) => s.removeCustomGroup);
  const setActiveCustomGroup = useStore((s) => s.setActiveCustomGroup);
  const active = customGroups.find((g) => g.id === activeCustomGroup);

  return (
    <div className="custom-groups">
      <Hint>
        Create a group, click its dot to make it active, then click genes in the figure to add or remove them.
        Each gene belongs to at most one group. Right-click a gene to inspect it.
      </Hint>
      {customGroups.map((g) => {
        const isActive = g.id === activeCustomGroup;
        return (
          <div className={"custom-group-row" + (isActive ? " active" : "")} key={g.id}>
            <button
              className={"custom-active-toggle" + (isActive ? " on" : "")}
              title={isActive ? "Active — click genes to assign" : "Make active"}
              aria-pressed={isActive}
              onClick={() => setActiveCustomGroup(isActive ? null : g.id)}
            >
              {isActive ? "●" : "○"}
            </button>
            <ColourSwatch value={g.colour} title="Group colour" onChange={(v) => setCustomGroupColour(g.id, v)} />
            <input
              className="custom-group-name"
              value={g.label}
              aria-label="Group name"
              onChange={(e) => renameCustomGroup(g.id, e.target.value)}
            />
            <span className="legend-count">{g.genes.length}</span>
            <button className="custom-group-del" title="Delete group" aria-label={`Delete ${g.label}`} onClick={() => removeCustomGroup(g.id)}>
              ×
            </button>
          </div>
        );
      })}
      <button className="btn btn-block" onClick={addCustomGroup}>+ New group</button>
      {active && <p className="panel-notice" role="status">Painting “{active.label}” — click genes on the figure.</p>}
      {!customGroups.length && <p className="muted">No groups yet. Add one to start colouring genes by hand.</p>}
    </div>
  );
}

// A plasmid-map ring with a dot marking the origin: the per-sequence "circular"
// toggle. Deliberately not an arrow, so it can't be mistaken for the reset-origin
// icon beside it.
function CircularIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="2.5" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

// Counter-clockwise arrow: restore a circular sequence's original origin.
function ResetIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.8 6.5A5.2 5.2 0 1 1 3 10.4" />
      <path d="M2.5 2.8v3.9h3.9" />
    </svg>
  );
}

/** Shown in a tab that needs a figure before it has anything to offer. */
function NeedsData({ children }: { children: ReactNode }) {
  const loading = useUi((s) => s.jobRunning);
  return (
    <div className="tab-empty">
      <p>{children}</p>
      <div className="btn-row">
        <button className="btn btn-primary" onClick={() => void loadExample()} disabled={loading}>Load example</button>
        <button className="btn" onClick={() => chooseInputFiles()} disabled={loading}>Add files…</button>
      </div>
    </div>
  );
}

// ---- Data tab -------------------------------------------------------------

function DataTab() {
  const [drag, setDrag] = useState(false);
  const { staged, stageFiles, clearStaged, loading } = useUpload();
  const separateRecords = useStore((s) => s.separateRecords);
  const setSeparateRecords = useStore((s) => s.setSeparateRecords);
  const data = useStore((s) => s.data);

  return (
    <>
      <Subsection title="Input files" defaultOpen>
        <label
          className={"dropzone" + (drag ? " drag" : "")}
          data-setting="Input files"
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            // Handled here, so the window-wide drop target leaves it alone.
            e.preventDefault();
            setDrag(false);
            const n = stageFiles(e.dataTransfer.files);
            if (n) afterStaging(n);
          }}
        >
          <svg className="dropzone-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5" />
            <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          </svg>
          <span className="dropzone-title">Drop files or click to browse</span>
          <span className="dropzone-sub">GenBank, or GFF3/GTF + FASTA</span>
          <input type="file" accept={INPUT_ACCEPT} multiple hidden onChange={(e) => { const n = stageFiles(e.target.files); if (n) afterStaging(n); e.target.value = ""; }} />
        </label>
        <div className="upload-actions">
          <button className="btn btn-sm" onClick={() => chooseInputFiles(true)} disabled={loading}>Add folder…</button>
          <button className="btn btn-sm" onClick={() => void loadExample()} disabled={loading}>Load example</button>
        </div>

        {staged.length > 0 && (
          <div className="staged">
            <div className="staged-head">
              <span>{staged.length} file{staged.length === 1 ? "" : "s"} ready</span>
              <button className="link-btn" onClick={clearStaged} disabled={loading}>Clear</button>
            </div>
            <ul className="staged-list">
              {staged.map((f) => (
                <li key={f.name} className="staged-file">
                  <span className="staged-name" title={f.name}>{f.name}</span>
                  {GENBANK_RE.test(f.name) && (
                    <label
                      className="split-toggle"
                      title="Make each record (e.g. each contig of a draft assembly) its own sequence, so it can be moved and flipped on its own. Off: the file is one sequence."
                    >
                      <input
                        type="checkbox"
                        checked={!!separateRecords[f.name]}
                        disabled={loading}
                        onChange={(e) => setSeparateRecords(f.name, e.target.checked)}
                      />
                      Split records
                    </label>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {data && !staged.length && (
          <Hint>To try another method on the figure's data, add the same input files again and re-run.</Hint>
        )}
      </Subsection>

      <Subsection title="Alignment" defaultOpen>
        <MethodPicker />
      </Subsection>
    </>
  );
}

/** Pinned under the Data tab: the one button that starts work, and what it will do. */
function RunBar() {
  const data = useStore((s) => s.data);
  const jobError = useStore((s) => s.jobError);
  const engine = useStore((s) => s.engine);
  const mode = useStore((s) => s.mode);
  const alphabet = useStore((s) => s.alphabet);
  const identityCutoff = useStore((s) => s.identityCutoff);
  const evalueCutoff = useStore((s) => s.evalueCutoff);
  const { staged, runStaged, loading } = useUpload();

  // Method and cutoffs apply to the next run only. When they no longer match the
  // figure on screen, say so: switching them alone changes nothing.
  const changed = settingsChanged(data, { engine, mode, alphabet, identityCutoff, evalueCutoff });
  const fileCount = `${staged.length} file${staged.length === 1 ? "" : "s"}`;
  const runLabel = loading
    ? "Running…"
    : staged.length === 0
      ? "Add files to run"
      : changed
        ? `Re-run on ${fileCount}`
        : `Run alignment on ${fileCount}`;

  return (
    <div className="run-bar">
      {/* With no figure the welcome card shows the failure; once one is up it's here. */}
      {data && jobError && !loading && <p className="panel-alert" role="alert">{jobError}</p>}
      {changed && !loading && (
        <p className="panel-notice" role="status">
          {staged.length ? "Settings differ from the figure — re-run to apply." : "Settings differ from the figure. Add the input files again and re-run to apply."}
        </p>
      )}
      <button className="btn btn-primary btn-block run-btn" onClick={() => void runStaged()} disabled={loading || staged.length === 0} title={`Run (${MOD}Enter)`}>
        {loading && <span className="btn-spinner" aria-hidden="true" />}
        {runLabel}
      </button>
    </div>
  );
}

// ---- Sequences tab --------------------------------------------------------

function SequencesTab({ data }: { data: FigureData }) {
  const style = useStore((s) => s.style);
  const setStyle = useStore((s) => s.setStyle);
  const clusterOffsets = useStore((s) => s.clusterOffsets);
  const clearClusterOffsets = useStore((s) => s.clearClusterOffsets);
  const hasOffsets = Object.values(clusterOffsets).some((v) => v !== 0);
  const circularClusters = useStore((s) => s.circularClusters);
  const clusterRotation = useStore((s) => s.clusterRotation);
  const toggleClusterCircular = useStore((s) => s.toggleClusterCircular);
  const setAllClustersCircular = useStore((s) => s.setAllClustersCircular);
  const rotateCluster = useStore((s) => s.rotateCluster);
  const resetAllClusterRotations = useStore((s) => s.resetAllClusterRotations);
  const clusterSpaceAbove = useStore((s) => s.clusterSpaceAbove);
  const setRowSpaceAbove = useStore((s) => s.setRowSpaceAbove);
  const resetAllClusterSpaceAbove = useStore((s) => s.resetAllClusterSpaceAbove);
  const hiddenClusters = useStore((s) => s.hiddenClusters);
  const lanes = useStore((s) => s.lanes);
  const toggleClusterHidden = useStore((s) => s.toggleClusterHidden);
  const showAllClusters = useStore((s) => s.showAllClusters);
  const toggleClusterReversed = useStore((s) => s.toggleClusterReversed);
  const [sequenceFilter, setSequenceFilter] = useState("");

  // List sequences in figure order (rows top to bottom, left to right within a row).
  // Hidden ones keep their stored place in `lanes`, so they stay where they'll reappear.
  const byUid = new Map(data.clusters.map((c) => [c.uid, c]));
  const orderedClusters = effectiveLanes(data, lanes).flat().map((u) => byUid.get(u)!);
  // Rows as drawn (hidden clusters left out), for the per-row spacing sliders.
  const visibleRows = effectiveLanes(data, lanes, hiddenClusters);
  const filteredClusters = orderedClusters.filter((c) => c.name.toLowerCase().includes(sequenceFilter.trim().toLowerCase()));
  const circularCount = data.clusters.filter((c) => circularClusters[c.uid]).length;
  const hiddenCount = data.clusters.filter((c) => hiddenClusters[c.uid]).length;
  const shownCount = data.clusters.length - hiddenCount;
  const hasRotations = Object.values(clusterRotation).some((v) => v !== 0);
  // Only rows below the first carry extra space (layout ignores the top row's).
  const hasSpaceAbove = visibleRows.slice(1).some((row) => row.some((u) => (clusterSpaceAbove[u] ?? 0) > 0));

  return (
    <>
      <Subsection title="Sequence list" defaultOpen>
        <Hint>
          Untick a sequence to hide it from the figure and exports; its alignment is kept. ⇄ reverses a sequence.
          The ring marks it circular, so ‹ › can shift its origin one CDS at a time (this doesn't draw a circular plot).
        </Hint>
        <div className="seq-summary">
          <span>
            {shownCount} of {data.clusters.length} shown{circularCount > 0 && ` · ${circularCount} circular`}
          </span>
          <span className="seq-summary-actions">
            <button className="link-btn" onClick={showAllClusters} disabled={hiddenCount === 0}>Show all</button>
            <button className="link-btn" onClick={resetAllClusterRotations} disabled={!hasRotations}>Reset origins</button>
          </span>
        </div>
        {data.clusters.length > 6 && (
          <input
            type="search"
            className="panel-search"
            value={sequenceFilter}
            placeholder={`Filter ${data.clusters.length} sequences…`}
            aria-label="Filter sequences"
            onChange={(e) => setSequenceFilter(e.target.value)}
          />
        )}
        <div className="circular-list" data-setting="Sequence list">
          {filteredClusters.map((c) => {
            const shown = !hiddenClusters[c.uid];
            const last = shown && shownCount === 1;
            const on = !!circularClusters[c.uid];
            const rotation = clusterRotation[c.uid] ?? 0;
            return (
              <div className={"circular-row seq-row" + (shown ? "" : " is-hidden")} key={c.uid}>
                <label className="circular-toggle" title={last ? "At least one sequence must stay visible" : `${shown ? "Hide" : "Show"} ${c.name}`}>
                  <input type="checkbox" checked={shown} disabled={last} onChange={() => toggleClusterHidden(c.uid)} />
                  <span className="circular-name">{c.name}</span>
                </label>
                {on && (
                  <span className="rotate-steppers" aria-label={`Origin rotation for ${c.name}`}>
                    <button className="rotate-btn" title="Shift origin back by one CDS" aria-label="Shift origin back by one CDS" onClick={() => rotateCluster(c.uid, -1)}>‹</button>
                    <span className="rotate-count" title="Origin shift, in CDS">{rotation > 0 ? `+${rotation}` : rotation}</span>
                    <button className="rotate-btn" title="Shift origin forward by one CDS" aria-label="Shift origin forward by one CDS" onClick={() => rotateCluster(c.uid, 1)}>›</button>
                    {/* Reserve the reset slot even at 0 so the steppers don't shift sideways. */}
                    <button
                      className="rotate-reset"
                      title="Restore this sequence's original origin"
                      aria-label="Restore original origin"
                      disabled={rotation === 0}
                      onClick={() => rotateCluster(c.uid, -rotation)}
                    >
                      <ResetIcon />
                    </button>
                  </span>
                )}
                <button
                  className={"seq-circ seq-rev" + (c.reversed ? " active" : "")}
                  aria-pressed={!!c.reversed}
                  aria-label={`Reverse ${c.name}`}
                  title={c.reversed ? "Reversed — click to restore the original direction" : "Reverse this sequence's direction"}
                  onClick={() => toggleClusterReversed(c.uid)}
                >
                  ⇄
                </button>
                <button
                  className={"seq-circ" + (on ? " active" : "")}
                  aria-pressed={on}
                  aria-label={`Circular sequence: ${c.name}`}
                  title={on ? "Circular — click to treat as linear" : "Linear — click to treat as circular (lets you shift the origin)"}
                  onClick={() => toggleClusterCircular(c.uid)}
                >
                  <CircularIcon />
                </button>
              </div>
            );
          })}
          {!filteredClusters.length && <p className="muted">No sequence names match this filter.</p>}
        </div>
        <div className="btn-row">
          <button className="btn btn-sm" onClick={() => setAllClustersCircular(true)} disabled={circularCount === data.clusters.length}>Mark all circular</button>
          <button className="btn btn-sm" onClick={() => setAllClustersCircular(false)} disabled={circularCount === 0}>Mark all linear</button>
        </div>
      </Subsection>

      <Subsection
        title="Layout"
        defaultOpen
        actions={<button className="link-btn" onClick={clearClusterOffsets} disabled={!hasOffsets} title="Undo every manual slide along a row">Reset positions</button>}
      >
        <Hint>Drag a sequence's ⠿ handle on the figure sideways to slide it, or up and down to move it into another row.</Hint>
        <SliderField label="Scale (px/kb)" value={style.pxPerKb} min={5} max={500} step={5} onChange={(v) => setStyle({ pxPerKb: v })} />
        <SliderField label="Row spacing" value={style.clusterSpacing} min={10} max={200} onChange={(v) => setStyle({ clusterSpacing: v })} />
        <CheckField label="Prevent sequence overlap" checked={style.preventOverlap} onChange={(v) => setStyle({ preventOverlap: v })} />
        <CheckField label="Manually adjust spacing" checked={style.manualRowSpacing} onChange={(v) => setStyle({ manualRowSpacing: v })} />
        {style.manualRowSpacing && visibleRows.length > 1 && (
          <div className="row-spacing">
            <Hint>Extra space above each row, on top of the row spacing — e.g. room for text you'll add after export.</Hint>
            {visibleRows.slice(1).map((row) => (
              <SliderField
                key={row.join("|")}
                label={row.map((u) => byUid.get(u)?.name ?? u).join(", ")}
                value={Math.max(0, ...row.map((u) => clusterSpaceAbove[u] ?? 0))}
                min={0}
                max={400}
                step={5}
                onChange={(v) => setRowSpaceAbove(row, v)}
              />
            ))}
            <button className="btn btn-block btn-sm" onClick={resetAllClusterSpaceAbove} disabled={!hasSpaceAbove}>Reset row spacing</button>
          </div>
        )}
      </Subsection>
    </>
  );
}

// ---- Links tab ------------------------------------------------------------

function LinksTab({ data }: { data: FigureData }) {
  const activeMetric = useStore((s) => s.activeMetric);
  const setActiveMetric = useStore((s) => s.setActiveMetric);
  const style = useStore((s) => s.style);
  const setStyle = useStore((s) => s.setStyle);

  // Link-threshold slider bounds follow the active metric's units; the stored
  // value is clamped into range so switching metrics never leaves it stranded.
  const mr = metricRange(activeMetric, data);
  const threshold = Math.min(mr.hi, Math.max(mr.lo, style.linkThreshold));

  // Switching metric resets the threshold to "show all" for the new metric,
  // since a cutoff in one metric's units is meaningless in another's.
  const onMetricChange = (m: MetricKey) => {
    setActiveMetric(m);
    setStyle({ linkThreshold: metricRange(m, data).showAll });
  };

  // Only offer the metrics the loaded alignment actually populated.
  const metricAvail = availableMetrics(data);
  const metricChoices: MetricKey[] = metricAvail.length ? metricAvail : ["identity", "similarity", "coverage", "bitscore", "evalue"];

  // Min-fragment-length filter applies only to partial (parasail-local) links, in
  // the loaded alignment's unit (aa, or nt for DNA), and to whole-sequence regions (bp).
  const wholeShown = isWholeSequence(data);
  const spanned = wholeShown || hasPartialSpans(data);
  const fragUnit = wholeShown ? "bp" : alignmentAlphabet(data) === "dna" ? "nt" : "aa";
  const fragMax = (() => {
    if (!spanned) return 0;
    if (wholeShown) return Math.max(10, ...(data.regions ?? []).map(regionLength));
    const lens = geneResidueLengths(data);
    let max = 0;
    for (const l of data.links) {
      const f = linkFragmentLength(l, lens);
      if (f != null && f > max) max = f;
    }
    return Math.max(10, Math.ceil(max));
  })();
  const minFragment = Math.min(fragMax, style.minFragmentAa);
  const filtered = threshold !== mr.showAll || minFragment > 0;

  return (
    <>
      <Subsection
        title="Filtering"
        defaultOpen
        actions={
          <button className="link-btn" disabled={!filtered} onClick={() => setStyle({ linkThreshold: mr.showAll, minFragmentAa: 0 })} title="Show every link again">
            Show all
          </button>
        }
      >
        <Hint>These filter the links on screen straight away. Similarity groups (and their colours) come from the identity cutoff the alignment ran with.</Hint>
        <label className="field" data-setting="Metric">
          <span>Metric</span>
          <select value={activeMetric} onChange={(e) => onMetricChange(e.target.value as MetricKey)}>
            {metricChoices.map((m) => <option key={m} value={m}>{METRIC_OPTION_LABEL[m]}</option>)}
          </select>
        </label>
        <Hint>{METRIC_INFO[activeMetric]}</Hint>
        <SliderField
          label={mr.lower ? "Hide links above" : "Hide links below"}
          setting="Link threshold"
          value={threshold}
          min={mr.lo}
          max={mr.hi}
          step={mr.step}
          onChange={(v) => setStyle({ linkThreshold: v })}
        />
        {spanned && (
          <>
            <SliderField label={`Minimum matching region (${fragUnit})`} setting="Minimum matching region" value={minFragment} min={0} max={fragMax} step={1} onChange={(v) => setStyle({ minFragmentAa: v })} />
            <Hint>{wholeShown ? "Hides shared regions shorter than this length." : "Hides local-alignment links whose matching region is shorter than this length."}</Hint>
          </>
        )}
      </Subsection>
      <Subsection title="Appearance" defaultOpen>
        <CheckField label="Show links" checked={style.showLinks} onChange={(v) => setStyle({ showLinks: v })} />
        <CheckField label="Use gene colours" checked={style.colourLinks} disabled={!style.showLinks || wholeShown} onChange={(v) => setStyle({ colourLinks: v })} />
        <CheckField label="Draw straight links" checked={style.straightLinks} disabled={!style.showLinks} onChange={(v) => setStyle({ straightLinks: v })} />
        <CheckField label={`Show ${METRIC_LABEL[activeMetric]} values`} setting="Show link values" checked={style.showLinkLabels} disabled={!style.showLinks} onChange={(v) => setStyle({ showLinkLabels: v })} />
        <CheckField label={`Show ${METRIC_LABEL[activeMetric]} key`} setting="Show link key" checked={style.showLinkLegend} disabled={!style.showLinks || (style.colourLinks && !wholeShown)} onChange={(v) => setStyle({ showLinkLegend: v })} />
        <CheckField label="Use aligned region only" checked={style.anchorLinksToAligned} disabled={!style.showLinks || wholeShown} onChange={(v) => setStyle({ anchorLinksToAligned: v })} />
        <SliderField label="Opacity" setting="Link opacity" value={style.linkOpacity} min={0} max={1} step={0.05} disabled={!style.showLinks} onChange={(v) => setStyle({ linkOpacity: v })} />
        <Hint>
          {wholeShown
            ? `Whole-sequence ribbons always join the matched stretches of sequence. Grey ones read the same way in both rows; blue ones cross over, marking an inversion as the rows are drawn. The ${METRIC_LABEL[activeMetric]} key sits beside the scale bar.`
            : `“Use aligned region only” narrows local-alignment ribbons to the part of each gene that actually matched. The ${METRIC_LABEL[activeMetric]} key sits beside the scale bar and needs “Use gene colours” off.`}
        </Hint>
      </Subsection>
    </>
  );
}

// ---- Colours tab ----------------------------------------------------------

function ColoursTab({ data }: { data: FigureData }) {
  const colourBy = useStore((s) => s.colourBy);
  const setColourBy = useStore((s) => s.setColourBy);
  const paletteName = useStore((s) => s.paletteName);
  const setPaletteName = useStore((s) => s.setPaletteName);
  const overrides = useStore((s) => s.overrides);
  const setOverride = useStore((s) => s.setOverride);
  const setOverrides = useStore((s) => s.setOverrides);
  const clearOverrides = useStore((s) => s.clearOverrides);
  const renameGroup = useStore((s) => s.renameGroup);
  const colourField = useStore((s) => s.colourField);
  const setColourField = useStore((s) => s.setColourField);
  const customGroups = useStore((s) => s.customGroups);
  const style = useStore((s) => s.style);
  const setStyle = useStore((s) => s.setStyle);
  const hiddenClusters = useStore((s) => s.hiddenClusters);

  const items = computeColours(data, colourBy, paletteName, overrides, colourField, customGroups, style.maxLegendEntries, hiddenGeneUids(data, hiddenClusters)).items;
  const fields = availableFields(data);

  // When switching to "field" mode, pick a sensible default qualifier if none is
  // chosen yet (product/function are the usual annotation fields), so the figure
  // recolours immediately instead of showing everything as ungrouped.
  const onColourByChange = (c: ColourBy) => {
    if (c === "field" && !fields.includes(colourField)) {
      const preferred = ["product", "function", "gene", "note"].find((f) => fields.includes(f));
      setColourField(preferred ?? fields[0] ?? "");
    }
    setColourBy(c);
  };

  const exportColourCSV = () => {
    const csv = ["label,colour", ...items.map((i) => `${i.label},${i.colour}`)].join("\n");
    void saveFile(new Blob([csv], { type: "text/csv" }), "weft-colours.csv");
  };

  const importColourCSV = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const byLabel = new Map(items.map((i) => [i.label, i.id]));
    const next = { ...overrides };
    text.split(/\r?\n/).forEach((line) => {
      const [label, colour] = line.split(",");
      const id = label && byLabel.get(label.trim());
      if (id && colour) next[id] = colour.trim();
    });
    setOverrides(next);
    e.target.value = "";
  };

  const edited = Object.keys(overrides).length > 0;

  return (
    <>
      <Subsection
        title="Colour mapping"
        defaultOpen
        actions={colourBy !== "custom" && <button className="link-btn" onClick={clearOverrides} disabled={!edited} title="Drop every hand-picked colour">Reset colours</button>}
      >
        <Segmented<ColourBy>
          label="Colour by"
          value={colourBy}
          options={(["group", "cluster", "field", "custom"] as ColourBy[]).map((c) => ({ value: c, label: COLOUR_BY_LABEL[c] }))}
          onChange={onColourByChange}
        />

        {colourBy === "field" && (
          <label className="field" data-setting="GenBank field">
            <span>GenBank field</span>
            <select value={colourField} onChange={(e) => setColourField(e.target.value)}>
              {!fields.length && <option value="">No fields in data</option>}
              {fields.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </label>
        )}

        {colourBy === "custom" ? (
          <CustomColourEditor />
        ) : (
          <>
            <label className="field" data-setting="Palette">
              <span>Palette</span>
              <select value={paletteName} onChange={(e) => setPaletteName(e.target.value)}>
                {PALETTE_NAMES.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <Hint>Click a swatch to pick a colour by hand{colourBy === "group" ? "; click a group's name to rename it" : ""}.</Hint>
            <div className="legend">
              {items.map((item) => (
                <div className="legend-row" key={item.id}>
                  <ColourSwatch value={item.colour} title="Override colour" onChange={(v) => setOverride(item.id, v)} />
                  {/* Similarity-group names are editable; cluster names are
                      renamed on the figure and field values come from the data. */}
                  {colourBy === "group" && item.id !== OTHER_ID ? (
                    <input
                      className="custom-group-name"
                      value={item.label}
                      title="Rename group"
                      aria-label="Group name"
                      onChange={(e) => renameGroup(item.id, e.target.value)}
                    />
                  ) : (
                    <span className="legend-label">{item.label}</span>
                  )}
                  <span className="legend-count">{item.count}</span>
                </div>
              ))}
              {!items.length && (
                <p className="muted">{colourBy === "field" ? "No genes have a value for this field." : "Nothing to colour yet."}</p>
              )}
            </div>
            <div className="btn-row">
              <button className="btn btn-sm" onClick={exportColourCSV} title="Save the label-to-colour mapping as a label,colour CSV">Save colours…</button>
              <label className="btn btn-sm" title="Apply colours from a label,colour CSV to matching labels">Load colours…<input type="file" accept=".csv" hidden onChange={importColourCSV} /></label>
            </div>
          </>
        )}
      </Subsection>
      <Subsection title="Legend">
        <CheckField label="Show colour legend" checked={style.showLegend} onChange={(v) => setStyle({ showLegend: v })} />
        <SliderField label="Maximum entries (0 = all)" setting="Maximum legend entries" value={style.maxLegendEntries} min={0} max={40} disabled={!style.showLegend} onChange={(v) => setStyle({ maxLegendEntries: v })} />
        <SliderField label="Text size" setting="Legend text size" value={style.legendFontSize} min={6} max={32} disabled={!style.showLegend} onChange={(v) => setStyle({ legendFontSize: v })} />
        <SliderField label="Entry spacing" setting="Legend entry spacing" value={style.legendSpacing} min={4} max={60} disabled={!style.showLegend} onChange={(v) => setStyle({ legendSpacing: v })} />
        <Hint>The legend follows the colour mapping. With a maximum set, the rest are combined into “Other”.</Hint>
      </Subsection>
    </>
  );
}

// ---- Style tab ------------------------------------------------------------

function StyleTab({ data }: { data: FigureData | null }) {
  const style = useStore((s) => s.style);
  const setStyle = useStore((s) => s.setStyle);
  const resetStyle = useStore((s) => s.resetStyle);
  const fields = data ? availableFields(data) : [];
  const noGeneLabels = style.showGeneLabels === "never";

  return (
    <>
      <Subsection title="Genes & backbone" defaultOpen>
        <SelectField label="Shape" setting="Gene shape" value={style.geneShape} options={GENE_SHAPES} onChange={(v) => setStyle({ geneShape: v })} />
        <SliderField label="Gene height" value={style.trackHeight} min={4} max={48} onChange={(v) => setStyle({ trackHeight: v })} />
        <SliderField label="Arrow-tip length" value={style.tipLength} min={0} max={48} onChange={(v) => setStyle({ tipLength: v })} />
        <SliderField label="Outline width" value={style.geneStrokeWidth} min={0} max={4} step={0.1} onChange={(v) => setStyle({ geneStrokeWidth: v })} />
        <ColourField label="Outline colour" value={style.geneStroke} onChange={(v) => setStyle({ geneStroke: v })} />
        <div className="flat-divider" />
        <ColourField label="Backbone colour" value={style.backboneColour} onChange={(v) => setStyle({ backboneColour: v })} />
        <SliderField label="Backbone width" value={style.backboneWidth} min={0} max={8} step={0.5} onChange={(v) => setStyle({ backboneWidth: v })} />
        <SliderField label="Backbone opacity" value={style.backboneOpacity} min={0} max={1} step={0.05} onChange={(v) => setStyle({ backboneOpacity: v })} />
        <Hint>The backbone marks the sequence extent behind its genes.</Hint>
      </Subsection>
      <Subsection title="Sequence names">
        <CheckField label="Show sequence names" checked={style.showClusterNames} onChange={(v) => setStyle({ showClusterNames: v })} />
        <SliderField label="Text size" setting="Sequence name size" value={style.clusterFontSize} min={6} max={28} disabled={!style.showClusterNames} onChange={(v) => setStyle({ clusterFontSize: v })} />
        <SelectField label="Position" setting="Sequence name position" value={style.clusterLabelPlacement} disabled={!style.showClusterNames} options={[{ value: "above", label: "Above sequence" }, { value: "beside", label: "Beside sequence" }]} onChange={(v) => setStyle({ clusterLabelPlacement: v })} />
        <SelectField label="Side" setting="Sequence name side" value={style.clusterLabelSide} disabled={!style.showClusterNames} options={[{ value: "left", label: "Left" }, { value: "right", label: "Right" }]} onChange={(v) => setStyle({ clusterLabelSide: v })} />
        <CheckField
          label="Pin names to canvas edge"
          checked={style.clusterLabelPinned || style.clusterLabelPlacement === "beside"}
          disabled={!style.showClusterNames || style.clusterLabelPlacement === "beside"}
          onChange={(v) => setStyle({ clusterLabelPinned: v })}
        />
        <Hint>Pinned names stay at the chosen canvas edge while you pan; names beside a sequence are always pinned. Double-click a name on the figure to rename it.</Hint>
      </Subsection>
      <Subsection title="Gene labels">
        <SelectField label="Show labels" setting="Show gene labels" value={style.showGeneLabels} options={[{ value: "auto", label: "Auto (when zoomed in)" }, { value: "always", label: "Always" }, { value: "never", label: "Never" }]} onChange={(v) => setStyle({ showGeneLabels: v })} />
        <SelectField label="Label field" setting="Gene label field" value={style.geneLabelField} disabled={noGeneLabels} options={[{ value: "", label: "Auto (gene → locus tag → protein ID)" }, { value: CUSTOM_GROUP_LABEL_FIELD, label: "Custom group name" }, ...fields.map((f) => ({ value: f, label: f }))]} onChange={(v) => setStyle({ geneLabelField: v })} />
        <SelectField label="Scope" setting="Gene label scope" value={style.geneLabelScope} disabled={noGeneLabels} options={[{ value: "all", label: "All genes" }, { value: "top", label: "Top sequence only" }, { value: "custom", label: "Custom groups only" }]} onChange={(v) => setStyle({ geneLabelScope: v })} />
        <SelectField label="Position" setting="Gene label position" value={style.geneLabelPosition} disabled={noGeneLabels} options={[{ value: "above", label: "Above the gene" }, { value: "on", label: "On the gene" }]} onChange={(v) => setStyle({ geneLabelPosition: v })} />
        <SelectField label="Rotation" setting="Gene label rotation" value={String(style.geneLabelRotation)} disabled={noGeneLabels} options={[{ value: "0", label: "Horizontal" }, { value: "45", label: "Diagonal (45°)" }, { value: "90", label: "Vertical (90°)" }]} onChange={(v) => setStyle({ geneLabelRotation: Number(v) })} />
        <SliderField label="Text size" setting="Gene label size" value={style.geneLabelFontSize} min={6} max={20} disabled={noGeneLabels} onChange={(v) => setStyle({ geneLabelFontSize: v })} />
        <Hint>Auto labels appear as you zoom in, once a gene's full name fits, and skip labels that would overlap. Always shows every label; adjust the text size to fit.</Hint>
      </Subsection>
      <Subsection title="Scale bar & background">
        <CheckField label="Show scale bar" checked={style.showScaleBar} onChange={(v) => setStyle({ showScaleBar: v })} />
        <SliderField label="Length (kb, 0 = automatic)" setting="Scale bar length" value={style.scaleBarKb} min={0} max={50} step={0.5} disabled={!style.showScaleBar} onChange={(v) => setStyle({ scaleBarKb: v })} />
        <SliderField label="Bar thickness" setting="Scale bar thickness" value={style.scaleBarThickness} min={0.5} max={8} step={0.5} disabled={!style.showScaleBar} onChange={(v) => setStyle({ scaleBarThickness: v })} />
        <SliderField label="Scale text size" value={style.scaleFontSize} min={6} max={32} disabled={!style.showScaleBar} onChange={(v) => setStyle({ scaleFontSize: v })} />
        <ColourField label="Background" setting="Background colour" value={style.background} onChange={(v) => setStyle({ background: v })} />
      </Subsection>
      <button className="btn btn-block" onClick={resetStyle} title="Restore every style setting, including link, legend and layout styling, to its default">Reset all style settings</button>
    </>
  );
}

// ---- Panel shell ----------------------------------------------------------

export default function LeftPanel() {
  const data = useStore((s) => s.data);
  const staged = useStore((s) => s.staged.length);
  const jobError = useStore((s) => s.jobError);
  const engine = useStore((s) => s.engine);
  const mode = useStore((s) => s.mode);
  const alphabet = useStore((s) => s.alphabet);
  const identityCutoff = useStore((s) => s.identityCutoff);
  const evalueCutoff = useStore((s) => s.evalueCutoff);
  const tab = useUi((s) => s.panelTab);
  const setTab = useUi((s) => s.setPanelTab);
  const reveal = useUi((s) => s.reveal);
  const showTips = useUi((s) => s.showTips);
  const setShowTips = useUi((s) => s.setShowTips);
  const scrollRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // The Data tab wants attention when files wait to run, settings no longer match
  // the figure, or the last job failed.
  const changed = settingsChanged(data, { engine, mode, alphabet, identityCutoff, evalueCutoff });
  const dataBadge = (staged > 0 && !data) || changed || (!!data && !!jobError);

  // A fresh tab starts at the top.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.style.paddingBottom = "";
    el.scrollTop = 0;
  }, [tab]);

  // Command palette → scroll the requested control into view and flash it.
  useEffect(() => {
    if (!reveal) return;
    const id = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(reveal.label)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.remove("reveal-flash");
      void el.offsetWidth; // restart the animation
      el.classList.add("reveal-flash");
      el.querySelector<HTMLElement>("select, input, button")?.focus({ preventScroll: true });
      window.setTimeout(() => el.classList.remove("reveal-flash"), 1800);
    }, 60);
    return () => window.clearTimeout(id);
  }, [reveal]);

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(i - 1 + TABS.length) % TABS.length] : null;
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <>
      <nav className="panel-tabs" role="tablist" aria-label="Controls" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t}
            ref={(el) => { tabRefs.current[t] = el; }}
            role="tab"
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls="panel-body"
            tabIndex={tab === t ? 0 : -1}
            className={"panel-tab" + (tab === t ? " active" : "")}
            onClick={() => setTab(t)}
          >
            <TabIcon tab={t} />
            <span>{TAB_LABEL[t]}</span>
            {t === "data" && dataBadge && <span className="tab-dot" aria-label="needs attention" />}
          </button>
        ))}
      </nav>
      <aside
        ref={scrollRef}
        id="panel-body"
        className="left-panel"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        onScroll={(e) => fitScrollPad(e.currentTarget, e.currentTarget.scrollTop)}
      >
        <div className="tab-body" key={tab}>
          {tab === "data" && <DataTab />}
          {tab === "sequences" && (data ? <SequencesTab data={data} /> : <NeedsData>Load data to choose, arrange, reverse and rotate sequences.</NeedsData>)}
          {tab === "links" && (data ? <LinksTab data={data} /> : <NeedsData>Similarity links appear once an alignment has run. Filter and style them here.</NeedsData>)}
          {tab === "colours" && (data ? <ColoursTab data={data} /> : <NeedsData>Genes are coloured by similarity group once data loads. Pick palettes and paint genes by hand here.</NeedsData>)}
          {tab === "style" && <StyleTab data={data} />}
        </div>
        <label className="tips-toggle">
          <input type="checkbox" role="switch" className="switch switch-sm" checked={showTips} onChange={(e) => setShowTips(e.target.checked)} />
          Show explanations
        </label>
      </aside>
      {tab === "data" && <RunBar />}
    </>
  );
}
