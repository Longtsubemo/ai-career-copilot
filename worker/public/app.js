const $ = (id) => document.getElementById(id);
const status = $("status"), runBtn = $("run"), jobSelect = $("job");

// Fictional people, written for this demo.
const SAMPLES = {
  backend: `Priya Raman
Backend Software Engineer · Bengaluru, India

EXPERIENCE
Software Engineer II, Finlytics (2022–present)
- Built and run payment reconciliation services in Python (FastAPI) and PostgreSQL handling 2M transactions a day.
- Cut p95 API latency from 480 ms to 120 ms by adding Redis caching and fixing N+1 queries.
- Moved 14 services to Docker and AWS ECS; wrote the CI pipeline in GitHub Actions.

Software Engineer, ShopKart (2020–2022)
- Wrote REST APIs in Node.js and TypeScript for the seller dashboard.
- Added integration tests that cut production incidents by a third.

SKILLS
Python, TypeScript, Node.js, FastAPI, PostgreSQL, Redis, Docker, AWS, GitHub Actions, REST API design

EDUCATION
B.Tech, Computer Science, VIT Vellore, 2020`,
  data: `Arjun Mehta
Data Analyst · Pune, India

EXPERIENCE
Data Analyst, Brightcart (2021–present)
- Own weekly growth reporting in SQL and Looker for a 40-person marketing team.
- Designed A/B tests for checkout changes; one test lifted conversion 6%.
- Automated cohort retention analysis in Python (pandas), saving 6 hours a week.

Business Analyst Intern, Nimbus Retail (2020–2021)
- Cleaned and joined sales data from 3 systems in Excel and SQL.

SKILLS
SQL, Python, pandas, Looker, Excel, A/B testing, statistics, dbt (basic)

EDUCATION
B.Sc. Statistics, Fergusson College, 2020`,
};

let turnstileToken = null, widgetId = null;
const jobs = new Map();

function chips(el, items) {
  el.replaceChildren(...(items.length ? items : ["none"]).map((t) => Object.assign(document.createElement("span"), { textContent: t })));
}

function show(event) {
  if (event.type === "analysis") {
    const a = event.analysis;
    $("a-summary").textContent = a.summary;
    chips($("a-required"), a.required_skills);
    chips($("a-preferred"), a.preferred_skills);
    $("analysis").hidden = false;
    status.textContent = "Job analyzed. Scoring the fit…";
  } else if (event.type === "match") {
    const m = event.match;
    $("m-score").textContent = `${Math.round(m.score)}/100`;
    $("m-bar").style.setProperty("--r", m.score / 100);
    $("m-verdict").textContent = m.verdict.replace("_", " ");
    $("m-rationale").textContent = m.rationale;
    chips($("m-matched"), m.matched_skills);
    chips($("m-missing"), m.missing_required_skills);
    // The model often repeats the missing skills as gaps; list only what's new.
    const missing = new Set(m.missing_required_skills.map((s) => s.toLowerCase()));
    const gaps = m.gaps.filter((g) => !missing.has(g.toLowerCase()));
    $("m-gaps").closest(".field").hidden = !gaps.length;
    $("m-gaps").replaceChildren(...gaps.map((g) => Object.assign(document.createElement("li"), { textContent: g })));
    $("match").hidden = false;
    status.textContent = "Fit scored. Writing the cover letter…";
  } else if (event.type === "cover_letter") {
    $("l-content").textContent = event.cover_letter.content;
    $("letter").hidden = false;
    status.textContent = "Done.";
  } else if (event.type === "error") {
    status.textContent = event.message;
  }
}

async function run() {
  runBtn.disabled = true;
  for (const id of ["analysis", "match", "letter"]) $(id).hidden = true;
  status.textContent = "Analyzing the job…";
  try {
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ job_id: jobSelect.value, name: $("name").value, resume: $("resume").value, turnstile_token: turnstileToken }),
    });
    if (!res.ok) {
      status.textContent = (await res.json().catch(() => ({}))).error ?? "Something went wrong.";
      return;
    }
    // NDJSON: one event per line, shown as each arrives.
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line.trim()) show(JSON.parse(line));
    }
  } catch {
    status.textContent = "Lost the connection. Try again.";
  } finally {
    // Turnstile tokens are single-use: get a fresh one for the next run.
    turnstileToken = null;
    if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
    updateButton();
  }
}

function updateButton() {
  runBtn.disabled = !(turnstileToken && jobs.has(jobSelect.value));
}

function updateJobLink() {
  const job = jobs.get(jobSelect.value);
  $("job-link").replaceChildren();
  if (!job) return;
  const a = Object.assign(document.createElement("a"), { href: job.url, textContent: "Read the original posting", target: "_blank", rel: "noopener" });
  $("job-link").append(a, ` · fetched ${new Date(job.fetched_at).toLocaleString()}`);
}

async function init() {
  const [config, list] = await Promise.all([fetch("/api/config").then((r) => r.json()), fetch("/api/jobs").then((r) => r.json())]);
  for (const j of list.jobs) jobs.set(j.id, j);
  if (list.jobs.length === 0) {
    jobSelect.replaceChildren(new Option("No jobs loaded yet. They refresh every 15 minutes."));
  } else {
    jobSelect.replaceChildren(...list.jobs.map((j) => new Option(`${j.company}: ${j.title}${j.location ? ` (${j.location})` : ""}`, j.id)));
  }
  updateJobLink();

  const renderTurnstile = () => {
    widgetId = window.turnstile.render("#turnstile", {
      sitekey: config.turnstile_site_key,
      theme: "light", // it sits on a light placard
      callback: (token) => { turnstileToken = token; updateButton(); },
      "expired-callback": () => { turnstileToken = null; updateButton(); },
    });
  };
  if (window.turnstile) renderTurnstile();
  else document.querySelector('script[src*="turnstile"]').addEventListener("load", renderTurnstile);
}

jobSelect.addEventListener("change", () => { updateJobLink(); updateButton(); });
runBtn.addEventListener("click", run);
document.querySelectorAll(".sample").forEach((b) => b.addEventListener("click", () => { $("resume").value = SAMPLES[b.dataset.sample]; }));
$("copy").addEventListener("click", async () => {
  const copied = await navigator.clipboard.writeText($("l-content").textContent).then(() => true, () => false);
  $("copy").textContent = copied ? "Copied!" : "Couldn't copy";
  setTimeout(() => { $("copy").textContent = "Copy"; }, 1500);
});
init().catch(() => { status.textContent = "Couldn't load the demo. Try reloading."; });
