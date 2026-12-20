import { useEffect, useState } from "react";
import { fetchCapabilities } from "../api";
import { useStore } from "../state/store";
import { COMPARISON_LABEL, comparisonOf, methodKeyOf, methodTitle, type Comparison } from "../method";
import { Hint, Segmented, SliderField } from "./controls";

/**
 * Engines this deployment can run. parasail (the default) is always present;
 * DIAMOND and BLASTn appear only where their binaries are on PATH. If a persisted
 * session selected an engine this server can't run, fall back to its default so
 * the next run doesn't fail (DNA can't use DIAMOND, so it falls back to parasail).
 */
export function useEngines(): string[] {
  const [engines, setEngines] = useState<string[]>(["parasail"]);
  useEffect(() => {
    let live = true;
    fetchCapabilities()
      .then((c) => {
        if (!live) return;
        setEngines(c.engines);
        const { engine, alphabet, setEngine } = useStore.getState();
        if (!c.engines.includes(engine)) setEngine(alphabet === "dna" ? "parasail" : c.defaultEngine);
      })
      .catch(() => live && setEngines(["parasail"]));
    return () => {
      live = false;
    };
  }, []);
  return engines;
}

/** What to compare, how, and the cutoffs: everything the next run uses. */
export default function MethodPicker({ compact }: { compact?: boolean }) {
  const engines = useEngines();
  const engine = useStore((s) => s.engine);
  const setEngine = useStore((s) => s.setEngine);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const alphabet = useStore((s) => s.alphabet);
  const setComparison = useStore((s) => s.setComparison);
  const identityCutoff = useStore((s) => s.identityCutoff);
  const setIdentityCutoff = useStore((s) => s.setIdentityCutoff);
  const evalueCutoff = useStore((s) => s.evalueCutoff);
  const setEvalueCutoff = useStore((s) => s.setEvalueCutoff);

  const dna = alphabet === "dna";
  const comparison = comparisonOf({ alphabet, engine });
  const methodHint =
    engine === "blastn"
      ? "Megablast on whole records, intergenic DNA included — finds close shared regions on both strands; more divergent stretches (below roughly 75–80 % identity) are mostly missed."
      : engine === "parasail"
        ? mode === "local"
          ? dna
            ? "Exact pairwise on coding DNA — finds shared stretches of at least 50 nt."
            : "Exact pairwise — finds shared sub-regions (domains)."
          : dna
            ? "Exact pairwise on coding DNA — whole-gene comparison."
            : "Exact pairwise — whole-protein comparison."
        : "Fast heuristic search — best for large datasets.";
  const hasBlastn = engines.includes("blastn");

  return (
    <div className={"method-picker" + (compact ? " compact" : "")}>
      <Segmented<Comparison>
        label="Compare"
        value={comparison}
        options={[
          { value: "cds-aa", label: COMPARISON_LABEL["cds-aa"].short, title: COMPARISON_LABEL["cds-aa"].long },
          { value: "cds-nt", label: COMPARISON_LABEL["cds-nt"].short, title: COMPARISON_LABEL["cds-nt"].long },
          {
            value: "whole",
            label: COMPARISON_LABEL.whole.short,
            disabled: !hasBlastn,
            title: hasBlastn
              ? COMPARISON_LABEL.whole.long
              : "Needs BLAST+ (blastn), which isn't installed on this server",
          },
        ]}
        onChange={setComparison}
      />
      {comparison === "whole" && (
        <p className="experimental-note">
          <strong>Experimental.</strong> Whole-sequence mode hasn't been thoroughly tested yet; check results against another tool before relying on them.
        </p>
      )}
      {comparison === "whole" && (
        <div className="field" data-setting="Alignment method">
          <span>Alignment method</span>
          <div className="method-fixed" title="BLAST+ blastn, task megablast, run between whole records">
            {methodTitle("blastn")}
          </div>
        </div>
      )}
      {comparison !== "whole" && (
        <label className="field" data-setting="Alignment method">
          <span>Alignment method</span>
          <select
            value={methodKeyOf(engine, mode)}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "diamond") setEngine(v);
              else {
                setEngine("parasail");
                setMode(v === "parasail-local" ? "local" : "global");
              }
            }}
          >
            <option value="parasail-global" title={`Compares whole ${dna ? "genes" : "proteins"} end to end`}>{methodTitle("parasail-global")}</option>
            <option value="parasail-local" title="Finds matching regions (domains) within genes">{methodTitle("parasail-local")}</option>
            {!dna && (
              <option value="diamond" disabled={!engines.includes("diamond")} title="Fast heuristic search, best for large datasets">
                {methodTitle("diamond")}{engines.includes("diamond") ? "" : " (unavailable on this server)"}
              </option>
            )}
          </select>
        </label>
      )}
      <Hint always={compact}>{methodHint}</Hint>

      <SliderField label="Identity cutoff" value={identityCutoff} min={0} max={1} step={0.05} onChange={setIdentityCutoff} />
      {compact && dna && engine === "parasail" && (
        <Hint always>Unrelated DNA aligns at about 50% identity by chance, so keep this well above 0.5.</Hint>
      )}
      {!compact && (
        <Hint>
          {engine === "blastn"
            ? "Regions below this aren't kept, and the genes they cover are grouped into similarity groups at this threshold."
            : "Links below this aren't kept, and genes are grouped into similarity groups at this threshold."}
          {dna && engine === "parasail" && " Unrelated DNA aligns at about 50% identity by chance, so keep this well above 0.5."}
        </Hint>
      )}
      {(engine === "diamond" || engine === "blastn") && (
        <label className="field-inline" data-setting="Max E-value">
          <span>Max E-value</span>
          <select value={String(evalueCutoff)} onChange={(e) => setEvalueCutoff(Number(e.target.value))}>
            {[1e-1, 1e-2, 1e-3, 1e-5, 1e-10].map((v) => <option key={v} value={String(v)}>{v.toExponential(0)}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
