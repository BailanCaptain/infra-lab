import json
import tempfile
import unittest
from pathlib import Path

from accuracy import forecast, public_report, repeatability, score
from validate_bench import process, read_run


def run_data(c, i):
    # Synthetic constant first/next latency and linear throughput. Never used in the public report.
    n = 64
    duration = 128/c
    return dict(deployment="fixture", workload="fixed", backend="vllm", model_id="fixture",
                tokenizer_id="fixture", physical_cards="4", dp="2", token_budget="8192", max_seqs="64",
                request_rate="inf", max_concurrency=c, num_prompts=n, completed=n, failed=0,
                date=f"20261212-12000{i}", duration=duration, total_input_tokens=n*8192,
                total_output_tokens=n*256, input_lens=[8192]*n, output_lens=[256]*n, ttfts=[0.1]*n,
                latencies=[0.355]*n, median_ttft_ms=100, median_tpot_ms=1, output_throughput=n*256/duration)


class AccuracyTests(unittest.TestCase):
    def test_gate_is_inclusive_and_never_averages_away_misses(self):
        good = dict(predicted=(97, 103, 100), measured=(100, 100, 100))
        bad = dict(good, predicted=(100, 100, 103.001))
        self.assertTrue(score([good])["passed"])
        mixed = score([good, bad])
        self.assertLess(max(mixed["mape"]), 3)
        self.assertEqual(mixed["joint"], 1)
        self.assertFalse(mixed["passed"])
        for invalid in ([], [dict(good, measured=(0, 1, 1))], [dict(good, predicted=(1, 1, float("nan")))]):
            with self.assertRaises(ValueError):
                score(invalid)

    def test_minimax(self):
        lo, hi = 200.12/8, 222.12/8
        r = repeatability([lo, 221.44/8, hi])
        self.assertFalse(r["feasible"])
        self.assertAlmostEqual(r["minimax_error"], 5.2103069344)
        for y in (lo, hi):
            self.assertAlmostEqual(abs(r["best_constant"]/y-1)*100, r["minimax_error"])
        self.assertTrue(repeatability([97, 103])["feasible"])

    def test_prohibits_leakage_or_extrapolation(self):
        anchors = {c: (100, 1, 4*c) for c in (1, 4, 8)}
        for target in (1, 4, 16, 3):
            with self.assertRaises(ValueError):
                forecast(anchors, target, 1)

    def test_published_scores(self):
        report = public_report()
        self.assertFalse(report["passed"])
        runs = report["comparisons"]
        self.assertEqual(runs["fixed-5/ramp"]["joint"], 5)
        self.assertEqual(runs["all-5/ramp"]["n"], 80)
        self.assertEqual(runs["matched-5/direct"]["joint"], 3)
        self.assertEqual(runs["matched-5/blend"]["joint"], 4)
        self.assertEqual(runs["all-5/blend"]["joint"], 20)
        self.assertEqual([round(x, 3) for x in runs["fixed-5/blend"]["mape"]], [6.499, 2.772, 2.529])
        for key, result in runs.items():
            for row in result["rows"]:
                self.assertNotIn(row["target"], row["anchors"], key)

    def test_bench_validation(self):
        d = run_data(4, 1)
        self.assertEqual(read_run(d)[-1], (100, 1, 128))
        for patch in [dict(failed=1), dict(request_rate=1), dict(output_lens=[256]*62+[255, 257]),
                      dict(median_tpot_ms=10), dict(output_throughput=d["output_throughput"]*2),
                      dict(total_input_tokens=12), dict(ttfts=[]), dict(dp=0), dict(token_budget=4096)]:
            with self.assertRaises(ValueError):
                read_run(dict(d, **patch))

    def test_real_file_split_and_round_outlier(self):
        with tempfile.TemporaryDirectory() as temp:
            train, test = Path(temp)/"train", Path(temp)/"test"
            train.mkdir()
            test.mkdir()

            def write(folder, c, i, **patch):
                (folder/f"{c}-{i}.json").write_text(json.dumps(dict(run_data(c, i), **patch)), encoding="utf8")

            for c in (1, 4, 8, 32, 64):
                for i in range(3):
                    write(train, c, i)
            plan = Path(temp)/"predictions.json"
            before = process(train, plan)
            with self.assertRaises(FileExistsError):
                process(train, plan)
            write(train, 1, 0, label="changed")
            with self.assertRaisesRegex(ValueError, "frozen plan"):
                process(train, plan, test)
            write(train, 1, 0)
            self.assertIsNone(before["passed"])
            self.assertEqual(set(before["predicted"]), {2, 16})
            for c in (2, 16):
                for i in range(3):
                    write(test, c, i)
            self.assertTrue(process(train, plan, test)["passed"])
            write(test, 2, 1, duration=80, output_throughput=64*256/80)
            after = process(train, plan, test)
            self.assertEqual(before["predicted"], after["predicted"])
            self.assertTrue(after["medians"]["passed"])
            self.assertFalse(after["passed"])
            self.assertFalse(after["repeatability"][2]["output_per_card"]["feasible"])
            for patch in (dict(deployment="another"), dict(date="20261212-120000")):
                write(test, 2, 1, **patch)
                with self.assertRaises(ValueError):
                    process(train, plan, test)
            write(test, 2, 1)
            for i in range(3):
                write(test, 4, i)
            with self.assertRaises(ValueError):
                process(train, plan, test)
