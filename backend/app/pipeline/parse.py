"""Parse uploads (GenBank, or GFF3/GTF + FASTA) into Cluster objects."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from pathlib import Path

from Bio import SeqIO
from Bio.Seq import Seq
from Bio.SeqFeature import SeqFeature

from app.core.models import Cluster, Gene, Locus
from app.pipeline.errors import InputError, brief

GBK_SUFFIXES = (".gbk", ".gb", ".genbank", ".gbf", ".gbff")
GFF_SUFFIXES = (".gff", ".gff3", ".gtf")
FASTA_SUFFIXES = (".fa", ".fna", ".fasta", ".fas", ".faa")

# Ordered preference for the gene display label.
LABEL_QUALIFIERS = ("protein_id", "locus_tag", "gene", "ID", "product", "label", "name")

# Feature types that describe the record itself or merely duplicate CDS coordinates,
# so they are never rendered as individual genes.
NON_GENE_TYPES = frozenset({"source", "gene"})


# Qualifiers holding raw sequence rather than annotation. They are never a useful
# label or tooltip row — /seq in particular is a multi-hundred-character nucleotide
# blob that some annotation pipelines write per CDS — and carrying them would bloat
# the figure JSON for every gene. The protein sequence is kept separately on
# Gene.translation, and the coding DNA (server-side only) on Gene.dna.
SEQUENCE_QUALIFIERS = frozenset({"translation", "seq"})


def _flatten_qualifiers(qualifiers: dict) -> dict[str, str]:
    """Keep all annotation qualifiers as flat strings for later label switching.

    A qualifier may legitimately repeat within one feature — domain annotators emit
    several /note or /db_xref lines per CDS (PFAM, ECOD, …). Keeping only the first
    silently discarded the rest, so every value is joined instead.
    """
    out: dict[str, str] = {}
    for key, value in qualifiers.items():
        if key in SEQUENCE_QUALIFIERS:
            continue
        if isinstance(value, (list, tuple)):
            out[key] = "; ".join(str(v) for v in value)
        else:
            out[key] = str(value)
    return out


def _normalise_key(key: str) -> str:
    """Fold a qualifier key to letters and digits only, lowercased.

    Annotation pipelines are inconsistent about case and separators — a file may
    write /proteinID, /protein_id or /ProteinId for the same thing. Comparing on
    the folded form means one preference list covers all of them; without it a
    file whose only identifier is /proteinID falls through to the uuid fallback
    and every gene renders with a meaningless hex label.
    """
    return "".join(c for c in key if c.isalnum()).lower()


def _pick_label(names: dict[str, str], fallback: str) -> str:
    by_norm: dict[str, str] = {}
    for key, value in names.items():
        # First writer wins, so an exact-cased key isn't shadowed by a later variant.
        by_norm.setdefault(_normalise_key(key), value)
    for key in LABEL_QUALIFIERS:
        value = by_norm.get(_normalise_key(key))
        if value:
            return value
    return fallback


def _dna_string(seq: Seq | None) -> str:
    """Coding DNA as uppercase text; empty when the record carries no sequence."""
    if seq is None:
        return ""
    try:
        return str(seq).upper()
    except Exception:  # Bio.Seq.UndefinedSequenceError on sequence-less records
        return ""


def _in_frame(dna: Seq, offset: int) -> Seq:
    """Drop the bases before the first whole codon (a CDS cut at its 5' end) and any
    incomplete codon at the end."""
    dna = dna[offset:]
    return dna[: len(dna) - len(dna) % 3]


def _codon_offset(value: object, first: int) -> int:
    """GenBank /codon_start (1-3) or GFF phase (0-2) as a 0-2 offset; else 0."""
    try:
        offset = int(str(value)) - first
    except ValueError:
        return 0
    return offset if offset in (0, 1, 2) else 0


def _extent(location, record_length: int) -> tuple[int, int]:
    """A feature's start and end. One that crosses the origin of a circular record,
    join(2701..3000,1..300), runs past the record's end (2700, 3300) instead of
    covering the whole record, which is what its lowest and highest positions span.
    GFF3 writes such features the same way."""
    parts = list(location.parts)
    if location.strand == -1:
        parts.reverse()  # Biopython lists parts in coding order
    for i in range(1, len(parts)):
        if int(parts[i - 1].end) == record_length and int(parts[i].start) == 0:
            return int(parts[0].start), record_length + int(parts[-1].end)
    return int(location.start), int(location.end)


def _gene_from_feature(feature: SeqFeature, record, translate: bool = True) -> Gene:
    """`translate` marks a coding feature: it gets a protein (from /translation, else
    translated) and its coding DNA. Other features get neither and aren't aligned."""
    names = _flatten_qualifiers(feature.qualifiers)
    translation = feature.qualifiers.get("translation", [None])[0]
    dna = None
    if translate:
        # extract() splices joins and reverse-complements minus-strand features, so
        # this reads 5'→3' on the coding strand. Records without sequence (e.g.
        # CONTIG-only GenBank) raise here; such genes just sit out DNA alignment.
        try:
            dna = feature.extract(record.seq)
        except Exception:
            dna = None
    if not translation and dna is not None:
        try:
            offset = _codon_offset(feature.qualifiers.get("codon_start", ["1"])[0], first=1)
            translation = str(_in_frame(dna, offset).translate(to_stop=True))
        except Exception:
            translation = ""
    uid = str(uuid.uuid4())
    location = feature.location
    start, end = _extent(location, len(record.seq))
    return Gene(
        uid=uid,
        label=_pick_label(names, uid[:8]),
        names=names,
        start=start,
        end=end,
        strand=int(location.strand) if location.strand else 0,
        translation=translation or "",
        dna=_dna_string(dna),
    )


def parse_genbank(path: str, as_separate_clusters: bool = False) -> list[Cluster]:
    """Parse one GenBank file. One multi-locus cluster by default, or one per record."""
    path = Path(path)
    stem = path.stem
    loci: list[Locus] = []
    description: str | None = None

    with path.open() as fh:
        records = list(SeqIO.parse(fh, "genbank"))
    if not records:
        raise InputError(f"{path.name} contains no GenBank records (expected a LOCUS line).")

    for record in records:
        cds = [f for f in record.features if f.type == "CDS"]
        if cds:
            # Standard case: CDS features are the genes, translated for alignment.
            genes = [_gene_from_feature(f, record) for f in cds]
        else:
            # Annotation-only records (e.g. RGI/antiSMASH ARG/BGC feature tracks with
            # no CDS) would otherwise render empty. Fall back to every other located
            # feature so the file still draws. These aren't guaranteed single-frame
            # coding regions, so we don't synthesise translations for them; they render
            # as positioned, labelled features and simply don't take part in linking.
            genes = [
                _gene_from_feature(f, record, translate=False)
                for f in record.features
                if f.type not in NON_GENE_TYPES
            ]
        genes.sort(key=lambda g: g.start)
        loci.append(
            Locus(
                uid=str(uuid.uuid4()),
                name=record.name or record.id or stem,
                start=0,
                end=len(record.seq),
                genes=genes,
                seq=_dna_string(record.seq),
            )
        )
        if description is None:
            description = record.description

    metadata = {"description": description} if description else {}

    if as_separate_clusters:
        # source_file ties the split records back together, so the client can start
        # them in one row and the pipeline can keep them in file order.
        return [
            Cluster(
                uid=str(uuid.uuid4()),
                name=f"{stem} · {locus.name}",
                loci=[locus],
                metadata={**metadata, "source_file": path.name},
            )
            for locus in loci
        ]
    return [Cluster(uid=str(uuid.uuid4()), name=stem, loci=loci, metadata=metadata)]


def _parse_attributes(raw: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for item in raw.split(";"):
        token = item.strip()
        if not token:
            continue
        if "=" in token:
            key, value = token.split("=", 1)
            attrs[key.strip()] = value.strip().strip('"')
            continue
        if " " in token:
            key, value = token.split(" ", 1)
            attrs[key.strip()] = value.strip().strip('"')
    return attrs


def _lookup_seq(seq_index: dict[str, Seq], seqid: str) -> Seq | None:
    if seqid in seq_index:
        return seq_index[seqid]
    short = seqid.split()[0]
    if short in seq_index:
        return seq_index[short]
    for key in seq_index:
        if key.split()[0] == short:
            return seq_index[key]
    return None


def parse_gff_with_fasta(path: str, fasta_path: str) -> list[Cluster]:
    """Parse one GFF/GTF file paired with nucleotide FASTA into a single cluster."""
    gff_path = Path(path)
    stem = gff_path.stem

    with Path(fasta_path).open() as fasta_fh:
        seq_index = {rec.id: rec.seq for rec in SeqIO.parse(fasta_fh, "fasta")}
    if not seq_index:
        raise InputError(f"{Path(fasta_path).name} contains no FASTA sequences.")

    # CDS rows by gene. A CDS written over several rows (a join, or a ribosomal
    # frameshift as in NCBI's GFF3) shares one ID across them, GTF a transcript_id;
    # its rows are one gene, as a GenBank join() is. Rows with neither stay apart.
    rows_by_gene: dict[tuple[str, str] | int, list[tuple[str, int, int, str, dict[str, str], str]]] = {}
    with gff_path.open() as fh:
        for n, line in enumerate(fh):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) != 9:
                continue
            seqid, _source, feature_type, start, end, _score, strand, phase, attrs_raw = parts
            if feature_type != "CDS":
                continue
            names = _parse_attributes(attrs_raw)
            gene_id = names.get("ID") or names.get("transcript_id")
            key: tuple[str, str] | int = (seqid, gene_id) if gene_id else n
            rows_by_gene.setdefault(key, []).append((seqid, int(start), int(end), strand, names, phase))

    loci_by_seqid: dict[str, list[Gene]] = {}
    for rows in rows_by_gene.values():
        seqid, _, _, strand, names, _ = rows[0]
        # Attributes of every row, the first row's winning (they normally repeat).
        for *_, more, _ in rows[1:]:
            names = {**more, **names}
        start_i = min(r[1] for r in rows)
        end_i = max(r[2] for r in rows)
        seq = _lookup_seq(seq_index, seqid)
        translation = names.get("translation", "")
        cds = None
        if seq is not None:
            # Coding order: 5'->3' on the coding strand, so the minus strand's parts
            # run from the highest coordinate down, each reverse-complemented.
            ordered = sorted(rows, key=lambda r: (r[1], r[2]), reverse=strand == "-")
            phase = ordered[0][5]

            def piece(a: int, b: int) -> Seq:
                # Positions past the sequence length wrap around a circular record's origin:
                # the end of a row that crosses it, or all of a later row beyond it.
                if a > len(seq):
                    a, b = a - len(seq), b - len(seq)
                bases = seq[a - 1 : b] + (seq[: b - len(seq)] if b > len(seq) else Seq(""))
                return bases.reverse_complement() if strand == "-" else bases

            cds = sum((piece(r[1], r[2]) for r in ordered), Seq(""))
        if not translation and cds is not None:
            try:
                translation = str(_in_frame(cds, _codon_offset(phase, first=0)).translate(to_stop=True))
            except Exception:
                translation = ""
        uid = str(uuid.uuid4())
        loci_by_seqid.setdefault(seqid, []).append(
            Gene(
                uid=uid,
                label=_pick_label(names, uid[:8]),
                names={k: v for k, v in names.items() if k != "translation"},
                start=start_i - 1,
                end=end_i,
                strand=-1 if strand == "-" else 1 if strand == "+" else 0,
                translation=translation,
                dna=_dna_string(cds),
            )
        )

    loci: list[Locus] = []
    for seqid, genes in sorted(loci_by_seqid.items(), key=lambda item: item[0]):
        genes.sort(key=lambda g: g.start)
        seq = _lookup_seq(seq_index, seqid)
        loci.append(
            Locus(
                uid=str(uuid.uuid4()),
                name=seqid,
                start=0,
                end=len(seq) if seq is not None else max((g.end for g in genes), default=0),
                genes=genes,
                seq=_dna_string(seq),
            )
        )

    return [Cluster(uid=str(uuid.uuid4()), name=stem, loci=loci, metadata={"source": "gff"})]


@contextmanager
def _reading(name: str) -> Iterator[None]:
    """Report any parser failure against the file it came from; Biopython's own
    messages (e.g. "Premature end of line during sequence data") don't name it."""
    try:
        yield
    except InputError:
        raise
    except Exception as exc:  # noqa: BLE001 — any parser failure is bad input
        raise InputError(f"Couldn't read {name}: {brief(exc)}") from exc


def parse_files(
    paths: list[str],
    as_separate_clusters: bool = False,
    separate_records: Collection[str] = (),
) -> list[Cluster]:
    """Parse every input file. A GenBank file is split into one cluster per record
    when `as_separate_clusters` is set (all files) or its name is in
    `separate_records` (per file)."""
    ppaths = [Path(p) for p in paths]
    clusters: list[Cluster] = []
    fasta_by_stem = {p.stem: str(p) for p in ppaths if p.suffix.lower() in FASTA_SUFFIXES}
    separate = set(separate_records)

    for path in ppaths:
        suffix = path.suffix.lower()
        if suffix in GBK_SUFFIXES:
            split = as_separate_clusters or path.name in separate
            with _reading(path.name):
                clusters.extend(parse_genbank(str(path), as_separate_clusters=split))
            continue
        if suffix in GFF_SUFFIXES:
            fasta = fasta_by_stem.get(path.stem)
            if not fasta:
                raise InputError(
                    f"Missing FASTA pair for {path.name}; expected one of "
                    f"{path.stem}.fa/.fna/.fasta"
                )
            with _reading(path.name):
                clusters.extend(parse_gff_with_fasta(str(path), fasta))
            continue
        if suffix in FASTA_SUFFIXES:
            continue
        raise InputError(
            f"Unsupported file type: {path.name} (supported: GenBank, GFF3/GTF + FASTA)"
        )
    return clusters
