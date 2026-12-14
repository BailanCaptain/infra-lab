import unittest

from eval_events import estimate, evaluate, load_truth


class EventsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.runs = evaluate()

    def test_public_grid_and_p95(self):
        truth = load_truth()
        self.assertEqual(sum(map(len, truth.values())), 40)
        self.assertEqual(truth["glm-base", "8K"][1][3:], (1268.83, 22.67))
        for curve in truth.values():
            for tt, tp, _, tt95, tp95 in curve.values():
                self.assertGreaterEqual(tt95, tt)
                self.assertGreaterEqual(tp95, tp)

    def test_fixed_budget_and_target_isolation(self):
        for k in (3, 4, 5):
            rows = self.runs[f"fixed-{k}/scaled"]["rows"]
            self.assertEqual(len(rows), 20)
            for row in rows:
                self.assertEqual(len(set(row["anchors"])), k)
                self.assertIn(1, row["anchors"])
                self.assertNotIn(row["target"], row["anchors"])
        curve = load_truth()["glm-base", "8K"]
        prior = {c: (10, 10, 1, 20, 20) for c in curve}
        p = estimate(curve, 2, (1, 4), prior)
        del curve[2]
        self.assertEqual(p, estimate(curve, 2, (1, 4), prior))

    def test_balanced_load_matches_previous_replay(self):
        before = self.runs["raw/previous"]["rows"]
        after = self.runs["raw/events"]["rows"]
        self.assertEqual(len(after), 40)
        for a, b in zip(before, after):
            for x, y in zip(a["predicted"], b["predicted"]):
                self.assertAlmostEqual(x / y, 1, places=4)

    def test_reproduce_direct_control(self):
        report = self.runs["fixed-5/direct"]
        self.assertEqual([round(v, 2) for v in report["summary"]["mape"][:3]], [12.22, 3.77, 2.53])
        self.assertEqual(report["joint3"], 0)
