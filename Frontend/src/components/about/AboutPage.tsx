"use client";

// About Rokkha: what it does, who it is for, how asking for help works, and what it cannot do. Every statement here is
// something the repository or the live service shows; there are no partnerships, deployments or impact numbers.

import React from "react";
import type { Language } from "../../lib/translations";
import type { NavAction } from "../site/SiteNavigation";
import { BigAction } from "../rk/BigAction";
import { ArrowRight } from "lucide-react";

type Item = { en: string; bn: string; d: string; db: string };

const BUILT: Item[] = [
  { en: "A flood model on satellite evidence", bn: "স্যাটেলাইট প্রমাণের ওপর বন্যা-মডেল", d: "An XGBoost model estimates, per district and day, how likely a Sentinel-1 satellite pass is to see unusual flood water. Trained on 2016–2021, tuned on 2022, tested on 2023–2024 and checked again on 2025.", db: "একটি XGBoost মডেল প্রতিটি জেলা ও দিনের জন্য অনুমান করে, সেন্টিনেল-১ পাসে অস্বাভাবিক বন্যার পানি দেখা যাওয়ার সম্ভাবনা কতটা। প্রশিক্ষণ ২০১৬–২০২১, টিউনিং ২০২২, পরীক্ষা ২০২৩–২০২৪, আবার যাচাই ২০২৫।" },
  { en: "Live data collection", bn: "সরাসরি তথ্য সংগ্রহ", d: "A daily job collects weather-model rain (GFS), modelled river flow (GloFAS), rebuilt past rain (ERA5) and satellite flood observations, and keeps each value with its source and time.", db: "প্রতিদিনের একটি কাজ আবহাওয়া-মডেলের বৃষ্টি (GFS), নদীর মডেল-প্রবাহ (GloFAS), অতীতের বৃষ্টি (ERA5) ও স্যাটেলাইটের বন্যা-পর্যবেক্ষণ সংগ্রহ করে এবং প্রতিটি মান উৎস ও সময়সহ রাখে।" },
  { en: "A public portal in Bangla and English", bn: "বাংলা ও ইংরেজিতে জনপোর্টাল", d: "Flood map, model-based warnings, rain and river data, nearby places and a request-for-help form that works on a phone and saves the request if the connection drops.", db: "বন্যার মানচিত্র, সতর্কবার্তা, বৃষ্টি ও নদীর তথ্য, আশ্রয়কেন্দ্র এবং ফোনে চলা সাহায্য-চাওয়ার ফর্ম, যা সংযোগ কেটে গেলেও অনুরোধ সংরক্ষণ করে।" },
  { en: "A rescue workspace", bn: "উদ্ধার কর্মক্ষেত্র", d: "Moderators and rescue teams see requests on a map, assign teams and follow each mission through its status steps, with a record of who did what.", db: "মডারেটর ও উদ্ধারকারী দল মানচিত্রে অনুরোধ দেখে, দল নিয়োগ করে এবং প্রতিটি অভিযানকে অবস্থার ধাপে অনুসরণ করে; কে কী করেছে তার রেকর্ড থাকে।" },
  { en: "Official boundaries, honest labels", bn: "সরকারি সীমানা, সৎ লেবেল", d: "Districts follow the official COD-AB v03 boundaries. Every number is labelled observed, forecast, modelled, historical or simulated.", db: "জেলাগুলো সরকারি COD-AB v03 সীমানা অনুসরণ করে। প্রতিটি সংখ্যা পর্যবেক্ষণ, পূর্বাভাস, মডেল-ভিত্তিক, ঐতিহাসিক বা সিমুলেটেড হিসেবে চিহ্নিত।" },
];

