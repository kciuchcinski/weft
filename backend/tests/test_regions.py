import random
import tempfile
import unittest
from pathlib import Path

from app.config import settings
from app.core.models import Cluster, Gene, Locus, RegionLink, LinkMetrics
from app.pipeline.errors import InputError, InputTooLarge
from app.pipeline.parse import parse_files
from app.pipeline.regions import (
    BLAST_TASKS,
    blastn_available,
    compute_regions,
    gene_links_from_regions,
)
from app.pipeline.run import enforce_limits, run_pipeline

_EXAMPLE_INPUTS = Path(__file__).resolve().parents[2] / "examples" / "OXA-232" / "input"

_COMP = str.maketrans("ACGT", "TGCA")


def _revcomp(s: str) -> str:
    return s.translate(_COMP)[::-1]


def _random_dna(n: int, rng: random.Random) -> str:
    return "".join(rng.choice("ACGT") for _ in range(n))


def _mutate(s: str, rate: float, rng: random.Random) -> str:
    return "".join(rng.choice("ACGT".replace(c, "")) if rng.random() < rate else c for c in s)


def _gene(uid: str, start: int, end: int, strand: int = 1) -> Gene:
    return Gene(uid=uid, label=uid, start=start, end=end, strand=strand, translation="M")


def _cluster(cid: str, seq: str = "", genes: list[Gene] | None = None, length: int = 0) -> Cluster:
    locus = Locus(uid=f"{cid}-locus", name=cid, start=0, end=len(seq) or length, genes=genes or [], seq=seq)
    return Cluster(uid=cid, name=cid, loci=[locus])


def _region(q0, q1, t0, t1, strand=1, identity=0.9, query="a-locus", target="b-locus") -> RegionLink:
    return RegionLink(
        uid="r", query=query, target=target,
        query_start=q0, query_end=q1, target_start=t0, target_end=t1, strand=strand,
        metrics=LinkMetrics(identity=identity, bitscore=100.0, evalue=1e-20),
    )


class GeneMappingTests(unittest.TestCase):
    """Regions → gene pairs, without running BLAST."""

    def _clusters(self, a_genes, b_genes):
        return [_cluster("a", genes=a_genes, length=10_000), _cluster("b", genes=b_genes, length=10_000)]

    def test_direct_region_links_the_genes_it_spans(self) -> None:
        clusters = self._clusters(
            [_gene("a1", 1000, 2000), _gene("a2", 2100, 3000)],
            [_gene("b1", 5000, 6000), _gene("b2", 6100, 7000)],
        )
        links = gene_links_from_regions(clusters, [_region(1000, 3000, 5000, 7000, identity=0.8)])
        pairs = {(l.query, l.target): l for l in links}
        self.assertEqual(set(pairs), {("a1", "b1"), ("a2", "b2")})
        self.assertAlmostEqual(pairs[("a1", "b1")].metrics.identity, 0.8)
        self.assertAlmostEqual(pairs[("a1", "b1")].metrics.coverage, 1.0)

    def test_inverted_region_pairs_opposite_strand_genes(self) -> None:
        # a1 (+) at the start of the query region meets the *end* of the target
        # region, where b2 sits on the minus strand.
        clusters = self._clusters(
            [_gene("a1", 1000, 2000, 1)],
            [_gene("b1", 5000, 6000, 1), _gene("b2", 6000, 7000, -1)],
        )
        links = gene_links_from_regions(clusters, [_region(1000, 3000, 5000, 7000, strand=-1)])
        self.assertEqual([(l.query, l.target) for l in links], [("a1", "b2")])
        # Read 5'→3' on its own strand, the whole of b2 matched.
        self.assertAlmostEqual(links[0].target_start, 0.0)
        self.assertAlmostEqual(links[0].target_end, 1.0)

    def test_genes_reading_opposite_ways_through_a_direct_match_are_not_paired(self) -> None:
        clusters = self._clusters([_gene("a1", 1000, 2000, 1)], [_gene("b1", 5000, 6000, -1)])
        self.assertEqual(gene_links_from_regions(clusters, [_region(1000, 2000, 5000, 6000)]), [])

    def test_a_region_that_clips_a_gene_does_not_link_it(self) -> None:
        # The region ends 30 bp into a2 (and b2): too little to call them similar.
        clusters = self._clusters(
            [_gene("a1", 1000, 2000), _gene("a2", 2000, 3000)],
            [_gene("b1", 5000, 6000), _gene("b2", 6000, 7000)],
        )
        links = gene_links_from_regions(clusters, [_region(1000, 2030, 5000, 6030)])
        self.assertEqual([(l.query, l.target) for l in links], [("a1", "b1")])

    def test_partial_cover_sets_coverage_and_span(self) -> None:
        clusters = self._clusters([_gene("a1", 1000, 2000)], [_gene("b1", 5000, 6000)])
        links = gene_links_from_regions(clusters, [_region(1500, 2000, 5500, 6000)])
        self.assertAlmostEqual(links[0].metrics.coverage, 0.5)
        self.assertAlmostEqual(links[0].query_start, 0.5)
        self.assertAlmostEqual(links[0].query_end, 1.0)

    def test_several_regions_over_one_pair_make_one_link(self) -> None:
        # An indel splits the match into two HSPs; identity is length-weighted.
        clusters = self._clusters([_gene("a1", 1000, 2000)], [_gene("b1", 5000, 6000)])
        links = gene_links_from_regions(
            clusters,
            [_region(1000, 1600, 5000, 5600, identity=1.0), _region(1600, 2000, 5600, 6000, identity=0.75)],
        )
        self.assertEqual(len(links), 1)
        self.assertAlmostEqual(links[0].metrics.identity, (600 * 1.0 + 400 * 0.75) / 1000)
        self.assertAlmostEqual(links[0].metrics.coverage, 1.0)


