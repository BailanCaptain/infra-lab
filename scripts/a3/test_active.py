import unittest
from pathlib import Path

from active import GRID, POLICIES, from_file, recommend, report, run, trace
from sweep import load


class ActiveTests(unittest.TestCase):
    def test_only_selected_points_are_read(self):
        curve = load()["qwen-base", "8K"]
        pool = {c: 32 for c in GRID if c != 16}
        for policy in POLICIES:
            seen = []

            def read(c):
                self.assertNotIn(c, seen)
                self.assertIn(c, pool)
                seen.append(c)
                return curve[c]

            probes = trace(pool, read, 4, policy, 5)
            for i in range(5):
                self.assertEqual(len(seen), i)
                decision = next(probes)
                self.assertEqual(seen[-1], decision["next"])
            self.assertEqual(seen[:2], [1, 64])

    def test_hidden_target_cannot_change_policy(self):
        curves = load()
        _, before = run(curves)
        curves["glm-base", "8K"][8] = (90000, 90000, 0.01)
        _, after = run(curves)
        for name in before:
            if name.startswith(("oracle", "matched")):
                continue
            def get(data):
                return next(r for r in data[name] if r["stack"] == "glm-base" and r["target"] == 8)
            self.assertEqual(get(before)["anchors"], get(after)["anchors"])
            self.assertEqual(get(before)["predicted"], get(after)["predicted"])
            self.assertEqual(get(before)["seconds"], get(after)["seconds"])
            self.assertNotEqual(get(before)["errors"], get(after)["errors"])

    def test_paired_budgets_and_upper_bound(self):
        _, results = run(load())
        for policy in POLICIES:
            for k in (3, 4, 5):
                key = f"{policy}-{k}"
                self.assertEqual(len(results[key]), 20)
                for row, timed, fixed, best in zip(results[key], results["time-"+key],
                                                    results[f"fixed-{k}"], results["oracle-any-pair"]):
                    self.assertEqual(len(row["anchors"]), k)
                    self.assertNotIn(row["target"], row["anchors"])
                    self.assertEqual(timed["measured"], fixed["measured"])
                    self.assertLessEqual(timed["seconds"], fixed["seconds"]+1e-8)
                    self.assertLessEqual(max(best["errors"]), max(row["errors"])+1e-8)
                    self.assertEqual(timed["anchors"][:k], row["anchors"][:len(timed["anchors"])])
            self.assertEqual(report(results[f"matched-{policy}-5"])["mape"],
                             report(results["matched-fixed-5"])["mape"])

    def test_new_measurement_changes_next_choice(self):
        pool = {c: 16 for c in GRID}
        qwen, glm = [load()[m, "8K"] for m in ("qwen-base", "glm-base")]
        for curve, expected in ((qwen, 32), (glm, 4)):
            known = {c: curve[c] for c in (1, 8, 64)}
            self.assertEqual(recommend(known, pool, 4, 256)["next"], expected)
        example = from_file(Path(__file__).with_name("active-example.json"))
        self.assertEqual(example["disagreement"]["next"], 32)
        self.assertEqual(example["per_second"]["next"], 16)

    def test_validation_and_stop(self):
        pool = {1: 8, 64: 8}
        valid = (2, 3, 4)
        self.assertIsNone(recommend({1: valid, 64: valid}, pool, 4, 256))
        for measured in ({1: (0, 1, 1)}, {8: valid}, {1: (1, 2)}, {1: (1, 2, float("nan"))}):
            with self.assertRaises(ValueError):
                recommend(measured, pool, 4, 256)


if __name__ == "__main__":
    unittest.main()
