// Form controls shared by the control panel and the welcome card.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HexColorInput, HexColorPicker } from "react-colorful";
import { useUi } from "../state/ui";
import { SETTINGS } from "../settingsIndex";

// Bottom padding on the scroll container that is only as tall as needed to keep
// the current scroll position valid. Collapsing a section near the bottom would
// otherwise clamp scrollTop and shove the whole menu down; the padding holds the
// clicked header still, then melts away as the user scrolls back up.
export function fitScrollPad(scroller: HTMLElement, holdScrollTop: number) {
  const pad = parseFloat(scroller.style.paddingBottom) || 0;
  const content = scroller.scrollHeight - pad;
  const needed = Math.max(0, holdScrollTop + scroller.clientHeight - content);
  if (needed !== pad) scroller.style.paddingBottom = needed ? `${needed}px` : "";
}

// Open/closed state for a collapsible header that stays put under the cursor
// when toggled. Only content below the header changes, so restoring the old
// scrollTop (after padding for it) keeps the header exactly where it was.
function usePinnedToggle(defaultOpen?: boolean) {
  const [open, setOpen] = useState(!!defaultOpen);
  const headerRef = useRef<HTMLButtonElement>(null);
  const held = useRef<number | null>(null);
  const toggle = () => {
    held.current = headerRef.current?.closest<HTMLElement>(".left-panel")?.scrollTop ?? null;
    setOpen((o) => !o);
  };
  useLayoutEffect(() => {
    const scroller = headerRef.current?.closest<HTMLElement>(".left-panel");
    if (held.current === null || !scroller) return;
    fitScrollPad(scroller, held.current);
    scroller.scrollTop = held.current;
    held.current = null;
  }, [open]);
  return { open, setOpen, toggle, headerRef };
}

/** A titled, collapsible card inside a panel tab. Remembers whether it was open
 * across tab switches, and opens itself when the command palette asks to reveal
 * one of its controls. */
