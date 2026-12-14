import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import campaign
from bundle import build
from test_accuracy import run_data
from window import COUNTS, TIMES, client_window, server_window, snapshot


def metrics(requests, reused=0):
    per_request = dict(zip(TIMES+COUNTS, (0.1, 0.02, 0.07, 0.255, 8192, 256, 8192-reused, 0)))
    lines = []
    for name, value in per_request.items():
        lines.append(f"# TYPE vllm:{name} histogram")
        for i, n in enumerate(requests):
            tags = f'{{model_name="fixture",engine="{i}"}}'
            lines.append(f"vllm:{name}_count{tags} {n}")
            lines.append(f"vllm:{name}_sum{tags} {n*value}")
    return "\n".join(lines)+"\n"


def measurement(c, n, i):
    data = run_data(c, i)
    data.update(num_prompts=n, completed=n, input_lens=[8192]*n, output_lens=[256]*n, total_input_tokens=n*8192,
                total_output_tokens=n*256, duration=2*n/c, ttfts=[0.1]*n, latencies=[0.355]*n,
                start_times=[10+2*(j//c) for j in range(n)], generated_texts=["excluded"]*n)
    return data


class CampaignTests(unittest.TestCase):
    def test_zip_preview_is_offline_and_standalone(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder)/"bench.pyz"
            build(file)
            out = Path(folder)/"no-data"
            output = subprocess.check_output([sys.executable, "-I", "-S", str(file), "--model", "demo",
                                              "--deployment", "dry", "--cards", "4", "--dp", "2",
                                              "--out", str(out)], cwd=folder)
            plan = json.loads(output)
            self.assertEqual(plan["requests"], 2112)
            self.assertEqual(len(plan["jobs"]), 21)
            self.assertEqual([r["phase"] for r in plan["jobs"]], ["anchors"]*15+["holdout"]*6)
            self.assertFalse(out.exists())

    def test_prometheus_means_and_contamination(self):
        before = snapshot(metrics([20, 35]), "fixture", 2)
        text = metrics([23, 36])
        after = snapshot(text, "fixture", 2)
        summary = server_window(before, after, 4)
        self.assertEqual(summary["requests_per_engine"], {"0": 3, "1": 1})
        self.assertAlmostEqual(summary["mean_ms"]["request_queue_time"], 20)
        self.assertAlmostEqual(summary["mean_ms"]["request_prefill_time"], 70)
        for invalid in (text+text, text.replace("fixture", "other"), metrics([59])):
            with self.assertRaises(ValueError):
                snapshot(invalid, "fixture", 2)
        for bad in (metrics([22, 36]), metrics([19, 40]), metrics([23, 36], 3)):
            with self.assertRaises(ValueError):
                server_window(before, snapshot(bad, "fixture", 2), 4)

    def test_ttft_by_arrival_not_completion(self):
        record = measurement(2, 4, 1)
        record.update(start_times=[12, 10, 10, 12], ttfts=[0.1, 0.2, 0.3, 0.1])
        result = client_window(record)
        self.assertEqual(result["first_wave_p50_ms"], 250)
        self.assertEqual(result["refill_p50_ms"], 100)
        with self.assertRaises(ValueError):
            client_window(dict(record, start_times=[10]*4))

    def test_full_campaign_with_interruption_and_resume(self):
        spec = campaign.plan(SimpleNamespace(model="fixture", tokenizer=None, deployment="fixture",
                                             dp=2, cards=4, rounds=3, port=8000))
        seen, completed = {}, [0, 0]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def fake_bench(cmd, **kwargs):
                def arg(k):
                    return cmd[cmd.index(k)+1]
                c, n = int(arg("--max-concurrency")), int(arg("--num-prompts"))
                self.assertEqual(arg("--ready-check-timeout-sec"), "0")
                self.assertEqual(arg("--num-warmups"), "0")
                warm = arg("--seed") == "41"
                if not warm:
                    if c in (2, 16):
                        self.assertTrue((root/"forecast.json").is_file())
                    seen[c] = seen.get(c, 0)+1
                completed[0] += n//2
                completed[1] += n//2
                data = measurement(c, n, seen.get(c, 0))
                if c == 16 and seen[c] == 2:
                    data["duration"] *= 2
                    data["output_throughput"] /= 2
                (Path(arg("--result-dir"))/arg("--result-filename")).write_text(json.dumps(data), encoding="utf8")

            def scrape(_):
                return snapshot(metrics(completed), "fixture", 2)

            with patch("campaign.scrape", side_effect=scrape), patch("campaign.subprocess.run", side_effect=fake_bench), \
                    contextlib.redirect_stderr(io.StringIO()):
                original = campaign.measure

                def interrupt(s, job):
                    if job["repeat"] == 2 and job["phase"] == "anchors":
                        raise InterruptedError()
                    return original(s, job)

                with patch("campaign.measure", side_effect=interrupt), self.assertRaises(InterruptedError):
                    campaign.run(root, spec)
                self.assertFalse((root/"forecast.json").exists())
                result = campaign.run(root, spec)
                self.assertFalse(result["passed"])
                self.assertTrue(result["medians"]["passed"])
                self.assertEqual(result["diagnosis"]["16"]["infeasible_metrics"], ["output_per_card"])
                self.assertEqual(result["diagnosis"]["2"]["failures"], 0)
                self.assertEqual(result["individual"]["joint"], 5)
                self.assertEqual(len(result["diagnostics"]), 21)
                self.assertNotIn("excluded", (root/"anchors"/"c4-r2.json").read_text())
                campaign.run(root, spec)
                self.assertEqual(list(seen.values()), [3]*7)
                with self.assertRaises(ValueError):
                    campaign.run(root, dict(spec, dp=1))
                (root/"forecast.json").rename(root/"missing-plan")
                with self.assertRaisesRegex(ValueError, "Missing frozen"):
                    campaign.run(root, spec)
