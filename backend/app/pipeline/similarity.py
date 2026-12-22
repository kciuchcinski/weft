"""Similarity engines. Each returns cross-cluster links with a full metric bundle.

- ``parasail`` — exact pairwise alignment (clinker-style); the default engine.
  ``mode="global"`` gives one identity/similarity per pair (Needleman–Wunsch);
  ``mode="local"`` (Smith–Waterman) emits one link per shared sub-region (HSP)
  carrying its aligned span, so partial similarity — e.g. 100 % identity over half
  the protein — renders as a narrowed ribbon. ``alphabet="dna"`` aligns each
  gene's coding DNA instead of its protein, with the same two modes.
- ``diamond``  — fast DIAMOND all-vs-all blastp; whole-gene links. Needs the binary on PATH.
  Proteins only.
"""

from __future__ import annotations

import math
import re
import shutil
import subprocess
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from app.core.models import Cluster, Link, LinkMetrics
from app.pipeline.errors import InputError, InputTooLarge

try:
    import parasail
except ImportError:  # optional — only the parasail engine needs it
    parasail = None

ENGINES = ("diamond", "parasail")
ALPHABETS = ("protein", "dna")

Progress = Optional[Callable[[float, str], None]]

# Guardrails: exact O(n²·L²) alignment is far more expensive than DIAMOND, so cap
# the work and steer large inputs elsewhere rather than hang.
_MAX_PARASAIL_SEQS = 800  # unique sequences (after dedup)
_MAX_HSPS = 5             # local mode: max sub-regions reported per gene pair

# DIAMOND tabular columns we request (outfmt 6).
_OUTFMT = ["qseqid", "sseqid", "pident", "ppos", "evalue", "bitscore", "qcovhsp", "scovhsp"]

_SENSITIVITY = {
    "fast": [],
    "sensitive": ["--sensitive"],
    "very-sensitive": ["--very-sensitive"],
}


@dataclass(frozen=True)
class _Scoring:
    """Everything the parasail engine needs to know about one alphabet."""

    label: str        # "protein" / "DNA", for messages
    unit: str         # residue unit, for messages
    matrix: object    # parasail substitution matrix
    gap_open: int     # parasail penalties are positive magnitudes
    gap_extend: int
    # Karlin–Altschul parameters for this scoring system (NCBI gapped values). Local
    # mode turns raw SW scores into E-values with them, so short chance matches
    # between unrelated sequences are dropped.
    ka_lambda: float
    ka_k: float
    mask: str         # scores negative against every residue; hides found HSPs
    min_hsp: int      # local mode: ignore trivially short regions (residues)
    max_len: int      # longest sequence the engine accepts (residues)
    # Whether the matrix has positive mismatches, i.e. whether "similarity"
    # (positive-scoring positions) differs from identity at all.
    has_similarity: bool


def _protein_scoring() -> _Scoring:
    # BLOSUM62 with BLASTP-default affine gaps.
    return _Scoring(
        label="protein", unit="aa", matrix=parasail.blosum62,
        gap_open=11, gap_extend=1,
        ka_lambda=0.267, ka_k=0.041,
        mask="*", min_hsp=5, max_len=5000, has_similarity=True,
    )


def _dna_matrix():
    # BLASTN (task blastn) scores: match +2, mismatch −3. N stands for every
    # non-ACGT symbol (see _clean_dna) and for masked positions, so it must score
    # as a mismatch everywhere — N vs N included. parasail would otherwise score
    # it 0, which lets local alignments run straight through masked regions.
    matrix = parasail.matrix_create("ACGTN", 2, -3)
    for i in range(5):
        matrix.set_value(4, i, -3)
        matrix.set_value(i, 4, -3)
    return matrix


_DNA_MATRIX = None