const subsectionOpen = new Map<string, boolean>();
export function Subsection({
  title,
  defaultOpen,
  actions,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  /** Small controls shown at the right of the header (e.g. a reset button). */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { open, setOpen, toggle, headerRef } = usePinnedToggle(subsectionOpen.get(title) ?? defaultOpen);
  useEffect(() => {
    subsectionOpen.set(title, open);
  }, [title, open]);
  const reveal = useUi((s) => s.reveal);
  useEffect(() => {
    if (reveal && SETTINGS.some((x) => x.label === reveal.label && x.sub === title)) setOpen(true);
  }, [reveal, title, setOpen]);
  return (
    <div className={"subsection" + (open ? " open" : "")}>
      <div className="subsection-head">
        <button ref={headerRef} className="subsection-header" onClick={toggle} aria-expanded={open}>
          <span className="subsection-chevron" aria-hidden="true">▸</span>
          <span>{title}</span>
        </button>
        {actions && open && <div className="subsection-actions">{actions}</div>}
      </div>
      {open && <div className="subsection-body">{children}</div>}
    </div>
  );
}

/** Explanatory text in the panel. Hidden when the user turns tips off, so the
 * panel can be dense for people who already know it. */
export function Hint({ children, always }: { children: ReactNode; always?: boolean }) {
  const showTips = useUi((s) => s.showTips);
  if (!showTips && !always) return null;
  return <p className="muted hint">{children}</p>;
}

// A bounded numeric field: a range slider paired with a manual number input.
// The two stay in sync; manual entry is clamped to [min, max] so the value
// always stays valid for rendering.
export function SliderField(p: {
  label: string;
  /** Key for the settings index, when the label changes with context. */
  setting?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const step = p.step ?? 1;
  const clamp = (v: number) => (isNaN(v) ? p.min : Math.min(p.max, Math.max(p.min, v)));
  return (
    <div className={`field slider-field${p.disabled ? " is-disabled" : ""}`} data-setting={p.setting ?? p.label}>
      <div className="slider-head">
        <span>{p.label}</span>
        <input
          type="number"
          className="slider-num"
          value={p.value}
          min={p.min}
          max={p.max}
          step={step}
          disabled={p.disabled}
          aria-label={p.label}
          onChange={(e) => p.onChange(clamp(+e.target.value))}
        />
      </div>
      <input
        type="range"
        value={p.value}
        min={p.min}
        max={p.max}
        step={step}
        disabled={p.disabled}
        aria-label={p.label}
        onChange={(e) => p.onChange(+e.target.value)}
      />
    </div>
  );
}

export function SelectField<T extends string>(p: {
  label: string;
  setting?: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <label className={`field-inline${p.disabled ? " is-disabled" : ""}`} data-setting={p.setting ?? p.label}>
      <span>{p.label}</span>
      <select value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(e.target.value as T)}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

/** A row of mutually exclusive buttons. */
export function Segmented<T extends string>(p: {
  label: string;
  setting?: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  // A div, not a <label>, so clicking the caption doesn't press a segment.
  return (
    <div className="field" role="group" aria-label={p.label} data-setting={p.setting ?? p.label}>
      <span>{p.label}</span>
      <div className="segmented segmented-fill">
        {p.options.map((o) => (
          <button
            key={o.value}
            className={"seg" + (p.value === o.value ? " active" : "")}
            aria-pressed={p.value === o.value}
            disabled={o.disabled}
            title={o.title}
            onClick={() => p.onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Swatch that opens a small picker with a hex field. Replaces <input type="color">,
// whose native dialog can't be restyled (Chrome's opens on RGB number boxes).
// The popover is portalled to <body> with fixed positioning so the scrolling
// panel can't clip it; it closes on outside click, Escape, scroll or resize.
export function ColourSwatch(p: { value: string; title?: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // Place below the swatch, flipping above when it would run off the bottom.
  useLayoutEffect(() => {
    const btn = btnRef.current;
    const pop = popRef.current;
    if (!open || !btn || !pop) return;
    const r = btn.getBoundingClientRect();
    const h = pop.offsetHeight;
    const below = r.bottom + 6;
    pop.style.left = `${Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)}px`;
    pop.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
    pop.querySelector<HTMLInputElement>("input")?.select();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) =>
      t instanceof Node && (!!popRef.current?.contains(t) || !!btnRef.current?.contains(t));
    const onDown = (e: PointerEvent) => !inside(e.target) && setOpen(false);
    const onScroll = (e: Event) => !inside(e.target) && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="swatch-input"
        style={{ background: p.value }}
        title={p.title}
        aria-label={p.title ?? "Choose colour"}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      />
      {open &&
        createPortal(
          <div
            ref={popRef}
            className="colour-popover"
            // Keep keys (arrows on the sliders, Escape) away from the canvas's
            // window-level pan/zoom/deselect shortcuts.
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape" || e.key === "Enter") {
                setOpen(false);
                btnRef.current?.focus();
              }
            }}
          >
            <HexColorPicker color={p.value} onChange={p.onChange} />
            <label className="colour-hex">
              <span>#</span>
              <HexColorInput color={p.value} onChange={(v) => p.onChange(expandHex(v))} aria-label="Hex colour" />
            </label>
          </div>,
          document.body,
        )}
    </>
  );
}

// HexColorInput accepts shorthand ("#abc"); store the full form like the picker does.
function expandHex(v: string) {
  const h = v.replace("#", "").toLowerCase();
  return "#" + (h.length === 3 ? h.replace(/./g, "$&$&") : h);
}

export function ColourField(p: { label: string; setting?: string; value: string; onChange: (v: string) => void }) {
  // A div, not a <label>: clicking the caption would otherwise re-toggle the popover.
  return (
    <div className="field-inline" data-setting={p.setting ?? p.label}>
      <span>{p.label}</span>
      <ColourSwatch value={p.value} title={p.label} onChange={p.onChange} />
    </div>
  );
}

/** A labelled on/off switch. */
export function CheckField(p: { label: string; setting?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`field-inline toggle-field${p.disabled ? " is-disabled" : ""}`} data-setting={p.setting ?? p.label}>
      <span>{p.label}</span>
      <input type="checkbox" role="switch" className="switch" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} />
    </label>
  );
}
