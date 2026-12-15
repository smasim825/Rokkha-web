"""
Pure checks and traversals for a river network or a sub-basin network.

Nothing here touches a database or a file. Both HydroRIVERS and HydroBASINS
describe a network the same way: every element has an id and `next_down`, the
id of the element water flows into (0 = none). All relationships below come
from that documented field only, never from proximity.

Evidence rule: a relationship returned by these functions is DATASET-DERIVED
(it is exactly what the source `next_down` field says).
"""

from collections import defaultdict, deque


def duplicates(ids) -> list[int]:
    seen, repeated = set(), set()
    for i in ids:
        (repeated if i in seen else seen).add(i)
    return sorted(repeated)


def dangling_references(next_down: dict[int, int]) -> list[tuple[int, int]]:
    """(element, referenced id) pairs whose downstream id is not in the set (0 is allowed)."""
    return [(i, n) for i, n in next_down.items() if n != 0 and n not in next_down]


def find_cycles(next_down: dict[int, int]) -> list[list[int]]:
    """Cycles in a 'next downstream' map (each element has at most one downstream element)."""
    state, cycles = {}, []
    for start in next_down:
        if start in state:
            continue
        path, node = [], start
        while node != 0 and node in next_down and node not in state:
            state[node] = 1
            path.append(node)
            node = next_down[node]
        if node in state and state[node] == 1 and node in path:
            cycles.append(path[path.index(node):])
        for p in path:
            state[p] = 2
    return cycles


def upstream_index(next_down: dict[int, int]) -> dict[int, list[int]]:
    up = defaultdict(list)
    for i, n in next_down.items():
        if n != 0 and n in next_down:
            up[n].append(i)
    return up


def downstream_path(next_down: dict[int, int], start: int, limit: int = 100000) -> list[int]:
    """The elements water passes after `start`, in order, until the network ends."""
    path, node = [], next_down.get(start, 0)
    while node != 0 and node in next_down and len(path) < limit:
        path.append(node)
        node = next_down[node]
    return path


def upstream_set(up: dict[int, list[int]], start: int, limit: int | None = None) -> tuple[list[int], bool]:
    """All elements that drain into `start` (breadth first). Returns (ids, truncated)."""
    found, queue = [], deque(up.get(start, ()))
    while queue:
        node = queue.popleft()
        found.append(node)
        if limit is not None and len(found) >= limit:
            return found, bool(queue)
        queue.extend(up.get(node, ()))
    return found, False


def consistent(next_down: dict[int, int], up: dict[int, list[int]]) -> bool:
    """Every downstream link is mirrored by exactly one upstream link and vice versa."""
    down_pairs = {(i, n) for i, n in next_down.items() if n != 0 and n in next_down}
    up_pairs = {(i, n) for n, items in up.items() for i in items}
    return down_pairs == up_pairs
