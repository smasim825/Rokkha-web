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
