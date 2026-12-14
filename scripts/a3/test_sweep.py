import unittest

from sweep import PRIMARY, experiments, holdout, load, predict, summarize


class CalibrationTests(unittest.TestCase):
    def setUp(self):
        self.curves = load()

    def test_published_units(self):
        self.assertEqual(sum(map(len, self.curves.values())), 61)
        self.assertEqual(self.curves['qwen-base', '8K'][1], (928.67, 36.39, 25.05/4))
        self.assertEqual(self.curves['glm-base', '8K'][32], (3513.46, 145.73, 200.12/8))
        self.assertEqual(self.curves['glm-pd', '32K'][1], (1320, 35.9, 26.94/16))
        self.assertEqual(self.curves['kimi', 'short'][8], (5395, 112.2, 51.9/16))

    def test_bracket_and_cycle(self):
        train = {1: (2, 4, 2), 4: (8, 16, 8)}
        self.assertEqual(predict(train, 2, 'log'), (4, 8, 4))
        self.assertEqual(predict(train, 2, 'cycle'), (4, 8, 4))
        for c in (0, 1, 4, 5):
            with self.assertRaises(ValueError):
                predict(train, c, 'log')

    def test_no_target_leakage(self):
        key = ('glm-fused', '8K')
        for prior in (None, self.curves['glm-base', '8K']):
            before = list(holdout(self.curves, key, (1, 8, 64), prior=prior))
            self.curves[key][2] = tuple(x*2 for x in self.curves[key][2])
            after = list(holdout(self.curves, key, (1, 8, 64), prior=prior))
            self.assertNotEqual(before[0]['measured'], after[0]['measured'])
            self.assertEqual([r['predicted'] for r in before], [r['predicted'] for r in after])

    def test_splits(self):
        runs = dict(experiments(self.curves))
        for k, size in [(3, 80), (4, 120), (5, 80)]:
            rows = runs[f'matched-{k}']
            self.assertEqual({(r['stack'], r['target']) for r in rows},
                             {(s, c) for s in PRIMARY for c in (2, 16)})
            self.assertTrue(all(len(r['anchors']) == k for r in rows))
            self.assertEqual(len(runs[f'all-log-{k}']), size)
        self.assertEqual(len(runs['two-lengths-5']), 20)
        for rows in runs.values():
            for r in rows:
                self.assertNotIn(r['target'], r['anchors'])

    def test_one_percent_requires_all_metrics(self):
        result = summarize([dict(errors=[1, 1, 1]), dict(errors=[0, 0, 1.01])])
        self.assertEqual(result['within'], [2, 2, 1])
        self.assertEqual(result['jointly'], 1)


if __name__ == "__main__":
    unittest.main()
