import { useEffect } from "react";
import TopBar from "./components/TopBar";
import LeftPanel from "./components/LeftPanel";
import CanvasView from "./components/CanvasView";
import StatusBar from "./components/StatusBar";
import CommandPalette from "./components/CommandPalette";
import { DropTarget, ShortcutsDialog, Toaster } from "./components/Overlays";
import { useStore } from "./state/store";
import { useUi } from "./state/ui";
import { runStaged } from "./state/useUpload";
import { chooseSessionFile, exportAs, saveSession } from "./actions";

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

/** App-wide shortcuts. Canvas navigation (arrows, +/−, 0, Esc) lives in CanvasView
 * and undo/redo in TopBar. */
function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const ui = useUi.getState();
      if (mod && key === "k") {
        e.preventDefault();
        ui.setPaletteOpen(!ui.paletteOpen);
        return;
      }
      if (ui.paletteOpen || ui.shortcutsOpen) return;
      if (mod && !e.shiftKey && key === "s") {
        e.preventDefault();
        void saveSession();
      } else if (mod && !e.shiftKey && key === "o") {
        e.preventDefault();
        chooseSessionFile();
      } else if (mod && e.shiftKey && key === "e") {
        e.preventDefault();
        void exportAs("svg");
      } else if (mod && key === "enter") {
        e.preventDefault();
        void runStaged();
      } else if (mod && key === "\\") {
        e.preventDefault();
        useStore.getState().togglePanel();
      } else if (!mod && !e.altKey && e.key === "?" && !isTyping(e.target)) {
        e.preventDefault();
        ui.setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export default function App() {
  const panelCollapsed = useStore((s) => s.panelCollapsed);
  const jobRunning = useUi((s) => s.jobRunning);
  useGlobalShortcuts();

  // Leaving mid-alignment loses the job; ask first. (Figure edits are autosaved.)
  useEffect(() => {
    if (!jobRunning) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [jobRunning]);

  return (
    <div className="app" data-panel={panelCollapsed ? "collapsed" : "open"}>
      <TopBar />
      <div className="main">
        {/* Sidebar: tabs, the scrolling control panel, and the status bar beneath it. */}
        {!panelCollapsed && (
          <div className="sidebar">
            <LeftPanel />
            <StatusBar />
          </div>
        )}
        <CanvasView />
      </div>
      <CommandPalette />
      <ShortcutsDialog />
      <Toaster />
      <DropTarget />
    </div>
  );
}
