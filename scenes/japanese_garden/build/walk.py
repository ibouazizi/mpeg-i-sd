"""Walking on planned footsteps. The pose of every joint is worked out in numpy and written as key frames.

Rest pose: T-pose, facing -y, z up. For each joint, A is the rotation from the rest pose to the pose in world axes."""
import math
import numpy as np
from kit import smooth, mix, unit

FPS = 24


def rot(axis, a):
    """Rotation matrices (n, 3, 3) for angles a in degrees."""
    a = np.radians(np.atleast_1d(np.asarray(a, float)))
    k = unit(np.asarray(axis, float))
    k = np.broadcast_to(k, (len(a), 3))
    K = np.zeros((len(a), 3, 3))
    K[:, 0, 1], K[:, 0, 2], K[:, 1, 0], K[:, 1, 2], K[:, 2, 0], K[:, 2, 1] = -k[:, 2], k[:, 1], k[:, 2], -k[:, 0], -k[:, 1], k[:, 0]
    s, c = np.sin(a)[:, None, None], np.cos(a)[:, None, None]
    return np.eye(3) + s * K + (1 - c) * K @ K


def quat(m):
    """Rotation matrices to quaternions (w, x, y, z), without jumps of sign."""
    m = np.asarray(m)
    t = np.stack([1 + m[:, 0, 0] + m[:, 1, 1] + m[:, 2, 2], 1 + m[:, 0, 0] - m[:, 1, 1] - m[:, 2, 2], 1 - m[:, 0, 0] + m[:, 1, 1] - m[:, 2, 2], 1 - m[:, 0, 0] - m[:, 1, 1] + m[:, 2, 2]], 1)
    k = t.argmax(1)
    s = 2 * np.sqrt(np.maximum(t[np.arange(len(m)), k], 1e-12))
    d = lambda i, j: (m[:, i, j] - m[:, j, i]) / s
    p = lambda i, j: (m[:, i, j] + m[:, j, i]) / s
    alt = [np.stack([s / 4, d(2, 1), d(0, 2), d(1, 0)], 1), np.stack([d(2, 1), s / 4, p(0, 1), p(0, 2)], 1), np.stack([d(0, 2), p(0, 1), s / 4, p(1, 2)], 1), np.stack([d(1, 0), p(0, 2), p(1, 2), s / 4], 1)]
    q = np.select([k[:, None] == i for i in range(4)], alt)
    flips = np.cumprod(np.r_[1, np.where((q[1:] * q[:-1]).sum(1) < 0, -1, 1)])
    return q * flips[:, None]


class Plan:
    """List of footfalls: centre of the body track, heading, side and time."""

    def __init__(self, x, y, yaw, floor):
        self.floor = floor
        self.t = 0.0
        self.side = 1
        self.steps = []  # (time, x, y, yaw, side, lift)
        self.events = []  # (name, start, end)
        self.at = (x, y, yaw)
        self._put(x, y, yaw, -1)
        self._put(x, y, yaw, 1)

    def _put(self, x, y, yaw, side):
        self.steps.append((self.t, x, y, yaw, side))
        self.at = (x, y, yaw)

    def step(self, x, y, yaw, dt):
        self.t += dt
        self.side = -self.side
        self._put(x, y, yaw, self.side)

    def turn(self, yaw, per=38):
        d = (yaw - self.at[2] + 180) % 360 - 180
        n = max(1, math.ceil(abs(d) / per))
        x, y, y0 = self.at
        for i in range(n):
            self.step(x, y, y0 + d * (i + 1) / n, 0.46)
        self.step(x, y, y0 + d, 0.42)
        return self

    def wait(self, s, name=None):
        if name:
            self.events.append((name, self.t, self.t + s))
        self.t += s
        return self

    def walk(self, line, stride=0.62, dt=0.56, close=True):
        """Follows a smooth line. `floor.pace` can shorten the steps, for stairs."""
        line = np.asarray(line, float)
        l = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
        at = lambda s: np.array([np.interp(s, l, line[:, 0]), np.interp(s, l, line[:, 1])])
        head = lambda s: at(min(s + 0.12, l[-1])) - at(max(s - 0.12, 0))
        yaw = lambda s: math.degrees(math.atan2(head(s)[0], -head(s)[1]))
        first = yaw(0.05)
        if abs((first - self.at[2] + 180) % 360 - 180) > 30:
            self.turn(first)
        s, last = 0.0, self.at[2]
        k = 0
        while s < l[-1] - 0.02:
            p = at(s)
            want = stride * (0.7 if k == 0 else 1)
            q, scale = self.floor.pace(p, unit(head(s)), want)
            s2 = min(l[-1], s + q)
            if l[-1] - s2 < 0.18:
                s2 = l[-1]
            y = yaw(s2)
            last += (y - last + 180) % 360 - 180
            self.step(*at(s2), last, dt * scale)
            s = s2
            k += 1
        if close:
            self.step(*at(l[-1]), last, dt * 0.8)
        return self


