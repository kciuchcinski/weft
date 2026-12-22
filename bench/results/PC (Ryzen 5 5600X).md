| Size | CDS | Shape | Total aa | Mean aa | Total bp | Protein global | Protein local | DIAMOND | DNA global | DNA local | Whole (BLASTn) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Small | 50 | 5 × 10 | 10,014 | 200 | 32,464 | 0.04 (0.04–0.05) | 0.05 (0.05–0.05) | 0.08 (0.08–0.08) | 0.13 (0.11–0.18) | 0.14 (0.14–0.14) | 0.42 (0.41–0.42) |
| Medium | 200 | 10 × 20 | 39,537 | 198 | 126,606 | 0.58 (0.57–0.61) | 0.63 (0.62–0.63) | 0.12 (0.12–0.16) | 1.82 (1.80–1.83) | 1.97 (1.95–1.98) | 0.43 (0.42–0.47) |
| Large | 800 | 20 × 40 | 144,844 | 181 | 460,221 | 7.76 (7.70–7.77) | 8.32 (8.23–8.37) | 0.32 (0.30–0.42) | 25.8 (25.8–26.0) | 26.9 (26.8–27.0) | 0.50 (0.50–0.69) |
| Very large | 6,000 | 30 × 200 | 1,143,980 | 191 | 3,670,665 | — | — | 3.24 (3.16–3.53) | — | — | 3.12 (2.33–3.24) |

Median wall-clock seconds over 5 runs (range in brackets), after one warmup run, measured against the Weft API 1.1.0 on the same machine. Each run is one complete job (parse, align, group, order, result download); upload not timed. Protein and DNA global/local use parasail on a single thread (DNA: each CDS's coding sequence); DIAMOND (blastp, default sensitivity) uses all logical CPUs; whole-sequence runs BLASTn megablast on whole records with up to 4 threads. Default cutoffs: identity ≥ 0.3 (protein) or ≥ 0.6 (DNA), E ≤ 1e-3. — : above Weft's 800-sequence limit for exact alignment.

- AMD Ryzen 5 5600X 6-Core Processor, 12 logical CPUs, 16 GB RAM, Linux 7.3.7-2-cachyos, Linux

Inputs: the first n CDS of each of the first k genomes of NC_000866.4, NC_004928.1, NC_010105.1, NC_014595.1, NC_028686.1, NC_020416.1, NC_048849.1, NC_027331.1, NC_014662.1, NC_019909.1, NC_041996.1, NC_015250.1, NC_028940.1, NC_055743.1, NC_008515.1, NC_018855.1, NC_012741.1, NC_014792.1, NC_031087.1, NC_026607.2, NC_070776.1, NC_028857.1, NC_023561.1, NC_028820.1, NC_055728.1, NC_012635.1, NC_024124.2, NC_014260.1, NC_028894.1, NC_031095.1 (NCBI RefSeq, Tevenvirinae).