const NOT_YET: Item[] = [
  { en: "Continuous live gauge data", bn: "নিরবচ্ছিন্ন সরাসরি গেজের তথ্য", d: "We show FFWC's public daily table, which can be days old and has no reading for many stations. FFWC's real-time API, with station coordinates, needs a registration we do not have yet.", db: "আমরা এফএফডব্লিউসির প্রকাশ্য দৈনিক তালিকা দেখাই, যা কয়েক দিনের পুরোনো হতে পারে এবং অনেক স্টেশনের মান থাকে না। স্টেশনের অবস্থানসহ এফএফডব্লিউসির রিয়েল-টাইম এপিআই-এর জন্য নিবন্ধন লাগে, যা এখনও আমাদের নেই।" },
  { en: "Our own 48 and 72 hour flood forecast", bn: "আমাদের নিজস্ব ৪৮ ও ৭২ ঘণ্টার বন্যার পূর্বাভাস", d: "Our model is validated one day ahead. Adding archived rain forecasts did not give it useful skill at longer lead times, and there is no archive of past FFWC forecasts to test a new model against. In the monsoon we show FFWC's own station forecasts, labelled as theirs.", db: "আমাদের মডেল এক দিন আগের জন্য যাচাই করা। সংরক্ষিত বৃষ্টির পূর্বাভাস যোগ করেও দীর্ঘ সময়ের জন্য কাজের দক্ষতা পাওয়া যায়নি, আর নতুন মডেল পরীক্ষার মতো এফএফডব্লিউসির অতীত পূর্বাভাসের আর্কাইভ নেই। বর্ষায় আমরা এফএফডব্লিউসির নিজের স্টেশন-পূর্বাভাস তাদের নামেই দেখাই।" },
  { en: "Knowing which shelter is open", bn: "কোন আশ্রয়কেন্দ্র খোলা আছে তা জানা", d: "We show government shelter records, but they carry no inspection date, many share one map position, and nothing tells us whether a shelter is open, full or reachable today.", db: "আমরা সরকারি আশ্রয়কেন্দ্রের রেকর্ড দেখাই, কিন্তু এতে পরিদর্শনের তারিখ নেই, অনেকগুলোর মানচিত্র-অবস্থান একই, এবং আজ কোনটি খোলা, ভর্তি বা যাওয়ার উপযোগী তা জানা যায় না।" },
  { en: "Official river surveys", bn: "সরকারি নদী-জরিপ", d: "The national river layer comes from OpenStreetMap, simplified to about 100 m. We have no BWDB survey geometry: no channel widths, depths or embankments.", db: "জাতীয় নদী-স্তরটি ওপেনস্ট্রিটম্যাপ থেকে, প্রায় ১০০ মিটারে সরল করা। বাপাউবোর জরিপের জ্যামিতি আমাদের নেই: নদীর প্রস্থ, গভীরতা বা বাঁধের তথ্য নেই।" },
];

type Source = Item & { meta: string; metaBn: string; href: string };
const SOURCED: Source[] = [
  { en: "River water levels", bn: "নদীর পানির উচ্চতা", d: "Official FFWC station readings against FFWC's danger levels, and FFWC's five-day station forecast when it publishes one. Not an output of Rokkha's model.", db: "এফএফডব্লিউসির বিপদসীমার সঙ্গে তাদের স্টেশনের সরকারি মান, আর তারা প্রকাশ করলে পাঁচ দিনের স্টেশন-পূর্বাভাস। এটি রক্ষার মডেলের ফল নয়।", meta: "FFWC / BWDB public tables · about 115 stations nationally · updated by FFWC, checked every 30 minutes, date shown with the data", metaBn: "এফএফডব্লিউসি / বাপাউবোর প্রকাশ্য তালিকা · সারাদেশে প্রায় ১১৫ স্টেশন · এফএফডব্লিউসি হালনাগাদ করে, প্রতি ৩০ মিনিটে দেখা হয়, তথ্যের সঙ্গে তারিখ থাকে", href: "http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php" },
  { en: "Government shelter records", bn: "সরকারি আশ্রয়কেন্দ্রের রেকর্ড", d: "Cyclone shelters, flood shelters and disaster killas as listed by the Department of Disaster Management, with published contacts.", db: "দুর্যোগ ব্যবস্থাপনা অধিদপ্তরের তালিকাভুক্ত ঘূর্ণিঝড় ও বন্যা আশ্রয়কেন্দ্র এবং দুর্যোগ কিল্লা, প্রকাশিত যোগাযোগসহ।", meta: "DDM AWARE · about 1,860 records in 50 districts · checked daily", metaBn: "ডিডিএম অ্যাওয়্যার · ৫০ জেলায় প্রায় ১,৮৬০ রেকর্ড · প্রতিদিন দেখা হয়", href: "https://aware.ddm.gov.bd/service/shelter_info" },
  { en: "National river map", bn: "জাতীয় নদী মানচিত্র", d: "A layer on the flood map with every waterway mapped as a river. Community-mapped and simplified; the detailed Dhaka waterways are unchanged.", db: "বন্যা মানচিত্রের একটি স্তরে নদী হিসেবে চিহ্নিত সব জলপথ। স্বেচ্ছাসেবীদের আঁকা ও সরল করা; ঢাকার বিস্তারিত জলপথ আগের মতোই আছে।", meta: "OpenStreetMap via HOT / HDX, ODbL · 6,762 river lines nationally · snapshot 2 Dec 2026", metaBn: "ওপেনস্ট্রিটম্যাপ (HOT / HDX), ODbL · সারাদেশে ৬,৭৬২ নদী-রেখা · ২ ডিসেম্বর ২০২৬-এর কপি", href: "https://data.humdata.org/dataset/hotosm_bgd_waterways" },
  { en: "AI summaries of help requests", bn: "সাহায্য-অনুরোধের এআই সারাংশ", d: "A short restatement of what the sender wrote, for moderators and rescue teams, labelled as AI-written beside the original. Phone numbers are removed before the text is sent. It never ranks, assigns or rejects a request, and it can miss details.", db: "প্রেরক যা লিখেছেন তার সংক্ষিপ্ত রূপ, মডারেটর ও উদ্ধারকারী দলের জন্য, মূল লেখার পাশে এআই-লেখা হিসেবে চিহ্নিত। পাঠানোর আগে ফোন নম্বর সরানো হয়। এটি কখনো অনুরোধের ক্রম দেয় না, দল নিয়োগ করে না বা প্রত্যাখ্যান করে না, এবং তথ্য বাদ পড়তে পারে।", meta: "Language model via Groq · runs only where the server has a Groq key", metaBn: "Groq-এর মাধ্যমে ভাষা-মডেল · সার্ভারে Groq কী থাকলেই চলে", href: "" },
];


