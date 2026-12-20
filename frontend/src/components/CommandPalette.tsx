import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../state/store";
import { useUi, type PanelTab } from "../state/ui";
import { runStaged } from "../state/useUpload";
import { chooseInputFiles, chooseSessionFile, exportAs, loadExample, MOD, newFigure, saveSession, viewCommand } from "../actions";
import { PALETTE_NAMES, type ColourBy } from "../render/palette";
import { isWholeSequence, type GeneShapeKind } from "../render/layout";
import type { StyleConfig } from "../render/style";
import { SETTINGS, settingShown, TAB_LABEL } from "../settingsIndex";
import { SearchIcon } from "./icons";

interface Command {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  shortcut?: string;
  /** Shown at the right instead of a shortcut, e.g. "On" for a toggle. */
  state?: string;
  disabled?: boolean;
  run: () => void;
}

const GROUP_ORDER = ["Actions", "View", "Figure", "Settings"];

/** Every token of the query must appear somewhere; titles that start with the
 * query, or have a word that does, rank first. Returns -1 for no match. */
function score(cmd: Command, tokens: string[], query: string): number {
  if (!tokens.length) return 0;
  const title = cmd.title.toLowerCase();
  const hay = `${title} ${cmd.group.toLowerCase()} ${cmd.keywords?.toLowerCase() ?? ""}`;
  if (!tokens.every((t) => hay.includes(t))) return -1;
  if (title.startsWith(query)) return 3;
  if (title.split(/[\s:—-]+/).some((w) => w.startsWith(tokens[0]))) return 2;
  if (title.includes(tokens[0])) return 1;
  return 0;
}

