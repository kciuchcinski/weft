import random
import tempfile
import unittest
from pathlib import Path

from Bio import SeqIO
from Bio.Seq import Seq
from Bio.SeqFeature import CompoundLocation, SeqFeature, SimpleLocation
from Bio.SeqRecord import SeqRecord

from app.core.models import Gene
from app.pipeline.errors import InputError, brief
from app.pipeline.parse import parse_files, parse_genbank
from app.pipeline.run import _keep_files_together

# A CDS whose domain annotations arrive as repeated /note and /db_xref lines, the
# shape produced by PFAM/ECOD annotation pipelines.
MULTI_VALUE_GBK = """LOCUS       demo                      12 bp    DNA     linear   UNK 01-JAN-1980
DEFINITION  demo.
ACCESSION   demo
VERSION     demo
FEATURES             Location/Qualifiers
     CDS             1..12
                     /locus_tag="LT1"
                     /product="hypothetical protein"
                     /note="PFAM: PF00534 Glycos_transf_1"
                     /note="ECOD: e4xyzA1 P-loop domain"
                     /db_xref="Pfam:PF00534"
                     /db_xref="ECOD:1.1.1"
ORIGIN
        1 atggccattg ta
//
"""

_SENSE_CODONS = [
    a + b + c for a in "ACGT" for b in "ACGT" for c in "ACGT" if a + b + c not in ("TAA", "TAG", "TGA")
]


