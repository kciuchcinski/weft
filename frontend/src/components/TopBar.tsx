import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { useUi } from "../state/ui";
import { chooseSessionFile, exportAs, jobStatusText, MOD, newFigure, saveSession, type ExportKind } from "../actions";
import { CaretIcon, SidebarIcon } from "./icons";
import MethodTag from "./MethodTag";

// A compact synteny glyph: two aligned rows of gene arrows joined by a link
// ribbon, echoing what the app produces. Rendered as the brand mark.
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="synMark" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#5a7cf0" />
          <stop offset="1" stopColor="#2b50c4" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="7" fill="url(#synMark)" />
      {/* connecting ribbon between the two similar genes */}
      <path d="M8 9.4 L14.6 9.4 L13.4 14.6 L6.8 14.6 Z" fill="#fff" fillOpacity="0.22" />
      {/* top row */}
      <path d="M5 8 h4.6 l1.6 1.5 -1.6 1.5 H5 Z" fill="#fff" fillOpacity="0.95" />
      <path d="M12.4 8 h6.6 v3 h-6.6 l1.4 -1.5 Z" fill="#fff" fillOpacity="0.6" />
      {/* bottom row (shifted — synteny with rearrangement) */}
      <path d="M5 13 h3.6 v3 H5 l1.4 -1.5 Z" fill="#fff" fillOpacity="0.6" />
      <path d="M9.8 13 h6.6 l1.6 1.5 -1.6 1.5 H9.8 Z" fill="#fff" fillOpacity="0.95" />
    </svg>
  );
}

// Curved-arrow undo/redo icons (stroke-only, inherit the button's text colour).
function UndoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </svg>
  );
}

const EXPORTS: { group: string; items: { kind: ExportKind; label: string; detail: string }[] }[] = [
  {
    group: "Figure",
    items: [
      { kind: "svg", label: "SVG", detail: "Vector — edit in Illustrator or Inkscape" },
      { kind: "png", label: "PNG", detail: "Image at 2× resolution" },
    ],
  },
  {
    group: "Similarity data",
    items: [
      { kind: "alignment", label: "Alignment table", detail: "Every link with its scores (CSV)" },
      { kind: "matrix", label: "Similarity matrix", detail: "Pairwise totals between sequences (CSV)" },
    ],
  },
];

