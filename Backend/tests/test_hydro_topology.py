"""Unit tests for the pure network checks. The tiny networks are hand-made test data."""

from app.modules.hydro import topology as t


def test_duplicates_dangling_and_cycles_are_detected():
    assert t.duplicates([1, 2, 2, 3, 3, 3]) == [2, 3]
    assert t.dangling_references({1: 2, 2: 99, 3: 0}) == [(2, 99)]
    assert t.find_cycles({1: 2, 2: 3, 3: 0, 4: 3}) == []
    assert sorted(t.find_cycles({1: 2, 2: 1, 3: 0})[0]) == [1, 2]
    assert t.find_cycles({5: 5}) == [[5]]


def test_upstream_and_downstream_follow_next_down_only():
    nd = {1: 2, 2: 3, 3: 0, 4: 3, 5: 0}
    up = t.upstream_index(nd)
    assert t.downstream_path(nd, 1) == [2, 3]
    assert t.downstream_path(nd, 3) == []
    ids, truncated = t.upstream_set(up, 3)
    assert sorted(ids) == [1, 2, 4] and not truncated
    assert t.upstream_set(up, 5) == ([], False)
    assert t.upstream_set(up, 3, limit=2)[1] is True
    assert t.consistent(nd, up)


def test_inconsistent_links_are_detected():
    nd = {1: 2, 2: 0}
    assert not t.consistent(nd, {2: []})
