// Official government data served by the backend: FFWC river levels and DDM shelter records.
import { API_BASE } from "@/services/common/client";

export interface GaugeStation {
  station: string; river: string; basin: string; danger_level_m: number;
  latest: { date: string; level_m: number } | null;
  below_danger_m: number | null;
  reading_status: "current" | "stale" | "missing";
  forecast: { date: string; lead_days: number; level_m: number | null }[];
}
export interface GaugeLevels {
  status: "current" | "stale" | "unavailable" | "disabled";
  table_date: string | null; fetched_at: string | null; served_from_cache: boolean;
  forecast_status: "published" | "not_published" | "expired" | "unavailable";
  counts: { stations: number; with_reading: number; with_forecast: number };
  stations: GaugeStation[];
}
export type ShelterCategory = "cyclone_shelter" | "flood_shelter" | "disaster_killa";
export interface OfficialShelter {
  record_id: string; name: string | null; category: ShelterCategory; lat: number; lng: number;
  district: string | null; upazila: string | null; union?: string | null;
  constructed_by?: string | null; construction_year?: string | null; covering_people?: number | null; recorded_capacity?: number | null;
  recorded_status?: string | null; under_construction?: boolean; contact?: string | null; shared_location?: boolean; distance_km?: number;
}
export interface OfficialShelters {
  status: "ok" | "unavailable" | "disabled";
  source_url: string; fetched_at: string | null; served_from_cache: boolean; total: number;
  shelters: OfficialShelter[];
}

export const SHELTER_CATEGORY: Record<ShelterCategory, { en: string; bn: string }> = {
  cyclone_shelter: { en: "Cyclone shelter", bn: "ঘূর্ণিঝড় আশ্রয়কেন্দ্র" },
  flood_shelter: { en: "Flood shelter", bn: "বন্যা আশ্রয়কেন্দ্র" },
  disaster_killa: { en: "Disaster killa (raised ground)", bn: "দুর্যোগ কিল্লা (উঁচু জায়গা)" },
};

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json() as Promise<T>;
}

export const getGaugeLevels = () => get<GaugeLevels>("/hydro/ffwc/levels");
export const getNearestOfficialShelters = (lat: number, lng: number, limit = 6) =>
  get<OfficialShelters>(`/geospatial/shelters/official?lat=${lat}&lng=${lng}&limit=${limit}`);
export const getAllOfficialShelters = () => get<OfficialShelters>("/geospatial/shelters/official");
