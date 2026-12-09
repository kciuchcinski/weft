import random
import unittest
from pathlib import Path

from app.core.models import Cluster, Gene, Locus
from app.pipeline.errors import InputError
from app.pipeline.run import run_pipeline
from app.pipeline.similarity import compute_links

try:
    import parasail  # noqa: F401

    HAVE_PARASAIL = True
except ImportError:
    HAVE_PARASAIL = False


def _cluster(cid: str, uid: str, translation: str, dna: str = "") -> Cluster:
    length = len(dna) or len(translation) * 3
    gene = Gene(uid=uid, label=uid, start=0, end=length, strand=1, translation=translation, dna=dna)
    return Cluster(uid=cid, name=cid, loci=[Locus(uid="l" + cid, name="l" + cid, start=0, end=99999, genes=[gene])])


# 33-residue conserved core flanked by divergent 16-residue tails, so the shared
# region is ~the middle 50% of each protein.
_CORE = "WWWWWQHKMLARNDTGYFPVSAEIWQHKMLARND"
_FLANK_A = "AAAAAAAAAAAAAAAA"
_FLANK_B = "GGGGGGGGGGGGGGGG"
_SEQ_A = _FLANK_A + _CORE + _FLANK_A
_SEQ_B = _FLANK_B + _CORE + _FLANK_B

_AMINO = "ACDEFGHIKLMNPQRSTVWY"
_EXAMPLE_INPUTS = Path(__file__).resolve().parents[2] / "examples" / "OXA-232" / "input"


def _random_protein(rng: random.Random, length: int) -> str:
    return "".join(rng.choice(_AMINO) for _ in range(length))


def _random_dna(rng: random.Random, length: int) -> str:
    return "".join(rng.choice("ACGT") for _ in range(length))


# Fourfold-degenerate codon families: any third base gives the same amino acid.
_FOURFOLD = {"A": "GC", "G": "GG", "P": "CC", "T": "AC", "V": "GT"}


def _synonymous_pair(rng: random.Random, codons: int) -> tuple[str, str, str]:
    """One protein encoded twice, with a different third base in every codon."""
    protein = "".join(rng.choice(list(_FOURFOLD)) for _ in range(codons))
    a, b = [], []
    for aa in protein:
        third_a, third_b = rng.sample("ACGT", 2)
        a.append(_FOURFOLD[aa] + third_a)
        b.append(_FOURFOLD[aa] + third_b)
    return protein, "".join(a), "".join(b)


