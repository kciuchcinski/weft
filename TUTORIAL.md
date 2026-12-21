# Weft tutorial

This tutorial rebuilds the example figure from the raw GenBank files, step by step, and then
tries the other comparison modes on the same data. It takes about 15 minutes. The input files
are in [`examples/OXA-232/input/`](examples/OXA-232/input/), and the finished session and figure
are in [`examples/OXA-232/Figure1/`](examples/OXA-232/Figure1/).

The dataset holds four complete ColKP3-type plasmids carrying *bla*OXA-232. They are the
same 6,141 bp sequence, deposited with different start positions. A fifth file is a draft
assembly in which the same plasmid is split across three contigs. See
[`examples/OXA-232/README.md`](examples/OXA-232/README.md) for accessions and how the records
were chosen.

The [README](README.md) explains the methods, parameters and output formats in full. This
tutorial links to it where needed.

## The screen

- **Top bar.** Left: the panel toggle, the method behind the figure on screen (e.g.
  *(CDS · AA · Global)*) and what is loaded. Right: undo and redo, **New**, **Open session…**,
  **Save session** and **Export**.
- **Control panel** (left), with five tabs: **Data**, **Sequences**, **Links**, **Colours**
  and **Style**. **Show explanations**, at the bottom of each tab, turns the help text on or off.
  The footer shows the Weft version.
- **Canvas** (right). The buttons at its bottom right are **?** (all shortcuts), zoom out,
  fit and zoom in.

**⌘K** (Ctrl+K on Windows and Linux) searches every action and setting, and jumps to the
control.

## 1. Look at the finished example

1. Click **Load example → OXA-232 plasmids figure**. The button is on the start screen and in
   the Data tab. This opens a saved session; nothing is recomputed.
2. Move around: drag the background or scroll to pan, ⌘/Ctrl + scroll (or pinch) to zoom,
   `0` to fit the whole figure.
3. Hover over a gene for a short annotation summary, or over a ribbon for the two genes it
   joins and its metrics.
4. Click a gene to open the **gene inspector**. It shows the gene's position and length, its
   similarity group, all of its annotation qualifiers, and its similar proteins with their
   metrics. Click one of those proteins to jump to it. At the bottom, **Copy sequence** and
   **Copy FASTA** copy the protein. `Esc` closes the inspector.

When you're done, click **New** in the top bar to clear the canvas. The toast that appears
offers **Undo**, as does ⌘Z.

## 2. Load the files and run the alignment

1. Click **Load example → OXA-232 plasmids – stage files**. This stages the five input files
   without running anything. With your own data, drop the files anywhere on the window, or
   use **Choose files…** or **Add folder…**.
2. The start screen now reads *5 files ready to align*. Open the **Data** tab: under
   **Input files**, every GenBank file has a **Split records** box. Tick it for
   `NZ_RJTR01_YDC775-9.gbk`. Each of that file's three contigs then becomes a sequence of
   its own, which you can move and reverse separately. Without it, the whole file is one
   sequence, and its contigs are never compared with each other.
3. Under **Alignment (next run)**, keep the defaults: **Compare** = *CDS · AA*, **Alignment
   method** = *Global — Needleman–Wunsch*, **Identity cutoff** = 0.3. The cutoff decides
   which links are kept and how genes are grouped into similarity groups.
4. Click **Run alignment on 5 files** at the bottom of the Data tab, or **Run alignment** on
   the start screen, or press ⌘↵.

The figure appears with 7 sequences and 38 genes, and the panel switches to the
**Sequences** tab. Rows are ordered by shared gene content and gene order. The three contigs
start together in one row, named *file · record*. Names of sequences that share a row can
overlap; double-click a name on the canvas to give it a shorter one. The example uses
`pIsolateE_B`, `NZ_RJTR01000007` and so on.

The files stay staged after the run. The method and cutoffs apply only to the next run: when
they differ from the figure on screen, the Data tab says *Settings differ from the figure* and
the run button becomes **Re-run on 5 files**. A saved session doesn't keep the input
sequences, so to re-run a session, add its files again.

## 3. Line up the circular plasmids

The complete plasmids start at different positions, so the same genes sit in different
places in each row.

1. In **Sequences → Sequence list**, click the ring icon next to a sequence to mark it as
   circular. This lets you move its origin; it doesn't draw a circular map. **Mark all
   circular** and **Mark all linear** act on every sequence at once.