function useCommands(): Command[] {
  const st = useStore();
  const ui = useUi();
  const hasData = !!st.data;
  // Whole-sequence figures don't colour genes: colour commands have nothing to do.
  const noColours = isWholeSequence(st.data);
  const style = st.style;

  return useMemo(() => {
    const toggle = (key: keyof StyleConfig, title: string, keywords?: string): Command => {
      const on = !!style[key];
      return {
        id: `toggle-${key}`,
        title: `${on ? "Hide" : "Show"} ${title}`,
        group: "Figure",
        keywords: `toggle ${title} ${keywords ?? ""}`,
        state: on ? "On" : "Off",
        disabled: !hasData,
        run: () => st.setStyle({ [key]: !on } as Partial<StyleConfig>),
      };
    };
    const cmds: Command[] = [
      { id: "add-files", title: "Add input files…", group: "Actions", keywords: "upload open genbank gff fasta stage", run: () => chooseInputFiles() },
      { id: "add-folder", title: "Add a folder of input files…", group: "Actions", keywords: "upload directory", run: () => chooseInputFiles(true) },
      { id: "run", title: st.data ? "Re-run alignment on staged files" : "Run alignment on staged files", group: "Actions", keywords: "align start compute job", shortcut: `${MOD}↵`, disabled: !st.staged.length || ui.jobRunning, run: () => void runStaged() },
      { id: "example", title: "Load example dataset", group: "Actions", keywords: "demo sample oxa-232", disabled: ui.jobRunning, run: () => void loadExample() },
      { id: "open", title: "Open session…", group: "Actions", keywords: "load json file", shortcut: `${MOD}O`, run: chooseSessionFile },
      { id: "save", title: "Save session", group: "Actions", keywords: "json download keep", shortcut: `${MOD}S`, disabled: !hasData, run: () => void saveSession() },
      { id: "export-svg", title: "Export figure as SVG", group: "Actions", keywords: "download vector image publication", shortcut: `${MOD}⇧E`, disabled: !hasData, run: () => void exportAs("svg") },
      { id: "export-png", title: "Export figure as PNG", group: "Actions", keywords: "download raster image", disabled: !hasData, run: () => void exportAs("png") },
      { id: "export-aln", title: "Export alignment table (CSV)", group: "Actions", keywords: "download links data", disabled: !hasData, run: () => void exportAs("alignment") },
      { id: "export-matrix", title: "Export similarity matrix (CSV)", group: "Actions", keywords: "download data", disabled: !hasData, run: () => void exportAs("matrix") },
      { id: "new", title: "New figure (clear canvas)", group: "Actions", keywords: "reset start over clear", disabled: !hasData && !st.staged.length, run: newFigure },
      { id: "undo", title: "Undo", group: "Actions", shortcut: `${MOD}Z`, disabled: !st.past.length, run: st.undo },
      { id: "redo", title: "Redo", group: "Actions", shortcut: `${MOD}⇧Z`, disabled: !st.future.length, run: st.redo },

      { id: "fit", title: "Fit figure to view", group: "View", keywords: "zoom reset center", shortcut: "0", disabled: !hasData, run: () => viewCommand("fit") },
      { id: "zoom-in", title: "Zoom in", group: "View", shortcut: "+", disabled: !hasData, run: () => viewCommand("zoomIn") },
      { id: "zoom-out", title: "Zoom out", group: "View", shortcut: "−", disabled: !hasData, run: () => viewCommand("zoomOut") },
      { id: "panel", title: st.panelCollapsed ? "Show control panel" : "Hide control panel", group: "View", keywords: "sidebar toggle", shortcut: `${MOD}\\`, run: st.togglePanel },
      { id: "tips", title: ui.showTips ? "Hide panel explanations" : "Show panel explanations", group: "View", keywords: "help text tips", run: () => ui.setShowTips(!ui.showTips) },
      { id: "shortcuts", title: "Keyboard shortcuts", group: "View", keywords: "help keys mouse controls", shortcut: "?", run: () => ui.setShortcutsOpen(true) },
      ...(["data", "sequences", "links", "colours", "style"] as PanelTab[]).map((t) => ({
        id: `tab-${t}`,
        title: `Go to ${TAB_LABEL[t]} tab`,
        group: "View",
        keywords: "panel open",
        run: () => {
          if (useStore.getState().panelCollapsed) useStore.getState().togglePanel();
          ui.setPanelTab(t);
        },
      })),

      toggle("showLinks", "links", "ribbons"),
      { ...toggle("showLegend", "legend", "key"), disabled: noColours },
      toggle("showScaleBar", "scale bar", "kb"),
      toggle("showClusterNames", "sequence names", "labels"),
      toggle("showLinkLabels", "link values", "identity numbers"),
      { id: "straight", title: style.straightLinks ? "Draw curved links" : "Draw straight links", group: "Figure", keywords: "ribbons", disabled: !hasData, run: () => st.setStyle({ straightLinks: !style.straightLinks }) },
      ...(["auto", "always", "never"] as const).map((v) => ({
        id: `labels-${v}`,
        title: `Gene labels: ${v === "auto" ? "auto (when zoomed in)" : v}`,
        group: "Figure",
        keywords: "names show",
        state: style.showGeneLabels === v ? "Current" : undefined,
        disabled: !hasData,
        run: () => st.setStyle({ showGeneLabels: v }),
      })),
      ...(["group", "cluster", "field", "custom"] as ColourBy[]).map((c) => ({
        id: `colour-${c}`,
        title: `Colour genes by ${c === "cluster" ? "sequence" : c === "group" ? "similarity group" : c === "field" ? "annotation field" : "custom groups"}`,
        group: "Figure",
        keywords: "colour color mapping",
        state: st.colourBy === c ? "Current" : undefined,
        disabled: !hasData || noColours,
        run: () => {
          st.setColourBy(c);
          if (c === "custom" || c === "field") {
            if (useStore.getState().panelCollapsed) useStore.getState().togglePanel();
            ui.setPanelTab("colours");
          }
        },
      })),
      ...PALETTE_NAMES.map((p) => ({
        id: `palette-${p}`,
        title: `Palette: ${p}`,
        group: "Figure",
        keywords: "colours scheme color",
        state: st.paletteName === p ? "Current" : undefined,
        disabled: !hasData || noColours,
        run: () => st.setPaletteName(p),
      })),
      ...(["arrow", "triangle", "rounded", "box"] as GeneShapeKind[]).map((g) => ({
        id: `shape-${g}`,
        title: `Gene shape: ${g === "rounded" ? "rounded block" : g}`,
        group: "Figure",
        keywords: "style",
        state: style.geneShape === g ? "Current" : undefined,
        run: () => st.setStyle({ geneShape: g }),
      })),
      { id: "show-all", title: "Show all hidden sequences", group: "Figure", keywords: "unhide visible", disabled: !Object.keys(st.hiddenClusters).length, run: st.showAllClusters },
      { id: "reset-pos", title: "Reset sequence positions", group: "Figure", keywords: "offsets slide layout", disabled: !Object.values(st.clusterOffsets).some((v) => v), run: st.clearClusterOffsets },
      { id: "reset-origins", title: "Reset all origins", group: "Figure", keywords: "rotation circular", disabled: !Object.values(st.clusterRotation).some((v) => v), run: st.resetAllClusterRotations },
      { id: "all-circular", title: "Mark all sequences circular", group: "Figure", keywords: "plasmid origin", disabled: !hasData, run: () => st.setAllClustersCircular(true) },
      { id: "all-linear", title: "Mark all sequences linear", group: "Figure", disabled: !hasData, run: () => st.setAllClustersCircular(false) },
      { id: "reset-colours", title: "Reset hand-picked colours", group: "Figure", keywords: "overrides", disabled: noColours || !Object.keys(st.overrides).length, run: st.clearOverrides },
      { id: "reset-style", title: "Reset all style settings", group: "Figure", keywords: "defaults", run: st.resetStyle },

      ...SETTINGS.filter((s) => settingShown(s, { data: st.data, engine: st.engine, mode: st.mode })).map((s) => ({
        id: `setting-${s.label}`,
        title: s.label,
        group: "Settings",
        keywords: `${s.sub} ${TAB_LABEL[s.tab]} ${s.keywords ?? ""}`,
        state: `${TAB_LABEL[s.tab]} › ${s.sub}`,
        disabled: !hasData && s.tab !== "data" && s.tab !== "style",
        run: () => {
          if (useStore.getState().panelCollapsed) useStore.getState().togglePanel();
          ui.revealSetting(s.tab, s.label);
        },
      })),
    ];
    return cmds;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, ui]);
}

