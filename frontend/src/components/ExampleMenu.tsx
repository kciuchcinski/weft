import { useEffect, useRef, useState } from "react";
import { useUi } from "../state/ui";
import { loadExample, stageExample } from "../actions";
import { CaretIcon } from "./icons";

/** "Load example" dropdown: open the finished example figure, or stage the input
 * files it was made from, to run with a method of one's own. Behaves like the
 * Export menu. */
export default function ExampleMenu({ className = "btn" }: { className?: string }) {
  const busy = useUi((s) => s.jobRunning);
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
      <button ref={btnRef} className={className} disabled={busy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Load example
        <span className={"export-caret" + (open ? " open" : "")}><CaretIcon /></span>
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Load example">
          <button role="menuitem" className="menu-item" onClick={() => choose(() => void loadExample())}>
            <span className="menu-item-label">OXA-232 plasmids figure</span>
          </button>
          <button role="menuitem" className="menu-item" onClick={() => choose(() => void stageExample())}>
            <span className="menu-item-label">OXA-232 plasmids – stage files</span>
          </button>
        </div>
      )}
    </div>
  );
}
