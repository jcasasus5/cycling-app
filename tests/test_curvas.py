"""Corner rounding of the climb generator. Needs numpy and scipy, only used locally."""

import sys
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("scipy")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import curvas  # noqa: E402

SIZE = np.array([84270, 111132])
START = np.array([-3.7, 40.8])


def bend(*points):
    line = (START + np.array(points) / SIZE).tolist()
    rounded, report = curvas.round_corners(line)
    assert np.allclose(rounded[0], line[0], atol=1e-7)
    assert np.allclose(rounded[-1], line[-1], atol=1e-7)
    return line, rounded, report


def test_street_corner_becomes_a_round_bend():
    _, _, [(m, before, after, drift)] = bend((0, 0), (0, 100), (100, 100))
    assert 90 < m < 110 and before < 5 and after > 11 and 0 < drift <= 6


def test_staggered_junction_becomes_a_soft_s():
    _, _, [(_, before, after, drift)] = bend((0, 0), (0, 100), (8, 98), (8, 200))
    assert before < 5 and after > 11 and drift <= 6


def test_wide_bends_and_real_hairpins_stay_as_mapped():
    turn = np.linspace(np.pi, 0, 13)
    for r in (8, 20):
        arc = [(r + r * np.cos(a), 100 + r * np.sin(a)) for a in turn]
        line, rounded, report = bend((0, 0), *arc, (2 * r, 0))
        assert rounded == line and not any(drift for *_, drift in report)


def test_folded_hairpin_opens_only_a_little():
    _, _, [(_, before, after, drift)] = bend((0, 0), (0, 100), (4, 104), (8, 100), (8, 0))
    assert after > before * 1.25 and 0 < drift <= 4


def test_published_climbs_keep_their_length_and_later_points():
    line = (START + np.array([(0, 0), (0, 100), (100, 100), (220, 160)]) / SIZE).tolist()
    rounded, _ = curvas.round_corners(line, same_length=True)
    length = lambda p: np.linalg.norm(np.diff(np.array(p) * SIZE, axis=0), axis=1).sum()
    assert abs(length(rounded) - length(line)) < 0.05
    assert np.allclose(rounded[-2:], line[-2:], atol=1e-9)
