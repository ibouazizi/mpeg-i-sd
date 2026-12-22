"""The materials of the garden by name."""
from stage import material
from kit import srgb


def get(k):
    t = lambda *a, **q: material(k, *a, **q)
    return {
        'ground': lambda: t('ground', colour=False),
        'strata': lambda: t('strata'),
        'wood': lambda: t('wood'), 'plaster': lambda: t('plaster'), 'stone': lambda: t('stone'), 'tile': lambda: t('tile'), 'paint': lambda: t('paint'),
        'bark': lambda: t('bark'), 'tatami': lambda: t('tatami'), 'cloth': lambda: t('cloth'), 'paper': lambda: t('paper'),
        'paper2': lambda: t('paper', double=True),
        'cloth2': lambda: t('cloth', double=True),
        'shoji': lambda: t('paper', emit=srgb('ffa850'), strength=1.15),
        'screen': lambda: t('paper', emit=srgb('ffa850'), strength=1.15),
        'screen2': lambda: t('paper', emit=srgb('ffa850'), strength=1.15),
        'glow': lambda: t('paper', emit=srgb('ff9436'), strength=2.6),
        'flame': lambda: t('paper', emit=srgb('ff9436'), strength=1.3),
        'flame bright': lambda: t('paper', emit=srgb('ffb050'), strength=5.0),
        'scroll': lambda: t('scroll', rough=0.8, colour=False, normal=0),
        'chochin': lambda: t('paper', emit=srgb('ff3a10'), strength=0.72),
        'chochin2': lambda: t('paper', emit=srgb('ffa04a'), strength=1.25),
        'ink': lambda: t(rough=0.6),
        'glaze': lambda: t(rough=0.18, coat=0.6),
        'gold': lambda: t(rough=0.28, metal=1.0),
        'bronze': lambda: t(rough=0.42, metal=1.0),
        'blossom': lambda: t(alpha='blossom', rough=0.7, double=True, gloss=0.08),
        'maple': lambda: t(alpha='maple', rough=0.6, double=True, gloss=0.08),
        'pine': lambda: t(alpha='pine', rough=0.6, double=True, gloss=0.08),
        'bamboo': lambda: t(alpha='bamboo', rough=0.5, double=True, gloss=0.08),
        'shrub': lambda: t(alpha='shrub', rough=0.55, double=True, gloss=0.08),
        'fern': lambda: t(alpha='fern', rough=0.55, double=True, gloss=0.08),
        'leaf': lambda: t(rough=0.55, double=True, gloss=0.08),
        'koi': lambda: t(rough=0.3, coat=0.4, double=True),
        'afloat': lambda: t('paper', emit=srgb('ff7038'), strength=1.05),
        'firefly': lambda: t(rough=0.5, colour=False, tint=srgb('fff2a0'), emit=srgb('d8ff5a'), strength=14.0),
        'fall': lambda: t(rough=0.25, colour=False, double=True, tint=(0.8, 0.9, 0.95)),
        'waterside': lambda: t(rough=0.08, blend=0.62),
        'water': lambda: t(rough=0.03, colour=False, tint=(0.58, 0.80, 0.76), transmission=1, ior=1.33, flat='ripple', normal=0.35),
    }[k]()
