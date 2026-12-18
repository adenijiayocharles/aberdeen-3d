import unittest
from place_filter import select

def place(name, category, x=0, y=0, confidence=0.95, status=None, address=None):
    return {'name': name, 'category': category, 'x': x, 'y': y, 'confidence': confidence, 'status': status, 'address': address}

LANDMARKS = {'Marischal College Customer Service Centre': 'Marischal College'}

class Select(unittest.TestCase):
    def names(self, places):
        return [p[0] for p in select(places, LANDMARKS)]

    def test_keeps_shops_food_and_hotels_with_their_group(self):
        out = select([place('A', 'restaurant', address='1 Union Street'), place('B', 'convenience_store', x=500), place('C', 'hotel', x=900)], {})
        self.assertEqual([(p[0], p[3]) for p in out], [('A', 'food'), ('B', 'shop'), ('C', 'stay')])
        self.assertEqual(out[0][4:], [2, 'Restaurant', '1 Union Street'])

    def test_drops_closed_doubtful_and_behind_the_scenes_businesses(self):
        self.assertEqual(self.names([place('Gone', 'cafe', status='permanently_closed'), place('Maybe', 'cafe', confidence=0.6),
                                     place('Plumber', 'home_service'), place('Agency', 'b2b_service'), place('No category', None)]), [])

    def test_lists_a_business_once_but_keeps_two_branches(self):
        self.assertEqual(self.names([place('Greggs', 'casual_eatery'), place('greggs ', 'casual_eatery', x=40), place('Greggs', 'casual_eatery', x=900)]), ['Greggs', 'Greggs'])

    def test_hand_picked_landmarks_come_first_under_their_proper_name(self):
        out = select([place('Cafe', 'cafe'), place('Marischal College Customer Service Centre', 'government_office', confidence=0.75)], LANDMARKS)
        self.assertEqual(out[0][0], 'Marischal College')
        self.assertEqual(out[0][3:5], ['landmark', 1])

if __name__ == '__main__':
    unittest.main()
