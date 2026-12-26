// Ports of the agents' output contracts (backend/app/agents/*/contract.py).
// Gemini output is validated against these and rejected, never clamped, when out of range.
import { z } from "zod";

const Requirement = z.strictObject({
  item: z.string().trim().min(1).describe("Concise name of one requirement."),
  category: z.enum(["skill", "qualification", "certification"]),
  status: z.enum(["required", "preferred", "unclear"]),
  evidence: z.array(z.string().min(1)).min(1).describe("One or more short, verbatim excerpts from the job posting."),
});

export const JobAnalysis = z.strictObject({
  summary: z.string().min(1).describe("Concise factual summary of the role."),
  confidence: z.number().min(0).max(1),
  required_skills: z.array(z.string()).default([]),
  preferred_skills: z.array(z.string()).default([]),
  responsibilities: z.array(z.string()).default([]),
  qualifications: z.array(z.string()).default([]),
  requirement_items: z.array(Requirement).default([]),
  experience_years_min: z.int().min(0).nullable().default(null),
  experience_years_max: z.int().min(0).nullable().default(null),
  seniority: z.string().nullable().default(null),
  remote_type: z.string().nullable().default(null),
  domain_keywords: z.array(z.string()).default([]),
  technologies: z.array(z.string()).default([]),
  education_requirements: z.array(z.string()).default([]),
  certifications: z.array(z.string()).default([]),
  ambiguities: z.array(z.string()).default([]),
});
export type JobAnalysis = z.infer<typeof JobAnalysis>;

const Signal = z.enum(["matched", "mismatched", "unclear"]);

export const MatchResult = z.strictObject({
  score: z.number().min(0).max(100).describe("Overall candidate/job fit on the 0-100 scale."),
  verdict: z.enum(["strong_match", "good_match", "partial_match", "weak_match", "poor_match"]),
  matched_skills: z.array(z.string()).default([]),
  missing_required_skills: z.array(z.string()).default([]),
  missing_preferred_skills: z.array(z.string()).default([]),
  strengths: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  experience_match: Signal,
  education_match: Signal,
  location_match: Signal,
  seniority_match: Signal,
  rationale: z.string().trim().min(1),
  confidence: z.number().min(0).max(1).describe("How well-supported this assessment is by the evidence."),
});
export type MatchResult = z.infer<typeof MatchResult>;

export const CoverLetter = z.strictObject({
  content: z.string().trim().min(1).describe("The full cover letter text."),
  confidence: z.number().min(0).max(1).describe("How well the letter is grounded in the evidence."),
});
export type CoverLetter = z.infer<typeof CoverLetter>;

/** The fallback models sometimes ignore the prompt and return the letter as one line: set off the greeting and sign-off. */
export const breakLetter = (text: string) =>
  text
    .replace(/^(Dear [^,\n]{1,80},) +/, "$1\n\n")
    .replace(/ +((?:Yours sincerely|Sincerely|Best regards|Kind regards|Regards|Respectfully),) +(\S[^\n]{0,80})$/, "\n\n$1\n$2");
