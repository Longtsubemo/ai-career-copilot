import { z } from "zod";
import { breakLetter, CoverLetter, JobAnalysis, MatchResult } from "./contracts";
import { GeminiError, generateStructured, type GeminiConfig } from "./gemini";
import { BOARDS, refreshBoard } from "./jobs";
import {
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_SYSTEM,
  COVER_LETTER_SYSTEM,
  MATCHING_SYSTEM,
  buildAnalysisPrompt,
  buildCoverLetterPrompt,
  buildMatchingPrompt,
  type JobEvidence,
} from "./prompts";

interface Env {
  DB: D1Database;
  LIMITS: KVNamespace;
  ASSETS: Fetcher;
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;
  GEMINI_API_BASE: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  RUNS_PER_IP_PER_DAY: string;
  RUNS_PER_DAY: string;
}

const RunRequest = z.strictObject({
  job_id: z.string().min(1).max(200),
  name: z.string().trim().max(100).default(""),
  resume: z.string().trim().min(200, "Paste at least a few lines of resume text").max(20_000),
  turnstile_token: z.string().min(1).max(4096),
});

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (message: string, status: number) => json({ error: message }, status);

async function verifyTurnstile(env: Env, token: string, ip: string | null): Promise<boolean> {
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const outcome = (await res.json()) as { success?: boolean };
  return outcome.success === true;
}

// Counts one run against the per-IP and global daily budgets. Returns an error message when over.
// shortcut: KV is eventually consistent, so a burst from many edge locations can slightly exceed
// the caps; move the counters to a Durable Object if exact limits ever matter.
async function takeBudget(env: Env, ip: string): Promise<string | null> {
  const day = new Date().toISOString().slice(0, 10);
  const ipKey = `ip:${day}:${ip}`;
  const globalKey = `all:${day}`;
  const [ipCount, globalCount] = await Promise.all([env.LIMITS.get(ipKey), env.LIMITS.get(globalKey)]);
  if (Number(ipCount ?? 0) >= Number(env.RUNS_PER_IP_PER_DAY)) return "You've used today's demo runs. Come back tomorrow.";
  if (Number(globalCount ?? 0) >= Number(env.RUNS_PER_DAY)) return "The demo has hit its daily AI budget. Come back tomorrow.";
  const ttl = { expirationTtl: 2 * 86_400 };
  await Promise.all([
    env.LIMITS.put(ipKey, String(Number(ipCount ?? 0) + 1), ttl),
    env.LIMITS.put(globalKey, String(Number(globalCount ?? 0) + 1), ttl),
  ]);
  return null;
}

type JobRow = JobEvidence & { id: string; url: string; analysis: string | null; analysis_prompt_version: string | null };

/** The job analysis is shared by every visitor, so compute it once per posting and cache it. */
async function analysisFor(env: Env, gemini: GeminiConfig, job: JobRow): Promise<JobAnalysis> {
  if (job.analysis && job.analysis_prompt_version === ANALYSIS_PROMPT_VERSION) return JSON.parse(job.analysis);
  const analysis = await generateStructured(gemini, JobAnalysis, ANALYSIS_SYSTEM, buildAnalysisPrompt(job));
  await env.DB.prepare("UPDATE jobs SET analysis = ?, analysis_prompt_version = ? WHERE id = ?")
    .bind(JSON.stringify(analysis), ANALYSIS_PROMPT_VERSION, job.id)
    .run();
  return analysis;
}

/** Streams NDJSON: analysis, then match, then cover letter, so the page can show each as it lands. */
async function run(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let input: z.infer<typeof RunRequest>;
  try {
    const parsed = RunRequest.safeParse(await request.json());
    if (!parsed.success) return fail(parsed.error.issues[0].message, 422);
    input = parsed.data;
  } catch {
    return fail("Body must be valid JSON", 422);
  }
  const ip = request.headers.get("cf-connecting-ip");
  if (!(await verifyTurnstile(env, input.turnstile_token, ip))) return fail("The bot check failed. Reload the page and try again.", 403);

  const job = await env.DB.prepare("SELECT id, title, company, location, url, description, analysis, analysis_prompt_version FROM jobs WHERE id = ?")
    .bind(input.job_id)
    .first<JobRow>();
  if (!job) return fail("That job is no longer listed. Pick another one.", 404);

  const overBudget = await takeBudget(env, ip ?? "unknown");
  if (overBudget) return fail(overBudget, 429);

  const gemini: GeminiConfig = { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, apiBase: env.GEMINI_API_BASE };
  const name = input.name || "The candidate";
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const send = (event: object) => writer.write(new TextEncoder().encode(JSON.stringify(event) + "\n"));

  ctx.waitUntil(
    (async () => {
      try {
        const analysis = await analysisFor(env, gemini, job);
        await send({ type: "analysis", analysis });
        const match = await generateStructured(gemini, MatchResult, MATCHING_SYSTEM, buildMatchingPrompt(job, analysis, name, input.resume));
        await send({ type: "match", match });
        const letter = await generateStructured(
          gemini,
          CoverLetter,
          COVER_LETTER_SYSTEM,
          buildCoverLetterPrompt(job, analysis, name, input.resume, match),
        );
        await send({ type: "cover_letter", cover_letter: { ...letter, content: breakLetter(letter.content) } });
      } catch (err) {
        if (!(err instanceof GeminiError)) console.error(err);
        await send({ type: "error", message: err instanceof GeminiError ? err.message : "Something went wrong." });
      } finally {
        await writer.close();
      }
    })(),
  );
  return new Response(readable, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/api/config" && request.method === "GET") {
        return json({ turnstile_site_key: env.TURNSTILE_SITE_KEY, runs_per_ip_per_day: Number(env.RUNS_PER_IP_PER_DAY) });
      }
      if (pathname === "/api/jobs" && request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT id, company, title, location, url, fetched_at FROM jobs ORDER BY company, title").all();
        return json({ jobs: results });
      }
      if (pathname === "/api/run" && request.method === "POST") return await run(request, env, ctx);
      return fail("Not found", 404);
    } catch (err) {
      console.error(err);
      return fail("Something went wrong.", 500);
    }
  },

  // Every 15 minutes, refresh one board: one never fetched yet, otherwise the stalest.
  // All 9 boards fill within ~2 hours of the first deploy, then each refreshes about 10 times a day.
  async scheduled(_controller, env): Promise<void> {
    const { results } = await env.DB.prepare("SELECT board, max(fetched_at) AS last FROM jobs GROUP BY board").all<{ board: string; last: string }>();
    const last = new Map(results.map((r) => [r.board, r.last]));
    const board = [...BOARDS].sort((a, b) => (last.get(a) ?? "").localeCompare(last.get(b) ?? ""))[0];
    const count = await refreshBoard(env.DB, board);
    console.log(`refreshed ${board}: ${count} postings`);
  },
} satisfies ExportedHandler<Env>;
