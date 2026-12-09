import random
import unittest
from pathlib import Path

from app.core.models import Cluster, Gene, Locus
from app.pipeline.run import run_pipeline
from app.pipeline.similarity import compute_links

try:
    import parasail  # noqa: F401

    HAVE_PARASAIL = True
except ImportError:
    HAVE_PARASAIL = False


def _cluster(cid: str, uid: str, translation: str) -> Cluster:
    gene = Gene(uid=uid, label=uid, start=0, end=len(translation) * 3, strand=1, translation=translation)
    return Cluster(uid=cid, name=cid, loci=[Locus(uid="l" + cid, name="l" + cid, start=0, end=9999, genes=[gene])])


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

    def test_local_evalue_counts_every_protein_compared(self) -> None:
        # A and B share only a 10-residue motif: E ≈ 1e-4 when they are all that
        # is compared, but ≈ 6e-3 once 100 more proteins are in the search, as a
        # BLAST or DIAMOND all-vs-all search of the same proteins would report it.
        rng = random.Random(21)
        motif = _random_protein(rng, 10)
        a = _random_protein(rng, 95) + motif + _random_protein(rng, 95)
        b = _random_protein(rng, 60) + motif + _random_protein(rng, 130)
        pair = [_cluster("c1", "gA", a), _cluster("c2", "gB", b)]
        self.assertEqual(len(compute_links(pair, engine="parasail", mode="local")), 1)

        crowd = Cluster(uid="c1", name="c1", loci=[Locus(uid="lc1", name="lc1", start=0, end=99999, genes=[
            Gene(uid=uid, label=uid, start=0, end=600, strand=1, translation=seq)
            for uid, seq in [("gA", a)] + [(f"pad{i}", _random_protein(rng, 200)) for i in range(100)]
        ])])
        self.assertEqual(compute_links([crowd, pair[1]], engine="parasail", mode="local"), [])

    def test_local_mode_links_no_unrelated_proteins_across_many_files(self) -> None:
        # 300 unrelated proteins in 5 files: ~36,000 pairs compared. Judged one
        # pair at a time, E ≤ 1e-3 let ~1 chance hit through per thousand pairs,
        # and grouping chained them into giant groups.
        rng = random.Random(22)
        clusters = [
            Cluster(uid=f"c{c}", name=f"c{c}", loci=[Locus(uid=f"l{c}", name=f"l{c}", start=0, end=99999, genes=[
                Gene(uid=f"g{c}_{i}", label=f"g{c}_{i}", start=0, end=600, strand=1, translation=_random_protein(rng, 200))
                for i in range(60)
            ])])
            for c in range(5)
        ]
        self.assertEqual(compute_links(clusters, engine="parasail", mode="local"), [])

    def test_local_mode_finds_a_duplicated_domain_twice_in_either_input_order(self) -> None:
        # A carries a domain twice, B once. Only the query is masked between
        # passes, so with B as the query the second copy in A was never found.
        rng = random.Random(23)
        dom = _random_protein(rng, 100)
        a = _random_protein(rng, 30) + dom + _random_protein(rng, 20) + dom + _random_protein(rng, 30)
        b = _random_protein(rng, 50) + dom + _random_protein(rng, 50)
        for clusters in (
            [_cluster("c1", "gA", a), _cluster("c2", "gB", b)],
            [_cluster("c2", "gB", b), _cluster("c1", "gA", a)],
        ):
            links = compute_links(clusters, engine="parasail", mode="local")
            starts_on_a = sorted(l.query_start if l.query == "gA" else l.target_start for l in links)
            self.assertEqual(len(starts_on_a), 2, f"{clusters[0].name} first")
            # The copies start at residues 30 and 150 of A's 280 (a hit may reach
            # a few residues into the random flank).
            for got, want in zip(starts_on_a, (30 / 280, 150 / 280)):
                self.assertAlmostEqual(got, want, delta=0.03)

    def test_links_do_not_depend_on_input_order(self) -> None:
        # Families of related proteins (substitutions and indels) spread over three
        # files. Which protein of a pair was the query followed file order, and
        # with it the choice among equally scoring alignments, the query-side
        # length check and the masking; the same input must give the same links.
        rng = random.Random(24)

        def evolve(seq: str) -> str:
            out = []
            for c in seq:
                r = rng.random()
                if r < 0.03:
                    continue
                if r < 0.06:
                    out.append(_random_protein(rng, rng.randint(1, 3)))
                out.append(rng.choice(_AMINO) if rng.random() < 0.35 else c)
            return "".join(out)

        families = [_random_protein(rng, rng.randint(60, 250)) for _ in range(12)]
        clusters = [
            Cluster(uid=f"c{c}", name=f"c{c}", loci=[Locus(uid=f"l{c}", name=f"l{c}", start=0, end=99999, genes=[
                Gene(uid=f"g{c}_{f}", label=f"g{c}_{f}", start=0, end=900, strand=1, translation=evolve(fam))
                for f, fam in enumerate(families)
            ])])
            for c in range(3)
        ]

        def oriented(links):
            # Each link as seen from its lower gene uid, so query/target order doesn't matter.
            out = []
            for l in links:
                m = l.metrics
                if l.query < l.target:
                    out.append((l.query, l.target, l.query_start, l.query_end, l.target_start, l.target_end, m.identity, m.similarity, m.coverage))
                else:
                    out.append((l.target, l.query, l.target_start, l.target_end, l.query_start, l.query_end, m.identity, m.similarity, m.coverage))
            return sorted(out)

        for mode in ("global", "local"):
            forward = oriented(compute_links(clusters, engine="parasail", mode=mode))
            backward = oriented(compute_links(clusters[::-1], engine="parasail", mode=mode))
            self.assertTrue(forward, mode)
            self.assertEqual(forward, backward, mode)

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

    def test_unknown_engine_raises(self) -> None:
        clusters = [_cluster("c1", "gA", _SEQ_A), _cluster("c2", "gB", _SEQ_B)]
        with self.assertRaises(ValueError):
            compute_links(clusters, engine="bogus")


if __name__ == "__main__":
    unittest.main()
