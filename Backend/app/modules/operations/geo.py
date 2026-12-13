"""Small geography helpers for the Command centre (all points are (lng, lat))."""

from functools import lru_cache
from math import asin, cos, radians, sin, sqrt

EARTH_RADIUS_M = 6_371_000.0


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:

    lng1, lat1, lng2, lat2 = map(radians, (a[0], a[1], b[0], b[1]))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2

    return 2 * EARTH_RADIUS_M * asin(sqrt(h))


def position_along(route: list[list[float]], fraction: float) -> tuple[float, float]:

    # The point a given share (0-1) of the route's length from its start.
    if not route:
        raise ValueError("A route needs at least one point.")

    if len(route) == 1:
        return (route[0][0], route[0][1])

    fraction = min(1.0, max(0.0, fraction))
    legs = [haversine_m(route[i], route[i + 1]) for i in range(len(route) - 1)]
    total = sum(legs)

    if total == 0 or fraction == 0:
        return (route[0][0], route[0][1])

    remaining = fraction * total

    for i, length in enumerate(legs):
        if remaining <= length and length > 0:
            t = remaining / length
            a, b = route[i], route[i + 1]
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        remaining -= length

    return (route[-1][0], route[-1][1])


@lru_cache(maxsize=4096)
def _area_at(lng: float, lat: float):

    from app.modules.geospatial.schemas import GeoJSONPoint
    from app.modules.geospatial.service import place_name

    place = place_name(GeoJSONPoint(coordinates=[lng, lat]))

    if not place.get("upazila_pcode"):
        return None

    district = place.get("district") or {}

    return {"pcode": place["upazila_pcode"], "name": place["upazila"], "district_pcode": district.get("pcode")}


def area_of(lng: float, lat: float):

    # The upazila a point is in ({pcode, name, district_pcode}), or None outside every upazila.
    area = _area_at(round(lng, 3), round(lat, 3))

    return dict(area) if area else None


def _plain(name: str) -> str:

    return "".join(name.split()).lower()


@lru_cache(maxsize=1)
def _centres():

    # A point inside every district and upazila (representative_point: inside even for odd shapes).
    from app.modules.geospatial.service import _district_shapes, _upazila_shapes

    def point(shape):
        p = shape.representative_point()
        return (p.x, p.y)

    districts = {feature.properties["pcode"]: point(shape) for shape, feature in _district_shapes()}
    upazilas = {(props["parent_pcode"], _plain(props["name"])): point(shape) for shape, props in _upazila_shapes()}
    by_pcode = {props["pcode"]: point(shape) for shape, props in _upazila_shapes()}

    return districts, upazilas, by_pcode


def blurred(lng: float, lat: float) -> dict:

    # A public stand-in for an exact point: the centre of its upazila (else rounded to 0.01°, ~1 km).
    area = area_of(lng, lat)
    centre = _centres()[2].get(area["pcode"]) if area else None

    if centre is None:
        return {"lng": round(lng, 2), "lat": round(lat, 2)}

    return {"lng": centre[0], "lat": centre[1]}


def approximate_point(district_pcode: str | None, upazila_text: str | None):

    # Where to draw a request without GPS: its upazila (name typed by the sender, matched inside
    # the district, ignoring case and spaces), else the district. (lng, lat, "upazila"|"district") or None.
    if not district_pcode:
        return None

    districts, upazilas, _ = _centres()
    pcode = district_pcode.strip().upper()

    if upazila_text and (pcode, _plain(upazila_text)) in upazilas:
        lng, lat = upazilas[(pcode, _plain(upazila_text))]
        return (lng, lat, "upazila")

    if pcode in districts:
        lng, lat = districts[pcode]
        return (lng, lat, "district")

    return None
