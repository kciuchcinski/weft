// App-level actions shared by the top bar, the command palette, keyboard
// shortcuts and the window-wide drop target, so each behaves (and reports back)
// the same way wherever it is triggered.
import { errorMessage, loadExampleSession } from "./api";
import { saveFile } from "./download";
import { EXAMPLE_FILES } from "./examples";
import { exportAlignmentTableCSV, exportPNG, exportSimilarityMatrixCSV, exportSVG } from "./export";
import { SESSION_SCHEMA_VERSION, useStore, type Session } from "./state/store";
import { toast, useUi } from "./state/ui";
import { clearStaged, INPUT_ACCEPT, runStaged, stageFiles } from "./state/useUpload";

/** Open the system file picker without a permanent <input> in the DOM. Must run
 * inside a user gesture (a click or key press). */
function pickFiles(accept: string, multiple: boolean, onPick: (files: FileList) => void, directory = false): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  if (directory) input.setAttribute("webkitdirectory", "");
  input.addEventListener("change", () => {
    if (input.files?.length) onPick(input.files);
  });
  input.click();
}

export function chooseInputFiles(directory = false): void {
  pickFiles(directory ? "" : INPUT_ACCEPT, true, (files) => {
    const n = stageFiles(files);
    if (n) afterStaging(n);
  }, directory);
}

/** After files are staged, point at the next step. */
export function afterStaging(n: number): void {
  const ui = useUi.getState();
  ui.setPanelTab("data");
  // With no figure the welcome card already lists the staged files and a Run button.
  if (useStore.getState().data) {
    toast(`${n} file${n === 1 ? "" : "s"} staged`, {
      action: { label: "Run alignment", run: () => void runStaged() },
    });
  }
}

/** Is this parsed JSON plausibly a Weft session? */
function isSession(x: unknown): x is Session {
  const s = x as Session | null;
  return !!s && typeof s === "object" && typeof s.view === "object" && s.view !== null && "data" in s;
}

export async function openSessionFile(file: File): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    toast(`${file.name} isn’t valid JSON, so it can’t be opened as a session.`, { kind: "error" });
    return;
  }
  if (!isSession(parsed)) {
    toast(`${file.name} doesn’t look like a Weft session.`, { kind: "error" });
    return;
  }
  if (parsed.schemaVersion !== SESSION_SCHEMA_VERSION) {
    toast(`${file.name} was saved by a different Weft version (schema ${parsed.schemaVersion}); it may not open correctly.`, { kind: "error" });
  }
  try {
    useStore.getState().loadSession(parsed);
    toast(`Opened ${file.name}`, { kind: "success" });
  } catch (err) {
    console.error(err);
    toast(`Couldn’t open ${file.name}: ${errorMessage(err)}`, { kind: "error" });
  }
}

export function chooseSessionFile(): void {
  pickFiles(".json,application/json", false, (files) => void openSessionFile(files[0]));
}

export async function saveSession(): Promise<void> {
  const session = useStore.getState().getSession();
  if (!session.data) {
    toast("Nothing to save yet — load data first.");
    return;
  }
  const blob = new Blob([JSON.stringify(session, null, 2) + "\n"], { type: "application/json" });
  if (await saveFile(blob, "weft-session.json")) toast("Session saved", { kind: "success" });
}

export type ExportKind = "svg" | "png" | "alignment" | "matrix";

const EXPORT_LABEL: Record<ExportKind, string> = {
  svg: "SVG figure",
  png: "PNG figure",
  alignment: "Alignment table",
  matrix: "Similarity matrix",
};

export async function exportAs(kind: ExportKind): Promise<void> {
  const st = useStore.getState();
  if (!st.data) {
    toast("Nothing to export yet — load data first.");
    return;
  }
  try {
    const run = { svg: exportSVG, png: exportPNG, alignment: exportAlignmentTableCSV, matrix: exportSimilarityMatrixCSV }[kind];
    if (await run(st)) toast(`${EXPORT_LABEL[kind]} exported`, { kind: "success" });
  } catch (err) {
    console.error(err);
    toast(`Export failed: ${errorMessage(err)}`, { kind: "error" });
  }
}

export async function loadExample(): Promise<void> {
  const { loadSession, setJobStatus } = useStore.getState();
  useUi.getState().setJobRunning(true);
  try {
    loadSession(await loadExampleSession(setJobStatus));
    setJobStatus("idle");
  } catch (e) {
    setJobStatus("failed", errorMessage(e));
    toast(errorMessage(e), { kind: "error" });
    console.error(e);
  } finally {
    useUi.getState().setJobRunning(false);
  }
}

/** Stage the example's input files in place of whatever is staged, leaving the
 * method and per-file options for the user to choose. */
export async function stageExample(): Promise<void> {
  let files: File[];
  try {
    files = await Promise.all(
      EXAMPLE_FILES.map(async (f) => {
        const r = await fetch(f.url).catch(() => null);
        if (!r?.ok) throw new Error(`Couldn’t fetch ${f.name}. Check the connection, then try again.`);
        return new File([await r.blob()], f.name, { type: "text/plain" });
      }),
    );
  } catch (e) {
    toast(errorMessage(e), { kind: "error" });
    return;
  }
  clearStaged();
  const n = stageFiles(files);
  if (n) afterStaging(n);
}

/** Clear the figure. Undoable, and the toast offers the undo right there. */
export function newFigure(): void {
  const st = useStore.getState();
  if (!st.data && !st.staged.length) return;
  const had = !!st.data;
  st.newSession();
  if (had) toast("Figure cleared", { action: { label: "Undo", run: () => useStore.getState().undo() } });
}

/** Canvas view commands. The canvas owns zoom/pan, so these go by event. */
export type ViewCommand = "fit" | "zoomIn" | "zoomOut";
export const VIEW_EVENT = "weft:view";
export function viewCommand(cmd: ViewCommand): void {
  window.dispatchEvent(new CustomEvent<ViewCommand>(VIEW_EVENT, { detail: cmd }));
}

/** Words for a job's progress, shown on the canvas, welcome card and top bar. */
export function jobStatusText(status: string, engine: string): string {
  const name = engine === "diamond" ? "DIAMOND" : engine === "blastn" ? "BLASTn" : "parasail";
  switch (status) {
    case "uploading": return "Uploading files…";
    case "submitting": return "Submitting job…";
    case "queued": return "Waiting for a free worker…";
    case "running": return `Aligning sequences with ${name}…`;
    case "loading example": return "Loading example…";
    default: return "Working…";
  }
}

/** ⌘ on Apple platforms, Ctrl elsewhere — for shortcut hints. */
export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
