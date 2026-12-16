// Small helpers shared by the Command centre panels: words, storage, targets, rights.

import { useEffect, useState } from "react";
import { AuthError } from "@/services/auth";
import type { OpsArea, OpsPerson, OpsTeam, OrderTarget, ViewerKind } from "@/services/operations";
import { teamPositionAt } from "@/lib/opsGeo";
import { toBnNum } from "@/lib/translations";
import { STATUS_RING, STATUS_TEXT } from "../commandMapLayers";

export type Tr = (en: string, bn: string) => string;
export const makeTr = (bn: boolean): Tr => (en, bnText) => (bn ? bnText : en);
export const n = (v: number | string, bn: boolean) => (bn ? toBnNum(String(v)) : String(v));

/** Statuses in the order the team list shows them. */
export const STATUS_ORDER = ["en_route", "on_site", "returning", "available"] as const;
export const statusText = (s: string, bn: boolean) => (STATUS_TEXT[s] ? (bn ? STATUS_TEXT[s].bn : STATUS_TEXT[s].en) : s.replace(/_/g, " "));
export const statusColor = (s: string) => (s === "available" ? "#94a3b8" : STATUS_RING[s] || "#94a3b8");

/** localStorage that never throws (private windows, blocked storage). */
export function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function writeStore(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the panel state just isn't remembered
  }
}

/** Where a team should be sent to: the order target plus what to show and where it is. */
export interface Destination {
  target: OrderTarget;
  label: string;
  lng: number;
  lat: number;
  /** A real SOS (for "send as support" after a 409). */
  realSos?: boolean;
  /** Join the SOS as a support team (another team already has it). */
  asSupport?: boolean;
}

export function placeText(p: OpsPerson): string | null {
  const place = p.place as unknown;
  if (!place) return null;
  if (typeof place === "string") return place;
  // A real request's place has up to six named parts; demo people have area and landmark only.
  const o = place as { landmark?: string; village?: string; area?: string; union?: string; upazila?: string };
  return [o.landmark, o.village, o.area, o.union, o.upazila].filter(Boolean).join(", ") || null;
}

export function personLabel(p: OpsPerson, tr: Tr): string {
  // Demo names carry a Latin "(demo)" suffix from the server; the row already has a Demo badge in the user's language.
  return p.name?.replace(/\s*\(demo\)$/i, "") || placeText(p) || p.reference || (p.kind === "sos" ? tr("SOS request", "SOS অনুরোধ") : tr("Person in need", "সাহায্যপ্রার্থী"));
}

export function personDestination(p: OpsPerson, tr: Tr): Destination {
  const label = personLabel(p, tr);
  // The order label is stored on the team and seen by other teams: never the
  // person's name for a real request, only the place or reference number.
  const orderLabel = p.kind === "sos" ? placeText(p) || p.reference || tr("SOS request", "SOS অনুরোধ") : label;
  return {
    target: { kind: p.kind === "sos" ? "sos" : "demo_person", ref: p.id, label: orderLabel },
    label,
    lng: p.lng,
    lat: p.lat,
    realSos: p.kind === "sos",
  };
}

export function areaDestination(a: OpsArea): Destination {
  return { target: { kind: "area", ref: a.pcode, lng: a.center.lng, lat: a.center.lat, label: a.name }, label: a.name, lng: a.center.lng, lat: a.center.lat };
}

export function pointDestination(lng: number, lat: number, tr: Tr): Destination {
  const label = tr("Map point", "মানচিত্রের বিন্দু");
  return { target: { kind: "point", lng, lat, label }, label, lng, lat };
}

/** May this viewer direct (send, recall, set up) this team? The backend checks it too. */
export function canDirect(kind: ViewerKind | undefined, team: OpsTeam): boolean {
  if (kind === "moderator") return true;
  if (kind === "demo_moderator") return team.demo;
  return false;
}

/** May this team go to this destination? Demo teams serve demo people only (spec 6.7). */
export function teamFits(team: OpsTeam, dest: Destination): boolean {
  return !(team.demo && dest.target.kind === "sos");
}

export function teamPoint(team: OpsTeam, now = Date.now()): { lng: number; lat: number } | null {
  const p = teamPositionAt(team, now);
  return p ? { lng: p[0], lat: p[1] } : null;
}

const rad = (d: number) => (d * Math.PI) / 180;
export function straightKm(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** A plain sentence for a failed write; never "undefined". */
export function errorText(error: unknown, tr: Tr): string {
  if (error instanceof AuthError) {
    if (error.status === 0) return tr("No connection to the server. Try again in a moment.", "সার্ভারের সাথে সংযোগ নেই। একটু পরে আবার চেষ্টা করুন।");
    if (error.status === 403) return tr(`Not allowed: ${error.message}`, `অনুমতি নেই: ${error.message}`);
    return error.message;
  }
  return (error as Error)?.message || tr("Something went wrong.", "কিছু একটা ভুল হয়েছে।");
}

/** The owner named in a 409 ("X is already responding"), if any. */
export function conflictOwner(error: unknown): string | null {
  if (error instanceof AuthError && error.status === 409 && error.detail && typeof error.detail.owner === "string") return error.detail.owner;
  return null;
}


export const PANEL = "rounded-2xl border border-rk-line bg-white/95 shadow-md backdrop-blur-sm";
export const BTN_MAIN = "inline-flex items-center justify-center gap-1.5 rounded-xl bg-rk-forest px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-rk-brand-strong disabled:cursor-wait disabled:opacity-60";
export const BTN_SOFT = "inline-flex items-center justify-center gap-1.5 rounded-xl border border-rk-line bg-white px-3 py-2 text-sm font-semibold text-rk-forest transition hover:bg-rk-page disabled:opacity-60";
export const LINK = "text-xs font-semibold text-rk-muted underline underline-offset-4 hover:text-rk-forest";

/** Switch the rescue panel to its Live missions map tab in place (the link still works on its own). */
export const LIVE_MISSIONS_EVENT = "rk:rescue-live";
export function showLiveMissions(e: { preventDefault(): void }): void {
  e.preventDefault();
  window.dispatchEvent(new Event(LIVE_MISSIONS_EVENT));
}

/** A CSS media query as a boolean. Read once on first render: the rescue panel only ever runs in the browser. */
export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}
