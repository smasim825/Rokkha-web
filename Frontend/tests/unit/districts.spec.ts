import { test, expect } from "@playwright/test";
import { readFileSync } from "fs";
import path from "path";
import { ALL_DISTRICTS, districtAtPoint } from "../../src/lib/districts";

// The boundary file is loaded on demand in the app; here it is read from disk.
const geo = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "src", "data", "bangladesh_districts.json"), "utf8"));

// The small name list must stay identical to the boundary file it was derived from.
test("district list matches the boundary file (64 districts, same pcodes, names, divisions)", () => {
  const fromGeo = geo.features
    .map((f: any) => ({ pcode: f.properties.pcode, name: f.properties.name, division: f.properties.parent_name || "" }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
  expect(ALL_DISTRICTS).toHaveLength(64);
  expect(ALL_DISTRICTS).toEqual(fromGeo);
});

test("point lookup finds the right district and nothing outside Bangladesh", () => {
  expect(districtAtPoint(geo, 91.3992, 24.9602)?.name).toBe("Sunamganj");
  expect(districtAtPoint(geo, 90.4125, 23.8103)?.name).toBe("Dhaka");
  expect(districtAtPoint(geo, 80, 10)).toBeNull();
});

// TASK 08 map accuracy: the point used when a district is chosen must lie INSIDE that district. The old label
// centroids put Dhaka in Manikganj, Patuakhali in Barguna and Lalmonirhat outside every district.
test("every district check point (backend district site) is inside its own district", () => {
  const sites = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "src", "data", "sites.json"), "utf8")).sites;
  const districts = sites.filter((s: any) => s.kind === "district");
  expect(districts).toHaveLength(64);
  for (const s of districts) {
    const [lng, lat] = s.location.coordinates;
    expect(districtAtPoint(geo, lng, lat)?.pcode, s.district_pcode).toBe(s.district_pcode);
  }
});

test("a point in a hole is not inside the polygon around it", () => {
  const square = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
  const holed = { features: [{ properties: { pcode: "OUTER" }, geometry: { type: "Polygon", coordinates: [square(0, 10), square(4, 6)] } },
                             { properties: { pcode: "INNER" }, geometry: { type: "Polygon", coordinates: [square(4, 6)] } }] };
  expect(districtAtPoint(holed, 5, 5)?.pcode).toBe("INNER");
  expect(districtAtPoint(holed, 2, 2)?.pcode).toBe("OUTER");
});

// TASK 08: every FFWC station drawn on the map must sit inside the district its source names. Only these
// spelling variants differ between FFWC and the COD-AB boundary names.
test("every located FFWC station is inside its stated district", () => {
  const alias: Record<string, string> = { Barisal: "Barishal", Nawabganj: "Chapainababganj", Netrokona: "Netrakona" };
  const stations = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "public", "data", "ffwc", "ffwc_stations.json"), "utf8")).stations;
  const located = stations.filter((s: any) => s.location);
  expect(located.length).toBeGreaterThan(50);
  for (const s of located) {
    const { lng, lat, district, quality } = s.location;
    expect(["town-level", "district-centre"], s.station).toContain(quality);
    expect(districtAtPoint(geo, lng, lat)?.name, `${s.station} (${district})`).toBe(alias[district] ?? district);
  }
});