/** ⌘K: one search box for every action and setting. */
export default function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  if (!open) return null;
  return <PaletteDialog onClose={() => setOpen(false)} />;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const commands = useCommands();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);

  useEffect(() => () => restoreFocus.current?.focus?.(), []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored = commands
      .map((c) => ({ c, s: score(c, tokens, q) }))
      .filter((x) => x.s >= 0)
      // With no query, skip the long tail of settings; they're one keystroke away.
      .filter((x) => tokens.length || x.c.group !== "Settings");
    scored.sort((a, b) => {
      // Enabled first, then by match quality, then by group.
      if (!!a.c.disabled !== !!b.c.disabled) return a.c.disabled ? 1 : -1;
      if (tokens.length && a.s !== b.s) return b.s - a.s;
      return GROUP_ORDER.indexOf(a.c.group) - GROUP_ORDER.indexOf(b.c.group);
    });
    return scored.map((x) => x.c).slice(0, 60);
  }, [commands, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const runAt = (i: number) => {
    const cmd = results[i];
    if (!cmd || cmd.disabled) return;
    onClose();
    // Run after the dialog closes, so focus moves (and pickers open) cleanly.
    window.setTimeout(cmd.run, 0);
  };

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAt(active);
    }
  };

  // Group headers wherever the group changes along the ranked list.
  let lastGroup = "";

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <div className="palette-search">
          <SearchIcon />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actions and settings…"
            aria-label="Search actions and settings"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <li key={c.id} role="presentation">
                {header && <div className="palette-group">{header}</div>}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={c.disabled}
                  data-index={i}
                  className={"palette-item" + (i === active ? " active" : "") + (c.disabled ? " disabled" : "")}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => runAt(i)}
                >
                  <span className="palette-title">{c.title}</span>
                  {c.state && <span className="palette-state">{c.state}</span>}
                  {c.shortcut && <kbd>{c.shortcut}</kbd>}
                </div>
              </li>
            );
          })}
          {!results.length && <li className="palette-empty">No matches for “{query}”.</li>}
        </ul>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
