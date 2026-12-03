"""Whole-sequence comparison: BLASTn between whole records, EasyFig-style.

Gene-based modes link one gene to another. This one aligns each record's entire
nucleotide sequence, intergenic DNA included, against every record in the other
clusters, and returns the shared regions in bp (``RegionLink``). BLASTn searches
both strands, so inversions come back as ``strand = -1`` regions.

Groups, colouring, synteny ordering and the gene inspector all work on gene pairs.
``gene_links_from_regions`` therefore maps each region onto the coding genes it
covers on both sides, so those features keep working in this mode.
"""

from __future__ import annotations

import bisect
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from app.core.models import Cluster, Gene, Link, LinkMetrics, RegionLink
from app.pipeline.errors import InputError

Progress = Optional[Callable[[float, str], None]]

# Shortest region reported. Same reasoning as the DNA local mode's 50 nt minimum:
# shorter matches pass the E-value often enough, across many record pairs, to tie
# unrelated genes together.
MIN_REGION_BP = 50
# Most regions kept (the best by bitscore). Repeats and IS elements can produce
# many thousands of hits, which would swamp the figure and the session file.
MAX_REGIONS = 20_000
# A region must cover at least this much of both genes for them to count as a
# similar gene pair, so a hit that just clips the end of a gene doesn't link it.
MIN_GENE_OVERLAP_BP = 50

# BLASTn tasks offered for whole-sequence comparison, most to least sensitive:
# blastn (word size 11) finds divergent matches; dc-megablast (discontiguous
# words) sits between; megablast (word size 28) is fastest and keeps only close
# matches, which is what figures made with BLAST's own default show.
BLAST_TASKS = ("blastn", "dc-megablast", "megablast")
DEFAULT_BLAST_TASK = "blastn"

_OUTFMT = "6 qseqid sseqid pident length qstart qend sstart send evalue bitscore"


def blastn_available() -> bool:
    return shutil.which("blastn") is not None and shutil.which("makeblastdb") is not None


@dataclass
class _Record:
    uid: str
    cluster: int
    seq: str


def _records(clusters: list[Cluster]) -> list[_Record]:
    return [
        _Record(locus.uid, ci, locus.seq)
        for ci, cluster in enumerate(clusters)
        for locus in cluster.loci
        if locus.seq
    ]


def _run(cmd: list[str], log: Path, progress: Progress, fraction: float, message: str) -> None:
    """Run a BLAST+ command, reporting progress while it works. The job's progress
    callback raises on cancel or timeout; the process is then killed rather than
    left running in the background. stderr goes to a file, since a pipe nobody
    reads until exit can fill up and stall the process."""
    with log.open("w") as err:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=err)
        try:
            while proc.poll() is None:
                if progress:
                    progress(fraction, message)
                time.sleep(0.2)
        except BaseException:
            proc.kill()
            proc.wait()
            raise
    if proc.returncode != 0:
        lines = log.read_text().strip().splitlines()
        raise RuntimeError(f"{cmd[0]} failed: {lines[-1] if lines else f'exit {proc.returncode}'}")


def compute_regions(
    clusters: list[Cluster],
    identity_cutoff: float = 0.6,
    evalue_cutoff: float = 1e-3,
    progress: Progress = None,
    task: str = DEFAULT_BLAST_TASK,
) -> list[RegionLink]:
    """Shared regions between records of different clusters, via BLASTn run with
    `task` (one of BLAST_TASKS)."""
    if task not in BLAST_TASKS:
        raise InputError(f"Unknown BLASTn task '{task}'. Choose one of: {', '.join(BLAST_TASKS)}.")
    records = _records(clusters)
    if len({r.cluster for r in records}) < 2:
        raise InputError(
            "Whole-sequence comparison needs the nucleotide sequence of at least two "
            "files. Records without a sequence (e.g. CONTIG-only GenBank) can't take part."
        )
    if not blastn_available():
        raise RuntimeError(
            "BLAST+ (blastn) not found on PATH. Run through the pixi env "
            "(e.g. `pixi run dev`) so the contained env is active."
        )

    hits: list[tuple[float, RegionLink]] = []
    with tempfile.TemporaryDirectory(prefix="weft_blastn_") as tmp:
        tmp = Path(tmp)
        fasta, db, out = tmp / "records.fasta", tmp / "db", tmp / "hits.tsv"
        with fasta.open("w") as fh:
            for i, r in enumerate(records):
                fh.write(f">r{i}\n{r.seq}\n")

        _run(
            ["makeblastdb", "-in", str(fasta), "-dbtype", "nucl", "-out", str(db)],
            tmp / "makeblastdb.log", progress, 0.32, "Indexing sequences (BLASTn)",
        )
        _run(
            [
                "blastn",
                "-task", task,
                "-query", str(fasta), "-db", str(db), "-out", str(out),
                "-outfmt", _OUTFMT,
                "-evalue", str(evalue_cutoff),
                "-max_target_seqs", str(max(len(records), 1)),
                "-num_threads", str(max(1, min(4, os.cpu_count() or 1))),
            ],
            tmp / "blastn.log", progress, 0.40, f"Comparing {len(records)} sequences (BLASTn, {task})",
        )

        with out.open() as fh:
            for line in fh:
                q, s, pident, _length, qstart, qend, sstart, send, evalue, bitscore = (
                    line.rstrip("\n").split("\t")
                )
                qi, si = int(q[1:]), int(s[1:])
                # Each pair is searched in both directions; keep one. Hits within a
                # cluster are not comparisons.
                if qi >= si or records[qi].cluster == records[si].cluster:
                    continue
                identity = float(pident) / 100.0
                if identity < identity_cutoff:
                    continue
                q0, q1 = int(qstart) - 1, int(qend)
                s_a, s_b = int(sstart), int(send)
                strand = 1 if s_a <= s_b else -1
                t0, t1 = min(s_a, s_b) - 1, max(s_a, s_b)
                if min(q1 - q0, t1 - t0) < MIN_REGION_BP:
                    continue
                bits = float(bitscore)
                hits.append((
                    bits,
                    RegionLink(
                        uid=str(uuid.uuid4()),
                        query=records[qi].uid,
                        target=records[si].uid,
                        query_start=q0, query_end=q1,
                        target_start=t0, target_end=t1,
                        strand=strand,
                        metrics=LinkMetrics(identity=identity, bitscore=bits, evalue=float(evalue)),
                    ),
                ))

    hits.sort(key=lambda h: -h[0])
    return [r for _bits, r in hits[:MAX_REGIONS]]