def _dna_scoring() -> _Scoring:
    global _DNA_MATRIX
    if _DNA_MATRIX is None:
        _DNA_MATRIX = _dna_matrix()
    # BLASTN gaps 5/2 charge open + k·extend for a gap of length k (λ = 0.625,
    # K = 0.41 in NCBI's blastn_values_2_3). parasail charges open for the first
    # position and extend for each further one, so the same costs are 7/2.
    return _Scoring(
        label="DNA", unit="nt", matrix=_DNA_MATRIX,
        gap_open=7, gap_extend=2,
        ka_lambda=0.625, ka_k=0.41,
        # Regions under 50 nt are dropped. Each passes the per-pair E-value, but
        # across thousands of gene pairs of non-random (e.g. phage) DNA they turn
        # up often enough to chain unrelated genes into one similarity group: on
        # the bench "Medium" panel a 15 nt minimum left 2 groups where protein local
        # finds 23; 50 nt gives 22. The length cap matches the protein cap's CDS
        # (5,000 codons plus a stop).
        mask="N", min_hsp=50, max_len=3 * 5000 + 3, has_similarity=False,
    )


_NON_ACGT = re.compile(r"[^ACGT]")


def _clean_dna(seq: str) -> str:
    """Uppercase coding DNA with every ambiguity code (and U) folded to N."""
    return _NON_ACGT.sub("N", seq.upper())


def diamond_available() -> bool:
    return shutil.which("diamond") is not None


def _index_genes(clusters: list[Cluster], alphabet: str) -> tuple[dict[str, str], dict[str, int]]:
    """Return {gene_uid: sequence} and {gene_uid: cluster_index} for every gene that
    has a sequence in `alphabet` (its protein, or its coding DNA)."""
    seqs: dict[str, str] = {}
    gene_cluster: dict[str, int] = {}
    for ci, cluster in enumerate(clusters):
        for locus in cluster.loci:
            for gene in locus.genes:
                seq = _clean_dna(gene.dna) if alphabet == "dna" else gene.translation
                if seq:
                    seqs[gene.uid] = seq
                    gene_cluster[gene.uid] = ci
    return seqs, gene_cluster


def _write_fasta(seqs: dict[str, str], path: Path) -> None:
    with path.open("w") as fh:
        for uid, seq in seqs.items():
            fh.write(f">{uid}\n{seq}\n")


def _run_diamond(seqs, gene_cluster, identity_cutoff, evalue_cutoff, sensitivity) -> list[Link]:
    # Keep one (best-bitscore) undirected link per cross-cluster gene pair.
    best: dict = {}
    with tempfile.TemporaryDirectory(prefix="weft_diamond_") as tmp:
        tmp = Path(tmp)
        fasta, db, out = tmp / "proteins.fasta", tmp / "db.dmnd", tmp / "hits.tsv"
        _write_fasta(seqs, fasta)

        subprocess.run(
            ["diamond", "makedb", "--in", str(fasta), "-d", str(db), "--quiet"],
            check=True,
        )
        subprocess.run(
            [
                "diamond", "blastp",
                "-q", str(fasta), "-d", str(db), "-o", str(out),
                "--outfmt", "6", *_OUTFMT,
                "--evalue", str(evalue_cutoff),
                "--max-target-seqs", "0",
                "--quiet",
                *_SENSITIVITY.get(sensitivity, []),
            ],
            check=True,
        )

        with out.open() as fh:
            for line in fh:
                q, s, pident, ppos, evalue, bitscore, qcov, scov = line.rstrip("\n").split("\t")
                if q == s or gene_cluster[q] == gene_cluster[s]:
                    continue  # self / intra-cluster hits are not comparison links
                identity = float(pident) / 100.0
                if identity < identity_cutoff:
                    continue
                bits = float(bitscore)
                key = frozenset((q, s))
                if key not in best or bits > best[key][2]:
                    best[key] = (
                        q,
                        s,
                        bits,
                        LinkMetrics(
                            identity=identity,
                            similarity=float(ppos) / 100.0,
                            coverage=min(float(qcov), float(scov)) / 100.0,
                            bitscore=bits,
                            evalue=float(evalue),
                        ),
                    )

    return [
        Link(uid=str(uuid.uuid4()), query=q, target=s, metrics=metrics)
        for (q, s, _bits, metrics) in best.values()
    ]


