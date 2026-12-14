import unittest

from eval_events import load_truth
from offline import choose, compare, run


class OfflineTests(unittest.TestCase):
    def test_holdout_uses_only_baseline_observations(self):
        data = load_truth()
        report = run(data)
        scores = report["results"]
        self.assertEqual(scores["paired"]["joint"], 11)
        self.assertEqual(scores["paired_inner"]["joint"], 6)
        self.assertEqual(scores["unseen_concurrency"]["joint"], 0)
        self.assertEqual(scores["operator_only"]["joint"], 0)
        self.assertEqual(len(report["decisions"]), 20)
        self.assertEqual(sum(r["optimal"] for r in report["decisions"]), 11)
        for row in scores["unseen_concurrency"]["rows"]:
            self.assertNotIn(row["target"], row["anchors"])
        data["qwen-fused", "8K"][4] = (1, 1, 1000, 2, 2)
        other = run(data)
        for k, result in scores.items():
            self.assertEqual([r["predicted"] for r in result["rows"]],
                             [r["predicted"] for r in other["results"][k]["rows"]])
        self.assertEqual([r["selected"] for r in report["decisions"]],
                         [r["selected"] for r in other["decisions"]])

    def test_unknown_concurrency_excludes_the_old_observation_too(self):
        data = load_truth()
        def estimate():
            return next(r["predicted"] for r in run(data)["results"]["unseen_concurrency"]["rows"]
                        if r["model"] == "glm" and r["workload"] == "128K")
        old = estimate()
        data["glm-base", "128K"][2] = (1, 1, 1000, 2, 2)
        self.assertEqual(old, estimate())

    def test_limits_and_no_match(self):
        baseline = {1: (100, 30, 10), 2: (200, 30, 10), 4: (300, 60, 20)}
        self.assertIsNone(choose(baseline, 99, 60))
        self.assertEqual(choose(baseline, 200, 30), 1)
        self.assertEqual(choose(baseline, 300, 60), 4)
        failed = compare({1: (100, 30, 10)}, {1: (110, 40, 15)})[0]
        self.assertIsNone(failed["best"])
        self.assertFalse(failed["optimal"])