export function AboutPage({ lang, onAction }: { lang: Language; onAction: (a: NavAction) => void }) {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);
  const wrap = "mx-auto max-w-[1120px] px-4 md:px-6";
  return (
    <div className="pb-12">
      <section className={`${wrap} pb-8 pt-8 md:pb-12 md:pt-12`}>
        <h1 className="max-w-3xl text-[32px] font-extrabold leading-[1.1] tracking-tight text-rk-forest md:text-[44px]">
          {tr("Flood information for Bangladesh, and a way to ask for help", "বাংলাদেশের বন্যা-তথ্য, আর সাহায্য চাওয়ার একটি উপায়")}
        </h1>
        <p className="mt-4 max-w-2xl text-[17px] leading-relaxed text-rk-ink">
          {tr("Floods reach many communities before clear information does, especially in rural and flood-prone areas. Rokkha brings rain forecasts, river estimates and satellite observations together, says plainly what each one is, and gives people a way to ask for help.",
              "অনেক সম্প্রদায়ের কাছে স্পষ্ট তথ্য পৌঁছানোর আগেই বন্যা পৌঁছে যায়, বিশেষ করে গ্রাম ও বন্যাপ্রবণ এলাকায়। রক্ষা বৃষ্টির পূর্বাভাস, নদীর অনুমান ও স্যাটেলাইট পর্যবেক্ষণ এক জায়গায় আনে, প্রতিটি কী তা সোজা ভাষায় বলে, এবং সাহায্য চাওয়ার একটি উপায় দেয়।")}
        </p>
      </section>

      <section className={`${wrap} pb-10 md:pb-14`}>
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <h2 className="text-[22px] font-extrabold text-rk-forest md:text-[26px]">{tr("Who it is for", "কাদের জন্য")}</h2>
            <ul className="mt-4 space-y-3 text-[15px] leading-relaxed text-rk-ink">
              <li><b>{tr("Anyone in Bangladesh.", "বাংলাদেশের যে কেউ।")}</b> {tr("Check your district, read the warnings and ask for help. No account is needed.", "আপনার জেলা দেখুন, সতর্কবার্তা পড়ুন ও সাহায্য চান। অ্যাকাউন্ট লাগে না।")}</li>
              <li><b>{tr("Rescue teams and moderators.", "উদ্ধারকারী দল ও মডারেটর।")}</b> {tr("Sign in to see requests, assign teams and follow missions.", "সাইন ইন করে অনুরোধ দেখুন, দল নিয়োগ করুন ও অভিযান অনুসরণ করুন।")}</li>
              <li><b>{tr("Analysts and technical reviewers.", "বিশ্লেষক ও কারিগরি পর্যালোচক।")}</b> {tr("Rain, river and satellite data come with their source and update time, and the AI page shows how the model was tested.", "বৃষ্টি, নদী ও স্যাটেলাইট তথ্য উৎস ও হালনাগাদের সময়সহ থাকে, আর এআই পাতায় দেখা যায় মডেল কীভাবে যাচাই হয়েছে।")}</li>
            </ul>
          </div>
          <div>
            <h2 className="text-[22px] font-extrabold text-rk-forest md:text-[26px]">{tr("How asking for help works", "সাহায্য চাওয়া যেভাবে কাজ করে")}</h2>
            <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed text-rk-ink marker:font-bold marker:text-rk-brand">
              <li>{tr("Share your location, or choose your district and describe the place.", "আপনার অবস্থান দিন, অথবা জেলা বেছে জায়গার বর্ণনা লিখুন।")}</li>
              <li>{tr("Answer up to five quick questions: Yes, No or Not sure. You can skip any of them.", "পাঁচটি পর্যন্ত দ্রুত প্রশ্নের উত্তর দিন: হ্যাঁ, না বা নিশ্চিত নই। যেকোনোটি বাদ দিতে পারেন।")}</li>
              <li>{tr("The request is saved on your phone first, so a dropped connection does not lose it, then sent. You get a reference number.", "অনুরোধটি আগে আপনার ফোনে সংরক্ষিত হয়, তাই সংযোগ কেটে গেলেও হারায় না; তারপর পাঠানো হয়। আপনি একটি রেফারেন্স নম্বর পান।")}</li>
              <li>{tr("A moderator reads your own answers and can assign a rescue team. Rokkha cannot promise that a team will arrive.", "একজন মডারেটর আপনার নিজের উত্তর পড়েন এবং উদ্ধারকারী দল নিয়োগ দিতে পারেন। দল পৌঁছাবে, এমন প্রতিশ্রুতি রক্ষা দিতে পারে না।")}</li>
            </ol>
            <p className="mt-3 text-[14px] font-semibold text-rk-forest">{tr("If life is in danger, call 999 first.", "প্রাণের ঝুঁকি থাকলে আগে ৯৯৯-এ ফোন করুন।")}</p>
          </div>
        </div>
      </section>

      <section className="border-y border-rk-line bg-rk-surface">
        <div className={`${wrap} py-10 md:py-14`}>
          <h2 className="text-[24px] font-extrabold text-rk-forest md:text-[30px]">{tr("What Rokkha does", "রক্ষা কী করে")}</h2>
          <ul className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
            {BUILT.map((b) => (
              <li key={b.en} className="border-l-4 border-rk-brand/70 pl-4">
                <h3 className="text-[17px] font-extrabold text-rk-forest">{tr(b.en, b.bn)}</h3>
                <p className="mt-1 text-[14.5px] leading-relaxed text-rk-ink">{tr(b.d, b.db)}</p>
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <BigAction tone="quiet" onClick={() => onAction({ kind: "view", view: "intelligence" })}>{tr("How the AI performs", "এআই কেমন কাজ করে")} <ArrowRight className="h-4 w-4" aria-hidden="true" /></BigAction>
            <BigAction tone="quiet" onClick={() => onAction({ kind: "view", view: "hydro" })}>{tr("The data behind it", "পেছনের তথ্য")} <ArrowRight className="h-4 w-4" aria-hidden="true" /></BigAction>
          </div>
        </div>
      </section>

      <section className={`${wrap} pt-10 md:pt-14`} data-testid="about-sourced">
        <h2 className="text-[24px] font-extrabold text-rk-forest md:text-[30px]">{tr("Added from official and open sources", "সরকারি ও উন্মুক্ত উৎস থেকে যুক্ত")}</h2>
        <ul className="mt-6 divide-y divide-rk-line rounded-2xl border border-rk-line bg-rk-surface">
          {SOURCED.map((b) => (
            <li key={b.en} className="grid gap-1 px-5 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] md:gap-8">
              <h3 className="text-[15.5px] font-extrabold text-rk-forest">{tr(b.en, b.bn)}</h3>
              <div>
                <p className="text-[14.5px] text-rk-ink">{tr(b.d, b.db)}</p>
                <p className="mt-1 text-[12.5px] text-rk-muted">{tr(b.meta, b.metaBn)}{b.href && <> · <a href={b.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-rk-brand-strong underline underline-offset-4">{tr("Source", "উৎস")}</a></>}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${wrap} py-10 md:py-14`}>
        <h2 className="text-[24px] font-extrabold text-rk-forest md:text-[30px]">{tr("What Rokkha cannot do yet", "রক্ষা যা এখনও পারে না")}</h2>
        <p className="mt-2 max-w-2xl text-rk-ink">{tr("A screen should never suggest more than we have, so these are stated plainly.", "পর্দা যেন আমাদের সামর্থ্যের চেয়ে বেশি কিছু না বোঝায়, তাই এগুলো সোজাসুজি বলা হলো।")}</p>
        <ul className="mt-6 divide-y divide-rk-line rounded-2xl border border-rk-line bg-rk-surface">
          {NOT_YET.map((b) => (
            <li key={b.en} className="grid gap-1 px-5 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] md:gap-8">
              <h3 className="text-[15.5px] font-extrabold text-rk-forest">{tr(b.en, b.bn)}</h3>
              <p className="text-[14.5px] text-rk-ink">{tr(b.d, b.db)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-6 max-w-2xl text-[14px] text-rk-muted">{tr("Rokkha is not a government service and has no official partnerships. Its warnings are model estimates, not official warnings, and it does not replace emergency services. In danger call 999.", "রক্ষা সরকারি সেবা নয় এবং কোনো সরকারি অংশীদারিত্ব নেই। এর সতর্কবার্তা মডেলের অনুমান, সরকারি সতর্কতা নয়, এবং এটি জরুরি সেবার বিকল্প নয়। বিপদে ৯৯৯-এ ফোন করুন।")}</p>
      </section>
    </div>
  );
}
