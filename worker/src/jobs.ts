// Pulls real postings from public ATS job-board APIs (no keys needed).
// The cron refreshes one board per run, so each run stays far below the free plan's
// 50-subrequest and 10 ms CPU limits. Ashby is left out: its board API has no limit
// parameter and returns multi-MB responses.
export const BOARDS = [
  "greenhouse:cloudflare",
  "greenhouse:stripe",
  "greenhouse:figma",
  "greenhouse:discord",
  "greenhouse:duolingo",
  "lever:palantir",
  "lever:matchgroup",
  "lever:outreach",
  "lever:zoox",
] as const;

const PER_BOARD = 6;
// Lever returns no company name, only the board slug.
const LEVER_NAMES: Record<string, string> = { palantir: "Palantir", matchgroup: "Match Group", outreach: "Outreach", zoox: "Zoox" };
const MAX_DESCRIPTION = 12_000;
// Prefer roles where a resume match is meaningful for a software portfolio; fall back to anything.
const RELEVANT = /engineer|developer|software|data|machine learning|\bml\b|product manager|designer|security|infrastructure/i;

export interface Posting {
  id: string;
  board: string;
  company: string;
  title: string;
  location: string | null;
  url: string;
  description: string;
}

/** HTML (possibly entity-escaped, as Greenhouse sends it) to readable plain text. */
export function htmlToText(html: string): string {
  const decode = (s: string) =>
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&#x27;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&");
  return decode(
    decode(html)
      .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim()
    .slice(0, MAX_DESCRIPTION);
}

const pick = <T extends { title: string }>(items: T[]) => {
  const relevant = items.filter((i) => RELEVANT.test(i.title));
  return (relevant.length >= PER_BOARD ? relevant : [...relevant, ...items.filter((i) => !RELEVANT.test(i.title))]).slice(0, PER_BOARD);
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchBoard(board: string): Promise<Posting[]> {
  const [provider, token] = board.split(":");
  if (provider === "greenhouse") {
    type ListItem = { id: number; title: string };
    type Detail = { id: number; title: string; absolute_url: string; location?: { name?: string }; content: string; company_name?: string };
    const { jobs } = await getJson<{ jobs: ListItem[] }>(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`);
    const details = await Promise.all(
      pick(jobs).map((j) => getJson<Detail>(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs/${j.id}`)),
    );
    return details.map((d) => ({
      id: `${board}:${d.id}`,
      board,
      company: d.company_name ?? token,
      title: d.title,
      location: d.location?.name ?? null,
      url: d.absolute_url,
      description: htmlToText(d.content),
    }));
  }
  if (provider === "lever") {
    type Lever = {
      id: string;
      text: string;
      hostedUrl: string;
      categories?: { location?: string };
      descriptionPlain?: string;
      lists?: { text: string; content: string }[];
      additionalPlain?: string;
    };
    // limit keeps the response small; some Lever boards are several MB in full.
    const postings = await getJson<Lever[]>(`https://api.lever.co/v0/postings/${token}?mode=json&limit=20`);
    const company = LEVER_NAMES[token] ?? token;
    return pick(postings.map((p) => ({ ...p, title: p.text }))).map((p) => ({
      id: `${board}:${p.id}`,
      board,
      company,
      title: p.text,
      location: p.categories?.location ?? null,
      url: p.hostedUrl,
      description: [p.descriptionPlain ?? "", ...(p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), p.additionalPlain ?? ""]
        .join("\n\n")
        .trim()
        .slice(0, MAX_DESCRIPTION),
    }));
  }
  throw new Error(`unknown provider in ${board}`);
}

/** Replace one board's postings. A changed description drops its cached analysis. */
export async function refreshBoard(db: D1Database, board: string): Promise<number> {
  const postings = (await fetchBoard(board)).filter((p) => p.description.length > 200);
  if (postings.length === 0) return 0; // keep the old rows rather than emptying a board on a bad fetch
  const now = new Date().toISOString();
  const placeholders = postings.map(() => "?").join(",");
  await db.batch([
    db.prepare(`DELETE FROM jobs WHERE board = ? AND id NOT IN (${placeholders})`).bind(board, ...postings.map((p) => p.id)),
    ...postings.map((p) =>
      db
        .prepare(
          `INSERT INTO jobs (id, board, company, title, location, url, description, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             company = excluded.company, title = excluded.title, location = excluded.location, url = excluded.url,
             fetched_at = excluded.fetched_at,
             analysis = CASE WHEN jobs.description = excluded.description THEN jobs.analysis END,
             analysis_prompt_version = CASE WHEN jobs.description = excluded.description THEN jobs.analysis_prompt_version END,
             description = excluded.description`,
        )
        .bind(p.id, p.board, p.company, p.title, p.location, p.url, p.description, now),
    ),
  ]);
  return postings.length;
}
