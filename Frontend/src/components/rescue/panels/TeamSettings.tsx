"use client";

// Team settings (spec 6.11, one click away): colour, abilities, size, equipment and base. The
// base is set by clicking the map. Real moderators: every team; the demo
// moderator: demo teams only (the backend checks it too).

import React, { useEffect, useState } from "react";
import { Crosshair, Loader2, X } from "lucide-react";
import { patchTeam, type Capability, type LngLatPoint, type OpsTeam } from "@/services/operations";
import { useOpsState } from "../useOpsState";
import { TEAM_FALLBACK_COLOR } from "../commandMapLayers";
import { CAPABILITY_TEXT } from "./SelectionCard";
import { BTN_MAIN, BTN_SOFT, PANEL, errorText, makeTr } from "./ccShared";

const COLOURS = ["#ef4444", "#f97316", "#eab308", "#10b981", "#14b8a6", "#0ea5e9", "#6366f1", "#8b5cf6", "#ec4899", "#173d32"];
const CAPABILITIES: Capability[] = ["boat", "evacuation", "swimming", "medical", "first_aid", "food_water"];

interface Props {
  team: OpsTeam;
  bn: boolean;
  /** Ask the Command centre to take the next map click as the base. */
  onPickBase: (done: (p: LngLatPoint) => void) => void;
  picking: boolean;
  onClose: () => void;
  onNotice: (kind: "ok" | "error", text: string) => void;
}

export function TeamSettings({ team, bn, onPickBase, picking, onClose, onNotice }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [color, setColor] = useState(team.color || TEAM_FALLBACK_COLOR);
  const [caps, setCaps] = useState<Capability[]>(team.capabilities);
  const [base, setBase] = useState<LngLatPoint | null>(team.base);
  const [size, setSize] = useState<string>(team.size ? String(team.size) : "");
  const [equipment, setEquipment] = useState<string>((team.equipment ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setColor(team.color || TEAM_FALLBACK_COLOR);
    setCaps(team.capabilities);
    setBase(team.base);
    setSize(team.size ? String(team.size) : "");
    setEquipment((team.equipment ?? []).join(", "));
    setProblem(null);
    // a different team was opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team.id]);

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const changes: { color?: string; capabilities?: Capability[]; base?: LngLatPoint; size?: number; equipment?: string[] } = {};
    const sizeNum = Number(size);
    if (size && Number.isInteger(sizeNum) && sizeNum >= 1 && sizeNum !== team.size) changes.size = sizeNum;
    const kit = equipment.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (kit.join("|") !== (team.equipment ?? []).join("|")) changes.equipment = kit;
    if (color.toLowerCase() !== (team.color || "").toLowerCase()) changes.color = color;
    if (caps.join() !== team.capabilities.join()) changes.capabilities = caps;
    if (base && (base.lng !== team.base?.lng || base.lat !== team.base?.lat)) changes.base = base;
    try {
      if (Object.keys(changes).length) await act(() => patchTeam(team.id, changes));
      onNotice("ok", tr(`${team.name} saved.`, `${team.name} সংরক্ষিত।`));
      onClose();
    } catch (error) {
      setProblem(errorText(error, tr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={tr("Team settings", "দলের সেটিংস")} className={`${PANEL} pointer-events-auto w-full space-y-3 p-3.5`}>
      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 truncate text-base font-extrabold text-rk-forest">{tr(`Settings: ${team.name}`, `সেটিংস: ${team.name}`)}</h3>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-rk-muted hover:bg-rk-page" aria-label={tr("Close", "বন্ধ করুন")}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <fieldset>
        <legend className="mb-1 text-xs font-bold text-rk-muted">{tr("Colour", "রং")}</legend>
        <div className="flex flex-wrap gap-1.5">
          {COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={c}
              aria-pressed={color.toLowerCase() === c}
              className={`h-7 w-7 rounded-full border-2 ${color.toLowerCase() === c ? "border-rk-ink" : "border-white"} shadow`}
              style={{ background: c }}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-xs font-bold text-rk-muted">{tr("What the team can do", "দল কী করতে পারে")}</legend>
        <div className="flex flex-wrap gap-1.5">
          {CAPABILITIES.map((c) => {
            const on = caps.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => setCaps(on ? caps.filter((x) => x !== c) : [...caps, c])}
                className={`rounded-full border px-2.5 py-1 text-xs font-bold ${on ? "border-rk-forest bg-rk-forest text-white" : "border-rk-line text-rk-muted hover:bg-rk-page"}`}
              >
                {bn ? CAPABILITY_TEXT[c].bn : CAPABILITY_TEXT[c].en}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-[88px_1fr] gap-2">
        <label className="text-xs font-bold text-rk-muted">
          {tr("Rescuers on duty", "কর্মরত উদ্ধারকারী")}
          <input type="number" min={1} max={200} value={size} onChange={(e) => setSize(e.target.value)} placeholder="—" className="mt-1 w-full rounded-lg border border-rk-line px-2 py-1 text-sm font-normal text-rk-ink" />
        </label>
        <label className="text-xs font-bold text-rk-muted">
          {tr("Equipment (comma separated)", "সরঞ্জাম (কমা দিয়ে আলাদা)")}
          <input value={equipment} onChange={(e) => setEquipment(e.target.value)} maxLength={600} placeholder={tr("e.g. engine boat, life jackets x12", "যেমন ইঞ্জিন নৌকা, লাইফ জ্যাকেট ১২টি")} className="mt-1 w-full rounded-lg border border-rk-line px-2 py-1 text-sm font-normal text-rk-ink" />
        </label>
      </div>
      <div>
        <div className="mb-1 text-xs font-bold text-rk-muted">{tr("Base (start and return point)", "ঘাঁটি (যাত্রা ও ফেরার স্থান)")}</div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-rk-ink">{base ? `${base.lat.toFixed(4)}, ${base.lng.toFixed(4)}` : tr("Not set", "ঠিক করা নেই")}</span>
          <button type="button" className={`${BTN_SOFT} px-2.5 py-1 text-xs`} onClick={() => onPickBase(setBase)} aria-pressed={picking}>
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            {picking ? tr("Click the map…", "মানচিত্রে ক্লিক করুন…") : tr("Set on the map", "মানচিত্রে ঠিক করুন")}
          </button>
        </div>
      </div>
      {problem && <p role="alert" className="rounded-xl bg-rk-danger-soft px-3 py-2 text-sm font-semibold text-rk-danger">{problem}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN_SOFT} onClick={onClose}>{tr("Cancel", "বাতিল")}</button>
        <button type="button" className={BTN_MAIN} disabled={busy} onClick={save}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {tr("Save", "সংরক্ষণ")}
        </button>
      </div>
    </section>
  );
}
