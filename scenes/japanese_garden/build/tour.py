"""The visitor's round through the garden."""
import math
import numpy as np
import arch
import land
from walk import Plan

SX, SY0, SY1, SW = land.STAIRS
STEPS = 12
TREAD = (SY1 - SY0) / STEPS
EDGE = SY0 - 0.045  # front of the lowest step
TOE = 0.287  # from the ankle to the tip of the shoe. The heel ends right below the ankle.
UP = [EDGE - TOE - 0.012] + [EDGE + (i + 1) * TREAD - TOE - 0.012 for i in range(STEPS - 1)] + [SY1 - 0.15]  # toes stay clear of the next step
DOWN = [EDGE - 0.07] + [EDGE + (i + 1) * TREAD - 0.02 for i in range(STEPS - 1)]  # and heels of the last one


class Garden:
    """Height of the floor under a foot, its slope, and the length of the next step."""

    def bridge(self, x, y):
        x0, x1, by, w, _ = arch.BRIDGE
        return x0 <= x <= x1 and abs(y - by) < w / 2 + 0.1

    def stairs(self, x, y):
        return abs(x - SX) < SW / 2 + 0.1 and EDGE < y < SY1 + 0.42

    def __call__(self, x, y):
        if self.bridge(x, y):
            return float(arch.deck(x))
        if self.stairs(x, y):
            return land.HILLTOP * (min(STEPS - 1, max(0, int((y - EDGE) / TREAD))) + 1) / STEPS
        return float(land.height(np.float64(x), np.float64(y)))

    def foot(self, p, f):
        """Height below a foot with its ankle at p. On the stairs, the ball of the foot counts. Elsewhere it stands on the highest stone."""
        x, y = p
        if abs(x - SX) < 1 and abs(f[1]) > 0.7 and EDGE - 0.4 < y < SY1 + 0.2:
            return self(x, y + 0.17 * f[1])
        d = self.grade(p, f)
        return max(self(x + f[0] * a - f[1] * b, y + f[1] * a + f[0] * b) - d * a for a in (0, 0.07, 0.14, 0.21, 0.275) for b in (-0.045, 0, 0.045))

    def grade(self, p, f):
        """On and next to the bridge, the foot lies on the boards from the heel to the toes."""
        x, y = p
        near = arch.BRIDGE[0] - 0.3 < x < arch.BRIDGE[1] + 0.3 and self.bridge(min(max(x, arch.BRIDGE[0]), arch.BRIDGE[1]), y)
        return (self(x + 0.275 * f[0], y + 0.275 * f[1]) - self(x, y)) / 0.275 if near else 0.0

    def slope(self, p, f):
        return math.degrees(math.atan(self.grade(p, f)))

    def pace(self, p, d, want):
        x, y = p
        if abs(x - SX) < 1.0 and abs(d[1]) > 0.75 and SY0 - 1.2 < y < SY1 + 0.6:
            ahead = [abs(m - y) for m in (UP if d[1] > 0 else DOWN) if (m - y) * d[1] > 0.05]
            if ahead:
                q = min(ahead)
                return (q / math.ceil(q / want), 1.0) if q > want else (q, 0.98)
        if self.bridge(x + d[0] * want * 0.5, y):
            s = abs(float(arch.deck(x + d[0] * want + 0.05)) - float(arch.deck(x + d[0] * want - 0.05))) / 0.1
            return want / (1 + 0.95 * s), 1 + 0.12 * s
        return want, 1


def route():
    line = lambda *p: land.openspline(list(p))
    p = Plan(5.75, -1.95, 0, Garden())
    p.wait(0.9).wait(3.1, 'wave').wait(0.3)
    p.walk(line((5.75, -1.95), (6.0, -1.0), (5.5, -0.02), (4.3, 0.28), (3.0, 0.2), (1.9, 0.03), (1.0, 0), (-0.5, 0), (-1.8, 0)))
    p.turn(0).wait(3.4, 'look')
    p.walk(line((-1.8, 0), (-3.0, 0), (-4.6, 0), (-5.4, -0.15), (-6.0, -0.7), (-6.35, -1.5)))
    p.wait(3.6, 'look')
    p.walk(line((-6.35, -1.5), (-6.95, -1.25), (-7.5, -0.4), (-7.6, 0.6), (-7.6, 1.6), (-7.6, 3.0), (-7.6, 4.0), (-7.62, 4.40)))
    p.wait(0.4).wait(3.8, 'bow').wait(0.3)
    p.turn(p.at[2] + 180)
    p.walk(line((-7.62, 4.40), (-7.6, 4.0), (-7.6, 3.0), (-7.6, 1.6), (-7.5, 0.8), (-6.9, 0.2), (-5.9, 0.0), (-4.8, 0), (-3.0, 0), (-1.0, 0), (1.0, 0), (1.9, 0.03), (3.0, 0.2), (4.3, 0.28), (5.4, 0.0), (5.85, -0.9), (5.75, -1.95)))
    p.turn(p.at[2] - (p.at[2] + 180) % 360 + 180).wait(0.5)
    return p
