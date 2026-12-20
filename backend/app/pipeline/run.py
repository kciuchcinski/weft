"""Pipeline orchestrator: parse → similarity → grouping → ordering → FigureData."""

from __future__ import annotations

from collections.abc import Collection
from typing import Callable, Optional

from app.config import settings
from app.core.models import AlignmentInfo, Cluster, FigureData
from app.pipeline.errors import InputError, InputTooLarge
from app.pipeline.grouping import build_groups
from app.pipeline.ordering import order_clusters
from app.pipeline.parse import parse_files
from app.pipeline.regions import BLAST_TASK, compute_regions, gene_links_from_regions
from app.pipeline.similarity import compute_links

Progress = Optional[Callable[[float, str], None]]


def enforce_limits(clusters: list[Cluster], alphabet: str = "protein", whole: bool = False) -> None:
    """Reject oversized input before the expensive alignment step runs.

    Guards are conservative for an open, hosted beta where uploads are
    uncontrolled and the default engine (parasail) is exact O(N²) pairwise. The
    per-sequence limit applies to whatever is aligned: proteins, or coding DNA.
    Whole-sequence mode aligns records rather than genes, so it is capped on total
    sequence length instead.
    """
    if len(clusters) > settings.max_clusters:
        raise InputTooLarge(
            f"{len(clusters)} clusters exceeds the limit of {settings.max_clusters}. "
            "Upload fewer files or split the job."
        )

    gene_count = 0
    longest = 0
    for c in clusters:
        for locus in c.loci:
            for g in locus.genes:
                gene_count += 1
                longest = max(longest, len(g.dna if alphabet == "dna" else g.translation))
    if gene_count > settings.max_total_genes:
        raise InputTooLarge(
            f"{gene_count} genes exceeds the limit of {settings.max_total_genes}. "
            "Reduce the number or size of input clusters."
        )
    if whole:
        total_bp = sum(len(locus.seq) for c in clusters for locus in c.loci)
        if total_bp > settings.max_total_bp:
            raise InputTooLarge(
                f"{total_bp:,} bp of sequence exceeds the whole-sequence limit of "
                f"{settings.max_total_bp:,} bp. Upload fewer or shorter records."
            )
        return
    if longest > settings.max_sequence_length:
        raise InputTooLarge(
            f"A sequence of {longest} {'nt' if alphabet == 'dna' else 'residues'} exceeds "
            f"the per-sequence limit of {settings.max_sequence_length}."
        )


def _keep_files_together(ordered: list[Cluster], parsed: list[Cluster]) -> list[Cluster]:
    """Gather the records of each split file at its first member's position, in file
    order. Synteny ordering would otherwise scatter a draft assembly's contigs."""
    by_file: dict[str, list[Cluster]] = {}
    for c in parsed:
        if "source_file" in c.metadata:
            by_file.setdefault(c.metadata["source_file"], []).append(c)
    out: list[Cluster] = []
    emitted: set[str] = set()
    for c in ordered:
        source = c.metadata.get("source_file")
        if source is None:
            out.append(c)
        elif source not in emitted:
            emitted.add(source)
            out.extend(by_file[source])
    return out


def run_pipeline(
    paths: list[str],
    engine: str = "parasail",
    mode: str = "global",
    alphabet: str = "protein",
    identity_cutoff: float = 0.3,
    evalue_cutoff: float = 1e-3,
    as_separate_clusters: bool = False,
    separate_records: Collection[str] = (),
    progress: Progress = None,
) -> FigureData:
    def report(fraction: float, message: str) -> None:
        if progress:
            progress(fraction, message)

    report(0.05, "Parsing input files")
    clusters = parse_files(
        paths, as_separate_clusters=as_separate_clusters, separate_records=separate_records
    )
    whole = engine == "blastn"
    if whole and alphabet != "dna":
        raise InputError("Whole-sequence comparison compares DNA. Choose Compare → DNA.")
    enforce_limits(clusters, alphabet, whole=whole)

    regions = []
    if whole:
        # The task is fixed; record it so the figure says how it was made.
        mode = BLAST_TASK
        regions = compute_regions(
            clusters, identity_cutoff=identity_cutoff, evalue_cutoff=evalue_cutoff, progress=progress
        )
        report(0.70, f"Mapping {len(regions)} matching regions onto genes")
        links = gene_links_from_regions(clusters, regions)
    else:
        gene_count = sum(len(locus.genes) for c in clusters for locus in c.loci)
        what = "DNA" if alphabet == "dna" else "proteins"
        report(0.30, f"Aligning {gene_count} genes ({engine}, {what})")
        links = compute_links(
            clusters,
            engine=engine,
            mode=mode,
            alphabet=alphabet,
            identity_cutoff=identity_cutoff,
            evalue_cutoff=evalue_cutoff,
            progress=progress,
        )

    report(0.75, "Building similarity groups")
    groups = build_groups(links, threshold=identity_cutoff)

    report(0.90, "Ordering clusters")
    order = order_clusters(clusters, links, groups)
    ordered = _keep_files_together([clusters[i] for i in order], clusters)

    report(1.0, "Done")
    return FigureData(
        schemaVersion=1,
        clusters=ordered,
        links=links,
        regions=regions,
        groups=groups,
        alignment=AlignmentInfo(
            engine=engine,
            mode=mode if engine in ("parasail", "blastn") else None,
            alphabet=alphabet,
            identity_cutoff=identity_cutoff,
            # Global alignment has no E-value; local alignment filters its regions by one.
            evalue_cutoff=(
                evalue_cutoff if engine in ("diamond", "blastn") or (engine == "parasail" and mode == "local") else None
            ),
        ),
    )