class Body:
    """Rest positions of the joints, and forward kinematics over all frames."""

    def __init__(self, names, parents, rest):
        self.names, self.parents, self.rest = names, parents, rest
        self.i = {n: k for k, n in enumerate(names)}

    def r(self, n):
        return self.rest[self.i[n]][:3, 3]


def pose(plan, body, extra=0.0, loop=None):
    """Joint rotations and positions for the whole plan. Returns A (frames, joints, 3, 3) and p (frames, joints, 3)."""
    st = plan.steps
    end = plan.t + extra if loop is None else loop
    n = int(round(end * FPS)) + 1
    t = np.arange(n) / FPS
    T = np.array([s[0] for s in st])
    X = np.array([(s[1], s[2]) for s in st])
    Y = np.array([s[3] for s in st])
    Y = np.unwrap(np.radians(Y))
    side = np.array([s[4] for s in st])
    m = len(st)
    F = plan.floor
    fwd = np.stack([np.sin(Y), -np.cos(Y)], 1)
    left = np.stack([np.cos(Y), np.sin(Y)], 1)
    hipw = 0.085
    foot = X + left * (side * hipw)[:, None]
    fz = np.array([F.foot(q, f) if hasattr(F, 'foot') else F(*q) for q, f in zip(foot, fwd)])
    tilt_ = np.array([F.slope(q, f) for q, f in zip(foot, fwd)]) if hasattr(F, 'slope') else np.zeros(m)  # degrees, toes up

    # the body passes the middle between both feet when a foot lands
    mid = np.vstack([X[0], (X[1:] + X[:-1]) / 2])
    myaw = np.r_[Y[0], (Y[1:] + Y[:-1]) / 2]
    mz = np.r_[fz[0], (fz[1:] + fz[:-1]) / 2]
    lowest = np.r_[fz[0], np.minimum(fz[1:], fz[:-1])]
    # a pause: the body arrives with the step and stays
    kt, kx, ky, kz = [], [], [], []
    for i in range(m):
        kt.append(T[i]); kx.append(mid[i]); ky.append(myaw[i]); kz.append(mix(mz[i], lowest[i], 0.55))
        nxt = T[i + 1] if i + 1 < m else end
        if nxt - T[i] > 0.75:
            stay = X[i]
            kt.append(T[i] + 0.22); kx.append(stay); ky.append(Y[i]); kz.append(fz[i])
            kt.append(max(T[i] + 0.23, nxt - 0.50)); kx.append(stay); ky.append(Y[i]); kz.append(fz[i])
    kt, kx, ky, kz = np.array(kt), np.array(kx), np.array(ky), np.array(kz)
    fine = np.linspace(-0.6, end + 0.6, int((end + 1.2) * 96) + 1)
    ker = np.exp(-np.linspace(-2.2, 2.2, 31) ** 2)
    ker /= ker.sum()
    sm = lambda a: np.interp(t, fine, np.convolve(np.pad(np.interp(fine, kt, a), 15, mode='edge'), ker, 'valid'))
    bx, by, bz, yaw = sm(kx[:, 0]), sm(kx[:, 1]), sm(kz), sm(ky)
    if loop is not None:  # both ends meet
        yaw = yaw
    speed = np.hypot(np.gradient(bx, t), np.gradient(by, t))
    going = smooth(0.12, 0.55, speed)
    # phase within a step, for the bob, sway and arm swing
    i = np.clip(np.searchsorted(T, t, 'right') - 1, 0, m - 1)
    dur = np.where(i + 1 < m, np.r_[T[1:], end + 1][i] - T[i], 1.0)
    u = np.clip((t - T[i]) / np.maximum(np.minimum(dur, 0.62), 1e-3), 0, 1)
    moving = (dur < 0.75)
    s = side[i]  # the foot that has just landed carries the weight
    ft = moving * 1.0
    sway = np.sin(np.pi * u) * s * 0.022 * ft
    swing = -np.cos(np.pi * u) * s  # -1..1, hip of the landed foot goes from front to back
    ker2 = np.ones(5) / 5
    soft = lambda a: np.convolve(np.pad(a, 2, mode='edge'), ker2, 'valid')
    swing, sway = soft(swing * ft), soft(sway)

    H = rot((0, 0, 1), np.degrees(yaw))
    lat = np.stack([np.cos(yaw), np.sin(yaw), 0 * yaw], 1)
    fw = np.stack([np.sin(yaw), -np.cos(yaw), 0 * yaw], 1)
    R = body.r
    hip_h = R('LEFT_UPPER_LEG')[2]
    ankle0 = {1: R('LEFT_FOOT_ANKLE'), -1: R('RIGHT_FOOT_ANKLE')}
    SOLE = 0.0
    ev = lambda name: sum((smooth(a, a + 0.5, t) * smooth(b, b - 0.6, t) for q, a, b in plan.events if q == name), np.zeros(n))
    bow = np.zeros(n)
    for q, a, b in plan.events:
        if q == 'bow':
            bow += smooth(a + 0.2, a + 1.3, t) * smooth(b - 0.2, b - 1.4, t)
    look = ev('look')
    breath = np.sin(2 * np.pi * t / 3.6) * (1 - 0.6 * going)
    sway_idle = np.sin(2 * np.pi * t / 7.3) * 0.012 * (1 - going) * smooth(0, 1, t) * smooth(end, end - 1, t)
    pel = np.stack([bx, by, bz], 1) + lat * (sway + sway_idle)[:, None] + fw * (-0.035 * bow - 0.012)[:, None]

    # feet
    J = {}
    ank, toe, air = {}, {}, {1: np.zeros(n), -1: np.zeros(n)}
    for sd in (1, -1):
        idx = [k for k in range(m) if side[k] == sd]
        pos = np.zeros((n, 3))
        pitch = np.zeros(n)
        fy = np.zeros(n)
        tilt = np.zeros(n)
        bend = np.zeros(n)
        for a, k in enumerate(idx):
            land_, k2 = T[k], idx[a + 1] if a + 1 < len(idx) else None
            up = end + 1 if k2 is None else T[k2] - 0.87 * min(T[k2] - T[k2 - 1], 0.6)
            stance = (t >= land_ if a else t >= -1) & (t < up)
            f0 = np.r_[foot[k], fz[k]]
            pos[stance] = f0
            fy[stance] = Y[k]
            tilt[stance] = tilt_[k]
            walkin = k > 1 and T[k] - T[k - 1] < 0.75 and np.linalg.norm(X[k] - X[k - 1]) > 0.35 and abs(fz[k] - fz[k - 1]) < 0.12
            if walkin:
                q = np.clip((t[stance] - land_) / 0.13, 0, 1)
                pitch[stance] += 17 * (1 - q) ** 1.5
            if k2 is None:
                continue
            stride_ = np.linalg.norm(X[k2] - X[k])
            push = 34 * min(1, stride_ / 1.0) if stride_ > 0.05 else 5
            q = np.clip((t[stance] - (up - 0.24)) / 0.24, 0, 1)
            pitch[stance] -= push * q ** 1.6
            fly = (t >= up) & (t < T[k2])
            w = (t[fly] - up) / (T[k2] - up)
            f1 = np.r_[foot[k2], fz[k2]]
            e = w * w * (3 - 2 * w)
            e = 0.35 * w + 0.65 * e
            dz = f1[2] - f0[2]
            zup = e
            if dz > 0.05:  # up a step: first up, then forward
                e, zup = 0.25 * smooth(0.12, 1.0, w) + 0.75 * smooth(0.2, 0.96, w), smooth(0.0, 0.5, w)
            elif dz < -0.05:  # down: first forward, then down
                e, zup = 0.25 * smooth(0.0, 0.9, w) + 0.75 * smooth(0.0, 0.74, w), smooth(0.5, 1.0, w)
            pos[fly, :2] = f0[:2] + (f1[:2] - f0[:2]) * e[:, None]
            pos[fly, 2] = f0[2] + dz * zup + (0.045 + 0.05 * min(1, stride_)) * np.sin(np.pi * w) ** 1.3
            fy[fly] = Y[k] + (Y[k2] - Y[k]) * e
            tilt[fly] = tilt_[k] + (tilt_[k2] - tilt_[k]) * e
            air[sd][fly] = 0.25 * np.sin(np.pi * w) ** 0.7
            tgt = 17 if (stride_ > 0.7 and abs(dz) < 0.2) else 0
            pitch[fly] = -push * (1 - smooth(0, 0.6, w)) + tgt * smooth(0.45, 1, w)
        # pitch turns about the ball when the heel lifts, about the heel when the toes lift
        yaw_ = fy
        fF = np.stack([np.sin(yaw_), -np.cos(yaw_), 0 * yaw_], 1)
        ground = rot((0, 0, 1), np.degrees(yaw_)) @ rot((1, 0, 0), -tilt)
        A = ground @ rot((1, 0, 0), -pitch * 1.0)
        a0 = ankle0[sd]
        ball = np.array([0, -0.12, 0.012])
        heel = np.array([0, 0.045, 0.0])
        rel = np.array([0, 0, 0.0])
        ankle_rel = np.array([0.0, a0[1] * 0 + 0.0, a0[2] + SOLE])
        piv = np.where((pitch < 0)[:, None], ball, heel)
        flat_ = rot((0, 0, 1), np.degrees(yaw_))
        base = pos + np.einsum('nij,nj->ni', ground, piv)
        ank[sd] = base + np.einsum('nij,nj->ni', A, ankle_rel - piv)
        ank[sd][:, 2] += 0.055 * np.sin(np.radians(np.clip(-pitch, 0, 40)))  # the tip of the shoe does not dig in when the heel lifts
        toe[sd] = (A, ground, pitch)
        J[sd] = A

    # The hips stay as high as both legs allow.
    leg = np.linalg.norm(R('LEFT_LOWER_LEG') - R('LEFT_UPPER_LEG')) + np.linalg.norm(R('LEFT_FOOT_ANKLE') - R('LEFT_LOWER_LEG'))
    caps = []
    for sd in (1, -1):
        d = ank[sd][:, :2] - (pel[:, :2] + lat[:, :2] * sd * abs(R('LEFT_UPPER_LEG')[0]))
        caps.append(ank[sd][:, 2] + np.sqrt(np.maximum((leg * 0.997) ** 2 - (d * d).sum(1), 0.2)) + air[sd])
    caps = np.array(caps)
    hz = -np.log(np.exp(-caps * 220).sum(0)) / 220 + 0.002
    k = np.exp(-np.linspace(-2, 2, 9) ** 2)
    hz = np.convolve(np.pad(np.minimum(hz, caps.min(0)), 4, mode='edge'), k / k.sum(), 'valid')
    pel[:, 2] = hz + R('HIPS')[2] - hip_h - 0.012 * bow

    # torso
    nj = len(body.names)
    At = np.tile(np.eye(3), (n, nj, 1, 1))
    P = np.zeros((n, nj, 3))
    E = {}
    hipyaw = -5.5 * swing * going
    roll = -s * np.sin(np.pi * u) * 2.6 * ft
    roll = soft(roll)
    lean = 2.6 * going
    E['HIPS'] = rot((0, 0, 1), hipyaw) @ rot((0, 1, 0), roll) @ rot((1, 0, 0), lean * 0.4 + bow * 20)
    tw = 8.5 * swing * going
    for k, name in enumerate(('SPINE_LOWER', 'SPINE_MIDDLE', 'SPINE_UPPER', 'CHEST')):
        E[name] = rot((0, 0, 1), tw * 0.25 + 0 * t) @ rot((0, 1, 0), -roll * 0.25) @ rot((1, 0, 0), lean * 0.15 + bow * (7, 7, 6, 4)[k] + breath * 0.25 + look * 1.2)
    seek = ev('look')
    glance = 15 * np.sin(2 * np.pi * t / 6.1) * (1 - bow) * smooth(0, 1.5, t) * smooth(end, end - 1.5, t) * (0.6 + 0.4 * (1 - going))
    E['NECK'] = rot((0, 0, 1), -(hipyaw + tw) * 0.4 + glance * 0.35) @ rot((1, 0, 0), bow * 5 + seek * 13 - lean * 0.3)
    E['HEAD'] = rot((0, 0, 1), -(hipyaw + tw) * 0.5 + glance * 0.5) @ rot((1, 0, 0), bow * 4 + seek * 14 - lean * 0.4 + breath * 0.4)
    wave = ev('wave')
    for sd, L in ((1, 'LEFT'), (-1, 'RIGHT')):
        arm = -swing * sd * going  # opposite to the leg on the same side
        fwdswing = 21 * arm + 3 * going
        down = 79 + 0.8 * breath
        flex = 12 + going * (6 + 15 * np.clip(arm, 0, 1)) + 8 * bow
        w = wave if sd < 0 else 0 * t
        down = mix(down, 22, w)
        flexw = mix(flex, 98 + 15 * np.sin(2 * np.pi * t * 1.35), w)
        fwdswing = mix(fwdswing, 8, w)
        E[L + '_SHOULDER'] = rot((0, 1, 0), sd * (4 + 6 * 0) * np.ones(n) - sd * 13 * w)
        # lower the arm in the frontal plane, then swing it about the shoulder line
        E[L + '_ARM_UPPER'] = rot((1, 0, 0), -fwdswing - bow * 14) @ rot((0, 1, 0), sd * down) @ rot((1, 0, 0), sd * 0 + mix(-4, -82, w))
        bendaxis = rot((0, 0, 1), -sd * flexw)
        E[L + '_ARM_LOWER'] = rot((0, 1, 0), sd * 7 * (1 - w)) @ bendaxis
        E[L + '_HAND_WRIST_TWIST'] = rot((1, 0, 0), mix(24.0, 0, w))
        E[L + '_HAND_WRIST'] = rot((0, 0, 1), -sd * mix(4, -10 * np.sin(2 * np.pi * t * 1.35), w)) @ rot((0, 1, 0), sd * mix(6.0, 0, w))
        for f, c, a in (('INDEX', 24, 5), ('MIDDLE', 29, 1), ('RING', 33, -4), ('LITTLE', 36, -9)):
            for b, g in (('PROXIMAL', 1.0), ('INTERMEDIATE', 1.3), ('DISTAL', 0.7)):
                q = rot((0, 1, 0), sd * c * g * mix(1.0, 0.2, w))
                E[f'{L}_HAND_{f}_{b}'] = rot((0, 0, 1), sd * a * mix(1.0, 0.2, w)) @ q if b == 'PROXIMAL' else q
        E[L + '_HAND_THUMB_PROXIMAL'] = rot((0, 0, 1), sd * mix(20, 6, w)) @ rot((0, 1, 0), sd * mix(16, 0, w))
        E[L + '_HAND_THUMB_INTERMEDIATE'] = rot((0, 0, 1), sd * mix(12, 0, w))

    for k, name in enumerate(body.names):
        p = body.parents[k]
        if p < 0:
            At[:, k] = H
            P[:, k] = np.stack([pel[:, 0], pel[:, 1], pel[:, 2] - R('HIPS')[2] + R(name)[2]], 1)
            continue
        off = body.rest[k][:3, 3] - body.rest[p][:3, 3]
        P[:, k] = P[:, p] + np.einsum('nij,j->ni', At[:, p], off)
        At[:, k] = At[:, p] @ E[name] if name in E else At[:, p]
        sd = 1 if name.startswith('LEFT') else -1
        L = 'LEFT' if sd > 0 else 'RIGHT'
        if name == L + '_UPPER_LEG':
            hip, goal = P[:, k], ank[sd]
            r0, r1, r2 = R(L + '_UPPER_LEG'), R(L + '_LOWER_LEG'), R(L + '_FOOT_ANKLE')
            a, b = np.linalg.norm(r1 - r0), np.linalg.norm(r2 - r1)
            d = goal - hip
            dist = np.linalg.norm(d, axis=1)
            dd = np.minimum(dist, (a + b) * 0.9985)
            z = d / dist[:, None]
            fr = np.einsum('nij,j->ni', At[:, p], np.array([0, -1.0, 0]))
            ff = np.einsum('nij,j->ni', toe[sd][1], np.array([0, -1.0, 0]))
            pole = unit(fr + ff)
            pole = unit(pole - z * (pole * z).sum(1, keepdims=True))
            ca = np.clip((a * a + dd * dd - b * b) / (2 * a * dd), -1, 1)
            knee = hip + z * (a * ca)[:, None] + pole * (a * np.sqrt(1 - ca * ca))[:, None]
            foot_ = hip + z * dd[:, None]

            def fit(q0, q1, w0, w1):
                """Rotation that takes the rest bone to the new one, with the knee pointing forwards."""
                z0 = unit(q1 - q0)
                x0 = unit(np.cross(z0, (0, -1.0, 0)))
                y0 = np.cross(z0, x0)
                z1 = unit(w1 - w0)
                x1 = unit(np.cross(z1, pole))
                y1 = np.cross(z1, x1)
                return np.stack([x1, y1, z1], 2) @ np.stack([x0, y0, z0], 1).T
            At[:, k] = fit(r0, r1, hip, knee)
            J[L + 'k'] = (fit(r1, r2, knee, foot_), knee)
        elif name == L + '_LOWER_LEG':
            At[:, k] = J[L + 'k'][0]
        elif name in (L + '_FOOT_ANKLE_TWIST', L + '_FOOT_ANKLE', L + '_FOOT_SUBTALAR', L + '_FOOT_TRANSVERSE'):
            At[:, k] = toe[sd][0]
        elif name == L + '_FOOT_BALL':
            A, flat_, pitch = toe[sd]
            At[:, k] = flat_ @ rot((1, 0, 0), np.maximum(0, -np.minimum(0, -pitch)) * 0 + np.where(pitch < 0, 0, -pitch))
    return t, At, P


