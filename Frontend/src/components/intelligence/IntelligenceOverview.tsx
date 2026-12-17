"use client";

// "Start here" for the AI Performance page: what the model does in plain words, what it cannot do, and the data
// engineering behind it. Everything stated here was checked against the live service or the repository; nothing
// is a performance number (those are on the tabs below, taken from the saved evaluation files).

import React from "react";
import { Ban, Database, Eye, Satellite, Sigma } from "lucide-react";

type T = (en: string, bn: string) => string;

const Q: React.FC<{ icon: React.ElementType; title: string; children: React.ReactNode }> = ({ icon: Icon, title, children }) => (
  <div className="flex gap-3">
    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rk-brand-soft text-rk-brand-strong"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
    <div>
      <h3 className="text-[15px] font-extrabold text-rk-forest">{title}</h3>
      <div className="mt-1 text-[14px] leading-relaxed text-rk-ink">{children}</div>
    </div>
  </div>
);

export function IntelligenceOverview({ tr }: { tr: T }) {
  const built: { en: string; bn: string; d: string; db: string }[] = [
    { en: "Four live data feeds", bn: "চারটি সরাসরি তথ্য-প্রবাহ", d: "Weather-model rain (GFS), modelled river flow (GloFAS), rebuilt past rain (ERA5) and satellite flood observations (Sentinel-1) are collected by a daily job and stored with their source and time.", db: "আবহাওয়া-মডেলের বৃষ্টি (GFS), নদীর মডেল-প্রবাহ (GloFAS), অতীতের বৃষ্টি (ERA5) ও স্যাটেলাইটের বন্যা-পর্যবেক্ষণ (Sentinel-1) প্রতিদিনের কাজে সংগ্রহ হয় এবং উৎস ও সময়সহ সংরক্ষিত থাকে।" },
    { en: "A history back to 2016", bn: "২০১৬ পর্যন্ত ইতিহাস", d: "Daily rain and satellite passes since 2016 are kept, so the model and the charts can be checked against what really happened.", db: "২০১৬ থেকে দৈনিক বৃষ্টি ও স্যাটেলাইট পাস রাখা আছে, যাতে মডেল ও চার্ট বাস্তবে যা ঘটেছে তার সঙ্গে মিলিয়ে দেখা যায়।" },
    { en: "Missing stays missing", bn: "অনুপস্থিত তথ্য অনুপস্থিতই থাকে", d: "A day with no value is shown as a gap, never as zero rain. A district the radar cannot see well is shown as not covered, never as low risk.", db: "যে দিনের মান নেই তা ফাঁক হিসেবে দেখানো হয়, শূন্য বৃষ্টি হিসেবে নয়। রাডারে ভালো দেখা যায় না এমন জেলা “আওতার বাইরে”, কম ঝুঁকি নয়।" },
    { en: "Every number carries its label", bn: "প্রতিটি সংখ্যায় লেবেল আছে", d: "Observed, forecast, modelled, historical or simulated, with the source and the time it was last updated.", db: "পর্যবেক্ষণ, পূর্বাভাস, মডেল-ভিত্তিক, ঐতিহাসিক বা সিমুলেটেড; সঙ্গে উৎস ও সর্বশেষ হালনাগাদের সময়।" },
    { en: "Tested and rehearsed", bn: "পরীক্ষিত ও মহড়া-করা", d: "The backend and this portal have automated tests. The archive's backup and restore steps were rehearsed on a copy, not on the production database.", db: "ব্যাকএন্ড ও এই পোর্টালের স্বয়ংক্রিয় পরীক্ষা আছে। আর্কাইভের ব্যাকআপ ও পুনরুদ্ধারের ধাপ একটি কপির ওপর মহড়া হয়েছে, প্রোডাকশন ডাটাবেসে নয়।" },
  ];
  return (
    <section aria-labelledby="rk-ai-plain" className="mt-6 space-y-6">
      <div className="rounded-2xl border border-rk-line bg-white p-5 md:p-6">
        <h2 id="rk-ai-plain" className="text-[22px] font-extrabold text-rk-forest md:text-[26px]">{tr("What Rokkha's AI does", "রক্ষার এআই কী করে")}</h2>
        <p className="mt-1 max-w-3xl text-[14.5px] text-rk-ink">
          {tr("It answers one question for each district, every day: how likely is it that a satellite looking down will see unusual flood water there?", "প্রতিটি জেলার জন্য প্রতিদিন এটি একটি প্রশ্নের উত্তর দেয়: ওপর থেকে স্যাটেলাইট তাকালে সেখানে অস্বাভাবিক বন্যার পানি দেখার সম্ভাবনা কতটা?")}
        </p>
        <div className="mt-5 grid gap-x-8 gap-y-5 md:grid-cols-2">
          <Q icon={Database} title={tr("What it looks at", "কী দেখে")}>
            {tr("The latest satellite radar passes over the district, rain over the past days, modelled river flow, and fixed facts about the land such as height and known flood-prone zones.", "জেলার ওপর সাম্প্রতিক স্যাটেলাইট রাডার পাস, গত কয়েক দিনের বৃষ্টি, নদীর মডেল-প্রবাহ এবং জমির উচ্চতা ও পরিচিত বন্যাপ্রবণ এলাকার মতো স্থির তথ্য।")}
          </Q>
          <Q icon={Satellite} title={tr("What it detects", "কী শনাক্ত করে")}>
            {tr("Unusual flooding that a Sentinel-1 satellite pass would observe in a district. This is the thing it was trained and tested on.", "জেলায় সেন্টিনেল-১ স্যাটেলাইট পাসে যে অস্বাভাবিক বন্যা ধরা পড়বে তা। এটির ওপরই মডেল প্রশিক্ষিত ও পরীক্ষিত।")}
          </Q>
          <Q icon={Sigma} title={tr("What the output means", "ফলাফলের মানে কী")}>
            {tr("A chance, shown as Low risk, Get ready or Danger. It is a model estimate for the whole district. It is not a measurement and not an official warning.", "একটি সম্ভাবনা, যা “কম ঝুঁকি”, “প্রস্তুত থাকুন” বা “বিপদ” হিসেবে দেখানো হয়। এটি পুরো জেলার জন্য মডেলের অনুমান; মাপা মান নয়, সরকারি সতর্কতাও নয়।")}
          </Q>
          <Q icon={Ban} title={tr("What it cannot tell you", "যা বলতে পারে না")}>
            {tr("Whether your house, road or village is flooded. The exact start time. Anything at 48 or 72 hours ahead: that has not been validated. Whether a flood is really happening: only an observation can confirm that. How it behaves from December to February: the model has only been tested on March to November, so winter results are untested.", "আপনার বাড়ি, রাস্তা বা গ্রাম প্লাবিত কি না। ঠিক কখন শুরু হবে। ৪৮ বা ৭২ ঘণ্টা আগের কিছু: তা যাচাই হয়নি। বন্যা আসলেই হচ্ছে কি না: তা শুধু পর্যবেক্ষণই নিশ্চিত করতে পারে। ডিসেম্বর থেকে ফেব্রুয়ারিতে এটি কেমন আচরণ করে তা-ও জানা নেই: মডেল শুধু মার্চ থেকে নভেম্বরের ওপর পরীক্ষা হয়েছে, তাই শীতের ফল অপরীক্ষিত।")}
          </Q>
        </div>
      </div>

      <div className="rounded-2xl border border-rk-line bg-white p-5 md:p-6">
        <h2 className="flex items-center gap-2 text-[22px] font-extrabold text-rk-forest md:text-[26px]"><Eye className="h-5 w-5 text-rk-brand" aria-hidden="true" />{tr("The data engineering behind it", "এর পেছনের তথ্য-প্রকৌশল")}</h2>
        <ul className="mt-4 grid gap-x-8 gap-y-4 md:grid-cols-2">
          {built.map((b) => (
            <li key={b.en} className="border-l-4 border-rk-brand/70 pl-3.5">
              <h3 className="text-[15px] font-extrabold text-rk-forest">{tr(b.en, b.bn)}</h3>
              <p className="mt-0.5 text-[14px] leading-relaxed text-rk-ink">{tr(b.d, b.db)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[13px] text-rk-muted">{tr("The live status of each feed is in the table below. Model results are further down, under “Results”.", "প্রতিটি তথ্য-প্রবাহের সরাসরি অবস্থা নিচের টেবিলে। মডেলের ফলাফল আরও নিচে, “ফলাফল” অংশে।")}</p>
      </div>
    </section>
  );
}