class LocusSequenceTests(unittest.TestCase):
    def test_record_sequence_is_kept_server_side(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "s.fasta").write_text(">ctg1\nATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG\n")
            (root / "s.gff3").write_text("##gff-version 3\nctg1\tu\tCDS\t1\t12\t.\t+\t0\tID=c\n")
            cluster = parse_files([str(root / "s.gff3"), str(root / "s.fasta")])[0]
        self.assertEqual(cluster.loci[0].seq, "ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG")
        self.assertNotIn("seq", cluster.model_dump()["loci"][0])

    def test_total_length_limit(self) -> None:
        clusters = [_cluster("a", "A" * 600), _cluster("b", "C" * 600)]
        old = settings.max_total_bp
        settings.max_total_bp = 1000
        try:
            with self.assertRaises(InputTooLarge):
                enforce_limits(clusters, "dna", whole=True)
        finally:
            settings.max_total_bp = old

    def test_whole_sequence_needs_dna(self) -> None:
        with self.assertRaises(InputError):
            run_pipeline([str(p) for p in sorted(_EXAMPLE_INPUTS.glob("*.gbk"))], engine="blastn", alphabet="protein")


@unittest.skipUnless(blastn_available(), "BLAST+ not installed")
class BlastnRegionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.rng = random.Random(7)

    def test_finds_direct_and_inverted_regions(self) -> None:
        left, mid, right = (_random_dna(n, self.rng) for n in (1500, 1000, 1500))
        a = left + mid + right
        # b: the middle block inverted, the whole thing ~10 % diverged, after 300 bp
        # of unrelated sequence.
        b = _random_dna(300, self.rng) + _mutate(left + _revcomp(mid) + right, 0.1, self.rng)
        regions = compute_regions([_cluster("a", a), _cluster("b", b)], identity_cutoff=0.6)
        direct = [r for r in regions if r.strand == 1]
        inverted = [r for r in regions if r.strand == -1]
        self.assertTrue(direct and inverted)
        inv = max(inverted, key=lambda r: r.query_end - r.query_start)
        # The inverted block sits at 1500..2500 in a and 1800..2800 in b.
        self.assertAlmostEqual(inv.query_start, 1500, delta=40)
        self.assertAlmostEqual(inv.query_end, 2500, delta=40)
        self.assertAlmostEqual(inv.target_start, 1800, delta=40)
        self.assertAlmostEqual(inv.target_end, 2800, delta=40)
        for r in regions:
            self.assertEqual((r.query, r.target), ("a-locus", "b-locus"))
            self.assertGreaterEqual(r.metrics.identity, 0.6)
            self.assertIsNotNone(r.metrics.bitscore)

    def test_unrelated_records_share_no_regions(self) -> None:
        clusters = [_cluster("a", _random_dna(5000, self.rng)), _cluster("b", _random_dna(5000, self.rng))]
        self.assertEqual(compute_regions(clusters), [])

    def test_records_of_one_cluster_are_not_compared(self) -> None:
        seq = _random_dna(2000, self.rng)
        one = Cluster(uid="a", name="a", loci=[
            Locus(uid="l1", name="l1", start=0, end=2000, seq=seq),
            Locus(uid="l2", name="l2", start=0, end=2000, seq=seq),
        ])
        regions = compute_regions([one, _cluster("b", _random_dna(2000, self.rng))])
        self.assertEqual(regions, [])

    def test_cancel_stops_blast(self) -> None:
        # The job's progress callback raises on cancel/timeout; that must surface
        # promptly rather than waiting for BLAST to finish.
        def cancel(_fraction: float, _message: str) -> None:
            raise RuntimeError("job cancelled")

        clusters = [_cluster("a", _random_dna(2000, self.rng)), _cluster("b", _random_dna(2000, self.rng))]
        with self.assertRaisesRegex(RuntimeError, "job cancelled"):
            compute_regions(clusters, progress=cancel)

    def test_every_task_finds_a_shared_region(self) -> None:
        shared = _random_dna(1500, self.rng)
        a = _random_dna(500, self.rng) + shared + _random_dna(500, self.rng)
        b = _random_dna(300, self.rng) + _mutate(shared, 0.05, self.rng) + _random_dna(700, self.rng)
        for task in BLAST_TASKS:
            with self.subTest(task=task):
                regions = compute_regions([_cluster("a", a), _cluster("b", b)], identity_cutoff=0.6, task=task)
                best = max(regions, key=lambda r: r.query_end - r.query_start)
                self.assertAlmostEqual(best.query_start, 500, delta=40)
                self.assertAlmostEqual(best.target_start, 300, delta=40)

    def test_blastn_task_is_more_sensitive_than_megablast(self) -> None:
        # ~25 % divergence: within reach of blastn's 11-mer seeds, but megablast's
        # 28-mer seeds rarely hit.
        a = _random_dna(3000, self.rng)
        b = _mutate(a, 0.25, self.rng)
        clusters = [_cluster("a", a), _cluster("b", b)]
        covered = lambda rs: sum(r.query_end - r.query_start for r in rs)
        self.assertGreater(covered(compute_regions(clusters, task="blastn")),
                           covered(compute_regions(clusters, task="megablast")))

    def test_unknown_task_is_rejected(self) -> None:
        clusters = [_cluster("a", _random_dna(500, self.rng)), _cluster("b", _random_dna(500, self.rng))]
        with self.assertRaisesRegex(InputError, "Unknown BLASTn task"):
            compute_regions(clusters, task="tblastx")

    def test_needs_sequence_in_two_clusters(self) -> None:
        with self.assertRaises(InputError):
            compute_regions([_cluster("a", _random_dna(500, self.rng)), _cluster("b", length=500)])

    def test_pipeline_records_the_task(self) -> None:
        paths = [str(p) for p in sorted(_EXAMPLE_INPUTS.glob("*.gbk"))]
        fd = run_pipeline(paths, engine="blastn", mode="megablast", alphabet="dna", identity_cutoff=0.6)
        self.assertEqual(fd.alignment.mode, "megablast")
        self.assertTrue(fd.regions)

    def test_pipeline_on_example_inputs(self) -> None:
        paths = [str(p) for p in sorted(_EXAMPLE_INPUTS.glob("*.gbk"))]
        self.assertTrue(paths, f"no example inputs in {_EXAMPLE_INPUTS}")
        fd = run_pipeline(paths, engine="blastn", alphabet="dna", identity_cutoff=0.6)
        self.assertEqual(fd.alignment.engine, "blastn")
        # No task given: parasail's default mode ("global") means plain blastn.
        self.assertEqual(fd.alignment.mode, "blastn")
        self.assertTrue(fd.regions)
        self.assertTrue(fd.links)
        self.assertGreater(len(fd.groups), 1)
        locus_uids = {l.uid for c in fd.clusters for l in c.loci}
        for r in fd.regions:
            self.assertIn(r.query, locus_uids)
            self.assertIn(r.target, locus_uids)
        # The OXA-232 plasmids share the blaOXA-232 region in both orientations.
        self.assertTrue(any(r.strand == -1 for r in fd.regions))
        self.assertNotIn('"seq"', fd.model_dump_json())


if __name__ == "__main__":
    unittest.main()
