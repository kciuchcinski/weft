"""Serialisable domain model — the figure JSON contract."""

from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field

Alphabet = Literal["protein", "dna"]


class Gene(BaseModel):
    uid: str
    label: str
    names: dict[str, str] = {}
    start: int
    end: int
    strand: int
    translation: str = ""
    # Coding nucleotide sequence (5'→3' on the coding strand, joins spliced), used
    # only by DNA alignment. Kept server-side: excluded from every dump, so the
    # figure JSON and saved sessions don't carry ~3× the protein sequence per gene.
    dna: str = Field(default="", exclude=True)


class Locus(BaseModel):
    uid: str
    name: str
    start: int
    end: int
    genes: list[Gene] = []
    # The record's whole nucleotide sequence, used only by whole-sequence (BLASTn)
    # comparison. Server-side, like Gene.dna: excluded from every dump.
    seq: str = Field(default="", exclude=True)


class Cluster(BaseModel):
    uid: str
    name: str
    loci: list[Locus] = []
    metadata: dict[str, str] = {}


class LinkMetrics(BaseModel):
    """Full metric bundle per link; the UI picks the active one live."""

    identity: Optional[float] = None
    similarity: Optional[float] = None
    coverage: Optional[float] = None
    bitscore: Optional[float] = None
    evalue: Optional[float] = None
    jaccard: Optional[float] = None


class Link(BaseModel):
    uid: str
    query: str  # gene uid
    target: str  # gene uid
    metrics: LinkMetrics
    # Aligned sub-region on each protein, as fractions [0,1] of protein length
    # measured N→C terminus. Present for local (partial-similarity) alignments so
    # the figure can anchor the ribbon to just the matched region; None for
    # whole-gene links (DIAMOND, global alignment) which span the full protein.
    query_start: Optional[float] = None
    query_end: Optional[float] = None
    target_start: Optional[float] = None
    target_end: Optional[float] = None


class RegionLink(BaseModel):
    """A shared stretch of sequence between two records (whole-sequence mode).

    Unlike Link, it joins loci, not genes, and places the match in bp. Coordinates
    are 0-based, half-open, on each record's own forward strand. strand = -1 marks
    an inverted match: the query region pairs with the reverse complement of the
    target region, so query_start lines up with target_end.
    """

    uid: str
    query: str  # locus uid
    target: str  # locus uid
    query_start: int
    query_end: int
    target_start: int
    target_end: int
    strand: int = 1
    metrics: LinkMetrics


class Group(BaseModel):
    uid: str
    label: str
    genes: list[str] = []  # gene uids
    colour: Optional[str] = None
    hidden: bool = False


class AlignmentInfo(BaseModel):
    """How the links were computed. Optional on FigureData so sessions saved before
    it existed still load; the client then infers engine/mode from the links."""

    engine: str  # parasail | diamond | blastn (whole sequence)
    # parasail: global | local. blastn: the BLAST task used (megablast; sessions
    # made before that was fixed may say blastn, dc-megablast or nothing).
    mode: Optional[str] = None
    alphabet: Alphabet = "protein"
    # Cutoffs the job ran with, so the client can tell when its settings no longer
    # match the figure. None in sessions saved before they were recorded, and the
    # E-value for parasail's global mode, which doesn't use one.
    identity_cutoff: Optional[float] = None
    evalue_cutoff: Optional[float] = None


class FigureData(BaseModel):
    schemaVersion: int = 1
    clusters: list[Cluster] = []
    links: list[Link] = []
    # Whole-sequence mode only. `links` then holds the gene pairs these regions
    # cover, which drive groups, colouring, ordering and the gene inspector.
    regions: list[RegionLink] = []
    groups: list[Group] = []
    alignment: Optional[AlignmentInfo] = None


class JobRequest(BaseModel):
    # Parsed as a UUID so it can only name an upload folder, never a path.
    upload_token: Optional[UUID] = None
    # parasail | diamond | blastn. diamond and blastn need their binary on PATH;
    # blastn compares whole records (DNA only) rather than genes.
    engine: str = "parasail"
    mode: str = "global"  # global | local — only consumed by the parasail engine
    alphabet: Alphabet = "protein"  # protein | dna — dna needs the parasail engine
    scope: str = "all-vs-all"  # all-vs-all | adjacent
    identity_cutoff: float = 0.3
    evalue_cutoff: float = 1e-3
    # Uploaded file names whose records each become their own cluster (e.g. the
    # contigs of a draft assembly) instead of loci of one cluster.
    separate_records: list[str] = []


class ParseRequest(BaseModel):
    # Parsed as a UUID so it can only name an upload folder, never a path.
    upload_token: Optional[UUID] = None
    as_separate_clusters: bool = False
    separate_records: list[str] = []


class ParseReport(BaseModel):
    files: list[str] = []
    warnings: list[str] = []
    errors: list[str] = []
