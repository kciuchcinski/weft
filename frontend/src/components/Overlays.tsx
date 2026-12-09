// App-wide overlays: the keyboard-shortcuts dialog, toasts, and the window-wide
// file drop target.
import { useEffect, useRef, useState } from "react";
import { useUi } from "../state/ui";
import { stageFiles } from "../state/useUpload";
import { afterStaging, MOD, openSessionFile } from "../actions";

const SHORTCUTS: { title: string; rows: [string, string][] }[] = [
  {
    title: "General",
    rows: [
      [`${MOD}K`, "Search actions and settings"],
      [`${MOD}S`, "Save session"],
      [`${MOD}O`, "Open session"],
      [`${MOD}⇧E`, "Export figure as SVG"],
      [`${MOD}↵`, "Run alignment on staged files"],
      [`${MOD}Z / ${MOD}⇧Z`, "Undo / redo"],
      [`${MOD}\\`, "Show or hide the control panel"],
      ["?", "This list"],
    ],
  },
  {
    title: "Moving around",
    rows: [
      ["Drag", "Move the figure"],
      ["Scroll", "Move up, down or sideways"],
      [`${MOD} + scroll / pinch`, "Zoom at the pointer"],
      ["Arrows", "Move (hold ⇧ for bigger steps)"],
      ["+ / −", "Zoom in / out"],
      ["0", "Fit the whole figure"],
    ],
  },
  {
    title: "Genes",
    rows: [
      ["Hover", "Quick annotation summary"],
      ["Click", "Open full details"],
      ["Right-click", "Open details (also while painting custom groups)"],
      ["Double-click", "Line up matching genes across rows"],
      ["Esc", "Close the details panel"],
    ],
  },
  {
    title: "Sequences",
    rows: [
      ["Drag ⠿", "Slide along its row, or move to another row"],
      ["⇄", "Reverse its direction"],
      ["Double-click name", "Rename it"],
    ],
  },
];

export function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen);
  const setOpen = useUi((s) => s.setShortcutsOpen);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, setOpen]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <header className="modal-head">
          <h2 id="shortcuts-title">Keyboard shortcuts &amp; mouse controls</h2>
          <button ref={closeRef} className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
        </header>
        <div className="shortcuts-grid">
          {SHORTCUTS.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              <dl>
                {g.rows.map(([k, v]) => (
                  <div key={k + v}>
                    <dt><kbd>{k}</kbd></dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Toaster() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);
  return (
    <div className="toaster" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
          <span className="toast-icon" aria-hidden="true">{t.kind === "success" ? "✓" : t.kind === "error" ? "!" : "i"}</span>
          <span className="toast-msg">{t.message}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="toast-close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** Drop files anywhere in the window: input files are staged, a .json opens as a
 * session. Drops a control handles itself (it calls preventDefault) are left alone. */
export function DropTarget() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault(); // allow dropping
    };
    const onDrop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      const session = files.find((f) => /\.json$/i.test(f.name));
      if (session && files.length === 1) {
        void openSessionFile(session);
        return;
      }
      const n = stageFiles(files.filter((f) => !/\.json$/i.test(f.name)));
      if (n) afterStaging(n);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
  if (!over) return null;
  return (
    <div className="drop-veil" aria-hidden="true">
      <div className="drop-veil-card">
        <strong>Drop to add</strong>
        <span>GenBank, GFF3/GTF or FASTA files are staged for alignment · a saved .json session opens</span>
      </div>
    </div>
  );
}
