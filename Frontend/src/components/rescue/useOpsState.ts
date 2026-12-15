"use client";

// One live store shared by every rescue tab. The reducer is pure (unit tested);
// the provider only polls, pauses while the tab is hidden and wires `act`.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from "react";
import { getOpsState, getPublicState, type OpsState, type PublicState } from "@/services/operations";

export type OpsData = OpsState | PublicState;
export type OpsMode = "member" | "moderator" | "public";

export interface OpsStore {
  data: OpsData | null;
  offline: boolean;
  lastUpdated: number | null;
}

export type OpsEvent =
  | { type: "loaded"; data: OpsData; at?: number }
  | { type: "unchanged"; at?: number }
  | { type: "failed" }
  | { type: "optimistic"; apply: (s: OpsData) => OpsData }
  | { type: "revert"; snapshot: OpsData | null };

export const initialOpsStore: OpsStore = { data: null, offline: false, lastUpdated: null };

export function opsReducer(state: OpsStore, event: OpsEvent): OpsStore {
  switch (event.type) {
    case "loaded":
      return { data: event.data, offline: false, lastUpdated: event.at ?? Date.now() };
    case "unchanged":
      return state.data ? { ...state, offline: false, lastUpdated: event.at ?? Date.now() } : state;
    case "failed":
      return state.offline ? state : { ...state, offline: true };
    case "optimistic":
      return state.data ? { ...state, data: event.apply(state.data) } : state;
    case "revert":
      return { ...state, data: event.snapshot };
  }
}

export interface OpsContextValue {
  state: OpsData | null;
  offline: boolean;
  lastUpdated: number | null;
  /** True for the no-server-login preview: nothing is fetched, so any list shown is sample data. */
  localPreview: boolean;
  refresh(): Promise<void>;
  act<T>(write: () => Promise<T>, optimistic?: (s: OpsData) => OpsData): Promise<T>;
}

const OpsContext = createContext<OpsContextValue | null>(null);
export const POLL_MS = 5000;

export function OpsStateProvider({ mode, localPreview = false, children }: { mode: OpsMode; localPreview?: boolean; children: React.ReactNode }) {
  const [store, dispatch] = useReducer(opsReducer, initialOpsStore);
  const storeRef = useRef(store);
  storeRef.current = store;
  const versionRef = useRef<string | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const pendingWrites = useRef(0);
  const alive = useRef(true);

  const fetchOnce = useCallback(async (force: boolean) => {
    if (localPreview) return;
    try {
      const since = force ? undefined : versionRef.current;
      const res = mode === "public" ? await getPublicState(since) : await getOpsState(since);
      if (!alive.current) return;
      if (res === "unchanged") dispatch({ type: "unchanged" });
      else {
        versionRef.current = res.version;
        dispatch({ type: "loaded", data: res });
      }
    } catch {
      if (alive.current) dispatch({ type: "failed" });
    }
  }, [mode, localPreview]);

  const refresh = useCallback(async (force = false): Promise<void> => {
    if (inflight.current) {
      if (!force) return inflight.current;
      await inflight.current;
    }
    const p = fetchOnce(force).finally(() => { if (inflight.current === p) inflight.current = null; });
    inflight.current = p;
    return p;
  }, [fetchOnce]);

  useEffect(() => {
    alive.current = true;
    versionRef.current = undefined;
    if (localPreview) {
      return () => { alive.current = false; };
    }
    void refresh(true);
    const timer = setInterval(() => {
      if (document.hidden || pendingWrites.current > 0) return;
      void refresh();
    }, POLL_MS);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, localPreview]);

  const act = useCallback(async <T,>(write: () => Promise<T>, optimistic?: (s: OpsData) => OpsData): Promise<T> => {
    const snapshot = storeRef.current.data;
    pendingWrites.current += 1;
    if (optimistic) dispatch({ type: "optimistic", apply: optimistic });
    try {
      const result = await write();
      pendingWrites.current -= 1;
      await refresh(true);
      return result;
    } catch (err) {
      pendingWrites.current -= 1;
      if (optimistic) dispatch({ type: "revert", snapshot });
      throw err;
    }
  }, [refresh]);

  const value = useMemo<OpsContextValue>(
    () => ({ state: store.data, offline: store.offline, lastUpdated: store.lastUpdated, localPreview, refresh: () => refresh(true), act }),
    [store, refresh, act, localPreview],
  );
  return React.createElement(OpsContext.Provider, { value }, children);
}

export function useOpsState(): OpsContextValue {
  const ctx = useContext(OpsContext);
  if (!ctx) throw new Error("useOpsState must be used inside <OpsStateProvider>");
  return ctx;
}
