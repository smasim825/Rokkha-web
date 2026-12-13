"use client";

// Facilities (spec 6.6, More menu, real moderators only): add and remove
// shelters and other places. Moved from AdminPanel's places form; the point can
// be picked on the Command centre map.

import React, { useEffect, useState } from "react";
import { Crosshair, Trash2, X } from "lucide-react";
import { createAsset, deleteAsset, listDistrictAssets } from "@/services/rescue";
import type { RegisteredAsset } from "@/types/api";
import { ALL_DISTRICTS } from "@/lib/districts";
import { DISTRICTS_BN } from "@/lib/translations";
import { useOpsState } from "../useOpsState";
import { BTN_MAIN, BTN_SOFT, PANEL, errorText, makeTr, n } from "./ccShared";

const ASSET_TYPES = ["flood_shelter", "hospital", "clinic", "school", "other"];
const TYPE_TEXT: Record<string, { en: string; bn: string }> = {
  flood_shelter: { en: "Flood shelter", bn: "বন্যা আশ্রয়কেন্দ্র" },
  hospital: { en: "Hospital", bn: "হাসপাতাল" },
  clinic: { en: "Clinic", bn: "ক্লিনিক" },
  school: { en: "School", bn: "বিদ্যালয়" },
  other: { en: "Other", bn: "অন্যান্য" },
};

interface Props {
  bn: boolean;
  onClose: () => void;
  /** Ask the Command centre to take the next map click as the place's point. */
  onPickPoint: (done: (p: { lng: number; lat: number }) => void) => void;
  picking: boolean;
}