2. **‹** and **›** appear next to each circular sequence. They shift its displayed origin
   back or forward by one CDS; the number between them is the current shift. Shift until each
   row starts with the replication protein (Rep, blue in the example). The example shifts
   `OY978238` and `pUCLAOXA232-1` back by one (−1), so their last CDS is drawn first. The
   arrow icon restores one sequence's original origin, and **Reset origins** restores them all.
3. To check, double-click a gene, e.g. OXA-232. The matching genes in every other row are
   lined up under it.

## 4. Arrange the rows

1. Each sequence has a **⠿** handle on the canvas, left of its name. Drag it sideways to
   slide the sequence along its row, or up and down to move it into another row. The example
   uses the order `pIsolateE_B`; the three contigs; `pKPN20-5`; `OY978238`;
   `pUCLAOXA232-1`.
2. **⇄**, next to the handle or in the Sequence list, reverses a sequence. Reverse
   `NZ_RJTR01000007` so its genes point the same way as in the other rows.
3. Untick a sequence in the Sequence list to leave it out of the figure and every export.
   Its links are kept; **Show all** brings hidden sequences back to their rows.
4. **Sequences → Layout** sets the **Scale (px/kb)** and **Row spacing** (85 and 35 in the
   example). **Prevent sequence overlap** stops sequences in one row from sliding over each
   other. **Manually adjust spacing** adds a slider per row for extra space above it, e.g. for
   text you'll add after export. **Reset positions** undoes every sideways slide.

Ribbons are drawn only between **adjacent rows**. Every sequence was still compared with
every other one, so moving rows changes which ribbons you see, not the results. The gene
inspector and the CSV exports list all links.

Every edit can be undone with ⌘Z / Ctrl+Z (redo: ⇧⌘Z / Ctrl+Shift+Z), or with the arrows in
the top bar.

## 5. Filter and style the links

**Links → Filtering** controls which ribbons are drawn:

- **Metric**: identity, similarity or coverage (plus bitscore and E-value for DIAMOND). The
  text below the menu defines the selected metric.
- **Hide links below**: hides ribbons under that value of the metric. The example uses 0.3.
- **Minimum matching region**: hides short matches. It appears only for Local and
  whole-sequence figures.
- **Show all** clears these filters.

These filters change only what is drawn. Similarity groups, and so the group colours, come
from the identity cutoff of the run. To change them, re-run with another cutoff.

**Links → Appearance** switches ribbons on or off and sets their opacity. Its other options:

- **Use gene colours**: colour each ribbon like its genes.
- **Draw straight links**: straight ribbons instead of curves.
- **Show identity values**: print the metric's value on each ribbon.
- **Show identity key**: a key to the ribbon shading, beside the scale bar. It needs *Use
  gene colours* off.
- **Use aligned region only**: Local figures only. It narrows each ribbon to the part of each
  gene that matched.

## 6. Colour the genes

**Colours → Colour mapping → Colour by** has four modes:

- **Group**: one colour per similarity group. In the list below, type in a group's name to
  rename it, and click its swatch to pick a colour. Names appear in the figure legend.
- **Sequence**: one colour per sequence.
- **Field**: colour by an annotation qualifier, chosen under **GenBank field**, e.g.
  `product`. For GFF input, the fields are the GFF attributes.
- **Custom**: groups you build by hand. The example uses this mode, with nine groups (Rep,
  VbhA antitoxin, MobC, Relaxase, MbeB, MbeD, OXA-232, EreA and Hypothetical protein). To
  build one:
  1. Click **+ New group** and type its name.
  2. Click the ○ dot beside it. It turns to ●, and the group is now active.
  3. Click genes on the canvas to add them or take them out. Each gene belongs to at most one
     group.
  4. Click the dot again to stop. While a group is active, right-click a gene to open the
     inspector.

**Palette** sets the colour scheme for the first three modes. **Reset colours** drops every
colour you picked by hand. **Save colours…** writes the label-to-colour mapping to a CSV, and
**Load colours…** applies one to another figure.

**Colours → Legend** shows or hides the legend and sets its text size, entry spacing and
maximum number of entries. Entries beyond the maximum are combined into *Other*; 0 shows them
all.

## 7. Style the figure

The **Style** tab covers the rest:

- **Genes & backbone**: gene shape (triangle, arrow, rounded block or box), height,
  arrow-tip length, outline, and the backbone line.
- **Sequence names**: size, position (above or beside the sequence), side, and whether names
  stay pinned to the canvas edge while you pan. The example uses text size 16.
- **Gene labels**: off by default. *Auto* shows labels when zoomed in far enough; *Always*
  shows them all. You can also set the qualifier used as the label, which genes get one,
  position, rotation and size.
- **Scale bar & background**.

