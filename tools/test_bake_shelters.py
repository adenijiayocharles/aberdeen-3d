import unittest

from bake_shelters import sheltered


def stop(code, lon=-2.1, lat=57.15):
    return {'geometry': {'coordinates': [lon, lat]}, 'properties': {'code': code}}


def node(lon=-2.1, lat=57.15, **tags):
    return {'type': 'node', 'lon': lon, 'lat': lat, 'tags': tags}


def osm_stop(code, shelter=None, **at):
    tags = {'highway': 'bus_stop', 'naptan:AtcoCode': code}
    if shelter:
        tags['shelter'] = shelter
    return node(**at, **tags)


class Shelters(unittest.TestCase):
    def test_a_stop_tagged_with_a_shelter_is_matched_by_its_code(self):
        osm = [osm_stop('A', 'yes', lon=-2.2), osm_stop('B', 'no')]
        self.assertEqual(sheltered([stop('A'), stop('B'), stop('C')], osm), ['A'])

    def test_a_stop_without_a_code_is_matched_by_position(self):
        osm = [node(lat=57.15004, highway='bus_stop', shelter='yes')]                 # 4 m away
        self.assertEqual(sheltered([stop('A'), stop('B', lat=57.151)], osm), ['A'])

    def test_a_mapped_shelter_counts_for_the_nearest_stop_only(self):
        hut = {'type': 'way', 'center': {'lon': -2.1, 'lat': 57.15005}, 'tags': {'amenity': 'shelter'}}
        self.assertEqual(sheltered([stop('A'), stop('B', lat=57.15015)], [hut]), ['A'])

    def test_shelter_no_on_the_stop_wins_over_a_nearby_hut(self):
        hut = node(lat=57.15005, amenity='shelter')
        self.assertEqual(sheltered([stop('A')], [osm_stop('A', 'no'), hut]), [])


if __name__ == '__main__':
    unittest.main()
