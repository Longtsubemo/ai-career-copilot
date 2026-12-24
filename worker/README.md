# AI Career Copilot: public demo on Cloudflare Workers

A small, public version of the Copilot that runs on Cloudflare's free plan. A visitor picks a real job
posting, pastes a resume (or uses a sample), and three of the app's agents run with their original,
versioned prompts:

1. **Job analysis** (`job-analysis-v3`): computed once per posting and cached in D1.
2. **Matching** (`job-matching-v7`): scores the resume against the analysis.
3. **Cover letter** (`cover-letter-v2`): drafted only from the resume, the analysis and the match.

Results stream back as NDJSON, so the page shows each step as it finishes.

| Full app (`../backend`) | Demo (`src/`) |
|---|---|
| `agents/*/prompt.py` | `prompts.ts`, word-for-word ports with the same prompt versions |
| `agents/*/contract.py` (Pydantic) | `contracts.ts` (zod). Gemini output is validated and rejected, never clamped |
| `clients/gemini.py` | `gemini.ts`, the REST API with `responseJsonSchema` |
| Discovery agent (search + Firecrawl) | `jobs.ts`, public Greenhouse and Lever board APIs, refreshed by cron |
| PostgreSQL, agent runtime, resume versions | Not included. Nothing about the visitor is stored |

## Limits that protect the Gemini quota

- **Turnstile** on every run (the token is verified server-side and is single-use).
- **5 runs per IP per day and 150 runs per day overall**, counted in KV (`RUNS_PER_IP_PER_DAY`, `RUNS_PER_DAY`).
- Resume text between 200 and 20,000 characters.
- A run costs 2 Gemini calls, or 3 the first time a job is used.

## Job postings

A cron trigger every 15 minutes refreshes one board: one never fetched yet, otherwise the stalest. It
takes 6 relevant postings from 9 boards (5 on Greenhouse, 4 on Lever), about 54 jobs in all. Each run
makes at most 7 outbound requests. Ashby is left out because its board API returns multi-MB responses
with no limit option. The boards are listed in `src/jobs.ts`.

## Run locally (no Gemini key needed)

```bash
npm install
cp .dev.vars.example .dev.vars          # Turnstile test keys + fake Gemini
npm run db:migrate:local
npm run fake-gemini                     # terminal 1: canned, schema-valid answers on :8791
npm run dev                             # terminal 2: http://localhost:8790
curl "localhost:8790/__scheduled?cron=*/15+*+*+*+*"    # run 9 times to fill all boards
npm test
```

To use real Gemini locally, put your key in `.dev.vars` and delete the `GEMINI_API_BASE` line.

## Deploy

```bash
npx wrangler d1 create copilot                 # put the id into wrangler.jsonc
npx wrangler kv namespace create LIMITS        # put the id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY   # from a Turnstile widget for your workers.dev hostname
# set TURNSTILE_SITE_KEY in wrangler.jsonc to that widget's site key
npm run deploy
```

Jobs fill in during the first ~2 hours as the cron rotates through the boards.
`GEMINI_MODEL` in `wrangler.jsonc` is a fallback list. Gemini often answers 503 ("high demand") for
one model while others are fine, so each call retries once and then moves to the next model. The order
comes from a side-by-side run of all three steps: `gemini-3.5-flash-lite` was fastest (about 17 s for a
whole run) with grounded output, `gemini-3.1-flash-lite` was slower and less tidy, and
`gemini-3.8-flash` (the backend's default) is good but slow.