@unittest.skipUnless(HAVE_PARASAIL, "parasail not installed")
class ParasailEngineTests(unittest.TestCase):
    def test_local_mode_reports_partial_region(self) -> None:
        clusters = [_cluster("c1", "gA", _SEQ_A), _cluster("c2", "gB", _SEQ_B)]
        links = compute_links(clusters, engine="parasail", mode="local", identity_cutoff=0.3)

        self.assertEqual(len(links), 1)
        link = links[0]
        # Perfect identity over roughly half the protein.
        self.assertGreater(link.metrics.identity, 0.95)
        self.assertLess(link.metrics.coverage, 0.7)
        self.assertGreater(link.metrics.coverage, 0.3)
        # Aligned span sits in the middle of each protein.
        for start, end in ((link.query_start, link.query_end), (link.target_start, link.target_end)):
            self.assertIsNotNone(start)
            self.assertIsNotNone(end)
            self.assertGreater(start, 0.1)
            self.assertLess(end, 0.9)
            self.assertAlmostEqual(start, 0.24, delta=0.06)
            self.assertAlmostEqual(end, 0.76, delta=0.06)

    def test_local_span_starting_at_one_sequences_first_residue(self) -> None:
        # B is A minus a 50-residue N-terminal extension, so the match starts at
        # B's first residue but A's 51st. parasail's cigar reports both begins as
        # 0 here; the span and coverage must still put the match at A's C-terminal 80 %.
        rng = random.Random(8)
        core = _random_protein(rng, 200)
        clusters = [_cluster("c1", "gA", _random_protein(rng, 50) + core), _cluster("c2", "gB", core)]
        (link,) = compute_links(clusters, engine="parasail", mode="local")
        self.assertAlmostEqual(link.query_start, 0.2, delta=0.01)
        self.assertAlmostEqual(link.query_end, 1.0, delta=0.01)
        self.assertAlmostEqual(link.target_start, 0.0, delta=0.01)
        self.assertAlmostEqual(link.target_end, 1.0, delta=0.01)
        self.assertAlmostEqual(link.metrics.coverage, 0.8, delta=0.01)

    def test_local_mode_finds_both_of_two_crossing_regions(self) -> None:
        # A = D1·x·D2 and B = D2·y·D1: two shared regions in opposite order. Each
        # starts at the first residue of one protein, so a misread begin used to
        # misplace it and, when D2 came first, mask all of A up to D2's end,
        # losing D1. Either input order must find both, correctly placed.
        rng = random.Random(9)
        d1, d2 = _random_protein(rng, 80), _random_protein(rng, 80)
        a = d1 + _random_protein(rng, 40) + d2
        b = d2 + _random_protein(rng, 40) + d1
        for first, second in (("a", "b"), ("b", "a")):
            seqs = {"a": a, "b": b}
            clusters = [_cluster("c1", "g" + first, seqs[first]), _cluster("c2", "g" + second, seqs[second])]
            links = compute_links(clusters, engine="parasail", mode="local")
            self.assertEqual(len(links), 2, f"{first} first")
            spans = sorted(
                # Read every link as (span on a, span on b).
                (l.query_start, l.query_end, l.target_start, l.target_end) if l.query == "ga"
                else (l.target_start, l.target_end, l.query_start, l.query_end)
                for l in links
            )
            for got, want in zip(spans, [(0.0, 0.4, 0.6, 1.0), (0.6, 1.0, 0.0, 0.4)]):
                for g, w in zip(got, want):
                    self.assertAlmostEqual(g, w, delta=0.03, msg=f"{first} first: {spans}")

    def test_local_mode_ignores_unrelated_proteins(self) -> None:
        # Unrelated proteins share only short chance matches, which aren't significant.
        # (This seed gives a 30%+-identity SW hit with E ≈ 0.02 that used to pass.)
        rng = random.Random(0)
        clusters = [
            _cluster("c1", "gA", _random_protein(rng, 300)),
            _cluster("c2", "gB", _random_protein(rng, 300)),
        ]
        links = compute_links(clusters, engine="parasail", mode="local", identity_cutoff=0.3)
        self.assertEqual(links, [])

    def test_local_mode_groups_match_global_on_example_inputs(self) -> None:
        # Local mode may add a few partial links but must not chain chance matches
        # into extra merges: grouping should match global mode. No skip guard: the
        # inputs are tracked, so a missing directory should fail, not pass silently.
        paths = sorted(str(p) for p in _EXAMPLE_INPUTS.glob("*.gbk"))
        self.assertTrue(paths, f"no example inputs in {_EXAMPLE_INPUTS}")
        global_fd = run_pipeline(paths, engine="parasail", mode="global")
        local_fd = run_pipeline(paths, engine="parasail", mode="local")
        self.assertEqual(len(local_fd.groups), len(global_fd.groups))
        self.assertGreaterEqual(len(local_fd.links), len(global_fd.links))
        self.assertLessEqual(len(local_fd.links), len(global_fd.links) + 10)

    def test_global_mode_spans_full_length(self) -> None:
        clusters = [_cluster("c1", "gA", _SEQ_A), _cluster("c2", "gB", _SEQ_B)]
        links = compute_links(clusters, engine="parasail", mode="global", identity_cutoff=0.3)

        self.assertEqual(len(links), 1)
        link = links[0]
        # Global identity is diluted by the divergent flanks; span is full-length.
        self.assertLess(link.metrics.identity, 0.7)
        self.assertAlmostEqual(link.query_start, 0.0, delta=0.02)
        self.assertAlmostEqual(link.query_end, 1.0, delta=0.02)
        self.assertAlmostEqual(link.target_start, 0.0, delta=0.02)
        self.assertAlmostEqual(link.target_end, 1.0, delta=0.02)

    def test_dedup_fans_out_identical_protein(self) -> None:
        # Same protein in three clusters → one link per cross-cluster pair (3).
        clusters = [
            _cluster("c1", "g1", _CORE),
            _cluster("c2", "g2", _CORE),
            _cluster("c3", "g3", _CORE),
        ]
        links = compute_links(clusters, engine="parasail", mode="global", identity_cutoff=0.3)
        self.assertEqual(len(links), 3)
        self.assertTrue(all(l.metrics.identity == 1.0 for l in links))
        pairs = {frozenset((l.query, l.target)) for l in links}
        self.assertEqual(len(pairs), 3)

    def test_long_similar_proteins_survive_16_bit_overflow(self) -> None:
        # 4,000 W×W matches score ~44,000, past the 16-bit range. A saturated
        # alignment reports score 0, which local mode reads as "no match", so the
        # link silently vanished unless the alignment is redone in 32 bits.
        a = "W" * 4000
        b = a[:-1] + "A"
        clusters = [_cluster("c1", "gA", a), _cluster("c2", "gB", b)]
        links = compute_links(clusters, engine="parasail", mode="local", identity_cutoff=0.3)
        self.assertEqual(len(links), 1)
        self.assertGreater(links[0].metrics.identity, 0.999)

    def test_unknown_engine_raises(self) -> None:
        clusters = [_cluster("c1", "gA", _SEQ_A), _cluster("c2", "gB", _SEQ_B)]
        with self.assertRaises(ValueError):
            compute_links(clusters, engine="bogus")