def write(arm, action_name, t, At, P, body, in_place=False, frame0=0, speed=None):
    """Key frames for the pose bones. The object itself stays at the origin, the ROOT joint carries the motion."""
    import bpy
    act = bpy.data.actions.new(action_name)
    act.use_fake_user = True
    slot = act.slots.new(id_type='OBJECT', name=arm.name)
    layer = act.layers.new('Layer')
    bag = layer.strips.new(type='KEYFRAME').channelbag(slot, ensure=True)
    n = len(t)
    rest = body.rest
    frames = np.arange(n) + frame0

    def curve(path, i, val, group):
        fc = bag.fcurves.new(path, index=i)
        fc.keyframe_points.add(len(val))
        co = np.empty(len(val) * 2, np.float32)
        co[0::2], co[1::2] = (frames if len(val) == n else [frame0]), val
        fc.keyframe_points.foreach_set('co', co)
        fc.keyframe_points.foreach_set('interpolation', np.ones(len(val), int))
        fc.update()
    for k, name in enumerate(body.names):
        p = body.parents[k]
        R0 = rest[k][:3, :3]
        W = At[:, k] @ R0
        if p < 0:
            basis = R0.T @ W
            loc = np.einsum('ij,nj->ni', R0.T, P[:, k] - rest[k][:3, 3])
            for i in range(3):
                curve(f'pose.bones["{name}"].location', i, loc[:, i], name)
        else:
            Rp = rest[p][:3, :3]
            basis = (Rp.T @ R0).T @ np.transpose(At[:, p] @ Rp, (0, 2, 1)) @ W
        q = quat(basis)
        same = np.abs(q - q[0]).max() < 1e-4
        if same and np.abs(q[0] - (1, 0, 0, 0)).max() < 1e-4:
            continue
        for i in range(4):
            curve(f'pose.bones["{name}"].rotation_quaternion', i, q[:1, i] if same else q[:, i], name)
    for b in arm.pose.bones:
        b.rotation_mode = 'QUATERNION'
    return act, slot
