"""Check the selection rules with synthetic rows. No registry or network access."""
import json
import unittest

from kernel_bank import BF, curves, key_for, dump


def row(shapes, out, types=BF+";"+BF, fmt="ND;ND", dtype=BF, duration=6):
    return {"Input Shapes": shapes, "Output Shapes": out, "Input Data Types": types,
            "Input Formats": fmt, "Output Data Types": dtype, "Average Duration(us)": str(duration)}


class Selection(unittest.TestCase):
    def test_mhc_shapes_and_unstable_samples(self):
        pre = row("8,4,4096;24,16384;3;24", "8,4096;8,4;8,4,4",
                  "DT_BF16;FLOAT;FLOAT;FLOAT", dtype="DT_BF16;FLOAT;FLOAT")
        post = row("1,8,4096;1,8,4,4096;1,8,4;1,8,4,4", "1,8,4,4096",
                   "DT_BF16;DT_BF16;FLOAT;FLOAT")
        self.assertEqual(key_for(pre, "HcPre"), (("hcPre", 4, 4096), 8))
        self.assertEqual(key_for(post, "HcPost"), (("hcPost", 4, 4096), 8))
        self.assertIsNone(key_for({**pre, "Input Shapes": "8,4,4096;16,16384;3;16"}, "HcPre"))
        self.assertIsNone(key_for({**post, "Output Shapes": "1,8,4096"}, "HcPost"))
        noisy = [{**post, "Microbench Std Duration(us)": sd} for sd in ("6", "nan", "-1", "200")]
        self.assertEqual(list(curves(noisy, "HcPost")), [])
        self.assertEqual(list(curves([{**post, "Microbench Std Duration(us)": "1"}], "HcPost")),
                         [("hcPost:4:4096", [8], [6])])

    def test_median_filters_non_positive_durations_and_sorts_by_axis(self):
        data = [row("4,1024;4096,1024", "4,4096", duration=d)
                for d in [9, 5, 7, 1, float("nan"), -4, float("inf"), 0]]
        data.append(row("1,1024;4096,1024", "1,4096", duration=3))
        self.assertEqual(list(curves(reversed(data), "MatMulV2")), [("mm16:1024:4096", [1, 4], [3, 6])])

    def test_projection_shapes_and_precision_are_not_interchangeable(self):
        self.assertIsNone(key_for(row("2,512;512,768", "2,768"), "MatMulV3"))
        self.assertIsNone(key_for(row("2,512;768,512", "2,768", dtype="FP16"), "MatMulV3"))
        nz = row("2,512;768,512", "2,768", "INT8;INT8", "ND;FRACTAL_NZ")
        self.assertEqual(key_for(nz, "QuantBatchMatmulV3"), (("mm8", 512, 768), 2))
        self.assertIsNone(key_for(nz, "MatMulV3"))
        self.assertIsNone(key_for({**nz, "Input Formats": "ND;ND"}, "QuantBatchMatmulV3"))
        w4 = row("9,512;64,768,512", "9,768", "INT8;DT_INT4", "ND;FRACTAL_NZ")
        self.assertEqual(key_for(w4, "GroupedMatmul"), (("group4", 512, 768, 64), 9))

    def test_single_token_decode_excludes_speculative_verification(self):
        base = row("1,4,16,128;1;1;1;1;1;5", "1,4,16,128")
        self.assertEqual(key_for(base, "RecurrentKda"), (("recurrent", 16, 128), 4))
        self.assertIsNone(key_for({**base, "Input Shapes": "1,4,16,128;1;1;1;1;1;3"}, "RecurrentKda"))
        self.assertEqual(key_for(row("12,512;4,512;1;1;4", "12,512"), "CausalConv1d"),
                         (("conv", 512, 4, 3), 12))

    def test_ambiguous_sparse_chunks_do_not_pollute_the_decode_proxy(self):
        def sparse(batch):
            return key_for(row(f"8,16,512;1;1;8,1,2048;1;{batch}", "1"), "SparseFlashAttention")
        self.assertIsNone(sparse(2))
        self.assertEqual(sparse(8), (("sparseDecode", 16, 512, 2048), 8))
        self.assertEqual(sparse(1), (("sparsePrefill", 16, 512, 2048), 8))

    def test_multi_sequence_sparse_prefill_has_its_own_shape_family(self):
        def group(m=4100,b=4,rows=4,kv=4,top=2048):
            return row(f"{m},8,512;1766,128,1,512;1766,128,1,512;{m},1,{top};"
                       f"{rows},1584;{b};{kv};{m},8,64;1766,128,1,64",
                       f"{m},8,512", f"{BF};{BF};{BF};INT32;INT32;INT32;INT32;{BF};{BF}")
        op = "SparseFlashAttention"
        self.assertEqual(key_for(group(),op), (("sparseBatch",8,512,2048,4),4100))
        self.assertEqual(key_for(group(b=2,rows=2,kv=2),op), (("sparseBatch",8,512,2048,2),4100))
        for sample in [group(4099),group(256),group(kv=2),group(rows=1),
                       {**group(),"Output Shapes":"4100,16,512"},
                       {**group(),"Input Data Types":BF+";"+BF}]:
            self.assertIsNone(key_for(sample,op))

    def test_collectives_use_bytes_and_preserve_number_of_devices(self):
        base = {"num_devices": "8", "message_bytes": "256", "Duration(us)": "2.75", "dtype": BF}
        data = [base, {**base, "dtype": "INT8"}, {**base, "message_bytes": "0"}]
        self.assertEqual(list(curves(data, "hcom_allReduce_")), [("allReduce:8", [256], [2.75])])

    def test_bf16_duplication_and_weighted_combine_are_separate_families(self):
        split = row("4,7168;4,8", "32,7168;32", BF+";INT32", dtype=BF+";INT32")
        merge = row("32,7168;32;4,8", "4,7168", BF+";INT32;"+BF, fmt="ND;ND;ND")
        self.assertEqual(key_for(split, "MoeTokenPermute"), (("duplicate",7168,8),4))
        self.assertEqual(key_for(merge, "MoeTokenUnpermute"), (("combine",7168,8),4))
        for extra in ({"Input Data Types": BF+";INT64"}, {"Output Shapes": "32,7168;4"},
                      {"Input Shapes": "4,7168;5,8"}, {"Output Data Types": BF}):
            self.assertIsNone(key_for({**split, **extra}, "MoeTokenPermute"))
        for extra in ({"Input Shapes": "32,7168;32;4,7"}, {"Output Shapes": "4,6144"},
                      {"Input Data Types": BF+";INT32;FLOAT"}, {"Input Shapes": "32,7168;31;4,8"}):
            self.assertIsNone(key_for({**merge, **extra}, "MoeTokenUnpermute"))

    def test_dispatches_do_not_mix_gate_choices_or_unweighted_and_weighted_gather(self):
        self.assertEqual(key_for(row("2,256;256","2,8;2,8;2,256"), "MoeGatingTopK"), (("topK",256,8),2))
        self.assertEqual(key_for(row("3,4096;3;","3,4096", BF+";INT32;DT_UNDEFINED"), "MoeTokenUnpermute"), (("unpermute",4096),3))
        self.assertIsNone(key_for(row("9,4096;9;3,3","3,4096"), "MoeTokenUnpermute"))
        self.assertEqual(key_for(row("3,4096;3","3,4096","INT8;INT32", dtype="INT8"), "MoeTokenPermute"),
                         (("permute8",4096),3))
        self.assertIsNone(key_for(row("3,4096;3,1","3,4096","INT8;INT32",dtype="INT8"), "MoeTokenPermute"))

    def test_compact_export_roundtrip(self):
        bank = {"schema": 1, "revision": "abc", "sources": [], "curves": {"mm8:512:768": [[0,[1],[10]]]}}
        self.assertEqual(json.loads(dump(bank)), bank)


if __name__ == "__main__":
    unittest.main()
