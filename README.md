# Weft

Weft is a web application for comparing gene clusters. It aligns all proteins encoded in a
set of annotated nucleotide records against each other and draws the result as a multi-row
gene map. Cross-record similarity is shown as ribbons between the genes. The figure can be
edited interactively and exported as vector or raster graphics, with the underlying
similarity data exported as tables.

![Four complete ColKP3/blaOXA-232 plasmids and one draft assembly split across three contigs, compared in Weft; ribbons connect similar proteins](examples/OXA-232/Figure1/Figure_1.svg)

## Example data

**Load example → OXA-232 plasmids figure** in the app opens a precomputed session of
ColKP3-type plasmids carrying blaOXA-232: four complete plasmids deposited with different
start positions, and one draft assembly split across three contigs. The session loads as a
static file, so nothing is recomputed. **Load example → OXA-232 plasmids – stage files**
stages the input files instead, to run with a method of your choice. The GenBank inputs,
accessions, saved session and exported figure are in [examples/OXA-232/](examples/OXA-232/).

[TUTORIAL.md](TUTORIAL.md) rebuilds this figure from the GenBank files step by step and covers
using your own data.

## Method

### Input

| Format | Extensions | Notes |
|---|---|---|
| GenBank | `.gbk` `.gb` `.genbank` `.gbf` `.gbff` | One file = one sequence. A multi-record file becomes one sequence with several records, or, with **Split records** ticked for that file, one sequence per record (e.g. the contigs of a draft assembly), starting together in one row. |
| GFF3 / GTF + FASTA | `.gff` `.gff3` `.gtf` + `.fa` `.fna` `.fasta` `.fas` `.faa` | Annotation and nucleotide FASTA files are paired by basename (e.g. `phage1.gff3` + `phage1.fna`). One pair = one sequence, with one record per sequence ID. CDS rows sharing an `ID` (GTF: `transcript_id`) are joined into one gene. |

