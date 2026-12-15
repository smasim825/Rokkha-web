// Plain-language wording of facts the page already holds, written by Groq on the server.
// The key never reaches the browser. Any failure returns null and the page keeps its own answer.
import { API_BASE } from "@/services/common/client";

export async function explainFacts(question: string, facts: string[], bn: boolean): Promise<string | null> {
  const clean = facts.map((f) => f.trim().slice(0, 500)).filter(Boolean).slice(0, 6);
  if (!clean.length) return null;
  try {
    const res = await fetch(`${API_BASE}/assistant/explain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: question.slice(0, 300), facts: clean, lang: bn ? "bn" : "en" }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { source?: string; text?: string | null };
    return data.source === "ai" && data.text ? data.text : null;
  } catch {
    return null;
  }
}

// ── The coordinator's conversational assistant (POST /assistant/ask) ─────────────────────────────────────────
// The SERVER collects the facts (the shared picture and the flood estimates, without names or phone numbers) and
// calls Groq; the browser sends only the question. Advisory: nothing it says changes a request, team or mission.
import { call } from "@/services/auth";

export type AskReason = "ok" | "not_configured" | "timeout" | "unavailable" | "rejected" | "rate_limited" | "forbidden" | "network";
export interface AskSection { kind: string; label: string; as_of: string }
export interface AskResult { source: "ai" | "unavailable"; text: string | null; reason: AskReason; generated_at: string | null; sections: AskSection[] }

export async function askAssistant(question: string, bn: boolean): Promise<AskResult> {
  try {
    const data = await call<AskResult>("/assistant/ask", { method: "POST", body: JSON.stringify({ question: question.trim().slice(0, 300), lang: bn ? "bn" : "en" }), signal: AbortSignal.timeout(25000) });
    return { source: data.source, text: data.text ?? null, reason: data.reason ?? "ok", generated_at: data.generated_at ?? null, sections: data.sections ?? [] };
  } catch (error) {
    const status = (error as { status?: number }).status;
    return { source: "unavailable", text: null, reason: status === 401 || status === 403 ? "forbidden" : "network", generated_at: null, sections: [] };
  }
}
