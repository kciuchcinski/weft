// Small stroke icons (inherit the text colour). 16px grid, drawn for 1.6px strokes.
import type { PanelTab } from "../state/ui";

const base = {
  viewBox: "0 0 16 16",
  width: 16,
  height: 16,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function TabIcon({ tab }: { tab: PanelTab }) {
  switch (tab) {
    case "data": // tray with an incoming arrow
      return (
        <svg {...base}>
          <path d="M8 2v7m0 0L5.2 6.2M8 9l2.8-2.8" />
          <path d="M2.5 9.5v2.2c0 .7.6 1.3 1.3 1.3h8.4c.7 0 1.3-.6 1.3-1.3V9.5" />
        </svg>
      );
    case "sequences": // stacked gene rows
      return (
        <svg {...base}>
          <path d="M2.5 4.5h7l1.5 1.5-1.5 1.5h-7z" />
          <path d="M5 9.5h7l1.5 1.5-1.5 1.5H5z" />
        </svg>
      );
    case "links": // ribbon between two rows
      return (
        <svg {...base}>
          <path d="M2.5 3.5h4M9.5 12.5h4" />
          <path d="M4.5 3.5C4.5 8 11.5 8 11.5 12.5" />
          <path d="M6.5 3.5c0 3.5 3 4 3 9" opacity=".55" />
        </svg>
      );
    case "colours": // palette dots
      return (
        <svg {...base}>
          <path d="M8 2.5a5.5 5.5 0 1 0 0 11c.8 0 1.2-.5 1.2-1.1 0-.7-.6-1-.6-1.7 0-.6.5-1.1 1.1-1.1h1.4c1.4 0 2.4-1 2.4-2.4C13.5 4.6 11.1 2.5 8 2.5Z" />
          <circle cx="5.3" cy="7" r=".9" fill="currentColor" stroke="none" />
          <circle cx="7.6" cy="4.9" r=".9" fill="currentColor" stroke="none" />
          <circle cx="10.4" cy="5.6" r=".9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "style": // sliders
      return (
        <svg {...base}>
          <path d="M3 4.5h10M3 11.5h10" />
          <circle cx="6" cy="4.5" r="1.6" fill="var(--panel-bg)" />
          <circle cx="10.5" cy="11.5" r="1.6" fill="var(--panel-bg)" />
        </svg>
      );
  }
}

export function SearchIcon() {
  return (
    <svg {...base} width={14} height={14}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" />
    </svg>
  );
}

export function SidebarIcon() {
  return (
    <svg {...base}>
      <rect x="2" y="3" width="12" height="10" rx="1.8" />
      <path d="M6.2 3v10" />
    </svg>
  );
}

export function CaretIcon() {
  return (
    <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 4.5 3 3 3-3" />
    </svg>
  );
}