// Export dropdown. A real menu: it closes on outside click, Escape, or a choice,
// and moves with the arrow keys.
function ExportMenu({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    wrapRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) return;
    e.stopPropagation();
    const items = [...(wrapRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      btnRef.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = items.length;
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + n) % n]?.focus();
    }
  };

  const choose = (run: () => void) => {
    setOpen(false);
    run();
  };

  return (
    <div className="menu-wrap" ref={wrapRef} onKeyDown={onKey}>
      <button
        ref={btnRef}
        className="btn btn-primary"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={disabled ? "Load data to export" : "Export the figure as an image, or its similarity data as tables"}
        onClick={() => setOpen((o) => !o)}
      >
        Export
        <span className={"export-caret" + (open ? " open" : "")}><CaretIcon /></span>
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Export">
          {EXPORTS.map((g) => (
            <div key={g.group} role="group" aria-label={g.group}>
              <p className="menu-group">{g.group}</p>
              {g.items.map((it) => (
                <button key={it.kind} role="menuitem" className="menu-item" onClick={() => choose(() => void exportAs(it.kind))}>
                  <span className="menu-item-text">
                    <span className="menu-item-label">{it.label}</span>
                    <span className="menu-item-detail">{it.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Top bar: panel toggle, brand and what's loaded; search; undo/redo; file actions.
export default function TopBar() {
  const jobStatus = useStore((s) => s.jobStatus);
  const jobError = useStore((s) => s.jobError);
  const engine = useStore((s) => s.engine);
  const togglePanel = useStore((s) => s.togglePanel);
  const panelCollapsed = useStore((s) => s.panelCollapsed);
  const data = useStore((s) => s.data);
  const staged = useStore((s) => s.staged.length);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const jobRunning = useUi((s) => s.jobRunning);
  const hasData = !!data;

  // Keyboard: ⌘Z / Ctrl+Z to undo, ⇧⌘Z or Ctrl+Y to redo. Ignore while typing in
  // an input (so the rename editor keeps native text undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" && e.key.toLowerCase() !== "y") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      const redo = e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey);
      if (redo) useStore.getState().redo();
      else useStore.getState().undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Base info: how much is loaded. The method has its own tag, ahead of it so
  // the counts are what ellipsise when space runs out.
  const clusterCount = data?.clusters.length ?? 0;
  const geneCount = data
    ? data.clusters.reduce((n, c) => n + c.loci.reduce((m, l) => m + l.genes.length, 0), 0)
    : 0;

  // The counts are the first thing to give way: rather than an ellipsis cutting
  // them to a stub, they go entirely when they don't fit in full.
  const infoRef = useRef<HTMLSpanElement>(null);
  const [infoFits, setInfoFits] = useState(true);
  useLayoutEffect(() => {
    const el = infoRef.current;
    if (!el) return;
    const check = () => setInfoFits(el.scrollWidth <= el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [hasData, clusterCount, geneCount]);

  // The pill only speaks up when there's something to say: work in progress, or a
  // failure (which it links to the Data tab, where the details are).
  const failed = !jobRunning && jobStatus === "failed";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className={"icon-btn" + (panelCollapsed ? "" : " is-on")}
          title={`${panelCollapsed ? "Show" : "Hide"} control panel (${MOD}\\)`}
          aria-label="Toggle control panel"
          aria-pressed={!panelCollapsed}
          onClick={togglePanel}
        >
          <SidebarIcon />
        </button>
        <span className="brand">
          <BrandMark />
          Weft
        </span>
        <MethodTag />
        {hasData && (
          <span ref={infoRef} className="topbar-info" style={infoFits ? undefined : { visibility: "hidden" }}>
            {clusterCount} {clusterCount === 1 ? "sequence" : "sequences"} · {geneCount} genes
          </span>
        )}
        {jobRunning && (
          <span className="job-status" data-status="running" role="status">
            <span className="status-dot" />
            {jobStatusText(jobStatus, engine)}
          </span>
        )}
        {failed && (
          <button
            className="job-status"
            data-status="failed"
            title={jobError ?? undefined}
            onClick={() => {
              if (useStore.getState().panelCollapsed) togglePanel();
              useUi.getState().setPanelTab("data");
            }}
          >
            <span className="status-dot" />
            Alignment failed
          </button>
        )}
      </div>

      <div className="topbar-actions">
        <span className="history-btns">
          <button className="btn btn-icon btn-ghost" onClick={() => useStore.getState().undo()} disabled={!canUndo} title={`Undo (${MOD}Z)`} aria-label="Undo"><UndoIcon /></button>
          <button className="btn btn-icon btn-ghost" onClick={() => useStore.getState().redo()} disabled={!canRedo} title={`Redo (${MOD}⇧Z)`} aria-label="Redo"><RedoIcon /></button>
        </span>
        <button className="btn btn-ghost" onClick={newFigure} disabled={!hasData && !staged} title="Clear the canvas and start over (can be undone)">New</button>
        <button
          className="btn btn-ghost"
          onClick={chooseSessionFile}
          title={`Open a session file (.json) saved from Weft, with its figure, layout and styling, to keep editing (${MOD}O)`}
        >
          Open session…
        </button>
        <button
          className="btn"
          onClick={() => void saveSession()}
          disabled={!hasData}
          title={`Save the figure with its layout and styling as a session file (.json), to reopen in Weft later (${MOD}S). Edits are also kept in this browser between visits.`}
        >
          Save session
        </button>
        <ExportMenu disabled={!hasData} />
      </div>
    </header>
  );
}
