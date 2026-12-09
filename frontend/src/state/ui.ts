import { create } from "zustand";
import { useStore } from "./store";

/** The control panel's tabs, in display order. */
export type PanelTab = "data" | "sequences" | "links" | "colours" | "style";

export type ToastKind = "info" | "success" | "error";

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  /** Optional one-click follow-up, e.g. Undo after clearing the figure. */
  action?: { label: string; run: () => void };
}

/** A request to scroll a panel control into view and flash it (from the command
 * palette). `nonce` makes repeated requests for the same control distinct. */
export interface RevealRequest {
  label: string;
  nonce: number;
}

const TIPS_KEY = "weft.ui.showTips";

function loadShowTips(): boolean {
  try {
    return localStorage.getItem(TIPS_KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * UI-only state: never part of a session, never in undo history. Kept apart from
 * the figure store so transient chrome (menus, toasts, the active tab) can't leak
 * into saved files or the autosave.
 */
interface UiState {
  panelTab: PanelTab;
  setPanelTab: (t: PanelTab) => void;
  reveal: RevealRequest | null;
  /** Switch to `tab` and scroll the control labelled `label` into view. */
  revealSetting: (tab: PanelTab, label: string) => void;

  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;

  /** Explanatory paragraphs in the panel. Persisted per browser. */
  showTips: boolean;
  setShowTips: (on: boolean) => void;

  /** An alignment job is in flight (shared by every surface that can start one). */
  jobRunning: boolean;
  setJobRunning: (on: boolean) => void;

  toasts: Toast[];
  dismissToast: (id: number) => void;
}

let toastSeq = 0;
let revealSeq = 0;

export const useUi = create<UiState>((set) => ({
  panelTab: useStore.getState().data ? "sequences" : "data",
  setPanelTab: (panelTab) => set({ panelTab }),
  reveal: null,
  revealSetting: (panelTab, label) => set({ panelTab, reveal: { label, nonce: ++revealSeq } }),

  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),

  showTips: loadShowTips(),
  setShowTips: (showTips) => {
    try {
      localStorage.setItem(TIPS_KEY, showTips ? "1" : "0");
    } catch {
      /* private mode: keep it for this visit only */
    }
    set({ showTips });
  },

  jobRunning: false,
  setJobRunning: (jobRunning) => set({ jobRunning }),

  toasts: [],
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Show a short-lived notification. Errors stay longer; ones with an action
 * stay long enough to reach the button. Returns the toast's id. */
export function toast(message: string, opts: { kind?: ToastKind; action?: Toast["action"]; duration?: number } = {}): number {
  const id = ++toastSeq;
  const kind = opts.kind ?? "info";
  const t: Toast = { id, kind, message, action: opts.action };
  // Keep the stack short: the newest three are plenty.
  useUi.setState((s) => ({ toasts: [...s.toasts, t].slice(-3) }));
  const duration = opts.duration ?? (kind === "error" ? 8000 : opts.action ? 7000 : 3200);
  window.setTimeout(() => useUi.getState().dismissToast(id), duration);
  return id;
}

// Follow the data: with nothing loaded only the Data tab has anything to show, and
// once a figure first appears the sequence controls are the natural next step.
useStore.subscribe((s, prev) => {
  if (s.data === prev.data) return;
  const ui = useUi.getState();
  if (!s.data && ui.panelTab !== "data") ui.setPanelTab("data");
  else if (s.data && !prev.data && ui.panelTab === "data") ui.setPanelTab("sequences");
});
