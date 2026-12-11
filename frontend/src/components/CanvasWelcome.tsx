import { useStore } from "../state/store";
import { useUpload } from "../state/useUpload";
import { chooseInputFiles, chooseSessionFile, jobStatusText, loadExample } from "../actions";
import MethodPicker from "./MethodPicker";

// A miniature of what Weft draws: two records on their backbones, with ribbons
// joining similar genes. The second record carries genes 2 and 3 in swapped
// order (1, 3, 2, 4), so their ribbons cross. Colours are the default palette.
const C = ["#4E79A7", "#F28E2B", "#E15759", "#76B7B2"];

type HeroGene = { x0: number; x1: number; strand: 1 | -1; group: number };

const SLOTS = [
  [20, 78],
  [90, 148],
  [160, 218],
  [230, 288],
] as const;

const ROW_Y = [20, 84];
const GENE_H = 16;
const TIP = 8;

const row = (order: number[]) => ({
  x0: 10,
  x1: 298,
  genes: order.map((group, slot): HeroGene => ({ x0: SLOTS[slot][0], x1: SLOTS[slot][1], strand: 1, group })),
});

const ROWS = [row([0, 1, 2, 3]), row([0, 2, 1, 3])];

function genePath(g: HeroGene, y: number): string {
  const top = y - GENE_H / 2;
  const bot = y + GENE_H / 2;
  if (g.strand > 0) {
    const neck = g.x1 - TIP;
    return `M ${g.x0} ${top} H ${neck} L ${g.x1} ${y} L ${neck} ${bot} H ${g.x0} Z`;
  }
  const neck = g.x0 + TIP;
  return `M ${g.x1} ${top} H ${neck} L ${g.x0} ${y} L ${neck} ${bot} H ${g.x1} Z`;
}

// Track centre to track centre, as in render/geometry.ts; the genes are drawn
// over the ends.
function ribbonPath(a: HeroGene, ya: number, b: HeroGene, yb: number): string {
  const mid = (ya + yb) / 2;
  return `M ${a.x0} ${ya} C ${a.x0} ${mid} ${b.x0} ${mid} ${b.x0} ${yb} L ${b.x1} ${yb} C ${b.x1} ${mid} ${a.x1} ${mid} ${a.x1} ${ya} Z`;
}

function HeroGlyph() {
  const ribbons: { d: string; colour: string; row: number }[] = [];
  for (let r = 0; r < ROWS.length - 1; r++) {
    for (const a of ROWS[r].genes) {
      const b = ROWS[r + 1].genes.find((g) => g.group === a.group);
      if (b) ribbons.push({ d: ribbonPath(a, ROW_Y[r], b, ROW_Y[r + 1]), colour: C[a.group], row: r });
    }
  }
  return (
    <div className="welcome-hero" aria-hidden="true">
      <svg viewBox="0 0 308 104" fill="none" xmlns="http://www.w3.org/2000/svg">
        {ribbons.map((rb, i) => (
          <path key={i} className="welcome-ribbon" style={{ animationDelay: `${0.35 + rb.row * 0.15}s` }} d={rb.d} fill={rb.colour} />
        ))}
        {ROWS.map((row, r) => (
          <g key={r} className="welcome-row" style={{ animationDelay: `${r * 0.1}s` }}>
            <line x1={row.x0} x2={row.x1} y1={ROW_Y[r]} y2={ROW_Y[r]} className="welcome-backbone" />
            {row.genes.map((g, i) => (
              <path key={i} className="welcome-gene" d={genePath(g, ROW_Y[r])} fill={C[g.group]} />
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="spinner" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <circle className="spinner-track" cx="12" cy="12" r="9" strokeWidth="3" fill="none" />
      <circle className="spinner-head" cx="12" cy="12" r="9" strokeWidth="3" fill="none" />
    </svg>
  );
}

// The empty state. Files dropped anywhere in the window are staged (see
// DropTarget), so this card only has to show what's staged and how to run it.
export default function CanvasWelcome() {
  const jobStatus = useStore((s) => s.jobStatus);
  const jobError = useStore((s) => s.jobError);
  const engine = useStore((s) => s.engine);
  const { staged, runStaged, clearStaged, loading: busy } = useUpload();

  const failed = !busy && (jobStatus === "failed" || jobStatus === "no supported files");
  const alert = failed && (
    <div className="welcome-alert" role="alert">
      {jobStatus === "no supported files"
        ? "Those files aren’t supported. Try GenBank (.gbk/.gb) or GFF3/GTF with FASTA."
        : jobError ?? "Something went wrong running that job. Check the backend is running, then try again."}
    </div>
  );

  return (
    <div className={"welcome" + (busy ? " busy" : "")}>
      <div className="welcome-card">
        <HeroGlyph />

        {busy ? (
          <div className="welcome-loading">
            <div className="welcome-status">
              <Spinner />
              <span>{jobStatusText(jobStatus, engine)}</span>
            </div>
            <p className="welcome-sub">
              Reading the files, comparing each gene with the genes of the other sequences, and grouping
              similar ones. Larger datasets take longer.
            </p>
          </div>
        ) : staged.length > 0 ? (
          <>
            <h1 className="welcome-title">{staged.length} file{staged.length === 1 ? "" : "s"} ready to align</h1>
            <ul className="welcome-staged">
              {staged.map((f) => <li key={f.name}>{f.name}</li>)}
            </ul>
            <div className="welcome-method">
              <MethodPicker compact />
            </div>
            {alert}
            <div className="welcome-actions">
              <button className="btn btn-primary btn-lg" onClick={() => void runStaged()}>
                Run alignment
              </button>
              <button className="btn btn-lg" onClick={() => chooseInputFiles()}>
                Add more files
              </button>
            </div>
            <p className="welcome-hint">
              More options (splitting multi-record files) are in the Data tab ·{" "}
              <button className="link-btn" onClick={clearStaged}>Clear files</button>
            </p>
          </>
        ) : (
          <>
            <h1 className="welcome-title">Compare gene clusters</h1>
            <p className="welcome-sub">
              Weft compares the genes in a set of annotated sequences and draws them as a gene map, with
              ribbons joining similar genes. Arrange and style the figure here, then export it as SVG or PNG.
            </p>
            {alert}
            <div className="welcome-actions">
              <button className="btn btn-primary btn-lg" onClick={() => chooseInputFiles()}>
                Choose files…
              </button>
              <button className="btn btn-lg" onClick={() => void loadExample()}>
                Load example
              </button>
            </div>
            <p className="welcome-hint">
              Accepts GenBank, or GFF3/GTF with FASTA. Drop files anywhere to add them.
            </p>
            <p className="welcome-hint welcome-hint-tight">
              To continue earlier work, <button className="link-btn" onClick={chooseSessionFile}>open a saved session</button>.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
