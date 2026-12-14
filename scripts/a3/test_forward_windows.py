import unittest

from forward_windows import ANCHORS, SHAPES, analyze, micro_match, qwen_group, tensor_signature


def record(start="0", duration="1", name=ANCHORS[0], core="AI_CORE", device="0"):
    return {"Device_id": device, "Start Time(us)": start, "Duration(us)": duration,
            "Type": name, "Accelerator Core": core}


class ForwardWindows(unittest.TestCase):
    def test_exact_clipping_and_overlapping_collectives(self):
        base = "1774497535428633."
        copy = record(base + "002", "0.009", "AllReduce", "COMMUNICATION")
        rows = [record(base + "000", "0.007", "carry-in"), record(base + "001", "0.002"),
                copy, dict(copy), record(base + "004", "0.002"),
                record(base + "009", "0.007", "helper", "AI_CPU"),
                record(base + "014", "0.003", "AllGather", "COMMUNICATION"),
                record(base + "015", "0.002")]
        t = analyze(rows, ANCHORS[0], expected=3)
        self.assertEqual(t["layerNs"], [3, 11])
        self.assertEqual(t["spanNs"], 14)
        self.assertEqual(t["beforeNs"], 1)
        self.assertEqual(t["afterNs"], 2)
        self.assertEqual((t["commRows"], t["distinctComm"]), (3, 2))
        self.assertEqual(t["rawCommNs"], 19)
        self.assertEqual(t["commNs"], 10)
        self.assertEqual(t["nonCommNs"], 6)
        self.assertEqual(t["overlapNs"], 5)
        self.assertEqual(t["breakdown"]["overlapNs"], [2, 3])
        self.assertEqual(t["breakdown"]["commNs"], [2, 8])
        self.assertEqual(t["leaders"][1][0], {"op": "AllReduce", "ns": 7})
        self.assertEqual(t["special"], {})
        self.assertEqual((t["aiCpuNs"], t["aiCpuOnlyNs"], t["blankNs"]), (6, 3, 0))

    def test_gaps_and_invalid_windows(self):
        a = record()
        b = record("8")
        self.assertEqual(analyze([a, b], ANCHORS[0])["blankNs"], 7000)
        for bad in ([a], [a, a], [b, a], [a, record("12", name="x"), b],
                    [a, record("1", device="1")], [a, record("1", device="")],
                    [a, record("1", name=" "), b], [a, record("1", core=None)],
                    [a, record("0.0001")], [a, record("-1")], [a, record("NaN")],
                    [a, record("1", "Infinity")], [a, record("1", "oops")],
                    [a, record("1", "0")], [a, record("1", "-2")]):
            with self.subTest(rows=bad), self.assertRaises(ValueError):
                analyze(bad, ANCHORS[0])
        with self.assertRaises(ValueError):
            analyze([a, b], ANCHORS[0], expected=3)
        with self.assertRaises(ValueError):
            analyze([a, b], ANCHORS[1])

    def test_detector_does_not_reuse_profiling_durations(self):
        sample = {k: "tensor" for k in SHAPES}
        sample.update({"Average Duration(us)": "4.2", "Profiling Average Duration(us)": "1"})
        key = tensor_signature(sample)
        self.assertEqual(micro_match([sample], key)["us"], 4.2)
        self.assertIsNone(micro_match([sample, sample], key))
        for field in [*SHAPES, "Average Duration(us)"]:
            self.assertIsNone(micro_match([{**sample, field: ""}], key))

    def test_qwen_uses_tensor_shapes_and_precision(self):
        mm = {"Type": "MatMulCommon", "Input Shapes": '"16,5120;768,5120"',
              "Input Data Types": "DT_BF16;DT_BF16", "Output Data Types": "DT_BF16",
              "Output Shapes": '"16,768"'}
        self.assertEqual(qwen_group(mm, 16), "qkv")
        for key, val in (("Input Shapes", "16,5120;5120,768"), ("Output Shapes", "16,512"),
                         ("Input Data Types", "DT_INT8;DT_INT8"), ("Output Data Types", "DT_FLOAT16")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                qwen_group({**mm, key: val}, 16)


if __name__ == "__main__":
    unittest.main()