def _clamp01(x: float) -> float:
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def _align(fn16, fn32, seq_a: str, seq_b: str, sc: _Scoring):
    """Run a 16-bit parasail alignment, redoing it in 32 bits if the score overflowed.

    16-bit lanes are twice as fast, but long, similar sequences outgrow them (e.g.
    15 kb of +2 matches); a saturated result reports score 0 and garbage
    coordinates rather than failing.
    """
    res = fn16(seq_a, seq_b, sc.gap_open, sc.gap_extend, sc.matrix)
    if res.saturated:
        res = fn32(seq_a, seq_b, sc.gap_open, sc.gap_extend, sc.matrix)
    return res


def _aligned_begins(tb, res) -> tuple[int, int]:
    """0-based first aligned position on the query and on the reference.

    Counted back from the alignment ends over the traceback's residues, not
    taken from parasail's cigar: in a local alignment that starts at the first
    residue of one sequence but not the other, the cigar (parasail 2.6.2, still
    so upstream, see jeffdaily/parasail#97) opens with a gap op covering the
    other sequence's whole unaligned prefix and reports both begins as 0.
    """
    q_used = len(tb.query) - tb.query.count("-")
    r_used = len(tb.ref) - tb.ref.count("-")
    return res.end_query - q_used + 1, res.end_ref - r_used + 1


def _aln_metrics(res, qlen: int, rlen: int, has_similarity: bool = True):
    """Identity/similarity/coverage + aligned span (fractions, N→C) for one alignment.

    Identity and similarity are over the alignment length (columns incl. gaps),
    matching clinker. Similarity is None when the scoring has no positive
    mismatches (DNA), where it would only repeat identity. The span is the
    aligned sub-region on each sequence: full length for a global alignment, the
    matched region for a local one. Returns ``None`` for an empty alignment.
    """
    tb = res.get_traceback()
    comp = tb.comp  # '|' identical, ':' positive substitution, ' ' gap/mismatch
    aln_len = len(comp)
    if aln_len == 0:
        return None
    identical = comp.count("|")
    positive = identical + comp.count(":")
    qb, rb = _aligned_begins(tb, res)
    qe, re_ = res.end_query, res.end_ref  # 0-based inclusive
    qspan, rspan = qe - qb + 1, re_ - rb + 1
    identity = identical / aln_len
    similarity = positive / aln_len if has_similarity else None
    coverage = min(qspan / qlen, rspan / rlen) if qlen and rlen else 0.0
    span = (qb / qlen, (qe + 1) / qlen, rb / rlen, (re_ + 1) / rlen)
    return identity, similarity, coverage, span


def _evalue(score: int, qlen: int, rlen: int, search_space: int, sc: _Scoring) -> float:
    """Karlin–Altschul E-value of a raw local alignment score: K·m·N·e^(−λS).

    As in a BLAST or DIAMOND all-vs-all search, N is the total length of every
    sequence compared (`search_space`), not just the other sequence of the pair.
    Per pair, an E-value cutoff of 1e-3 lets about one chance hit through per
    thousand pairs compared: ~100 on a 500-gene input, which single-linkage
    grouping chains into a few giant groups. m is the shorter sequence, the side
    from which an all-vs-all search finds the hit more significant; it also
    keeps the E-value independent of which sequence is the query.
    """
    return sc.ka_k * min(qlen, rlen) * search_space * math.exp(-sc.ka_lambda * score)


