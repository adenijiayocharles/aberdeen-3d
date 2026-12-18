import unittest
from build_routes import simplify, longest_run_inside, distances_along, timing

class Shapes(unittest.TestCase):
    def test_drops_points_that_add_nothing_but_keeps_corners(self):
        line = [(-2.1000, 57.1500), (-2.0990, 57.1500), (-2.0980, 57.1500), (-2.0980, 57.1510)]
        self.assertEqual(simplify(line, 4), [line[0], line[2], line[3]])

    def test_keeps_only_the_stretch_through_the_city(self):
        line = [(-3.0, 57.1), (-2.2, 57.1), (-2.1, 57.15), (-2.0, 58.0), (-2.1, 57.15)]
        self.assertEqual(longest_run_inside(line, (-2.3, 57.07, -2.0, 57.23)), [(-2.2, 57.1), (-2.1, 57.15)])

class Timings(unittest.TestCase):
    # a shape that runs 600 m east, 110 m north, then back west along a parallel street
    SHAPE = [(-2.11, 57.150), (-2.10, 57.150), (-2.10, 57.151), (-2.11, 57.151)]

    def test_places_stops_in_order_along_the_route(self):
        d = distances_along(self.SHAPE, [(-2.108, 57.150), (-2.102, 57.150), (-2.105, 57.151)])
        self.assertEqual([round(v, -1) for v in d], [120, 480, 1020])

    def test_skips_a_stop_that_is_not_on_the_shape(self):
        d = distances_along(self.SHAPE, [(-2.108, 57.150), (-2.105, 57.170), (-2.102, 57.150)])
        self.assertIsNone(d[1])
        self.assertEqual(round(d[2], -1), 480)

    def test_stops_sharing_a_minute_become_one_point(self):
        self.assertEqual(timing([(600, 0.0), (660, 100.0), (660, 300.0), (720, 500.0)]), [600, 0, 660, 200, 720, 500])

if __name__ == '__main__':
    unittest.main()
