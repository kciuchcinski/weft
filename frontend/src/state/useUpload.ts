import { errorMessage, runUploadJob } from "../api";
import { isWholeSequence } from "../method";
import { useStore } from "./store";
import { toast, useUi } from "./ui";

/** Accepted input extensions (GenBank, GFF/GTF, FASTA). */
export const INPUT_RE = /\.(gbk|gb|genbank|gbf|gbff|gff|gff3|gtf|fa|fna|fasta|fas|faa)$/i;

/** The same list, for a file input's `accept`. */
export const INPUT_ACCEPT = ".gbk,.gb,.genbank,.gbf,.gbff,.gff,.gff3,.gtf,.fa,.fna,.fasta,.fas,.faa";

/** GenBank inputs: the files whose records can be split into separate sequences. */
export const GENBANK_RE = /\.(gbk|gb|genbank|gbf|gbff)$/i;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Add files to the staging queue. Merged with what is already staged (read live,
 * so callers never hold a stale queue), keyed by name so repeated drops accumulate
 * and re-picking a file replaces it. Returns how many supported files were added.
 */
export function stageFiles(fileList: FileList | File[] | null): number {
  if (!fileList) return 0;
  const all = [...fileList];
  const picked = all.filter((f) => INPUT_RE.test(f.name));
  const { setJobStatus, setStaged } = useStore.getState();
  if (!picked.length) {
    setJobStatus("no supported files");
    if (all.length) toast("Those files aren’t supported. Use GenBank (.gbk/.gb), or GFF3/GTF with FASTA.", { kind: "error" });
    return 0;
  }
  const byName = new Map(useStore.getState().staged.map((f) => [f.name, f]));
  picked.forEach((f) => byName.set(f.name, f));
  setStaged([...byName.values()]);
  setJobStatus("ready");
  // An older "Undo" toast would now restore a figure and drop this queue with it.
  useUi.setState((s) => ({ toasts: s.toasts.filter((t) => !t.action) }));
  const skipped = all.length - picked.length;
  if (skipped) toast(`Skipped ${plural(skipped, "unsupported file")}.`);
  return picked.length;
}

export function clearStaged(): void {
  useStore.setState({ staged: [], separateRecords: {} });
  useStore.getState().setJobStatus("idle");
}

/** Run the alignment on the staged files with the current method and cutoffs.
 * The files stay staged afterwards so the method can be changed and re-run. */
export async function runStaged(): Promise<void> {
  const st = useStore.getState();
  const files = st.staged;
  if (!files.length || useUi.getState().jobRunning) return;
  const { engine, mode, alphabet, identityCutoff, evalueCutoff, separateRecords, setData, setJobStatus } = st;
  const hadFigure = !!st.data;
  useUi.getState().setJobRunning(true);
  try {
    const data = await runUploadJob(files, setJobStatus, {
      engine,
      mode,
      alphabet,
      identity_cutoff: identityCutoff,
      evalue_cutoff: evalueCutoff,
      separate_records: files.filter((f) => separateRecords[f.name]).map((f) => f.name),
    });
    setData(data);
    // Whole-sequence ribbons are its regions; elsewhere `regions` is present but empty.
    const ribbons = isWholeSequence(data) ? data.regions?.length ?? 0 : data.links.length;
    toast(`Aligned ${plural(data.clusters.length, "sequence")} · ${plural(ribbons, "link")}`, { kind: "success" });
  } catch (e) {
    setJobStatus("failed", errorMessage(e));
    // With no figure the welcome card shows the failure in place.
    if (hadFigure) toast(errorMessage(e), { kind: "error" });
    console.error(e);
  } finally {
    useUi.getState().setJobRunning(false);
  }
}

/**
 * Shared upload flow for the left panel and the welcome screen: choosing files
 * *stages* them (into the store, so every surface sees one queue) and an explicit
 * Run action starts the alignment job with the current engine/threshold settings.
 * Session resets (New / load / example) clear the queue.
 */
export function useUpload() {
  const staged = useStore((s) => s.staged);
  const loading = useUi((s) => s.jobRunning);
  return { staged, stageFiles, runStaged, clearStaged, loading };
}