class ParseGenbankTests(unittest.TestCase):
    def test_repeated_qualifiers_are_all_kept(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "demo.gbk"
            path.write_text(MULTI_VALUE_GBK)
            clusters = parse_files([str(path)])

        gene = clusters[0].loci[0].genes[0]
        # Both domain hits survive — keeping only the first hid ECOD entirely.
        self.assertIn("PF00534", gene.names["note"])
        self.assertIn("e4xyzA1", gene.names["note"])
        self.assertIn("Pfam:PF00534", gene.names["db_xref"])
        self.assertIn("ECOD:1.1.1", gene.names["db_xref"])
        # Single-valued qualifiers are unchanged (no stray separator).
        self.assertEqual(gene.names["product"], "hypothetical protein")

    def test_label_matches_qualifier_case_insensitively(self) -> None:
        gbk = MULTI_VALUE_GBK.replace('/locus_tag="LT1"', '/proteinID="HQ_PROTEIN_1"')
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "demo.gbk"
            path.write_text(gbk)
            clusters = parse_files([str(path)])

        gene = clusters[0].loci[0].genes[0]
        # /proteinID folds onto the protein_id preference rather than falling
        # through to the uuid fallback.
        self.assertEqual(gene.label, "HQ_PROTEIN_1")

    def test_sequence_qualifiers_are_not_annotations(self) -> None:
        gbk = MULTI_VALUE_GBK.replace('/locus_tag="LT1"', '/seq="ATGGCCATTGTA"')
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "demo.gbk"
            path.write_text(gbk)
            clusters = parse_files([str(path)])

        gene = clusters[0].loci[0].genes[0]
        # A raw nucleotide blob is not an annotation and would crowd out the real
        # ones in the tooltip.
        self.assertNotIn("seq", gene.names)
        self.assertIn("product", gene.names)


# A minus-strand CDS split across two exons, so the coding DNA must be spliced and
# reverse-complemented: join(1..6, 10..15) = ATGGCC + GTAATG, read on the minus strand.
SPLICED_MINUS_GBK = """LOCUS       demo                      30 bp    DNA     linear   UNK 01-JAN-1980
DEFINITION  demo.
ACCESSION   demo
VERSION     demo
FEATURES             Location/Qualifiers
     CDS             complement(join(1..6,10..15))
                     /locus_tag="LT1"
                     /translation="MVT"
ORIGIN
        1 atggccattg taatgggccg ctgaaagggt
//
"""


class CodingDnaTests(unittest.TestCase):
    def _parse_gbk(self, text: str):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "demo.gbk"
            path.write_text(text)
            return parse_files([str(path)])

    def test_genbank_cds_dna_is_spliced_on_the_coding_strand(self) -> None:
        gene = self._parse_gbk(SPLICED_MINUS_GBK)[0].loci[0].genes[0]
        self.assertEqual(gene.dna, "CATTACGGCCAT")
        # A /translation qualifier still wins over translating the DNA.
        self.assertEqual(gene.translation, "MVT")

    def test_dna_stays_out_of_the_figure_json(self) -> None:
        cluster = self._parse_gbk(SPLICED_MINUS_GBK)[0]
        dumped = cluster.model_dump()["loci"][0]["genes"][0]
        self.assertNotIn("dna", dumped)
        self.assertNotIn("CATTACGGCCAT", cluster.model_dump_json())

    def test_gff_minus_strand_cds_dna_is_reverse_complemented(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "sample.fasta").write_text(">ctg1\nATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG\n")
            (root / "sample.gff3").write_text(
                "##gff-version 3\n"
                "ctg1\tunit\tCDS\t1\t12\t.\t-\t0\tID=cds1\n"
            )
            clusters = parse_files([str(root / "sample.gff3"), str(root / "sample.fasta")])
        self.assertEqual(clusters[0].loci[0].genes[0].dna, "TACAATGGCCAT")

    def test_record_without_sequence_has_no_dna(self) -> None:
        # CONTIG-style records carry features but no ORIGIN; the gene keeps its
        # /translation and simply sits out DNA alignment.
        no_origin = SPLICED_MINUS_GBK.split("ORIGIN")[0] + "CONTIG      join(ABCD01000001.1:1..30)\n//\n"
        gene = self._parse_gbk(no_origin)[0].loci[0].genes[0]
        self.assertEqual(gene.dna, "")
        self.assertEqual(gene.translation, "MVT")


class SeparateRecordsTests(unittest.TestCase):
    def _write_two_record_files(self, root: Path) -> list[str]:
        two = MULTI_VALUE_GBK + MULTI_VALUE_GBK.replace("demo", "demo2")
        paths = [root / "draft.gbk", root / "genome.gbk"]
        for p in paths:
            p.write_text(two)
        return [str(p) for p in paths]

    def test_only_named_files_are_split(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            clusters = parse_files(self._write_two_record_files(Path(td)), separate_records=["draft.gbk"])

        # draft.gbk: one cluster per record, tagged with its file; genome.gbk stays one
        # cluster holding both records as loci.
        self.assertEqual([c.name for c in clusters], ["draft · demo", "draft · demo2", "genome"])
        self.assertEqual([len(c.loci) for c in clusters], [1, 1, 2])
        self.assertEqual(clusters[0].metadata["source_file"], "draft.gbk")
        self.assertNotIn("source_file", clusters[2].metadata)

    def test_split_records_stay_together_in_file_order(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            clusters = parse_files(self._write_two_record_files(Path(td)), separate_records=["draft.gbk"])
        a, b, genome = clusters
        # Synteny ordering placed the second contig first and the genome between them.
        self.assertEqual(_keep_files_together([b, genome, a], clusters), [a, b, genome])


class ParseGffTests(unittest.TestCase):
    def test_parses_gff_with_paired_fasta(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "sample.fasta").write_text(">ctg1\nATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG\n")
            (root / "sample.gff3").write_text(
                "##gff-version 3\n"
                "ctg1\tunit\tCDS\t1\t12\t.\t+\t0\tID=cds1;locus_tag=LT1;gene=foo\n"
            )

            clusters = parse_files([str(root / "sample.gff3"), str(root / "sample.fasta")])

        self.assertEqual(len(clusters), 1)
        self.assertEqual(clusters[0].name, "sample")
        self.assertEqual(len(clusters[0].loci), 1)
        self.assertEqual(clusters[0].loci[0].name, "ctg1")
        self.assertEqual(len(clusters[0].loci[0].genes), 1)
        gene = clusters[0].loci[0].genes[0]
        self.assertEqual(gene.label, "LT1")
        self.assertEqual(gene.start, 0)
        self.assertEqual(gene.end, 12)
        self.assertEqual(gene.strand, 1)
        self.assertTrue(gene.translation)

    def _parse(self, fasta: str, gff_rows: list[str]):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "sample.fasta").write_text(fasta)
            (root / "sample.gff3").write_text("##gff-version 3\n" + "".join(r + "\n" for r in gff_rows))
            return parse_files([str(root / "sample.gff3"), str(root / "sample.fasta")])

    def test_cds_rows_sharing_an_id_are_one_gene(self) -> None:
        # NCBI writes a joined or frameshifted CDS as several rows with one ID.
        clusters = self._parse(
            ">ctg1\nATGAAACCCGGGTAA\n",
            [
                "ctg1\tunit\tCDS\t1\t6\t.\t+\t0\tID=cds1;product=joined",
                "ctg1\tunit\tCDS\t10\t15\t.\t+\t0\tID=cds1;product=joined",
            ],
        )
        genes = clusters[0].loci[0].genes
        self.assertEqual(len(genes), 1)
        self.assertEqual((genes[0].start, genes[0].end), (0, 15))
        self.assertEqual(genes[0].dna, "ATGAAAGGGTAA")
        self.assertEqual(genes[0].translation, "MKG")

    def test_minus_strand_parts_join_in_coding_order(self) -> None:
        # Coding strand reads the higher part first: revcomp(10..15) then revcomp(1..6).
        clusters = self._parse(
            ">ctg1\nTTACCCAAAGGGCAT\n",
            [
                "ctg1\tunit\tCDS\t1\t6\t.\t-\t0\tID=cds1",
                "ctg1\tunit\tCDS\t10\t15\t.\t-\t0\tID=cds1",
            ],
        )
        gene = clusters[0].loci[0].genes[0]
        self.assertEqual(gene.dna, "ATGCCCGGGTAA")
        self.assertEqual(gene.translation, "MPG")

    def test_gtf_rows_group_by_transcript(self) -> None:
        clusters = self._parse(
            ">ctg1\nATGAAACCCGGGTAA\n",
            [
                'ctg1\tunit\tCDS\t1\t6\t.\t+\t0\tgene_id "g1"; transcript_id "t1";',
                'ctg1\tunit\tCDS\t10\t15\t.\t+\t0\tgene_id "g1"; transcript_id "t1";',
            ],
        )
        self.assertEqual(len(clusters[0].loci[0].genes), 1)

    def test_rows_without_an_id_stay_separate(self) -> None:
        clusters = self._parse(
            ">ctg1\nATGAAACCCGGGTAA\n",
            [
                "ctg1\tunit\tCDS\t1\t6\t.\t+\t0\tlocus_tag=a",
                "ctg1\tunit\tCDS\t10\t15\t.\t+\t0\tlocus_tag=b",
            ],
        )
        self.assertEqual([g.label for g in clusters[0].loci[0].genes], ["a", "b"])

    def test_missing_fasta_pair_raises(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "sample.gff3").write_text(
                "##gff-version 3\n"
                "ctg1\tunit\tCDS\t1\t12\t.\t+\t0\tID=cds1\n"
            )
            with self.assertRaises(ValueError):
                parse_files([str(root / "sample.gff3")])


class CdsCoordinateTests(unittest.TestCase):
    """Origin-spanning and partial CDSs, read from GenBank and from GFF3 + FASTA."""

    def setUp(self) -> None:
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.dir = Path(td.name)
        self.rng = random.Random(1)
        self.orf = "ATG" + "".join(self.rng.choice(_SENSE_CODONS) for _ in range(198)) + "TAA"
        self.protein = str(Seq(self.orf).translate(to_stop=True))

    def _genbank(self, seq: str, location, **qualifiers) -> Gene:
        rec = SeqRecord(Seq(seq), id="X1", name="X1", annotations={"molecule_type": "DNA", "topology": "circular"})
        rec.features.append(SeqFeature(location, type="CDS", qualifiers=qualifiers))
        path = self.dir / "x.gbk"
        SeqIO.write(rec, path, "genbank")
        return parse_genbank(str(path))[0].loci[0].genes[0]

    def _gff(self, seq: str, start: int, end: int, strand: str, phase: int) -> Gene:
        return self._gff_rows(seq, [(start, end, phase)], strand)

    def _gff_rows(self, seq: str, rows: list[tuple[int, int, int]], strand: str) -> Gene:
        (self.dir / "y.gff3").write_text(
            "".join(f"X1\tt\tCDS\t{a}\t{b}\t.\t{strand}\t{phase}\tID=g\n" for a, b, phase in rows)
        )
        (self.dir / "y.fna").write_text(f">X1\n{seq}\n")
        return parse_files([str(self.dir / "y.gff3"), str(self.dir / "y.fna")])[0].loci[0].genes[0]

    def test_origin_spanning_cds(self) -> None:
        filler = "".join(self.rng.choice("ACGT") for _ in range(2400))
        for strand, orf in ((1, self.orf), (-1, str(Seq(self.orf).reverse_complement()))):
            seq = orf[300:] + filler + orf[:300]
            parts = [SimpleLocation(2700, 3000, strand), SimpleLocation(0, 300, strand)][::strand]
            for gene in (
                self._genbank(seq, CompoundLocation(parts)),
                self._gff(seq, 2701, 3300, "+" if strand > 0 else "-", 0),
            ):
                self.assertEqual((gene.start, gene.end, gene.strand), (2700, 3300, strand))
                self.assertEqual(gene.translation, self.protein)

    def test_gff_row_entirely_past_the_origin(self) -> None:
        filler = "".join(self.rng.choice("ACGT") for _ in range(2400))
        # Two rows of one CDS on a 3,000 bp record; the second lies wholly past its end.
        for strand, orf, phases in (("+", self.orf, (0, 2)), ("-", str(Seq(self.orf).reverse_complement()), (1, 0))):
            seq = orf[300:] + filler + orf[:300]
            gene = self._gff_rows(seq, [(2701, 3100, phases[0]), (3101, 3300, phases[1])], strand)
            self.assertEqual((gene.start, gene.end), (2700, 3300))
            self.assertEqual(gene.translation, self.protein)

    def test_ordinary_join_keeps_its_span(self) -> None:
        gene = self._genbank("A" * 900, CompoundLocation([SimpleLocation(0, 300, 1), SimpleLocation(600, 900, 1)]))
        self.assertEqual((gene.start, gene.end), (0, 900))

    def test_reading_frame_of_partial_cds(self) -> None:
        partial = self.orf[1:]  # two leftover bases, then whole codons
        n = len(partial)
        self.assertEqual(self._genbank(partial, SimpleLocation(0, n, 1), codon_start=["3"]).translation, self.protein[1:])
        self.assertEqual(self._gff(partial, 1, n, "+", 2).translation, self.protein[1:])


class ParseErrorTests(unittest.TestCase):
    """Parser failures reach the user verbatim, so they must name the file and stay short."""

    def _parse(self, name: str, text: str) -> str:
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / name
            path.write_text(text)
            with self.assertRaises(InputError) as ctx:
                parse_files([str(path)])
        return str(ctx.exception)

    def test_truncated_header_names_the_file(self) -> None:
        msg = self._parse("cut.gbk", MULTI_VALUE_GBK.split("FEATURES")[0])
        self.assertTrue(msg.startswith("Couldn't read cut.gbk: "), msg)
        self.assertIn("Premature end of line", msg)

    def test_feature_dump_is_trimmed(self) -> None:
        # Cut mid-qualifier: Biopython's message then quotes the whole feature.
        msg = self._parse("cut.gbk", MULTI_VALUE_GBK.split('/db_xref="ECOD')[0] + '/db_xref="EC')
        self.assertNotIn("\n", msg)
        self.assertLessEqual(len(msg), 250)

    def test_file_without_records_is_rejected(self) -> None:
        msg = self._parse("junk.gbk", "not a genbank file\n")
        self.assertIn("junk.gbk contains no GenBank records", msg)


class BriefTests(unittest.TestCase):
    def test_keeps_first_two_lines_and_caps_length(self) -> None:
        self.assertEqual(brief(ValueError("Problem:\n1..10\n/translation=MAAA")), "Problem: 1..10")
        self.assertEqual(len(brief(ValueError("x" * 500))), 200)


if __name__ == "__main__":
    unittest.main()
