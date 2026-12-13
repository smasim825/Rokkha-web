import { test, expect } from "@playwright/test";
import { opsReducer, initialOpsStore } from "../../src/components/rescue/useOpsState";
import type { OpsState } from "../../src/services/operations";

const data = (version: string, extra: object = {}) => ({ version, teams: [], ...extra }) as unknown as OpsState;

test("loaded stores data, clears offline and stamps the time", () => {
  const s = opsReducer({ ...initialOpsStore, offline: true }, { type: "loaded", data: data("v1"), at: 100 });
  expect(s.data?.version).toBe("v1");
  expect(s.offline).toBe(false);
  expect(s.lastUpdated).toBe(100);
});

test("keeps last state and flags offline when fetch fails", () => {
  const loaded = opsReducer(initialOpsStore, { type: "loaded", data: data("v1"), at: 100 });
  const failed = opsReducer(loaded, { type: "failed" });
  expect(failed.data).toBe(loaded.data);
  expect(failed.offline).toBe(true);
  expect(failed.lastUpdated).toBe(100);
  const back = opsReducer(failed, { type: "loaded", data: data("v2"), at: 200 });
  expect(back.offline).toBe(false);
});

test("unchanged response keeps the same object", () => {
  const loaded = opsReducer(initialOpsStore, { type: "loaded", data: data("v1"), at: 100 });
  const again = opsReducer({ ...loaded, offline: true }, { type: "unchanged", at: 300 });
  expect(again.data).toBe(loaded.data);
  expect(again.offline).toBe(false);
  expect(again.lastUpdated).toBe(300);
});

test("optimistic change is reverted when the write fails", () => {
  const loaded = opsReducer(initialOpsStore, { type: "loaded", data: data("v1"), at: 100 });
  const snapshot = loaded.data;
  const optimistic = opsReducer(loaded, { type: "optimistic", apply: (d) => ({ ...d, version: "temp" }) as typeof d });
  expect(optimistic.data?.version).toBe("temp");
  const reverted = opsReducer(optimistic, { type: "revert", snapshot });
  expect(reverted.data).toBe(snapshot);
});

test("optimistic does nothing before the first load", () => {
  const s = opsReducer(initialOpsStore, { type: "optimistic", apply: (d) => d });
  expect(s.data).toBeNull();
});
