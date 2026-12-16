import { API_BASE, timedFetch } from "./common/client";

type Quality = { floods_caught: number; floods_missed: number; false_alarms: number; precision: number; recall: number; f1: number };
type Period = { watch: Quality; alert: Quality };

export interface ModelReview {
  model_version: string;
  /** False when the saved review was run against a different model file than the one now serving. */
  applies_to_current_model: boolean;
  validated_months: number[];
  today: string;
  today_in_validated_season: boolean;
  reproduction: { headline_numbers_reproduced: boolean; training_table_matches: boolean };
  threshold_audit: { watch_rule: string; watch_threshold: number; alert_threshold: number; validation_2022: Period; test_2023_2024: Period; check_2025: Period };
  edge_over_persistence: Record<"test_2023_2024" | "check_2025", { mean_difference: number; ci95: [number, number]; share_of_resamples_model_ahead: number }>;
  month_sensitivity: { real_months_mean_probability: number; if_month_were: Record<string, { mean_probability: number; change_vs_real_month: number; days_flagged_at_watch: number }> };
  candidates: { name: string; validation_pr_auc: number | null; test_pr_auc: number | null; check_2025_pr_auc: number | null; note?: string }[];
  /** The model's river inputs: how credible the district-to-river links are, and what hiding doubtful ones does (never promoted). */
  river_inputs?: {
    link_classes: Record<"verified_local" | "verified_catchment" | "nearby_unverified" | "not_local" | "unavailable", number> | null;
    applies_to_current_model: boolean;
    candidates: { name: string; validation_pr_auc: number | null; test_pr_auc: number | null; check_2025_pr_auc: number | null }[];
    decision: string;
  } | null;
  /** Why floods are missed at the Get ready line: counts by cause, and what other lines would trade. */
  missed_floods?: {
    applies_to_current_model: boolean;
    caveat: string;
    periods: {
      label: string;
      rows: number;
      floods: number;
      at_watch: { floods_caught: number; floods_missed: number; recall: number; false_alarms: number; precision: number | null };
      missed: { count: number; primary_cause_group: Partial<Record<"data_quality" | "alert_policy" | "model_limit" | "feature_limit", number>>; primary_cause_detail: Record<string, number> };
      threshold_counterfactual: Record<string, { floods_caught: number; recall: number | null; false_alarms: number; is_production_watch: boolean }>;
      baselines: Record<string, { floods_caught: number; false_alarms: number }>;
    }[];
  } | null;
  /** Milestone 03: an isolated candidate without satellite persistence. Experimental: never used for forecasts or alerts. */
  experimental_candidate?: ExperimentalCandidate | null;
  /** Milestone 04: how far ahead the satellite-observable flood label can be forecast. Research only. */
  lead_time_research?: LeadTimeResearch | null;
  forecast_rain_research?: ForecastRainResearch | null;
  protocol: string;
  decision: string;
}

