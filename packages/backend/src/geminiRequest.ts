/**
 * One place every Gemini vision/text call goes through (2026-10-06), so a day's scanning isn't
 * capped by a single model's free allowance.
 *
 * Free-tier quotas are counted per MODEL (a 429 names the model it hit - "limit: 500, model:
 * gemini-3.5-flash-lite"), so when one model is out of requests the call moves on to the next
 * one in the chain. Chosen from a live comparison on the user's own case photos the same day:
 *   1. gemini-flash-lite-latest (currently gemini-3.5-flash-lite) - the original model, ~500/day;
 *      38/40 on the four-way rotation check in the agent's run.
 *   2. gemini-3.1-flash-lite  - its own ~500/day; 9/9 on rotation + crop box together.
 *   3. gemma-4-26b-a4b-it     - its own allowance (Gemma's free limits aren't published); 9/9 and
 *                               8/9 on rotation, but its crop boxes were often off (4/9), so last.
 * The bigger Flash models only give ~20 free requests a day, and gemma-4-31b took ~45s per call,
 * so neither is in the chain. Override with GEMINI_MODELS (comma-separated) if needed.
 *
 * A model that answers 429 (quota), 404 (retired) or 5xx (overloaded) is skipped for a while -
 * for a 429, as long as Google's own retryDelay says (a used-up daily quota says ~hours, a
 * per-minute one seconds), 20s for a 5xx, otherwise a minute - and the next model is tried
 * straight away.
 * Never throws: null when every model failed, which callers treat as "no answer".
 */

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODELS = ["gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemma-4-26b-a4b-it"];

const skipUntil = new Map<string, number>();

// At most one request per model every 5s (~12 a minute) - the free tier allows about 15 a minute
// per model, and one cover photo alone makes several calls back to back, so a burst of scans
// used to run straight into per-minute 429s (2026-10-09 rate-limit report). Per process; the
// resolver itself only ever runs one batch at a time (background_job_runs, 0055).
const MIN_GAP_MS = 5_000;
const lastCallAt = new Map<string, number>();

async function paceModel(model: string): Promise<void> {
  const wait = (lastCallAt.get(model) ?? 0) + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastCallAt.set(model, Date.now());
}

/**
 * When every model in the chain is currently skipped (out of quota, retired or down), the time
 * the first one comes back; otherwise null. scanResolver.ts uses this to leave a cover-photo scan
 * pending until then, rather than resolving it with no cover read at all.
 */
export function geminiUnavailableUntil(): number | null {
  if (!process.env.GEMINI_API_KEY) return null;
  const now = Date.now();
  const until = modelChain().map((m) => skipUntil.get(m) ?? 0);
  return until.every((t) => t > now) ? Math.min(...until) : null;
}

function modelChain(): string[] {
  const fromEnv = process.env.GEMINI_MODELS?.split(",").map((m) => m.trim()).filter(Boolean);
  return fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_MODELS;
}

/** Google's 429 body carries `"retryDelay": "81548s"`; clamped to 1 minute - 24 hours. */
function retryDelayMs(body: string): number {
  const seconds = Number(body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)?.[1]);
  return Math.min(24 * 3600_000, Math.max(60_000, Number.isFinite(seconds) ? seconds * 1000 : 60_000));
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
}

/**
 * Sends `parts` with `generationConfig` (responseSchema etc.) and returns the model's JSON text,
 * or null. Gemma can wrap its JSON in prose or a code fence, so only the outermost {...} is kept.
 */
export async function generateGeminiJson(parts: unknown[], generationConfig: Record<string, unknown>): Promise<string | null> {
  return (await generateGeminiJsonWithModel(parts, generationConfig))?.text ?? null;
}

export interface GeminiRequestOptions {
  /**
   * The models whose answer this caller actually needs (the crop box trusts only the Gemini
   * models, not Gemma). When every one of them is only briefly unavailable - a per-minute limit
   * or a blip, back within `maxWaitMs` - wait for the first to come back instead of falling
   * straight through to a model the caller can't use. Added 2026-12-02: one cover in a 20-disc
   * batch was stored uncropped because both Gemini models were skipped for a moment and Gemma
   * answered instead; the same photo cropped correctly on every retry.
   */
  preferModel?: (model: string) => boolean;
  maxWaitMs?: number;
}

type ChainResult = { answer: { text: string; model: string } | null; done: boolean };

/** generateGeminiJson, plus which model in the chain answered - for callers that trust some
 * answers only from the stronger models (Gemma's crop boxes were 4/9 in testing, 2026-10-06). */
export async function generateGeminiJsonWithModel(
  parts: unknown[],
  generationConfig: Record<string, unknown>,
  options: GeminiRequestOptions = {}
): Promise<{ text: string; model: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const body = JSON.stringify({ contents: [{ parts }], generationConfig });
  const chain = modelChain();
  const { preferModel, maxWaitMs = 0 } = options;
  if (!preferModel) return (await tryModels(chain, body, apiKey)).answer;

  const preferred = chain.filter(preferModel);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await tryModels(preferred, body, apiKey);
    if (result.done) return result.answer;
    const wait = Math.min(...preferred.map((m) => skipUntil.get(m) ?? 0)) - Date.now();
    if (attempt > 0 || wait <= 0 || wait > maxWaitMs) break;
    console.warn(`[gemini] Waiting ${Math.ceil(wait / 1000)}s for ${preferred.join(" / ")} rather than falling back.`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return (await tryModels(chain.filter((m) => !preferred.includes(m)), body, apiKey)).answer;
}

/** Tries each model in turn. `done` is true once a model answered (even with unusable text);
 * false when every model was skipped, refused or unreachable. */
async function tryModels(models: string[], body: string, apiKey: string): Promise<ChainResult> {
  for (const model of models) {
    if ((skipUntil.get(model) ?? 0) > Date.now()) continue;
    await paceModel(model);
    try {
      // Key in Google's x-goog-api-key header, not the `?key=` query string (2026-10-07), so it
      // can't turn up in a logged or error-reported URL.
      const res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body,
      });
      if (res.status === 429 || res.status === 404 || res.status >= 500) {
        // A 5xx ("model overloaded") is a moment's busyness, not a used-up allowance: benched for
        // 20s, not a minute (2026-12-08). In a 21-disc batch that hit 503s on and off throughout,
        // every 503 held all three models for a full minute, and each cover crop waited ~55s.
        const skipMs = res.status === 429 ? retryDelayMs(await res.text()) : res.status >= 500 ? 20_000 : 60_000;
        skipUntil.set(model, Date.now() + skipMs);
        // Logged since 2026-12-02 - these skips used to be silent, so a missed crop couldn't be
        // traced back to the refusal that caused it.
        console.warn(`[gemini] ${model} answered ${res.status}; skipping it for ${Math.round(skipMs / 1000)}s.`);
        continue;
      }
      // Anything else (e.g. a 400 for an option one model lacks) - try the next model.
      if (!res.ok) continue;
      const data = (await res.json()) as GeminiResponse;
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("");
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      return { answer: start >= 0 && end > start ? { text: text.slice(start, end + 1), model } : null, done: true };
    } catch (err) {
      console.warn(`[gemini] ${model} request failed: ${(err as Error).message}`);
      continue;
    }
  }
  return { answer: null, done: false };
}
