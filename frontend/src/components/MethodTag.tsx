import { useStore } from "../state/store";
import { useUi } from "../state/ui";
import { figureMethod, settingsChanged } from "../render/layout";
import { describeMethod } from "../method";

/**
 * Top bar, beside the brand: the method behind the figure on screen as quiet grey
 * text, "(CDS · AA · Global)", in the picker's own words. It describes the figure,
 * never the next-run selection; the tooltip has the details (cutoffs, whether the
 * settings differ). Clicking it opens the alignment settings.
 */
export default function MethodTag() {
  const data = useStore((s) => s.data);
  const engine = useStore((s) => s.engine);
  const mode = useStore((s) => s.mode);
  const alphabet = useStore((s) => s.alphabet);
  const identityCutoff = useStore((s) => s.identityCutoff);
  const evalueCutoff = useStore((s) => s.evalueCutoff);

  const fig = figureMethod(data);
  if (!fig) return null;
  const d = describeMethod(fig);
  const changed = settingsChanged(data, { engine, mode, alphabet, identityCutoff, evalueCutoff });

  const tip = [
    "Alignment behind this figure",
    `Compared: ${d.comparisonLong}`,
    `Method: ${d.title}${d.title.includes(d.tool) ? "" : ` (${d.tool})`}`,
    d.cutoffs ? `Cutoffs: ${d.cutoffs}` : "Cutoffs: not recorded in this session",
    fig.recorded ? null : "Inferred from the links: this session was saved before Weft recorded its method.",
    changed ? "\nThe alignment settings in the Data tab differ: they apply to the next run, not to this figure." : null,
    "\nClick to open the alignment settings.",
  ]
    .filter((x) => x != null)
    .join("\n");

  const open = () => {
    if (useStore.getState().panelCollapsed) useStore.getState().togglePanel();
    useUi.getState().revealSetting("data", "Alignment method");
  };

  return (
    <button
      type="button"
      className="method-tag"
      title={tip}
      aria-label={`Figure aligned with ${d.line}${changed ? ". Next-run settings differ" : ""}. Open alignment settings`}
      onClick={open}
    >
      ({d.comparisonShort} · {d.name})
    </button>
  );
}