export type ExpModelKey = "A production (delivered)" | "B candidate (no satellite persistence)" | "C rain-only" | "D persistence" | "E climatology";
export type ExpPeriodKey = "validation_2022" | "test_2023_2024" | "check_2025";
export interface ExpSubset { floods?: number; caught?: number; recall: number | null; median_probability?: number | null; rows?: number; flagged?: number; false_alarm_rate?: number | null }
export interface ExpModelResult {
  pr_auc: number | null; roc_auc: number | null; brier: number | null; watch_cutoff: number;
  at_watch: { floods_caught: number; floods_missed: number; false_alarms: number; precision: number | null; recall: number | null; f1: number | null; false_alarm_rate: number | null };
  pr_auc_district_bootstrap_vs_A: { mean: number; ci95: [number, number]; share_b_ahead: number } | null;
  subsets: Record<"clear_flood" | "borderline_flood" | "onset_flood" | "continuing_flood" | "first_seen_flood" | "near_miss_non_flood", ExpSubset>;
  pr_curve?: { recall: number; precision: number }[];
  ece_10_bins?: number;
  by_division?: Record<string, { floods: number; pr_auc: number | null; recall: number | null }>;
}
export interface ExperimentalCandidate {
  status: "experimental";
  applies_to_current_model: boolean;
  production_model_sha256: string;
  protocol_sha256: string;
  candidate: { model_file: string; sha256: string; features: string[]; settings: Record<string, number>; rounds: number; option: string };
  removed_features: string[];
  feature_families_gain_share: Record<string, number>;
  eligible_rows: Record<ExpPeriodKey, number>;
  periods: Record<ExpPeriodKey, { rows: number; floods: number; subset_sizes: Record<string, number>; models: Record<ExpModelKey, ExpModelResult> }>;
  calibration: { cv_brier_2022: Record<"raw" | "isotonic" | "platt", number> } & Record<string, unknown>;
  leave_one_division_out: { evaluated_on_2022_criterion: Record<string, Record<string, number | string | null>>; evaluated_on_2023_2024_reported_only: Record<string, Record<string, number | string | null>> };
  seeds: Record<string, Record<ExpPeriodKey, [number, number]>>;
  criteria: Record<"1_skill" | "2_probability_quality" | "3_operating_cost" | "4_spatial", { pass: boolean } & Record<string, unknown>>;
  qualifies: boolean;
  onset_complement: { onset_floods_2022: number; recall_A: number; recall_B: number; holds: boolean };
  missed_flood_overlap: Record<string, { all_floods: { both: number; A_only: number; B_only: number; neither: number } }>;
  selection: { chosen_feature_set: string; chosen_option: string };
  tier2: { available: boolean };
  decision: string;
  /** Post-hoc, not a promotion criterion: the candidate held to production's 2022 false-alarm rate. */
  matched_false_alarm_check?: {
    status: string;
    rule: string;
    production_false_alarm_rate_2022: number;
    periods: Record<ExpPeriodKey, { floods: number; onset_floods: number; non_flood_rows: number; rules: Record<string, ExpMatchedRule> }>;
  } | null;
}
export type LeadModelKey = "L candidate" | "A production reused" | "D persistence" | "E climatology" | "A0 same-day reference (not a forecast)";
export interface LeadModelResult { pr_auc: number | null; brier: number | null; caught: number; false_alarms: number; new_since_issue_caught: number }
export interface LeadTimeResearch {
  status: "experimental";
  applies_to_current_model: boolean;
  production_model_sha256: string;
  protocol_sha256: string;
  candidate: { lead_days: number; sha256: string; features: string[] };
  primary_lead_days: number;
  eligible_rows: Record<ExpPeriodKey, number>;
  leads: Record<string, {
    periods: Record<ExpPeriodKey, { floods: number; new_since_issue: number; visible_at_issue: number; models: Record<LeadModelKey, LeadModelResult> }>;
    best_baseline_2022: string;
    matched_false_alarm_rate_2022: number;
    criteria: Record<"1_skill" | "2_probability_quality" | "3_operating_cost" | "4_spatial", boolean>;
    meets_all_criteria: boolean;
    skill_ci95_2022: [number, number];
  }>;
  qualifies: boolean;
  decision: string;
}
export type ForecastModelKey = "L" | "A" | "D" | "B0" | "B1" | "C_fc" | "ceiling_not_a_forecast";
export interface ForecastModelResult { pr_auc: number | null; brier: number | null; ece: number; caught: number; missed: number; false_alarms: number; new_since_issue_caught: number }
export interface ForecastTestSide {
  rows: number; floods: number; new_since_issue: number;
  models: Record<ForecastModelKey, ForecastModelResult>;
  skill_gain_ci95: [number, number];
  recall_gain_ci95: [number, number];
}
export interface ForecastRainResearch {
  status: "research";
  classification: string;
  applies_to_current_model: boolean;
  production_model_sha256: string;
  protocol_sha256: string;
  archive: { model: string; forecast_values_loaded: number; offsets_days: number[]; initialisation_time_available: boolean; operational_backtest_possible: boolean };
  forecast_quality: Record<string, { correlation: number; mean_absolute_error_mm: number; bias_mm: number }>;
  primary_lead_days: number;
  lead_7: string;
  leads: Record<string, {
    coverage: Record<string, { eligible_rows: number; with_forecast_features: number; share: number }>;
    evidence: Record<string, { floods: number; new_since_issue: number }>;
    test_2025: ForecastTestSide;
    test_2024: ForecastTestSide;
  }>;
  criteria: Record<"1_skill" | "2_probability_quality" | "3_operating_cost" | "4_replication", boolean>;
  outcome: "A" | "B" | "C" | "D";
  decision: string;
  limitations: string[];
}
export interface ExpCount { floods: number; caught: number; recall: number | null }
export interface ExpMatchedRule { all_floods: ExpCount; onset_floods: ExpCount; continuing_floods: ExpCount; false_alarms: number; false_alarm_rate: number }

/** The second-look evaluation of the live model. null when the server is older than this endpoint or has no review. */
export async function getModelReview(): Promise<ModelReview | null> {
  try {
    const res = await timedFetch(`${API_BASE}/predictions/model/review`);
    return res.ok ? ((await res.json()) as ModelReview) : null;
  } catch {
    return null;
  }
}
