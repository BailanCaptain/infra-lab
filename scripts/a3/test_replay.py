import unittest
from unittest.mock import patch

from replay import evaluate, scenario, schedule, sum_capped
from step_cost import DOWN, QMM, index, interpolate
from sweep import calibrate, load


class ReplayTests(unittest.TestCase):
    def test_ordinary_matrix_key_drops_dummy_group_but_expert_key_keeps_it(self):
        def records(_, name):
            if name in (QMM, DOWN):
                groups = 1 if name == QMM else 8
                yield 12, 0, 1, 1, True, False, (2048, 4096, groups), 4

        with patch("step_cost.load", return_value=[]), patch("step_cost.samples", records):
            curves = index(None)
        self.assertEqual(interpolate(curves[QMM, (2048, 4096)], 4), 12)
        self.assertIn((DOWN, (2048, 4096, 8)), curves)
        self.assertNotIn((DOWN, (2048, 4096)), curves)

    def test_interpolate_requires_same_curve_and_bracket(self):
        curve = ([1, 4, 8], [11, 14, 22])
        self.assertEqual(interpolate(curve, 4), 14)
        self.assertEqual(interpolate(curve, 6), 18)
        for x in (0, 9):
            self.assertIsNone(interpolate(curve, x))

    def test_first_token_and_decode_priority(self):
        trace = []

        def clock(chunks, contexts, first):
            trace.append((chunks, len(contexts), first))
            self.assertLessEqual(sum(n for n, _ in chunks)+len(contexts), 4)
            return 1000, 250

        out = schedule(4, 3, 2, 2, clock, budget=4)
        self.assertEqual(trace, [([(4, 0)], 0, 1), ([(3, 0)], 1, 0),
                                 ([(1, 3)], 1, 1), ([], 1, 0)])
        self.assertEqual(out, dict(ttft=2, tpot=1, elapsed_us=5000, lookup_share=0.25))

    def test_chunked_prefill_and_tail(self):
        def clock(chunks, contexts, first):
            return 1000, 0

        one = schedule(9, 4, 1, 3, clock, budget=4)
        self.assertEqual(one, dict(ttft=3, tpot=1, elapsed_us=18000, lookup_share=0))
        wave = schedule(4, 3, 2, 3, clock, continuous=False, budget=4)
        self.assertEqual(wave["elapsed_us"], 7000)
        self.assertEqual(wave["ttft"], 1)

    def test_sparse_window_crossing(self):
        for start in (0, 2044, 2048, 4096):
            self.assertEqual(sum_capped(start, 16, 2048),
                             sum(min(x, 2048) for x in range(start+1, start+17)))

    def test_dp_normalization_and_guardrails(self):
        for model in ("qwen", "glm"):
            (ttft, tpot, speed), share = scenario(model, "8K", 1, 1)
            cards = 4 if model == "qwen" else 8
            self.assertAlmostEqual(speed, 256000/((ttft+255*tpot)*cards))
            self.assertTrue(0 < share < 1)
        with self.assertRaises(ValueError):
            scenario("qwen", "8K", 3, 12)

    def test_calibration_reproduces_constant_offset(self):
        prior = {c: (100., 20., c/10) for c in (1, 2, 4)}
        train = {c: (105., 18., c/12) for c in (1, 4)}
        self.assertEqual(calibrate(train, 2, "cycle", prior), (105, 18, 2/12))

    def test_same_targets_no_leakage(self):
        curves = load()
        a = evaluate(curves)
        curves["qwen-base", "8K"][2] = (1000, 90, 50)
        b = evaluate(curves)
        for name in a:
            before = a[name]["runs"]["matched-5"]["rows"]
            after = b[name]["runs"]["matched-5"]["rows"]
            self.assertEqual(len(before), 8)
            self.assertEqual([r["predicted"] for r in before], [r["predicted"] for r in after])
            self.assertNotEqual(before[0]["measured"], after[0]["measured"])
            self.assertTrue(all(r["target"] not in r["anchors"] for r in after))
