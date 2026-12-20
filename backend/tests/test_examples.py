import re
import unittest
from collections import defaultdict
from pathlib import Path

from app.pipeline.parse import parse_files
from app.pipeline.run import enforce_limits

_REPO = Path(__file__).resolve().parents[2]
_MANIFEST = _REPO / "frontend" / "src" / "examples.ts"

_IMPORT = re.compile(r'^import (\w+) from "\.\./\.\./examples/([^"?]+)\?url";$', re.M)
_ENTRY = re.compile(r'\{ name: "([^"]+)", url: (\w+) \}')


class ExampleInputsTests(unittest.TestCase):
    """The Examples dialog stages these files as-is, so each dataset must parse
    and fit the job limits, and each file's name must match the file it fetches."""

    @classmethod
    def setUpClass(cls) -> None:
        text = _MANIFEST.read_text()
        cls.imports = {var: path for var, path in _IMPORT.findall(text)}
        cls.entries = _ENTRY.findall(text)

    def test_manifest_lists_files(self) -> None:
        self.assertTrue(self.imports)
        self.assertEqual(len(self.entries), len(self.imports))

    def test_names_match_files(self) -> None:
        for name, var in self.entries:
            self.assertIn(var, self.imports, name)
            self.assertEqual(Path(self.imports[var]).name, name)
            self.assertTrue((_REPO / "examples" / self.imports[var]).is_file(), name)

    def test_each_dataset_parses_within_limits(self) -> None:
        by_dataset: dict[str, list[str]] = defaultdict(list)
        for path in self.imports.values():
            by_dataset[path.split("/")[0]].append(str(_REPO / "examples" / path))
        for dataset, paths in by_dataset.items():
            with self.subTest(dataset=dataset):
                clusters = parse_files(paths)
                self.assertTrue(clusters)
                self.assertTrue(all(locus.genes for c in clusters for locus in c.loci))
                enforce_limits(clusters)


if __name__ == "__main__":
    unittest.main()
