import { useVariant, type UiVariant } from "../variant";
import "./UiSwitch.css";

const OPTIONS: { value: UiVariant; label: string; title: string }[] = [
  { value: "a", label: "A", title: "Interface A: the classic layout" },
  { value: "b", label: "B", title: "Interface B: the new layout" },
];

/** Toggle between the classic (A) and new (B) interface. Shown in both top bars. */
export default function UiSwitch() {
  const variant = useVariant((s) => s.variant);
  const setVariant = useVariant((s) => s.setVariant);
  return (
    <div
      className="ab-switch"
      role="group"
      aria-label="Interface version"
      title="Switch between the two interface versions. Your figure stays as it is."
    >
      <span className="ab-switch-label">UI</span>
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          className={"ab-switch-btn" + (variant === o.value ? " is-active" : "")}
          aria-pressed={variant === o.value}
          title={o.title}
          onClick={() => variant !== o.value && setVariant(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