**Reset all style settings** restores the defaults of this tab and of the Links-tab
appearance, legend and layout settings (scale, row spacing).

## 8. Save and export

- **Save session** (⌘S) downloads the whole figure as a `.json` file: data, layout, colours
  and style. **Open session…** (⌘O), or dropping the file onto the window, reopens it on any
  computer. The current session is also autosaved in your browser and restored on your next
  visit, but browser storage is easily cleared, so save files for anything you want to keep.
- **Export → SVG** (⌘⇧E) saves an editable vector figure for Inkscape, Illustrator or
  Affinity Designer. **Export → PNG** saves the same figure at 2× resolution.
- **Export → Alignment table** saves every link as CSV, with gene, record and sequence names
  and all metrics. **Similarity matrix** saves the number of links between each pair of
  sequences. The README lists the [columns](README.md#output).

Compare your figure with
[`examples/OXA-232/Figure1/Figure_1.svg`](examples/OXA-232/Figure1/Figure_1.svg).

## 9. Try the other comparisons

The five files are still staged, so you can re-run them with another method. A run
replaces the figure. It starts a fresh layout, drops custom colour groups and clears the undo
history, so **save a session first** to keep the figure you have made.

**Whole sequence.** In **Data → Alignment (next run)**, set **Compare** to *Whole seq.* The
method is fixed to *Megablast — BLAST+ blastn*. The identity cutoff moves to 0.6, and a **Max
E-value** menu appears (default 1e-3). Click **Re-run on 5 files**.

- Ribbons now join matching stretches of DNA, intergenic regions included, rather than genes.
- Grey ribbons read the same way in both rows. Blue ribbons cross over, marking an inversion
  as the rows are drawn. The contig `NZ_RJTR01000007` lies on the opposite strand to the
  plasmids: reverse it with ⇄ and watch its ribbons change colour.
- The complete plasmids are rotations of one sequence, so each pair shares two regions, split
  where one record's origin falls.
- Genes aren't coloured in this mode, so the Colours tab is switched off.

This mode is experimental and finds only close matches (about 75–80% identity and above).

**Local alignment.** Set **Compare** back to *CDS · AA* and **Alignment method** to *Local —
Smith–Waterman*, then re-run. Local alignment finds proteins that share only part of their
sequence and draws one ribbon per matching region. Turn on **Links → Use aligned region
only** to see where on each gene the match lies. These plasmids are near-identical, so the
figure changes little; Local matters for divergent proteins that share domains.

**Coding DNA.** *CDS · NT* aligns each gene's coding sequence instead of its protein. These
plasmids are identical, so it looks the same here; between closely related strains it shows
substitutions that leave the protein unchanged.

[Comparison modes](README.md#comparison-modes) in the README summarises what each mode
compares.

## Using your own data

- **Formats.** GenBank files, or GFF3/GTF files each paired with a nucleotide FASTA file of
  the same base name (e.g. `phage1.gff3` + `phage1.fna`). Genes are taken from `CDS`
  features. See [Input](README.md#input).
- **One file = one sequence**, unless **Split records** is ticked for that file. Tick it for
  draft assemblies, so contigs can be placed and reversed individually and compared with
  each other.
- **Choosing a method.** Start with Global on proteins. Use Local for partial matches, DIAMOND
  for more than 800 distinct proteins, coding DNA for near-identical sequences, and whole
  sequence for intergenic DNA and inversions. The
  [comparison table](README.md#comparison-modes) summarises the differences.
- **Limits.** By default a job may hold up to 100 sequences, 6,000 genes and 50 MB of files,
  and may run for 5 minutes. A hosted instance may set different limits. On your own computer
  you can raise them ([Limits](README.md#limits)).
- **Your data.** Uploaded files are deleted from the server 30–40 minutes after upload, and
  results 30 minutes after the job finishes. The figure stays in your browser and in session
  files you save. See [Data handling](README.md#data-handling).
  For confidential data, run Weft locally
  ([Local installation with Docker](README.md#local-installation-with-docker)).

## Reporting a problem

Questions and bug reports go to [GitHub Issues](https://github.com/kciuchcinski/weft/issues).
A useful report includes:

- the Weft version, shown at the bottom of the control panel;
- your browser and operating system;
- what you did, what you expected and what happened;
- the input files or, if the problem appears after alignment, the session file (**Save
  session**). A session contains your protein sequences and annotations. If the data can't be
  shared, a smaller public example that shows the same problem is enough.

Pull requests are welcome. Please run the backend tests and the frontend build (see
[Installation](README.md#installation)) before submitting one.
