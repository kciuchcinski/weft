// The input files of the bundled example (the OXA-232 plasmids behind Figure 1),
// which "Load example → OXA-232 plasmids – stage files" stages.
//
// They live once, under examples/OXA-232/input/ beside the dataset's README. Each is
// imported with Vite's `?url`, so the dev server serves it from there and the build
// copies it into dist. Listed by name, never globbed: a synced folder can hold
// conflict copies ("name 2.gbk") beside them. backend/tests/test_examples.py
// parses every file listed here.
import pUCLA from "../../examples/OXA-232/input/CP012562_pUCLAOXA232-1.gbk?url";
import pIsolateE from "../../examples/OXA-232/input/CP135483_pIsolateE_B.gbk?url";
import pKPN20 from "../../examples/OXA-232/input/NZ_CP092341_pKPN20-5.gbk?url";
import YDC775 from "../../examples/OXA-232/input/NZ_RJTR01_YDC775-9.gbk?url";
import KP448 from "../../examples/OXA-232/input/OY978238_KP4482023BGR.gbk?url";

export const EXAMPLE_FILES: { name: string; url: string }[] = [
  { name: "CP012562_pUCLAOXA232-1.gbk", url: pUCLA },
  { name: "CP135483_pIsolateE_B.gbk", url: pIsolateE },
  { name: "NZ_CP092341_pKPN20-5.gbk", url: pKPN20 },
  { name: "NZ_RJTR01_YDC775-9.gbk", url: YDC775 },
  { name: "OY978238_KP4482023BGR.gbk", url: KP448 },
];
