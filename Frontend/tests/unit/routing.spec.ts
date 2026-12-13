import { test, expect } from "@playwright/test";
import { roadRoutes } from "../../src/services/routing";

test("roadRoutes preserves OSRM geometry and returns no invented fallback route", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const coords: [number, number][] = [[90.1, 24.1], [90.15, 24.15], [90.2, 24.2]];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout, clearTimeout },
  });
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      code: "Ok",
      routes: [{ geometry: { coordinates: coords }, distance: 1200, duration: 300 }],
    }),
  }) as Response;

  try {
    const routes = await roadRoutes({ lng: 90.1, lat: 24.1 }, { lng: 90.2, lat: 24.2 }, 3);
    expect(routes).toHaveLength(1);
    expect(routes[0].coords).toEqual(coords);
    expect(routes[0].estimated).toBe(false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("roadRoutes returns no route when OSRM is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout, clearTimeout },
  });
  globalThis.fetch = async () => {
    throw new Error("OSRM unavailable");
  };

  try {
    const routes = await roadRoutes({ lng: 90.3, lat: 24.3 }, { lng: 90.4, lat: 24.4 }, 3);
    expect(routes).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
