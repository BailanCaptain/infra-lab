import unittest

from operator_audit import coverage, nanos, signature, timeline, union


def task(core, start, duration):
    return {"Accelerator Core": core, "Start Time(us)": str(start), "Duration(us)": str(duration)}


def gemm(us):
    return {**task("AI_CORE", 0, us), "Type": "MatMulV2",
            "Input Shapes": '"1,4;4,8"', "Input Data Types": "DT_BF16;DT_BF16",
            "Input Formats": "ND;ND", "Output Shapes": "1,8",
            "Output Data Types": "DT_BF16", "Output Formats": "ND"}


class TimelineAudit(unittest.TestCase):
    def test_integer_nanoseconds(self):
        self.assertEqual(nanos("1774497266889067.766\t"), 1774497266889067766)
        with self.assertRaises(ValueError):
            nanos("0.0001")

    def test_nested_and_touching_intervals(self):
        self.assertEqual(union([]), 0)
        self.assertEqual(union([(4, 6), (1, 5), (3, 4), (6, 8), (10, 11)]), 8)

    def test_overlap_and_idle(self):
        t = timeline([task("AI_CPU", 0, 900), task("COMMUNICATION", 100, 400),
                      task("AI_CORE", 300, 800), task("AI_VECTOR_CORE", 1200, 100)])
        self.assertEqual(t["busyMs"], 1.2)
        self.assertEqual(t["duplicateMs"], 1)
        self.assertEqual(t["gapMs"], 0.1)
        self.assertEqual(t["aicpuOverlapMs"], 0.8)
        self.assertEqual(t["commOverlapOtherMs"], 0.2)
        with self.assertRaises(ValueError):
            timeline([task("AI_CORE", 1, -2)])

    def test_different_layout_does_not_count_as_match(self):
        observed = [gemm(10), gemm(30), {**gemm(60), "Input Formats": "ND;FRACTAL_NZ"},
                    task("AI_CPU", 0, 1000), task("COMMUNICATION", 42, 300)]
        key = signature("MatMulV2", {**gemm(20), "Input Shapes": "1,4;4,8"})
        s = coverage(observed, {key: 20})
        self.assertEqual(s["matched"], 2)
        self.assertEqual(s["timePct"], 40)
        self.assertEqual(s["missingMs"]["MatMulV2"], 0.06)
        self.assertEqual(s["wapePct"], 50)
        self.assertIsNone(coverage(observed, {})["wapePct"])


if __name__ == "__main__":
    unittest.main()