# ---- Regions → gene pairs ---------------------------------------------------------


class _LocusGenes:
    """Coding genes of one locus, searchable by position."""

    def __init__(self, genes: list[Gene]) -> None:
        self.genes = sorted((g for g in genes if g.dna or g.translation), key=lambda g: g.start)
        self.starts = [g.start for g in self.genes]
        self.max_len = max((g.end - g.start for g in self.genes), default=0)

    def overlapping(self, lo: float, hi: float) -> list[Gene]:
        first = bisect.bisect_left(self.starts, lo - self.max_len)
        last = bisect.bisect_left(self.starts, hi)
        return [g for g in self.genes[first:last] if g.end > lo]


@dataclass
class _Pair:
    query: Gene
    target: Gene
    # Matched intervals (bp) on each gene, and their identities.
    q_spans: list[tuple[float, float]] = field(default_factory=list)
    t_spans: list[tuple[float, float]] = field(default_factory=list)
    weighted_identity: float = 0.0
    matched_bp: float = 0.0


def _union_length(spans: list[tuple[float, float]]) -> float:
    total, end = 0.0, float("-inf")
    for a, b in sorted(spans):
        if b <= end:
            continue
        total += b - max(a, end)
        end = b
    return total


def _gene_fraction(g: Gene, a: float, b: float) -> tuple[float, float]:
    """bp interval → fractions along the gene read 5'→3' on its coding strand."""
    length = max(1, g.end - g.start)
    if g.strand < 0:
        return (g.end - b) / length, (g.end - a) / length
    return (a - g.start) / length, (b - g.start) / length


def gene_links_from_regions(clusters: list[Cluster], regions: list[RegionLink]) -> list[Link]:
    """Gene pairs covered by the regions, one link per pair.

    Each region maps its query span linearly onto its target span (reversed for
    an inverted region). A pair needs MIN_GENE_OVERLAP_BP on both genes, and the
    two genes must read the same way through the match: a direct region pairs
    same-strand genes, an inverted one opposite-strand genes. Identity is the
    matched-length-weighted mean of the covering regions' identities; coverage is
    the matched share of the less-covered gene, as in the gene-based modes.
    """
    loci = {locus.uid: _LocusGenes(locus.genes) for c in clusters for locus in c.loci}
    pairs: dict[tuple[str, str], _Pair] = {}

    for r in regions:
        q_genes, t_genes = loci.get(r.query), loci.get(r.target)
        if not q_genes or not t_genes:
            continue
        q_len, t_len = r.query_end - r.query_start, r.target_end - r.target_start
        scale = t_len / q_len

        def to_target(p: float) -> float:
            off = (p - r.query_start) * scale
            return r.target_start + off if r.strand > 0 else r.target_end - off

        def to_query(p: float) -> float:
            off = (p - r.target_start) if r.strand > 0 else (r.target_end - p)
            return r.query_start + off / scale

        for ga in q_genes.overlapping(r.query_start, r.query_end):
            a, b = max(ga.start, r.query_start), min(ga.end, r.query_end)
            if b - a < MIN_GENE_OVERLAP_BP:
                continue
            ta, tb = sorted((to_target(a), to_target(b)))
            for gb in t_genes.overlapping(ta, tb):
                if ga.strand and gb.strand and ga.strand * gb.strand != r.strand:
                    continue
                c, d = max(gb.start, ta), min(gb.end, tb)
                if d - c < MIN_GENE_OVERLAP_BP:
                    continue
                qa, qb = sorted((to_query(c), to_query(d)))
                pair = pairs.setdefault((ga.uid, gb.uid), _Pair(ga, gb))
                pair.q_spans.append((qa, qb))
                pair.t_spans.append((c, d))
                pair.weighted_identity += (r.metrics.identity or 0.0) * (d - c)
                pair.matched_bp += d - c

    links: list[Link] = []
    for p in pairs.values():
        q_cov = _union_length(p.q_spans) / max(1, p.query.end - p.query.start)
        t_cov = _union_length(p.t_spans) / max(1, p.target.end - p.target.start)
        q0, q1 = _gene_fraction(p.query, min(a for a, _ in p.q_spans), max(b for _, b in p.q_spans))
        t0, t1 = _gene_fraction(p.target, min(a for a, _ in p.t_spans), max(b for _, b in p.t_spans))
        clamp = lambda x: min(1.0, max(0.0, x))  # noqa: E731
        links.append(
            Link(
                uid=str(uuid.uuid4()),
                query=p.query.uid,
                target=p.target.uid,
                metrics=LinkMetrics(
                    identity=p.weighted_identity / p.matched_bp,
                    coverage=clamp(min(q_cov, t_cov)),
                ),
                query_start=clamp(q0), query_end=clamp(q1),
                target_start=clamp(t0), target_end=clamp(t1),
            )
        )
    return links
