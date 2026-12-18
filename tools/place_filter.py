"""Choose which Overture places get a name on the map."""
import math

MIN_CONFIDENCE = 0.8          # below this the data is often wrong or out of date
SAME_PLACE = 120              # metres: closer than this, a repeated name is the same business

FOOD = {'restaurant', 'cafe', 'coffee_shop', 'bar', 'casual_eatery', 'fast_food_restaurant'}
STAY = {'hotel', 'bed_and_breakfast', 'lodging'}
SHOP = {'convenience_store', 'food_and_beverage_store', 'fashion_and_apparel_store', 'hardware_home_and_garden_store',
        'electronics_store', 'sporting_goods_store', 'arts_crafts_and_hobby_store', 'flowers_and_gifts_store',
        'pharmacy_and_drug_store', 'shopping', 'shopping_mall', 'grocery_store', 'supermarket', 'department_store',
        'books_music_and_video_store', 'bank_or_credit_union'}


def select(places, landmarks):
    """places: dicts with name, category, x, y, confidence, status, address. landmarks: {name in data: name to show}.
    -> [[name, x, y, group, tier, category label, address]], landmarks first, then by confidence."""
    out, seen, found = [], {}, set()
    for p in sorted(places, key=lambda p: (p['name'] not in landmarks, -p['confidence'])):
        if p['status'] == 'permanently_closed':
            continue
        if p['name'] in landmarks:
            if p['name'] in found:
                continue
            found.add(p['name'])
            name, group, tier = landmarks[p['name']], 'landmark', 1
        else:
            category = p['category']
            group = 'food' if category in FOOD else 'shop' if category in SHOP else 'stay' if category in STAY else None
            if not group or p['confidence'] < MIN_CONFIDENCE:
                continue
            name, tier = p['name'].strip(), 2
        key, at = name.strip().lower(), (p['x'], p['y'])
        if any(math.dist(at, q) < SAME_PLACE for q in seen.get(key, [])):
            continue
        seen.setdefault(key, []).append(at)
        label = (p['category'] or '').replace('_', ' ').capitalize()
        out.append([name, round(p['x']), round(p['y']), group, tier, label, p['address'] or ''])
    return out
