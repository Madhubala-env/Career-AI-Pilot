import type { ResumeModification, StructuredResume } from '../types/career';

export interface OptimizationPayload {
  compatibilityScore: number;
  matchedKeywords: string[];
  missingSkills: string[];
  relevantExperience: string[];
  modifications: ResumeModification[];
  optimizedResume: StructuredResume;
  coverLetter: string;
  formResponses: Array<{ question: string; answer: string }>;
}

export interface IntegrityCheckResult {
  sanitized: OptimizationPayload;
  integrityWarnings: string[];
}

function normToken(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildMasterCorpus(master: StructuredResume): {
  skillSet: Set<string>;
  fullTextLower: string;
} {
  const skillSet = new Set<string>();
  for (const s of master.technicalSkills || []) {
    const t = normToken(s);
    if (t) skillSet.add(t);
  }
  for (const p of master.projects || []) {
    for (const tech of p.technologies || []) {
      const t = normToken(tech);
      if (t) skillSet.add(t);
    }
  }

  const textParts: string[] = [
    master.summary || '',
    ...(master.technicalSkills || []),
    ...(master.achievements || []),
    ...(master.workExperience || []).flatMap((w) => [w.company, w.role, ...(w.bullets || [])]),
    ...(master.projects || []).flatMap((p) => [p.name, p.description, ...(p.technologies || []), ...(p.highlights || [])]),
    ...(master.education || []).flatMap((e) => [e.institution, e.degree, e.field]),
    ...(master.certifications || []).flatMap((c) => [c.name, c.issuer]),
    ...(master.publicationsAndPatents || []).flatMap((pub) => [pub.title, pub.venue]),
  ];

  return {
    skillSet,
    fullTextLower: ` ${normToken(textParts.join(' '))} `,
  };
}

function isSkillGrounded(skill: string, skillSet: Set<string>, fullTextLower: string): boolean {
  const normalized = normToken(skill);
  if (!normalized) return false;
  if (skillSet.has(normalized)) return true;

  // Check exact word-bounded mention inside the Master Resume corpus
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRegex = new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`, 'i');
  return wordRegex.test(fullTextLower);
}

/**
 * Deterministic factual-accuracy guardrail applied after AI resume optimization.
 * Guarantees that employer names, roles, dates, institutions, degrees, certifications,
 * publications, projects, and technical skills strictly originate from the immutable Master Resume.
 */
export function enforceResumeFactualIntegrity(
  master: StructuredResume,
  output: OptimizationPayload
): IntegrityCheckResult {
  const warnings: string[] = [];
  const { skillSet, fullTextLower } = buildMasterCorpus(master);
  const opt = output.optimizedResume;

  // 1. Lock personal information verbatim to Master Resume
  const lockedPersonalInfo = { ...master.personalInfo };
  if (
    normToken(opt.personalInfo?.fullName || '') !== normToken(master.personalInfo.fullName || '') ||
    normToken(opt.personalInfo?.email || '') !== normToken(master.personalInfo.email || '')
  ) {
    warnings.push('Restored personal contact details strictly from your immutable Master Resume.');
  }

  // 2. Validate & lock work experience (never fabricate employers, titles, or dates)
  const usedMasterExpIdx = new Set<number>();
  const verifiedWorkExperience = [];

  for (const candExp of opt.workExperience || []) {
    const candCompany = normToken(candExp.company || '');
    const candRole = normToken(candExp.role || '');

    let matchIdx = (master.workExperience || []).findIndex(
      (m, idx) =>
        !usedMasterExpIdx.has(idx) &&
        normToken(m.company) === candCompany &&
        normToken(m.role) === candRole
    );

    if (matchIdx === -1) {
      matchIdx = (master.workExperience || []).findIndex(
        (m, idx) =>
          !usedMasterExpIdx.has(idx) &&
          (normToken(m.company) === candCompany ||
            (candCompany.length >= 4 && normToken(m.company).includes(candCompany)) ||
            (normToken(m.company).length >= 4 && candCompany.includes(normToken(m.company))))
      );
    }

    if (matchIdx === -1) {
      warnings.push(
        `Removed unverified work experience entry "${candExp.role} at ${candExp.company}" because it does not exist in your Master Resume.`
      );
      continue;
    }

    usedMasterExpIdx.add(matchIdx);
    const masterEntry = master.workExperience[matchIdx];

    if (
      normToken(candExp.company) !== normToken(masterEntry.company) ||
      normToken(candExp.role) !== normToken(masterEntry.role) ||
      normToken(candExp.startDate) !== normToken(masterEntry.startDate) ||
      normToken(candExp.endDate) !== normToken(masterEntry.endDate)
    ) {
      warnings.push(
        `Preserved original employer, role, and employment dates for "${masterEntry.role} at ${masterEntry.company}".`
      );
    }

    verifiedWorkExperience.push({
      company: masterEntry.company,
      role: masterEntry.role,
      location: masterEntry.location,
      startDate: masterEntry.startDate,
      endDate: masterEntry.endDate,
      bullets: candExp.bullets && candExp.bullets.length > 0 ? candExp.bullets : [...masterEntry.bullets],
    });
  }

  // Preserve any Master Resume work experience accidentally omitted
  (master.workExperience || []).forEach((m, idx) => {
    if (!usedMasterExpIdx.has(idx)) {
      verifiedWorkExperience.push({ ...m, bullets: [...m.bullets] });
    }
  });

  // 3. Validate technicalSkills strictly against Master Resume (strip ungrounded skills -> missingSkills)
  const groundedSkills: string[] = [];
  const seenSkills = new Set<string>();
  const strippedSkills: string[] = [];

  for (const skill of opt.technicalSkills || []) {
    const clean = skill.trim();
    const key = normToken(clean);
    if (!key || seenSkills.has(key)) continue;

    if (isSkillGrounded(clean, skillSet, fullTextLower)) {
      seenSkills.add(key);
      groundedSkills.push(clean);
    } else {
      strippedSkills.push(clean);
    }
  }

  if (strippedSkills.length > 0) {
    warnings.push(
      `Removed ${strippedSkills.length} unsupported skill(s) not evidenced in your Master Resume (${strippedSkills.join(', ')}) and moved them to Missing Skills.`
    );
  }

  // If AI stripped all skills erroneously, fall back to Master Resume skills
  const finalTechnicalSkills =
    groundedSkills.length > 0 ? groundedSkills : [...(master.technicalSkills || [])];

  const missingSkillSet = new Set<string>();
  const finalMissingSkills: string[] = [];
  for (const ms of [...(output.missingSkills || []), ...strippedSkills]) {
    const clean = ms.trim();
    const key = normToken(clean);
    if (!key || missingSkillSet.has(key)) continue;
    // Never list a skill as missing if it is already grounded in finalTechnicalSkills
    if (seenSkills.has(key)) continue;
    missingSkillSet.add(key);
    finalMissingSkills.push(clean);
  }

  // 4. Validate projects (allow relevance reordering & highlight sharpening, never fabricate projects)
  const usedMasterProjIdx = new Set<number>();
  const verifiedProjects = [];

  for (const candProj of opt.projects || []) {
    const candName = normToken(candProj.name || '');
    const matchIdx = (master.projects || []).findIndex(
      (p, idx) =>
        !usedMasterProjIdx.has(idx) &&
        (normToken(p.name) === candName ||
          (candName.length >= 4 && normToken(p.name).includes(candName)) ||
          (normToken(p.name).length >= 4 && candName.includes(normToken(p.name))))
    );

    if (matchIdx === -1) {
      warnings.push(
        `Removed unverified project "${candProj.name}" because it does not appear in your Master Resume.`
      );
      continue;
    }

    usedMasterProjIdx.add(matchIdx);
    const masterProj = master.projects[matchIdx];
    const verifiedTechs = (candProj.technologies || []).filter((t) =>
      isSkillGrounded(t, skillSet, fullTextLower)
    );

    verifiedProjects.push({
      name: masterProj.name,
      description: candProj.description || masterProj.description,
      technologies: verifiedTechs.length > 0 ? verifiedTechs : [...masterProj.technologies],
      link: masterProj.link || '',
      highlights:
        candProj.highlights && candProj.highlights.length > 0
          ? candProj.highlights
          : [...masterProj.highlights],
    });
  }

  (master.projects || []).forEach((p, idx) => {
    if (!usedMasterProjIdx.has(idx)) {
      verifiedProjects.push({
        ...p,
        technologies: [...p.technologies],
        highlights: [...p.highlights],
      });
    }
  });

  // 5. Lock Education, Certifications, and Publications strictly to Master Resume
  const lockedEducation = (master.education || []).map((e) => ({ ...e }));
  const lockedCertifications = (master.certifications || []).map((c) => ({ ...c }));
  const lockedPublications = (master.publicationsAndPatents || []).map((p) => ({ ...p }));

  if ((opt.education || []).length !== lockedEducation.length) {
    warnings.push('Preserved original education entries strictly from your Master Resume.');
  }
  if ((opt.certifications || []).length !== lockedCertifications.length) {
    warnings.push('Preserved original certifications strictly from your Master Resume.');
  }

  const sanitized: OptimizationPayload = {
    ...output,
    compatibilityScore: Math.max(0, Math.min(100, Math.round(output.compatibilityScore))),
    missingSkills: finalMissingSkills,
    optimizedResume: {
      personalInfo: lockedPersonalInfo,
      summary: opt.summary || master.summary,
      workExperience: verifiedWorkExperience,
      technicalSkills: finalTechnicalSkills,
      projects: verifiedProjects,
      education: lockedEducation,
      certifications: lockedCertifications,
      achievements:
        opt.achievements && opt.achievements.length > 0
          ? opt.achievements
          : [...(master.achievements || [])],
      publicationsAndPatents: lockedPublications,
    },
  };

  return {
    sanitized,
    integrityWarnings: warnings,
  };
}

// ============================================================================
// Per-User Sliding-Window Rate Limiter (Memory-Bounded)
// ============================================================================

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;

  constructor(options: { windowMs: number; maxRequests: number; maxKeys?: number }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys ?? 5000;
  }

  check(key: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  } {
    const cutoff = nowMs - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - nowMs);
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);

    // Prevent unbounded memory growth across long-lived processes
    if (this.buckets.size > this.maxKeys) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
        if (this.buckets.size <= this.maxKeys) break;
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  }
}