def _local_hsps(
    seq_a: str, seq_b: str, identity_cutoff: float, evalue_cutoff: float, search_space: int, sc: _Scoring
):
    """Non-overlapping significant sub-regions (HSPs) between two sequences.

    Repeated Smith–Waterman with masking: align, record the region, mask the
    matched query residues (with `sc.mask`, which scores negative against every
    residue) so the next pass finds a different region. Bounded by _MAX_HSPS.
    Regions must pass both the identity and E-value cutoffs; the E-value is over
    the whole search (see _evalue). Returns a list of (identity, similarity,
    coverage, span) tuples.
    """
    qlen, rlen = len(seq_a), len(seq_b)
    query = seq_a
    hsps = []
    for _ in range(_MAX_HSPS):
        res = _align(parasail.sw_trace_scan_16, parasail.sw_trace_scan_32, query, seq_b, sc)
        if res.score <= 0:
            break
        m = _aln_metrics(res, qlen, rlen, sc.has_similarity)
        if m is None:
            break
        identity, similarity, coverage, span = m
        qb, rb = _aligned_begins(res.get_traceback(), res)
        qe, re_ = res.end_query, res.end_ref
        # Stop at the first region that's too short (on either sequence) or not
        # significant: remaining regions can only score lower. One below the identity
        # cutoff is only skipped, since a shorter, more similar one may follow.
        if (
            min(qe - qb, re_ - rb) + 1 < sc.min_hsp
            or _evalue(res.score, qlen, rlen, search_space, sc) > evalue_cutoff
        ):
            break
        if identity >= identity_cutoff:
            hsps.append((identity, similarity, coverage, span))
        query = query[:qb] + (sc.mask * (qe - qb + 1)) + query[qe + 1:]
    return hsps


def _run_parasail(
    seqs, gene_cluster, identity_cutoff, evalue_cutoff, mode, alphabet, progress: Progress
) -> list[Link]:
    if parasail is None:
        raise RuntimeError(
            "parasail not installed. Run through the pixi env (e.g. `pixi run dev`) "
            "so the parasail-python dependency is available."
        )
    if mode not in ("global", "local"):
        raise ValueError(f"Unknown parasail mode '{mode}' (expected 'global' or 'local')")
    sc = _dna_scoring() if alphabet == "dna" else _protein_scoring()
    # DIAMOND is the escape hatch for big protein inputs; DNA has none.
    instead = (
        "Compare proteins instead, or upload fewer sequences."
        if alphabet == "dna"
        else "Use the DIAMOND engine for inputs this large."
    )

    # Deduplicate identical sequences: align each unique sequence once, fan the
    # result out to every gene carrying it.
    seq_to_uids: dict[str, list[str]] = {}
    for uid, seq in seqs.items():
        seq_to_uids.setdefault(seq, []).append(uid)
    reps = list(seq_to_uids.keys())

    if len(reps) > _MAX_PARASAIL_SEQS:
        raise InputTooLarge(
            f"Exact {sc.label} alignment handles up to {_MAX_PARASAIL_SEQS} unique "
            f"sequences; {len(reps)} present. {instead}"
        )
    longest = max((len(s) for s in reps), default=0)
    if longest > sc.max_len:
        raise InputTooLarge(
            f"Exact {sc.label} alignment caps sequence length at {sc.max_len:,} {sc.unit}; "
            f"{longest:,} {sc.unit} present. {instead}"
        )

    rep_clusters = [{gene_cluster[u] for u in seq_to_uids[rep]} for rep in reps]
    full_similarity = 1.0 if sc.has_similarity else None

    best: dict = {}   # global mode: best link per gene pair
    links: list[Link] = []  # local mode: one link per HSP per gene pair

    def emit(qa: str, sb: str, identity, similarity, coverage, span):
        metrics = LinkMetrics(identity=identity, similarity=similarity, coverage=coverage)
        qs, qe, ts, te = span
        if mode == "global":
            key = frozenset((qa, sb))
            prev = best.get(key)
            if prev is None or identity > prev[2]:
                best[key] = (qa, sb, identity, metrics, span)
        else:
            links.append(Link(
                uid=str(uuid.uuid4()), query=qa, target=sb, metrics=metrics,
                query_start=_clamp01(qs), query_end=_clamp01(qe),
                target_start=_clamp01(ts), target_end=_clamp01(te),
            ))

    label = f"Aligning ({'DNA, ' if alphabet == 'dna' else ''}{mode})"
    # Local-mode E-values are over the whole search: every sequence compared, as a
    # DIAMOND or BLAST database of these genes would hold them.
    search_space = sum(len(s) for s in seqs.values())

    total = len(reps) * (len(reps) - 1) // 2
    done = 0
    for i in range(len(reps)):
        uids_i = seq_to_uids[reps[i]]
        # Identical sequence shared across clusters → a perfect full-length link.
        if len(rep_clusters[i]) > 1:
            for a in range(len(uids_i)):
                for b in range(a + 1, len(uids_i)):
                    if gene_cluster[uids_i[a]] != gene_cluster[uids_i[b]]:
                        emit(uids_i[a], uids_i[b], 1.0, full_similarity, 1.0, (0.0, 1.0, 0.0, 1.0))
        for j in range(i + 1, len(reps)):
            done += 1
            if progress and done % 200 == 0:
                progress(0.30 + 0.45 * done / max(total, 1), label)
            # Skip pairs with no cross-cluster gene combination (all in one cluster).
            if len(rep_clusters[i] | rep_clusters[j]) == 1:
                continue
            # Align each pair the same way round whatever the file order: the longer
            # sequence as query, ties broken by sequence. The query decides which of
            # several equally scoring alignments parasail returns, and local mode
            # masks only the query between passes, so a domain the query carries
            # twice is found twice; with the order following the files, both came
            # out differently for the same input.
            a, b = reps[i], reps[j]
            swapped = (len(b), b) > (len(a), a)
            if swapped:
                a, b = b, a
            if mode == "global":
                res = _align(parasail.nw_trace_scan_16, parasail.nw_trace_scan_32, a, b, sc)
                m = _aln_metrics(res, len(a), len(b), sc.has_similarity)
                results = [m] if m and m[0] >= identity_cutoff else []
            else:
                results = _local_hsps(a, b, identity_cutoff, evalue_cutoff, search_space, sc)
            if not results:
                continue
            if swapped:  # back to (reps[i], reps[j]) order for the spans
                results = [(ident, sim, cov, (ts, te, qs, qe)) for ident, sim, cov, (qs, qe, ts, te) in results]
            for ua in uids_i:
                for ub in seq_to_uids[reps[j]]:
                    if gene_cluster[ua] == gene_cluster[ub]:
                        continue
                    for (identity, similarity, coverage, span) in results:
                        emit(ua, ub, identity, similarity, coverage, span)

    if mode == "global":
        return [
            Link(
                uid=str(uuid.uuid4()), query=q, target=s, metrics=metrics,
                query_start=sp[0], query_end=sp[1], target_start=sp[2], target_end=sp[3],
            )
            for (q, s, _identity, metrics, sp) in best.values()
        ]
    return links


