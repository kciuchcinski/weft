| Size | CDS | Shape | Total aa | Mean aa | Total bp | Protein global | Protein local | DIAMOND | DNA global | DNA local | Whole (BLASTn) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Small | 50 | 5 × 10 | 10,014 | 200 | 32,464 | 0.03 (0.03–0.03) | 0.04 (0.04–0.08) | 0.05 (0.04–0.05) | 0.16 (0.15–0.20) | 0.20 (0.20–0.21) | 0.46 (0.45–0.46) |
| Medium | 200 | 10 × 20 | 39,537 | 198 | 126,606 | 0.47 (0.47–0.50) | 0.54 (0.54–0.55) | 0.11 (0.09–0.14) | 2.59 (2.58–2.63) | 3.10 (3.10–3.14) | 0.48 (0.46–0.49) |
| Large | 800 | 20 × 40 | 144,844 | 181 | 460,221 | 6.36 (6.31–6.38) | 7.22 (7.18–7.25) | 0.30 (0.25–0.37) | 37.4 (37.2–37.9) | 43.2 (42.9–48.7) | 0.52 (0.51–0.88) |
| Very large | 6,000 | 30 × 200 | 1,143,980 | 191 | 3,670,665 | — | — | 3.75 (2.18–4.42) | — | — | 2.71 (2.69–3.23) |

Median wall-clock seconds over 5 runs (range in brackets), after one warmup run, measured against the Weft API 1.1.0 on the same machine. Each run is one complete job (parse, align, group, order, result download); upload not timed. Protein and DNA global/local use parasail on a single thread (DNA: each CDS's coding sequence); DIAMOND (blastp, default sensitivity) uses all logical CPUs; whole-sequence runs BLASTn megablast on whole records with up to 4 threads. Default cutoffs: identity ≥ 0.3 (protein) or ≥ 0.6 (DNA), E ≤ 1e-3. — : above Weft's 800-sequence limit for exact alignment.

- Apple M5, 4 performance + 6 efficiency cores, 16 GB RAM, macOS 27.3, on battery

Inputs: the first n CDS of each of the first k genomes of NC_000866.4, NC_004928.1, NC_010105.1, NC_014595.1, NC_028686.1, NC_020416.1, NC_048849.1, NC_027331.1, NC_014662.1, NC_019909.1, NC_041996.1, NC_015250.1, NC_028940.1, NC_055743.1, NC_008515.1, NC_018855.1, NC_012741.1, NC_014792.1, NC_031087.1, NC_026607.2, NC_070776.1, NC_028857.1, NC_023561.1, NC_028820.1, NC_055728.1, NC_012635.1, NC_024124.2, NC_014260.1, NC_028894.1, NC_031095.1 (NCBI RefSeq, Tevenvirinae).