@unittest.skipUnless(HAVE_PARASAIL, "parasail not installed")
class DnaAlignmentTests(unittest.TestCase):
    def test_dna_sees_synonymous_changes_that_protein_hides(self) -> None:
        protein, dna_a, dna_b = _synonymous_pair(random.Random(0), 200)
        clusters = [_cluster("c1", "gA", protein, dna_a), _cluster("c2", "gB", protein, dna_b)]

        (prot_link,) = compute_links(clusters, mode="global", alphabet="protein")
        (dna_link,) = compute_links(clusters, mode="global", alphabet="dna", identity_cutoff=0.6)

        self.assertEqual(prot_link.metrics.identity, 1.0)
        # Every third base differs: two of three positions match.
        self.assertAlmostEqual(dna_link.metrics.identity, 2 / 3, delta=0.03)
        # Similarity would only repeat identity for DNA, so it isn't reported.
        self.assertIsNone(dna_link.metrics.similarity)
        self.assertAlmostEqual(dna_link.query_start, 0.0, delta=0.02)
        self.assertAlmostEqual(dna_link.query_end, 1.0, delta=0.02)

    def test_dna_local_mode_reports_partial_region(self) -> None:
        rng = random.Random(1)
        core = _random_dna(rng, 300)
        a = _random_dna(rng, 150) + core + _random_dna(rng, 150)
        b = _random_dna(rng, 150) + core + _random_dna(rng, 150)
        clusters = [_cluster("c1", "gA", "M", a), _cluster("c2", "gB", "M", b)]

        links = compute_links(clusters, mode="local", alphabet="dna", identity_cutoff=0.6)

        self.assertEqual(len(links), 1)
        link = links[0]
        self.assertGreater(link.metrics.identity, 0.95)
        self.assertAlmostEqual(link.metrics.coverage, 0.5, delta=0.05)
        for start, end in ((link.query_start, link.query_end), (link.target_start, link.target_end)):
            self.assertAlmostEqual(start, 0.25, delta=0.03)
            self.assertAlmostEqual(end, 0.75, delta=0.03)

    def test_dna_local_span_starting_at_one_sequences_first_base(self) -> None:
        # B is A minus a 150 nt 5' extension: the match starts at B's first base.
        rng = random.Random(10)
        core = _random_dna(rng, 600)
        a = _random_dna(rng, 150) + core
        clusters = [_cluster("c1", "gA", "M", a), _cluster("c2", "gB", "M", core)]
        (link,) = compute_links(clusters, mode="local", alphabet="dna", identity_cutoff=0.6)
        self.assertAlmostEqual(link.query_start, 0.2, delta=0.01)
        self.assertAlmostEqual(link.target_start, 0.0, delta=0.01)
        self.assertAlmostEqual(link.metrics.coverage, 0.8, delta=0.01)

    def test_dna_local_mode_ignores_unrelated_sequences(self) -> None:
        # Four letters give long chance matches; the BLASTN E-value must drop them.
        rng = random.Random(2)
        for _ in range(10):
            clusters = [
                _cluster("c1", "gA", "M", _random_dna(rng, 900)),
                _cluster("c2", "gB", "M", _random_dna(rng, 900)),
            ]
            self.assertEqual(compute_links(clusters, mode="local", alphabet="dna", identity_cutoff=0.3), [])

    def test_ambiguity_codes_and_masked_regions_score_as_mismatches(self) -> None:
        # 60 nt shared, then 40 nt of N against real bases, then 60 nt shared. If N
        # scored 0 the two halves would join into one region over the Ns.
        rng = random.Random(3)
        left, right = _random_dna(rng, 60), _random_dna(rng, 60)
        a = left + "N" * 40 + right
        b = left + _random_dna(rng, 40) + right
        clusters = [_cluster("c1", "gA", "M", a), _cluster("c2", "gB", "M", b)]
        links = compute_links(clusters, mode="local", alphabet="dna", identity_cutoff=0.6)
        self.assertEqual(len(links), 2)
        self.assertTrue(all(l.metrics.identity == 1.0 for l in links))

    def test_dna_local_mode_drops_regions_under_50_nt(self) -> None:
        # A 40 nt exact match is "significant" for one pair (E ≈ 1e-10) but, across
        # many pairs, short hits like it chain unrelated genes together.
        rng = random.Random(5)
        shared = _random_dna(rng, 40)
        a = _random_dna(rng, 300) + shared + _random_dna(rng, 300)
        b = _random_dna(rng, 300) + shared + _random_dna(rng, 300)
        clusters = [_cluster("c1", "gA", "M", a), _cluster("c2", "gB", "M", b)]
        self.assertEqual(compute_links(clusters, mode="local", alphabet="dna", identity_cutoff=0.6), [])

    def test_genes_without_dna_sit_out(self) -> None:
        clusters = [_cluster("c1", "gA", "M", _random_dna(random.Random(4), 300)), _cluster("c2", "gB", "M")]
        self.assertEqual(compute_links(clusters, alphabet="dna"), [])

    def test_diamond_rejects_dna(self) -> None:
        clusters = [_cluster("c1", "gA", "M", "ATG"), _cluster("c2", "gB", "M", "ATG")]
        with self.assertRaises(InputError):
            compute_links(clusters, engine="diamond", alphabet="dna")

    def test_unknown_alphabet_raises(self) -> None:
        clusters = [_cluster("c1", "gA", _SEQ_A), _cluster("c2", "gB", _SEQ_B)]
        with self.assertRaises(ValueError):
            compute_links(clusters, alphabet="rna")

    def test_pipeline_records_dna_alignment_on_example_inputs(self) -> None:
        paths = sorted(str(p) for p in _EXAMPLE_INPUTS.glob("*.gbk"))
        self.assertTrue(paths, f"no example inputs in {_EXAMPLE_INPUTS}")
        fd = run_pipeline(paths, engine="parasail", mode="global", alphabet="dna", identity_cutoff=0.6)
        self.assertEqual(fd.alignment.engine, "parasail")
        self.assertEqual(fd.alignment.mode, "global")
        self.assertEqual(fd.alignment.alphabet, "dna")
        self.assertTrue(fd.links)
        self.assertTrue(all(l.metrics.similarity is None for l in fd.links))
        # Above the ~50 % chance identity of unrelated DNA, genes don't all chain
        # into one group (at the protein default of 0.3 they do).
        self.assertGreater(len(fd.groups), 1)


if __name__ == "__main__":
    unittest.main()