def compute_links(
    clusters: list[Cluster],
    engine: str = "parasail",
    identity_cutoff: float = 0.3,
    evalue_cutoff: float = 1e-3,
    sensitivity: str = "fast",
    mode: str = "global",
    alphabet: str = "protein",
    progress: Progress = None,
) -> list[Link]:
    if alphabet not in ALPHABETS:
        raise ValueError(f"Unknown alphabet '{alphabet}' (expected one of {ALPHABETS})")
    if engine == "blastn":
        raise ValueError("blastn compares whole records: use regions.compute_regions")
    if engine == "diamond" and alphabet == "dna":
        raise InputError("DIAMOND compares proteins only. Choose Global or Local to compare DNA.")
    seqs, gene_cluster = _index_genes(clusters, alphabet)
    if len(seqs) < 2:
        return []
    if engine == "diamond":
        if not diamond_available():
            raise RuntimeError(
                "DIAMOND binary not found on PATH. Run through the pixi env "
                "(e.g. `pixi run dev`) so the contained env is active."
            )
        return _run_diamond(seqs, gene_cluster, identity_cutoff, evalue_cutoff, sensitivity)
    if engine == "parasail":
        return _run_parasail(seqs, gene_cluster, identity_cutoff, evalue_cutoff, mode, alphabet, progress)
    raise ValueError(f"Unknown engine '{engine}' (expected one of {ENGINES})")
