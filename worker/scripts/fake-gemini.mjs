// Local stand-in for the Gemini generateContent API, for testing without a key or quota.
// Replies with a canned, schema-valid answer chosen by the agent's system prompt.
// Usage: node scripts/fake-gemini.mjs [port]   (default 8791)
import http from "node:http";

const port = Number(process.argv[2] ?? 8791);
const answers = {
  analyst: {
    summary: "Builds backend services for the payments platform.",
    confidence: 0.8,
    required_skills: ["Go"],
    preferred_skills: ["Kubernetes"],
    responsibilities: ["Design APIs"],
    qualifications: [],
    requirement_items: [
      { item: "Go", category: "skill", status: "required", evidence: ["Experience with Go is required"] },
      { item: "Kubernetes", category: "skill", status: "preferred", evidence: ["Kubernetes is a plus"] },
    ],
    experience_years_min: 3,
    experience_years_max: null,
    seniority: "mid",
    remote_type: null,
    domain_keywords: ["payments"],
    technologies: ["Go", "Kubernetes"],
    education_requirements: [],
    certifications: [],
    ambiguities: [],
  },
  evaluator: {
    score: 72,
    verdict: "good_match",
    matched_skills: ["Python"],
    missing_required_skills: ["Go"],
    missing_preferred_skills: [],
    strengths: ["Backend API experience"],
    gaps: ["Go is not evidenced in the supplied resume"],
    experience_match: "matched",
    education_match: "unclear",
    location_match: "unclear",
    seniority_match: "matched",
    rationale: "Strong backend background; Go needs verification.",
    confidence: 0.7,
  },
  writer: { content: "Dear Hiring Team,\n\nI am applying for this role...\n\nSincerely,\nThe candidate", confidence: 0.8 },
};

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method !== "POST") return res.end("fake Gemini: POST generateContent requests only");
      const request = JSON.parse(body);
      const system = request.systemInstruction.parts[0].text;
      const kind = system.includes("job-posting analyst") ? "analyst" : system.includes("matching evaluator") ? "evaluator" : "writer";
      console.log(`${kind}: schema keys=${Object.keys(request.generationConfig.responseJsonSchema.properties).length}, prompt ${request.contents[0].parts[0].text.length} chars`);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answers[kind]) }] } }] }));
    });
  })
  .listen(port, () => console.log(`fake Gemini on http://localhost:${port}`));
