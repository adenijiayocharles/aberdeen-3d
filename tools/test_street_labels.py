import unittest
from street_labels import anchors

class Anchors(unittest.TestCase):
    def test_labels_the_middle_of_a_street_along_its_direction(self):
        self.assertEqual(anchors([('King Street', 1, [(0, 0), (0, 40), (0, 100)])]), [['King Street', 0, 50, 0.0, 1.0, 1]])

    def test_repeats_a_name_along_a_long_street_but_not_on_every_piece(self):
        pieces = [('Great Western Road', 2, [(x, 0), (x + 100, 0)]) for x in range(0, 1000, 100)]
        xs = sorted(a[1] for a in anchors(pieces))
        self.assertGreaterEqual(len(xs), 2)
        self.assertLessEqual(len(xs), 4)
        self.assertTrue(all(b - a >= 250 for a, b in zip(xs, xs[1:])))

    def test_different_streets_that_meet_both_get_named(self):
        self.assertEqual(len(anchors([('A Road', 2, [(0, 0), (100, 0)]), ('B Lane', 3, [(50, 0), (50, 100)])])), 2)

    def test_skips_slivers(self):
        self.assertEqual(anchors([('Tiny Close', 3, [(0, 0), (3, 0)])]), [])

if __name__ == '__main__':
    unittest.main()