Genes are taken from CDS features. The protein is the `/translation` qualifier when present,
and is otherwise translated from the coding sequence (standard code). Genes are only compared
between different sequences, so the records of one unsplit file are not compared with each
other. Records with no CDS features are drawn but not aligned, except by
[whole-sequence comparison](#whole-sequence-comparison), which uses each record's full
sequence.

### Comparison modes

**Compare** in the Data tab chooses what is aligned:

| | Protein (CDS · AA) | Coding DNA (CDS · NT) | Whole sequence (Whole seq.) |
|---|:---:|:---:|:---:|
| Global alignment | Yes | Yes | — |
| Local alignment | Yes | Yes | — |
| DIAMOND | Yes | — | — |
| MegaBLAST | — | — | Yes |
| Includes intergenic DNA | No | No | Yes |
| Requires CDS annotations for alignment | Yes | Yes | No |

### Protein comparison

Every protein is compared with every protein from the other sequences (see
[DNA comparison](#dna-comparison) for comparing coding DNA instead). Three methods are
available:

| Method | Algorithm | Output per protein pair |
|---|---|---|
| Global (default) | Needleman–Wunsch, parasail; BLOSUM62, gap open 11, extend 1 | One alignment |
| Local | Smith–Waterman, parasail; same scoring | Up to 5 non-overlapping regions. After each alignment the matched query residues are masked and the search is repeated; regions shorter than 5 aa (50 nt for DNA), or with an E-value above the **Max E-value** (default 10⁻³), are discarded. The E-value is over every sequence compared, as in an all-vs-all BLAST or DIAMOND search, so the cutoff doesn't loosen as more files are added. |
| DIAMOND | DIAMOND blastp, all-vs-all, default sensitivity | Best hit by bitscore; E-value cutoff set by **Max E-value** (default 10⁻³) |

Every method discards links below the **Identity cutoff** (default 0.3). Each distinct
sequence is aligned once, and the longer sequence of each pair is the query, so results
don't depend on file order.

Metrics stored for each link:

- **Identity:** identical positions / alignment length (gaps included)
- **Similarity:** positive-scoring positions / alignment length (proteins only)
- **Coverage:** the smaller of the two aligned fractions (query span / query length, subject span / subject length); always 1 for Global
- **Bitscore and E-value:** DIAMOND only (Local filters by E-value but doesn't report it)

In local mode, each ribbon spans only the aligned region of each protein.

### DNA comparison

**Compare → CDS · NT** runs Global or Local on each gene's coding DNA instead of its protein.
It shows differences that leave the protein unchanged, such as synonymous substitutions, and
shared sequence between overlapping genes in different reading frames. DIAMOND is not
available for DNA.

| | Protein | DNA |
|---|---|---|
| Sequence | CDS translation | CDS nucleotides on the coding strand (joins spliced) |
| Scoring | BLOSUM62, gap open 11, extend 1 | Match +2, mismatch −3 (BLASTN), gap open 5, extend 2; ambiguity codes score as mismatches |
| Local mode: shortest region kept | 5 aa | 50 nt |
| Local mode: E-value parameters | λ 0.267, K 0.041 | λ 0.625, K 0.41 |
| Similarity metric | Reported | Not reported (it equals identity) |
| Default identity cutoff | 0.3 | 0.6 |

Unrelated DNA reaches about 50% identity in a global alignment by chance, against about 16%
for unrelated protein, so the DNA cutoff must sit well above 0.5. Shorter DNA regions are
dropped because, across many gene pairs, chance matches under 50 nt are common enough to
chain unrelated genes into one similarity group.

### Whole-sequence comparison

**Compare → Whole seq.** (method **Megablast**) aligns each record's entire nucleotide
sequence, intergenic DNA included, against every record in the other sequences, in the style
of Easyfig. Ribbons join the matching stretches of sequence rather than genes. This mode is
experimental: check its results against another tool before relying on them.

- **Search:** BLAST+ `blastn -task megablast` (word size 28, BLAST's own default), both
  strands, E-value cutoff set by **Max E-value** (default 10⁻³). Records of the same
  sequence are not compared with each other. megablast reports the conserved core of each
  shared region with sharp edges; the more sensitive tasks (blastn, dc-megablast) stretch the
  same regions out into divergent flanking DNA. Stretches below roughly 75–80 % identity are
  mostly missed.
- **Filters:** regions below the identity cutoff (default 0.6) or shorter than 50 bp are
  dropped, and at most 20,000 regions are kept (the highest bitscores).
- **Metrics per region:** identity, bitscore and E-value. The display filter can also hide
  regions under a minimum length (bp).
- **Inversions:** a ribbon whose two ends run opposite ways on screen crosses over and is
  drawn blue; the others are grey. Reversing a sequence flips which ribbons cross. Genes are
  not coloured in this mode.
- **Circular sequences:** a region that crosses a moved origin is split into two ribbons.
- **Gene groups:** each region is mapped onto the coding genes it covers on both records. Two
  genes are paired when the region covers at least 50 bp of each and both read the same way
  through it (same strand for a direct match, opposite strands for an inverted one). These
  gene pairs drive similarity groups, row order and the gene inspector, as in the gene-based
  modes. Their identity is the length-weighted mean over the covering regions, and coverage
  is the matched share of the less-covered gene.

Needs BLAST+ on the server (included in the pixi environment and the Docker image).
Records without sequence (e.g. CONTIG-only GenBank) can't take part.

### Similarity groups

Genes are joined into a group when links at or above the identity cutoff chosen before
alignment connect them, either directly or through intermediate genes. Formally, the groups are the
connected components of the thresholded gene graph (single linkage); singletons are left
ungrouped. The groups are used for colouring and ordering. They are not homology or
orthology assignments, and they change with the cutoff.

### Sequence order

The initial row order comes from pairwise synteny scores between sequences:

S = (number of shared similarity groups) + 0.5 × (number of shared unordered pairs of adjacent groups)

Scores are converted to distances (max(S) − S) and clustered hierarchically (SciPy, Ward
linkage by default). The leaf order becomes the row order; records split from one file stay
together. With two or fewer sequences, or when no groups are shared, the files' name order
is kept.

## Interface

After alignment, the figure is edited client-side; changing the layout does not trigger a
new alignment. The control panel has five tabs: **Data**, **Sequences**, **Links**,
**Colours** and **Style**. **⌘K / Ctrl+K** searches every action and setting. Supported
operations:

- Filter the displayed links by any metric (identity, similarity, coverage; bitscore and
  E-value with DIAMOND) and threshold, and, for local and whole-sequence figures, by the
  length of the matching region. Similarity groups are computed at the identity cutoff
  chosen before alignment; changing them requires running the alignment again.
- Reorder sequences, move them within or between rows, and reverse their orientation.
  Alignment is all-vs-all, but ribbons are drawn only between adjacent rows.
- Hide sequences from the figure and its exports (**Sequences → Sequence list**), and show
  them again in their original row.
- Align similar genes across rows on a selected gene.
- Mark records as circular and shift the displayed origin one CDS at a time.
- Colour genes by similarity group, by sequence, by any feature qualifier (e.g. `product`,
  `function`), or by user-defined groups.
- Inspect a gene: its qualifiers, similarity group, links with metric values, and protein
  sequence.

Canvas controls (**?** at the bottom right of the canvas lists all shortcuts):

| Input | Action |
|---|---|
| Scroll / drag background / arrow keys | Pan |
| ⌘/Ctrl + scroll, pinch, `+` `−` | Zoom |
| `0` | Fit to window |
| Hover gene / ribbon | Annotation / link summary |
| Click gene (right-click while painting custom groups) | Gene inspector |
| Double-click gene | Align matching genes across rows |
| Double-click sequence name | Rename it |
| Drag ⠿ handle | Move sequence within or between rows |
| ⌘Z / ⇧⌘Z (Ctrl on Windows/Linux) | Undo / redo |

## Output

| Export | Format | Content |
|---|---|---|
| Figure | SVG, PNG | The whole figure; PNG at 2× resolution |
| Alignment table | CSV | One row per link: `query_cluster`, `query_record`, `query_gene`, `target_cluster`, `target_record`, `target_gene`, `identity`, `similarity`, `coverage`, `bitscore`, `evalue`, `query_id`, `target_id` (gene IDs as in the session file). Whole-sequence mode: one row per region, with record coordinates (1-based), strand, length and metrics. All links between visible sequences are included, whatever the display filters. |
| Similarity matrix | CSV | Number of links between each pair of sequences. Whole-sequence mode: bp of the row sequence shared with the column sequence |
| Session | JSON | Input-derived data (including protein sequences, but no nucleotide sequences), links, groups, the alignment method and cutoffs, layout, colours and style; can be reopened in Weft |

Hidden sequences are left out of every export. The session is also autosaved to the
browser's local storage. Up to 50 undo steps are kept; a new alignment run clears them.

## Installation

### Local installation with Docker

Running Weft on your own computer keeps your data local and lets you raise the job limits.
You need [Docker](https://docs.docker.com/get-docker/).

```bash
git clone https://github.com/kciuchcinski/weft.git
cd weft
docker build -t weft .
docker run --rm -p 8000:8000 weft     # http://localhost:8000
```

The image serves the app and its API on one port, and contains parasail, DIAMOND and BLAST+,
so every comparison mode is available. Stop it with Ctrl+C. To update, run `git pull` and
build the image again.

Limits and server settings are environment variables (see [Limits](#limits)), passed with
`-e`. For example, for larger inputs and longer jobs:

```bash
docker run --rm -p 8000:8000 \
  -e MAX_CLUSTERS=300 \
  -e MAX_TOTAL_GENES=20000 \
  -e JOB_TIMEOUT_SECONDS=1800 \
  -e MAX_CONCURRENT_JOBS=4 \
  weft
```

To use another port, change the first number: `-p 8080:8000` serves Weft on
http://localhost:8080. http://localhost:8000/api/health shows the limits in force and the
alignment engines available.

The image targets `linux/amd64`. On Apple Silicon it builds and runs under emulation: the
build may take several minutes, and alignment is slower than natively. For large jobs on a
Mac, the installation from source (below) runs natively.

### From source

Requires [pixi](https://pixi.sh) and Node.js 20. The pixi environment includes
DIAMOND and BLAST+.

```bash
cd backend && pixi install && pixi run dev     # API on http://localhost:8000
cd frontend && npm install && npm run dev      # http://localhost:5173, proxies /api to the backend
```

The same environment variables apply, e.g. `MAX_TOTAL_GENES=20000 pixi run dev`.

Tests:

```bash
cd backend && pixi run python -m unittest discover -s tests -t .
cd frontend && npm run build                   # type-check + production build
```

## Limits

Default per-job limits:

| Parameter | Default | Environment variable |
|---|---|---|
| Sequences (after splitting records) | 100 | `MAX_CLUSTERS` |
| Genes, total | 6,000 | `MAX_TOTAL_GENES` |
| Sequence length (aa, or nt in DNA mode) | 20,000 | `MAX_SEQUENCE_LENGTH` |
| Upload size | 50 MB | `MAX_UPLOAD_BYTES` (bytes) |
| Whole-sequence mode: total sequence | 20,000,000 bp | `MAX_TOTAL_BP` |
| Parasail: unique proteins (or coding sequences in DNA mode) | 800 | fixed |
| Parasail: protein length | 5,000 aa (15,003 nt in DNA mode) | fixed |
| Whole-sequence mode: regions kept | 20,000 | fixed |

Server settings:

| Setting | Default | Environment variable |
|---|---|---|
| Jobs running at once (others queue) | 2 | `MAX_CONCURRENT_JOBS` |
| Job time limit (0 = none) | 300 s | `JOB_TIMEOUT_SECONDS` |
| Retention of uploads and results (0 = keep) | 1,800 s | `SCRATCH_TTL_SECONDS` |
| Upload folder | `backend/scratch` (Docker: `/tmp/weft-scratch`) | `SCRATCH_DIR` |
| Engine used if the client's choice isn't installed | `parasail` | `DEFAULT_ENGINE` |
| Port (Docker image) | 8000 | `PORT` |

Each client IP may start 30 uploads and 10 jobs per minute (fixed). The server runs a single
worker process, because jobs are held in memory.

Exact pairwise alignment scales quadratically with the number of proteins. Use DIAMOND for
larger inputs.

## Data handling

Uploaded files are deleted from the server 30–40 minutes after upload: they are removed once
older than `SCRATCH_TTL_SECONDS` (30 minutes), by a cleanup that runs every 10 minutes and
at startup. Computed results are held in memory only and dropped 30 minutes after their job
finishes, or when the server restarts. Temporary DIAMOND and BLAST+ files are deleted as
soon as the step ends. There is no database. The web server's access log (standard output)
records client IP addresses and request paths, not file contents. Beyond that, figure state
is stored only in the user's browser and in session files the user saves.

## Citation

No publication yet. Until there is one, please cite the repository:
<https://github.com/kciuchcinski/weft>.

## Issues

Bug reports and feature requests: [GitHub Issues](https://github.com/kciuchcinski/weft/issues).

## License

[MIT](LICENSE) © 2026 Karol Ciuchciński
