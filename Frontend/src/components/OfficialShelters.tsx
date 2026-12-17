"use client";

// Nearest shelters from the Department of Disaster Management's records. Kept apart from the OpenStreetMap places.
import React, { useEffect, useState } from "react";
import { MapPin, Phone } from "lucide-react";
import { getNearestOfficialShelters, SHELTER_CATEGORY, type OfficialShelters as Data } from "@/services/official";

export function OfficialShelters({ lat, lng, bn }: { lat: number; lng: number; bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const n = (v: number) => v.toLocaleString(bn ? "bn-BD" : "en-GB");
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    getNearestOfficialShelters(lat, lng).then((d) => alive && setData(d)).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [lat, lng]);

  return (
    <section className="mx-auto mt-6 w-full max-w-[1280px] rounded-2xl border border-rk-line bg-white p-4 md:p-5" data-testid="official-shelters" aria-labelledby="rk-ddm-h">
      <h2 id="rk-ddm-h" className="text-[20px] font-extrabold text-rk-forest">{tr("Government shelter records near this place", "এই জায়গার কাছের সরকারি আশ্রয়কেন্দ্রের তালিকা")}</h2>
      <p className="mt-1 text-[13.5px] text-rk-ink">{tr("From the Department of Disaster Management. Rokkha does not know if a shelter is open now or has space. Call before you travel; in danger call 999.", "দুর্যোগ ব্যবস্থাপনা অধিদপ্তরের তথ্য। আশ্রয়কেন্দ্রটি এখন খোলা আছে কি না বা জায়গা আছে কি না, রক্ষা জানে না। যাওয়ার আগে ফোন করুন; বিপদে ৯৯৯।")}</p>
      {failed || (data && data.status !== "ok") ? (
        <p className="mt-3 text-[13.5px] text-rk-muted">{tr("The government list could not be loaded right now. This does not mean there is no shelter near you.", "সরকারি তালিকাটি এখন আনা যায়নি। এর মানে এই নয় যে আপনার কাছে আশ্রয়কেন্দ্র নেই।")}</p>
      ) : !data ? (
        <p className="mt-3 text-[13.5px] text-rk-muted">{tr("Loading the government list…", "সরকারি তালিকা আনা হচ্ছে…")}</p>
      ) : (
        <>
          <ul className="mt-3 grid gap-2.5 md:grid-cols-2">
            {data.shelters.map((s) => (
              <li key={s.record_id} className="rounded-xl border border-rk-line p-3 text-[13px]" data-testid="official-shelter">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-[15px] font-extrabold leading-snug text-rk-forest">{s.name ?? tr("Name not recorded", "নাম নথিভুক্ত নেই")}</h3>
                  {s.distance_km != null && <span className="shrink-0 font-bold tabular-nums text-rk-forest">{n(s.distance_km)} {tr("km", "কিমি")}</span>}
                </div>
                <p className="mt-0.5 text-rk-muted">{SHELTER_CATEGORY[s.category][bn ? "bn" : "en"]}{[s.union, s.upazila, s.district].filter(Boolean).length > 0 && ` · ${[s.union, s.upazila, s.district].filter(Boolean).join(", ")}`}</p>
                <p className="mt-1 text-rk-ink">
                  {[
                    s.covering_people ? tr(`Recorded to cover ${n(s.covering_people)} people`, `${n(s.covering_people)} জনের জন্য নথিভুক্ত`) : null,
                    s.construction_year ? tr(`built ${s.construction_year}`, `নির্মাণ ${s.construction_year}`) : null,
                    s.constructed_by,
                    s.recorded_status ? tr(`DDM status: ${s.recorded_status}`, `ডিডিএম অবস্থা: ${s.recorded_status}`) : null,
                  ].filter(Boolean).join(" · ")}
                </p>
                {s.under_construction && <p className="mt-1.5 rounded-lg bg-rk-danger-soft px-2.5 py-1.5 text-[12.5px] font-semibold text-rk-danger" role="note">{tr("This record says the shelter was under construction. Do not rely on it without calling first.", "এই রেকর্ডে আশ্রয়কেন্দ্রটি নির্মাণাধীন বলা আছে। আগে ফোন না করে এর ওপর ভরসা করবেন না।")}</p>}
                {s.contact && <p className="mt-1 flex gap-1.5 text-rk-ink"><Phone className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{s.contact}</p>}
                {s.shared_location && <p className="mt-1 text-[12px] text-rk-muted">{tr("DDM gives the same map position for other shelters too, so the pin may be approximate.", "ডিডিএম অন্য আশ্রয়কেন্দ্রের জন্যও একই অবস্থান দিয়েছে, তাই পিনটি আনুমানিক হতে পারে।")}</p>}
                <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-[13px] font-semibold text-rk-brand-strong underline underline-offset-4"><MapPin className="h-4 w-4" aria-hidden="true" />{tr("Open directions", "পথ দেখুন")}</a>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] text-rk-muted">
            {tr(`${n(data.total)} records read from `, `${n(data.total)}টি রেকর্ড, উৎস `)}
            <a href={data.source_url} target="_blank" rel="noopener noreferrer" className="underline">DDM AWARE</a>
            {data.fetched_at && tr(` on ${new Date(data.fetched_at).toLocaleDateString("en-GB")}`, `, নেওয়া হয়েছে ${new Date(data.fetched_at).toLocaleDateString("bn-BD")}`)}.
            {tr(" Distances are straight-line. DDM gives no inspection date.", " দূরত্ব সোজা রেখায়। ডিডিএম কোনো পরিদর্শনের তারিখ দেয়নি।")}
          </p>
        </>
      )}
    </section>
  );
}
