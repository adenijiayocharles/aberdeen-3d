"""Where to write street names: a few points along each named street, with the street's direction there."""
import math

SPACING = 250      # metres between two labels carrying the same name
MIN_LENGTH = 15    # ignore slivers


def _length(pts):
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def _middle(pts, total):
    """Point half way along the line, and the unit direction of the piece it sits on."""
    left = total / 2
    for a, b in zip(pts, pts[1:]):
        d = math.dist(a, b)
        if d >= left and d > 0:
            t = left / d
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), ((b[0] - a[0]) / d, (b[1] - a[1]) / d)
        left -= d
    raise ValueError('empty line')


def anchors(segments):
    """segments: [(name, rank, [(x, y), ...])] in metres -> [[name, x, y, dx, dy, rank]], most important first."""
    placed, out = {}, []
    for name, rank, pts in sorted(segments, key=lambda s: (s[1], -_length(s[2]))):
        total = _length(pts)
        if total < MIN_LENGTH:
            continue
        (x, y), (dx, dy) = _middle(pts, total)
        if any(math.dist((x, y), p) < SPACING for p in placed.get(name, [])):
            continue
        placed.setdefault(name, []).append((x, y))
        out.append([name, round(x), round(y), round(dx, 2), round(dy, 2), rank])
    return out
