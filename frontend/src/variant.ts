import { create } from "zustand";
import newCss from "./styles.css?inline";
import classicCss from "./legacy/styles.css?inline";

/**
 * Which interface is showing: "a" is the classic one (src/legacy), "b" the new one.
 * Both drive the same store, so the figure, its settings and any staged files carry
 * over when switching. The choice is kept in this browser, and a `?ui=a` / `?ui=b`
 * link opens straight into one.
 */
export type UiVariant = "a" | "b";

const KEY = "weft.ui.variant";
const DEFAULT: UiVariant = "b";
const isVariant = (v: unknown): v is UiVariant => v === "a" || v === "b";

function remember(v: UiVariant): void {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* storage unavailable: the choice lasts for this visit */
  }
}

function initialVariant(): UiVariant {
  const fromUrl = new URLSearchParams(window.location.search).get("ui")?.toLowerCase();
  if (isVariant(fromUrl)) {
    remember(fromUrl);
    return fromUrl;
  }
  try {
    const saved = localStorage.getItem(KEY);
    if (isVariant(saved)) return saved;
  } catch {
    /* fall through */
  }
  return DEFAULT;
}

/** Only one interface's stylesheet is live at a time: they share class names. */
export function applyVariantStyles(v: UiVariant): void {
  let el = document.getElementById("weft-ui-css") as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = "weft-ui-css";
    document.head.appendChild(el);
  }
  el.textContent = v === "a" ? classicCss : newCss;
  document.documentElement.dataset.ui = v;
}

export const useVariant = create<{ variant: UiVariant; setVariant: (v: UiVariant) => void }>((set) => ({
  variant: initialVariant(),
  setVariant: (variant) => {
    remember(variant);
    // Keep the address in step, so a copied link opens the same interface.
    const url = new URL(window.location.href);
    url.searchParams.set("ui", variant);
    window.history.replaceState(window.history.state, "", url);
    applyVariantStyles(variant);
    set({ variant });
  },
}));