export function FacilitiesPanel({ bn, onClose, onPickPoint, picking }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [district, setDistrict] = useState(() => ALL_DISTRICTS.find((d) => d.name === "Sunamganj")?.pcode ?? ALL_DISTRICTS[0].pcode);
  const [assets, setAssets] = useState<RegisteredAsset[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [assetType, setAssetType] = useState("flood_shelter");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [capacity, setCapacity] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setAssets(null);
    listDistrictAssets(district)
      .then((a) => alive && setAssets(a))
      .catch((e) => alive && setProblem(errorText(e, tr)));
    return () => { alive = false; };
    // tr only changes with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [district, reload]);

  const fail = (error: unknown) => {
    setNotice(null);
    setProblem(errorText(error, tr));
  };

  const addPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await act(() => createAsset({
        name: name.trim(),
        asset_type: assetType,
        lat: Number(latitude),
        lng: Number(longitude),
        // A fixed rule, the same as for imported places: hospitals critical, the rest high.
        criticality: assetType === "hospital" ? "critical" : "high",
        occupancy: capacity.trim() ? Number(capacity) : null,
      }));
      setProblem(null);
      setNotice(tr(`Added: ${created.name}`, `যোগ করা হয়েছে: ${created.name}`));
      setName("");
      setCapacity("");
      setReload((r) => r + 1);
    } catch (error) {
      fail(error);
    }
  };

  const removePlace = async (asset: RegisteredAsset) => {
    if (!window.confirm(tr(`Delete "${asset.name}"? This cannot be undone.`, `"${asset.name}" মুছবেন? এটি ফেরানো যাবে না।`))) return;
    try {
      await act(() => deleteAsset(asset.id));
      setProblem(null);
      setNotice(tr(`Deleted: ${asset.name}`, `মুছে ফেলা হয়েছে: ${asset.name}`));
      setReload((r) => r + 1);
    } catch (error) {
      fail(error);
    }
  };

  const field = "h-9 w-full rounded-lg border border-rk-line bg-white px-2.5 text-sm";
  return (
    <section aria-label={tr("Facilities", "সুবিধা ও আশ্রয়কেন্দ্র")} className={`${PANEL} pointer-events-auto flex max-h-full w-full flex-col overflow-hidden`}>
      <div className="flex items-center gap-2 border-b border-rk-line px-3.5 py-2.5">
        <h3 className="min-w-0 flex-1 text-base font-extrabold text-rk-forest">{tr("Facilities", "সুবিধা ও আশ্রয়কেন্দ্র")}</h3>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-rk-muted hover:bg-rk-page" aria-label={tr("Close", "বন্ধ করুন")}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
        {problem && <p role="alert" className="rounded-xl bg-rk-danger-soft px-3 py-2 text-sm font-semibold text-rk-danger">{problem}</p>}
        {notice && <p role="status" className="rounded-xl bg-rk-success-soft px-3 py-2 text-sm font-semibold text-rk-success">{notice}</p>}
        <form onSubmit={addPlace} className="grid grid-cols-2 gap-2">
          <p className="col-span-2 text-xs text-rk-muted">
            {tr("Only add places you know exist. Pick the point on the map or type it.", "শুধু সেই স্থান যোগ করুন যা সত্যিই আছে বলে জানেন। মানচিত্রে বিন্দু বেছে নিন বা লিখুন।")}
          </p>
          <input required minLength={2} maxLength={150} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Name", "নাম")} aria-label={tr("Name", "নাম")} className={`${field} col-span-2`} />
          <select value={assetType} onChange={(e) => setAssetType(e.target.value)} aria-label={tr("Kind of place", "স্থানের ধরন")} className={field}>
            {ASSET_TYPES.map((t) => <option key={t} value={t}>{bn ? TYPE_TEXT[t].bn : TYPE_TEXT[t].en}</option>)}
          </select>
          <input type="number" min={0} value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder={tr("People it holds", "ধারণক্ষমতা")} aria-label={tr("People it holds (if known)", "ধারণক্ষমতা (জানা থাকলে)")} className={field} />
          <input required type="number" step="any" min={20} max={27} value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder={tr("Latitude", "অক্ষাংশ")} aria-label={tr("Latitude", "অক্ষাংশ")} className={field} />
          <input required type="number" step="any" min={88} max={93} value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder={tr("Longitude", "দ্রাঘিমাংশ")} aria-label={tr("Longitude", "দ্রাঘিমাংশ")} className={field} />
          <button
            type="button"
            className={`${BTN_SOFT} py-1.5 text-xs`}
            aria-pressed={picking}
            onClick={() => onPickPoint((p) => { setLatitude(p.lat.toFixed(5)); setLongitude(p.lng.toFixed(5)); })}
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            {picking ? tr("Click the map…", "মানচিত্রে ক্লিক করুন…") : tr("Pick on the map", "মানচিত্রে বেছে নিন")}
          </button>
          <button type="submit" className={`${BTN_MAIN} py-1.5`}>{tr("Add place", "স্থান যোগ করুন")}</button>
        </form>
        <div className="border-t border-rk-line pt-3">
          <label className="block text-xs font-bold text-rk-muted">
            {tr("Registered places in", "নিবন্ধিত স্থান, জেলা")}
            <select value={district} onChange={(e) => setDistrict(e.target.value)} className={`${field} mt-1`}>
              {ALL_DISTRICTS.map((d) => <option key={d.pcode} value={d.pcode}>{bn ? DISTRICTS_BN[d.pcode] || d.name : d.name}</option>)}
            </select>
          </label>
          <p className="mt-1 text-[11px] text-rk-muted">
            {tr("Places marked OpenStreetMap were imported and are not checked on the ground (© OpenStreetMap contributors).", "OpenStreetMap চিহ্নিত স্থানগুলো আমদানি করা, সরেজমিনে যাচাই করা নয় (© OpenStreetMap contributors)।")}
          </p>
          <div className="mt-2 space-y-1.5">
            {!assets ? (
              <p className="animate-pulse py-2 text-sm text-rk-muted">{tr("Loading places…", "স্থান আনা হচ্ছে…")}</p>
            ) : assets.length === 0 ? (
              <p className="py-2 text-sm text-rk-muted">{tr("No registered places in this district.", "এই জেলায় কোনো নিবন্ধিত স্থান নেই।")}</p>
            ) : (
              <>
                <p className="text-xs font-bold text-rk-muted">{tr(`${assets.length} places`, `${n(assets.length, bn)}টি স্থান`)}</p>
                {assets.map((asset) => (
                  <div key={asset.id} className="flex items-center gap-2 rounded-lg border border-rk-line px-2.5 py-1.5 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      <b className="text-rk-ink">{asset.name}</b>{" "}
                      <span className="text-rk-muted">· {bn ? TYPE_TEXT[asset.asset_type]?.bn ?? asset.asset_type : TYPE_TEXT[asset.asset_type]?.en ?? asset.asset_type.replace(/_/g, " ")} · {asset.source || tr("added by a moderator", "মডারেটর যোগ করেছেন")}</span>
                    </span>
                    <button type="button" onClick={() => removePlace(asset)} className="rounded-md p-1 text-rk-danger hover:bg-rk-danger-soft" aria-label={tr(`Delete ${asset.name}`, `${asset.name} মুছুন`)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
