import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Packer } from 'docx';
import mammoth from 'mammoth';
import {
  buildApplicationsCsv,
  buildDeterministicApplicationId,
  buildDeterministicEmailId,
  buildDeterministicJobMatchId,
  buildDeterministicPrepId,
  canEmailUpdateApplicationStatus,
  computeApplicationFingerprint,
  computePipelineMetrics,
  escapeCsvCell,
  findDuplicateApplication,
  formatDisplayDate,
  formatIsoDateSafe,
  formatStatusLabel,
  getLocalDateYmd,
  mapEmailCategoryToStatus,
  normalizeCompanyName,
  normalizeJobTitle,
  normalizeJobUrl,
  normalizeLegacyStatus,
  sha256Hex,
} from '../src/lib/applicationUtils.ts';
import {
  enforceResumeFactualIntegrity,
  SlidingWindowRateLimiter,
} from '../src/lib/resumeIntegrity.ts';
import {
  buildResumeDocxDocument,
  buildResumePdfDocument,
} from '../src/lib/resumeExport.ts';
import {
  APPLICATION_STATUSES,
  EMAIL_CATEGORIES,
  type ApplicationDoc,
  type ApplicationHistoryDoc,
  type DiscoveredJobDoc,
  type StructuredResume,
} from '../src/types/career.ts';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(' ', err instanceof Error ? err.message : err);
  }
}

const SAMPLE_MASTER_RESUME: StructuredResume = {
  personalInfo: {
    fullName: 'Priya Nair',
    email: 'priya.nair@example.com',
    phone: '+91-9876543210',
    location: 'Bengaluru, India',
    linkedinUrl: 'https://linkedin.com/in/priyanair',
    portfolioUrl: 'https://priyanair.dev',
    headline: 'Senior Full-Stack Engineer',
  },
  summary: 'Full-stack engineer with 6 years of experience building TypeScript, React, Node.js, and PostgreSQL web platforms.',
  workExperience: [
    {
      company: 'Acme Cloud Systems',
      role: 'Senior Software Engineer',
      location: 'Bengaluru, India',
      startDate: '2022-03',
      endDate: 'Present',
      bullets: [
        'Architected real-time telemetry dashboards in React and TypeScript serving 45k monthly active users.',
        'Optimized PostgreSQL query performance, reducing p95 API latency by 42%.',
      ],
    },
    {
      company: 'Nimbus Retail Tech',
      role: 'Software Engineer',
      location: 'Hyderabad, India',
      startDate: '2019-07',
      endDate: '2022-02',
      bullets: [
        'Built Node.js and Express checkout APIs processing 120k daily orders.',
      ],
    },
  ],
  technicalSkills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Express', 'Docker', 'AWS'],
  projects: [
    {
      name: 'PulseMetrics',
      description: 'Open-source observability dashboard for Node.js microservices.',
      technologies: ['TypeScript', 'React', 'Node.js'],
      link: 'https://github.com/priyanair/pulsemetrics',
      highlights: ['1.2k GitHub stars', 'Supports Prometheus ingestion'],
    },
    {
      name: 'QuickCart API',
      description: 'High-throughput order processing service with Redis caching.',
      technologies: ['Node.js', 'PostgreSQL', 'Redis'],
      link: '',
      highlights: ['Handled 500 req/s load tests'],
    },
  ],
  education: [
    {
      institution: 'National Institute of Technology',
      degree: 'B.Tech',
      field: 'Computer Science',
      startDate: '2015',
      endDate: '2019',
      gpa: '8.7/10',
    },
  ],
  certifications: [
    {
      name: 'AWS Certified Developer - Associate',
      issuer: 'Amazon Web Services',
      date: '2023-06',
    },
  ],
  achievements: ['Winner, Internal Engineering Hackathon 2023'],
  publicationsAndPatents: [],
};

async function run() {
  console.log('=== CareerPilot AI Final Automated Verification Suite ===\n');

  // 1. Cryptographic SHA-256 Parity & Fingerprint Determinism
  await test('Pure-TS SHA-256 matches Node crypto FIPS 180-4 output across inputs', () => {
    const vectors = ['', 'abc', 'stripe|senior software engineer|boards.greenhouse.io/stripe/jobs/101?gh_jid=101', 'unicode-✓-日本語'];
    for (const v of vectors) {
      const expected = crypto.createHash('sha256').update(v, 'utf8').digest('hex');
      assert.equal(sha256Hex(v), expected, `SHA-256 mismatch for input "${v}"`);
    }
    const fp = computeApplicationFingerprint('Stripe Inc.', 'Sr. Software Engineer', 'https://boards.greenhouse.io/stripe/jobs/101?gh_jid=101');
    assert.ok(/^fp256_[0-9a-f]{64}$/.test(fp), `Expected fp256_<64hex>, got ${fp}`);
  });

  // 2. Normalization & Deterministic UID-Bound Document IDs
  await test('Normalizes URLs, legal suffixes, titles, and builds Firestore-valid UID-bound deterministic IDs', () => {
    assert.equal(normalizeCompanyName('Stripe, Inc.'), 'stripe');
    assert.equal(normalizeCompanyName('Acme Pvt. Ltd.'), 'acme');
    assert.equal(normalizeCompanyName('Stripe LLC'), 'stripe');
    assert.equal(normalizeJobTitle('Sr. Backend Engineer!'), 'senior backend engineer');
    assert.equal(normalizeJobTitle('Jr. Frontend — Developer'), 'junior frontend developer');
    assert.equal(
      normalizeJobUrl('https://www.linkedin.com/jobs/view/12345/?utm_source=email&refId=abc'),
      normalizeJobUrl('http://linkedin.com/jobs/view/12345')
    );
    assert.notEqual(
      normalizeJobUrl('https://boards.greenhouse.io/stripe/jobs/101?gh_jid=101'),
      normalizeJobUrl('https://boards.greenhouse.io/stripe/jobs/202?gh_jid=202')
    );

    const fp1 = computeApplicationFingerprint(
      'Stripe Inc.',
      'Sr. Software Engineer',
      'https://www.stripe.com/jobs/listing/backend-eng/5512/?utm_campaign=fall'
    );
    const fp2 = computeApplicationFingerprint(
      'stripe',
      'Senior Software Engineer',
      'http://stripe.com/jobs/listing/backend-eng/5512'
    );
    assert.equal(fp1, fp2);

    const uid = 'FirebaseUserUid1234567890AB';
    const appDocId = buildDeterministicApplicationId(uid, fp1);
    const emailDocId = buildDeterministicEmailId(uid, '18e9a4c2f901b23a');
    const matchDocId = buildDeterministicJobMatchId(uid, 'job_1700_abcd');
    const prepDocId = buildDeterministicPrepId(uid, appDocId);

    for (const id of [appDocId, emailDocId, matchDocId, prepDocId]) {
      assert.ok(id.length >= 1 && id.length <= 128, `ID length out of bounds: ${id}`);
      assert.ok(/^[a-zA-Z0-9_-]+$/.test(id), `Invalid Firestore doc ID chars: ${id}`);
      assert.ok(id.includes(`_${uid}_`), `Expected UID-bound doc ID: ${id}`);
    }
  });

  // 3. Duplicate Prevention + Legacy Migration Compatibility Without Merging Distinct Openings
  await test('Prevents duplicates across sources, supports legacy fp_ records, and preserves distinct openings', () => {
    const existing: ApplicationDoc[] = [
      {
        id: 'app_legacy_1',
        userId: 'u1',
        company: 'Stripe Inc.',
        jobTitle: 'Senior Software Engineer',
        location: 'Remote',
        platform: 'Company Career Page',
        matchScore: 88,
        applicationUrl: 'https://boards.greenhouse.io/stripe/jobs/101?gh_jid=101&utm_source=li',
        applicationDate: '2026-05-01',
        status: 'APPLIED',
        dedupeKey: 'fp_legacy16hex0000', // Simulates pre-upgrade legacy 64-bit record
        notes: '',
        userApprovedSubmission: true,
      },
    ];

    // Legacy record still caught by SHA-256 recomputation
    const dupLegacy = findDuplicateApplication(
      {
        company: 'stripe',
        jobTitle: 'Sr. Software Engineer',
        applicationUrl: 'https://boards.greenhouse.io/stripe/jobs/101?gh_jid=101&ref=newsletter',
      },
      existing
    );
    assert.equal(dupLegacy?.id, 'app_legacy_1');

    // Same company & role with missing URL -> duplicate detected
    const dupMissingUrl = findDuplicateApplication(
      {
        company: 'Stripe',
        jobTitle: 'Senior Software Engineer',
        applicationUrl: '',
      },
      existing
    );
    assert.equal(dupMissingUrl?.id, 'app_legacy_1');

    // Distinct req ID at same company with same title -> NOT merged!
    const distinctReq = findDuplicateApplication(
      {
        company: 'Stripe',
        jobTitle: 'Senior Software Engineer',
        applicationUrl: 'https://boards.greenhouse.io/stripe/jobs/202?gh_jid=202',
      },
      existing
    );
    assert.equal(distinctReq, null);

    // Distinct role at same company -> NOT merged!
    const distinctRole = findDuplicateApplication(
      {
        company: 'Stripe',
        jobTitle: 'Staff Security Engineer',
        applicationUrl: '',
      },
      existing
    );
    assert.equal(distinctRole, null);
  });

  // 4. Race-Safe Concurrent Application Creation Stress Test
  await test('Concurrent simultaneous application creation requests create strictly 1 record per unique job', async () => {
    // Models Firestore optimistic-concurrency runTransaction semantics on deterministic doc IDs
    const applicationsStore = new Map<string, { id: string; dedupeKey: string; company: string; jobTitle: string }>();
    const historyStore: Array<{ applicationId: string }> = [];
    const auditStore: Array<{ entityId: string }> = [];
    let lockChain = Promise.resolve();

    async function runAtomicTx<T>(fn: () => T): Promise<T> {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      try {
        return fn();
      } finally {
        release();
      }
    }

    async function transactionalCreate(userId: string, company: string, jobTitle: string, url: string) {
      const fp = computeApplicationFingerprint(company, jobTitle, url);
      const docId = buildDeterministicApplicationId(userId, fp);
      // Simulate async network jitter before transaction commit
      await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 10)));
      return runAtomicTx(() => {
        const existing = applicationsStore.get(docId);
        if (existing) {
          return { id: existing.id, alreadyExisted: true };
        }
        applicationsStore.set(docId, { id: docId, dedupeKey: fp, company, jobTitle });
        historyStore.push({ applicationId: docId });
        auditStore.push({ entityId: docId });
        return { id: docId, alreadyExisted: false };
      });
    }

    const uid = 'UserConcurrentTest001';
    // Fire 10 simultaneous requests for the SAME job (with slight company/title/UTM variations)
    // plus 2 simultaneous requests for a DIFFERENT job opening at the SAME company
    const concurrentCalls = [
      transactionalCreate(uid, 'Stripe Inc.', 'Sr. Software Engineer', 'https://boards.greenhouse.io/stripe/jobs/501?gh_jid=501&utm_source=a'),
      transactionalCreate(uid, 'stripe', 'Senior Software Engineer', 'https://boards.greenhouse.io/stripe/jobs/501?gh_jid=501&utm_source=b'),
      transactionalCreate(uid, 'Stripe LLC', 'Senior Software Engineer', 'http://www.boards.greenhouse.io/stripe/jobs/501?gh_jid=501'),
      ...Array.from({ length: 7 }, (_, i) =>
        transactionalCreate(uid, 'Stripe', 'Senior Software Engineer', `https://boards.greenhouse.io/stripe/jobs/501?gh_jid=501&ref=${i}`)
      ),
      transactionalCreate(uid, 'Stripe', 'Senior Software Engineer', 'https://boards.greenhouse.io/stripe/jobs/999?gh_jid=999'),
      transactionalCreate(uid, 'Stripe Inc.', 'Sr. Software Engineer', 'https://boards.greenhouse.io/stripe/jobs/999?gh_jid=999&utm_campaign=x'),
    ];

    const results = await Promise.all(concurrentCalls);
    const createdCount = results.filter((r) => !r.alreadyExisted).length;
    const duplicateCount = results.filter((r) => r.alreadyExisted).length;

    assert.equal(applicationsStore.size, 2, 'Expected strictly 2 unique application docs (req 501 and req 999)');
    assert.equal(createdCount, 2, 'Expected exactly 2 fresh creations');
    assert.equal(duplicateCount, 10, 'Expected exactly 10 concurrent duplicate catches');
    assert.equal(historyStore.length, 2, 'Expected strictly 1 initial history entry per unique application');
    assert.equal(auditStore.length, 2, 'Expected strictly 1 audit log entry per unique application');
  });

  // 5. All 13 Application Statuses & Legacy Normalization
  await test('Supports exact 13 required application statuses with display labels and legacy normalization', () => {
    const expected = [
      'DISCOVERED',
      'SHORTLISTED',
      'RESUME_GENERATED',
      'READY_TO_APPLY',
      'APPLIED',
      'APPLICATION_RECEIVED',
      'ASSESSMENT',
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'REJECTED',
      'WITHDRAWN',
      'NO_RESPONSE',
    ];
    assert.deepEqual([...APPLICATION_STATUSES], expected);
    for (const st of APPLICATION_STATUSES) {
      assert.ok(formatStatusLabel(st).length > 0);
    }
    assert.equal(normalizeLegacyStatus('APPLICATION RECEIVED'), 'APPLICATION_RECEIVED');
    assert.equal(normalizeLegacyStatus('INTERVIEW'), 'INTERVIEW_SCHEDULED');
    assert.equal(normalizeLegacyStatus('RESUME GENERATED'), 'RESUME_GENERATED');
  });

  // 6. Server-Side Resume Optimization Factual Integrity Guard
  await test('Resume factual integrity guard strips fabricated employers, dates, projects, and unsupported skills', () => {
    const tamperedAiOutput = {
      compatibilityScore: 92,
      matchedKeywords: ['TypeScript', 'React', 'Node.js'],
      missingSkills: ['GraphQL'],
      relevantExperience: ['Acme Cloud Systems'],
      modifications: [],
      optimizedResume: {
        ...SAMPLE_MASTER_RESUME,
        personalInfo: {
          ...SAMPLE_MASTER_RESUME.personalInfo,
          fullName: 'Priya Nair PhD', // Tampered name
        },
        // Reordered genuine skills + 2 FABRICATED skills not in Master Resume
        technicalSkills: ['Kubernetes', 'TypeScript', 'Rust', 'React', 'PostgreSQL', 'Node.js'],
        workExperience: [
          {
            ...SAMPLE_MASTER_RESUME.workExperience[0],
            company: 'Acme Cloud Systems',
            startDate: '2018-01', // Tampered start date
            bullets: ['Led TypeScript and React telemetry platform used by 45k monthly users.'],
          },
          {
            company: 'Google', // Fabricated employer!
            role: 'Staff Engineer',
            location: 'Mountain View',
            startDate: '2020-01',
            endDate: '2022-01',
            bullets: ['Invented experience'],
          },
        ],
        projects: [
          SAMPLE_MASTER_RESUME.projects[1], // Reordered legit project
          {
            name: 'Fake Quantum Compiler', // Fabricated project!
            description: 'Invented project',
            technologies: ['Rust'],
            link: '',
            highlights: ['Fake'],
          },
        ],
        education: [
          {
            institution: 'MIT', // Fabricated degree!
            degree: 'PhD',
            field: 'AI',
            startDate: '2019',
            endDate: '2023',
          },
        ],
        certifications: [],
      },
      coverLetter: 'Dear Hiring Team...',
      formResponses: [{ question: 'Why this role?', answer: 'Strong TypeScript background.' }],
    };

    const { sanitized, integrityWarnings } = enforceResumeFactualIntegrity(
      SAMPLE_MASTER_RESUME,
      tamperedAiOutput
    );

    assert.ok(integrityWarnings.length >= 4, `Expected factual integrity warnings, got ${integrityWarnings.length}`);
    // Personal info locked
    assert.equal(sanitized.optimizedResume.personalInfo.fullName, 'Priya Nair');
    // Fabricated employer removed, genuine employers + original dates restored
    assert.equal(sanitized.optimizedResume.workExperience.length, 2);
    assert.equal(sanitized.optimizedResume.workExperience[0].company, 'Acme Cloud Systems');
    assert.equal(sanitized.optimizedResume.workExperience[0].startDate, '2022-03');
    assert.equal(sanitized.optimizedResume.workExperience[1].company, 'Nimbus Retail Tech');
    // Fabricated skills stripped from technicalSkills & moved into missingSkills
    assert.ok(!sanitized.optimizedResume.technicalSkills.includes('Kubernetes'));
    assert.ok(!sanitized.optimizedResume.technicalSkills.includes('Rust'));
    assert.ok(sanitized.optimizedResume.technicalSkills.includes('TypeScript'));
    assert.ok(sanitized.missingSkills.includes('Kubernetes'));
    assert.ok(sanitized.missingSkills.includes('Rust'));
    assert.ok(sanitized.missingSkills.includes('GraphQL'));
    // Fabricated project dropped, genuine reordered project kept first
    assert.equal(sanitized.optimizedResume.projects.length, 2);
    assert.equal(sanitized.optimizedResume.projects[0].name, 'QuickCart API');
    assert.equal(sanitized.optimizedResume.projects[1].name, 'PulseMetrics');
    // Education & certifications strictly locked to Master Resume
    assert.equal(sanitized.optimizedResume.education[0].institution, 'National Institute of Technology');
    assert.equal(sanitized.optimizedResume.certifications[0].name, 'AWS Certified Developer - Associate');
  });

  // 7. Real PDF and DOCX Resume Export Verification (Binary Signatures & Readable Round-Trip Text)
  await test('PDF and DOCX exports generate valid readable documents with candidate data intact', async () => {
    // PDF check
    const pdfDoc = buildResumePdfDocument(SAMPLE_MASTER_RESUME);
    const pdfArrayBuf = pdfDoc.output('arraybuffer');
    const pdfBuf = Buffer.from(pdfArrayBuf);
    assert.ok(pdfBuf.length > 1500, 'Expected non-trivial PDF byte size');
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-', 'PDF must start with %PDF- magic header');

    // DOCX check + round-trip mammoth text extraction!
    const docxDoc = buildResumeDocxDocument(SAMPLE_MASTER_RESUME);
    const docxBuf = await Packer.toBuffer(docxDoc);
    assert.ok(docxBuf.length > 3000, 'Expected non-trivial DOCX byte size');
    assert.equal(docxBuf[0], 0x50); // 'P'
    assert.equal(docxBuf[1], 0x4b); // 'K' (ZIP/DOCX archive header)

    const extracted = await mammoth.extractRawText({ buffer: docxBuf });
    assert.ok(extracted.value.includes('Priya Nair'), 'DOCX must contain candidate name');
    assert.ok(extracted.value.includes('Acme Cloud Systems'), 'DOCX must contain employer name');
    assert.ok(extracted.value.includes('TypeScript'), 'DOCX must contain technical skills');
    assert.ok(extracted.value.includes('National Institute of Technology'), 'DOCX must contain education');
  });

  // 8. 11-Category Gmail Classification Mapping & Status Precedence Rules
  await test('All 11 Gmail categories map safely, never emit APPLIED, and protect newer/terminal statuses', () => {
    assert.equal(EMAIL_CATEGORIES.length, 11);
    const expectedMapping: Record<string, string | null> = {
      'Application Confirmation': 'APPLICATION_RECEIVED',
      'Application Received': 'APPLICATION_RECEIVED',
      'Assessment Invitation': 'ASSESSMENT',
      'Interview Invitation': 'INTERVIEW_SCHEDULED',
      'Interview Scheduled': 'INTERVIEW_SCHEDULED',
      'Interview Rescheduled': 'INTERVIEW_SCHEDULED',
      'Rejection': 'REJECTED',
      'Shortlisting': 'SHORTLISTED',
      'Offer Letter': 'SELECTED',
      'Additional Information Required': null,
      'Other Recruitment Communication': null,
    };

    for (const cat of EMAIL_CATEGORIES) {
      const mapped = mapEmailCategoryToStatus(cat);
      assert.equal(mapped, expectedMapping[cat], `Unexpected status mapping for category "${cat}"`);
      assert.notEqual(mapped, 'APPLIED', `Category "${cat}" must never emit APPLIED`);
    }

    // Verify deterministic email deduplication ID stability
    const emId1 = buildDeterministicEmailId('user_abc', 'msg_18f0912a');
    const emId2 = buildDeterministicEmailId('user_abc', 'msg_18f0912a');
    const emIdOther = buildDeterministicEmailId('user_abc', 'msg_18f0912b');
    assert.equal(emId1, emId2);
    assert.notEqual(emId1, emIdOther);

    const interviewApp: ApplicationDoc = {
      id: 'app_int',
      userId: 'u1',
      company: 'Acme',
      jobTitle: 'Backend Engineer',
      location: 'Remote',
      platform: 'LinkedIn',
      matchScore: 84,
      applicationUrl: 'https://acme.com/jobs/1',
      applicationDate: '2026-05-01',
      status: 'INTERVIEW_SCHEDULED',
      dedupeKey: computeApplicationFingerprint('Acme', 'Backend Engineer', 'https://acme.com/jobs/1'),
      notes: '',
      userApprovedSubmission: true,
    };

    const history: ApplicationHistoryDoc[] = [
      {
        id: 'h1',
        userId: 'u1',
        applicationId: 'app_int',
        previousStatus: 'APPLIED',
        newStatus: 'INTERVIEW_SCHEDULED',
        source: 'MANUAL',
        note: 'User confirmed interview',
        createdAt: '2026-05-10T12:00:00Z',
      },
    ];

    assert.equal(
      canEmailUpdateApplicationStatus(interviewApp, history, 'APPLIED', '2026-05-12T12:00:00Z').allowed,
      false
    );
    assert.equal(
      canEmailUpdateApplicationStatus(interviewApp, history, 'APPLICATION_RECEIVED', '2026-05-11T12:00:00Z').allowed,
      false
    );
    assert.equal(
      canEmailUpdateApplicationStatus(interviewApp, history, 'SELECTED', '2026-05-05T12:00:00Z').allowed,
      false
    );
    assert.equal(
      canEmailUpdateApplicationStatus(interviewApp, history, 'SELECTED', '2026-05-15T12:00:00Z').allowed,
      true
    );
    assert.equal(
      canEmailUpdateApplicationStatus({ ...interviewApp, status: 'SELECTED' }, history, 'REJECTED', '2026-05-20T12:00:00Z').allowed,
      false
    );
    assert.equal(
      canEmailUpdateApplicationStatus({ ...interviewApp, status: 'WITHDRAWN' }, history, 'INTERVIEW_SCHEDULED', '2026-05-20T12:00:00Z').allowed,
      false
    );
  });

  // 9. Dashboard & Analytics 9-Metric Calculation Accuracy
  await test('computePipelineMetrics accurately computes all 9 pipeline metrics and conversion rates', () => {
    const jobs: DiscoveredJobDoc[] = [
      { id: 'j1', userId: 'u1', title: 'SWE', company: 'A', location: 'Remote', description: 'desc', requiredSkills: [], applicationUrl: '', dedupeHash: 'h1', isShortlisted: true },
      { id: 'j2', userId: 'u1', title: 'BE', company: 'B', location: 'Remote', description: 'desc', requiredSkills: [], applicationUrl: '', dedupeHash: 'h2', isShortlisted: true },
      { id: 'j3', userId: 'u1', title: 'FE', company: 'C', location: 'Remote', description: 'desc', requiredSkills: [], applicationUrl: '', dedupeHash: 'h3', isShortlisted: false },
    ];
    const mkApp = (id: string, status: ApplicationDoc['status']): ApplicationDoc => ({
      id,
      userId: 'u1',
      company: `Co-${id}`,
      jobTitle: 'Engineer',
      location: 'Remote',
      matchScore: 80,
      status,
      dedupeKey: `fp256_${id}`,
      userApprovedSubmission: true,
    });

    const apps: ApplicationDoc[] = [
      mkApp('1', 'SHORTLISTED'),
      mkApp('2', 'APPLIED'),
      mkApp('3', 'APPLICATION_RECEIVED'),
      mkApp('4', 'ASSESSMENT'),
      mkApp('5', 'INTERVIEW_SCHEDULED'),
      mkApp('6', 'SELECTED'),
      mkApp('7', 'REJECTED'),
      mkApp('8', 'WITHDRAWN'),
    ];

    const m = computePipelineMetrics(jobs, apps);
    assert.equal(m.totalDiscovered, 3);
    assert.equal(m.shortlistedJobs, 2);
    assert.equal(m.submitted, 6); // APPLIED, APPLICATION_RECEIVED, ASSESSMENT, INTERVIEW_SCHEDULED, SELECTED, REJECTED
    assert.equal(m.acknowledged, 5); // APPLICATION_RECEIVED, ASSESSMENT, INTERVIEW_SCHEDULED, SELECTED, REJECTED
    assert.equal(m.assessments, 1);
    assert.equal(m.interviews, 2); // INTERVIEW_SCHEDULED + SELECTED
    assert.equal(m.offers, 1);
    assert.equal(m.rejections, 1);
    assert.equal(m.pending, 5); // SHORTLISTED, APPLIED, APPLICATION_RECEIVED, ASSESSMENT, INTERVIEW_SCHEDULED
    assert.equal(m.appToInterviewRate, 33);
    assert.equal(m.interviewToOfferRate, 50);
  });

  // 10. Timezone-Safe Dates & CSV Formula-Injection Neutralization
  await test('Preserves YYYY-MM-DD dates across timezones and neutralizes CSV formula injection', () => {
    assert.equal(formatIsoDateSafe('2026-05-01'), '2026-05-01');
    assert.equal(formatDisplayDate('2026-01-01'), '2026-01-01');
    assert.equal(formatIsoDateSafe('2026-05-01T23:59:59Z'), '2026-05-01');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(getLocalDateYmd()));

    assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.equal(escapeCsvCell('+1+2'), `'+1+2`);
    assert.equal(escapeCsvCell('-100'), `'-100`);
    assert.equal(escapeCsvCell('@SUM(A1:A5)'), `'@SUM(A1:A5)`);
    assert.equal(escapeCsvCell('Acme, Inc.'), `"Acme, Inc."`);
    assert.equal(escapeCsvCell('Line 1\nLine 2'), `"Line 1\nLine 2"`);

    const csv = buildApplicationsCsv([
      {
        id: 'app_csv',
        userId: 'u1',
        company: '=HYPERLINK("http://evil.example","Click")',
        jobTitle: 'Engineer, "Core"',
        location: 'Bengaluru',
        platform: 'LinkedIn',
        matchScore: 91,
        resumeVersionLabel: 'v2 Tailored',
        applicationUrl: 'https://example.com/jobs/1',
        applicationDate: '2026-05-02',
        status: 'APPLICATION_RECEIVED',
        dedupeKey: 'fp256_csv',
        notes: '+Malicious note',
        userApprovedSubmission: true,
        updatedAt: '2026-05-03T10:00:00Z',
      },
    ]);

    const lines = csv.split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('Company,Job Title,Location,Platform,Match Score'));
    assert.ok(lines[1].startsWith(`"'=HYPERLINK(""http://evil.example"",""Click"")"`));
    assert.ok(lines[1].includes('2026-05-02'));
    assert.ok(lines[1].includes(`"Engineer, ""Core"""`));
    assert.ok(lines[1].includes(`'+Malicious note`));
  });

  // 11. Sliding-Window Rate Limiter Behavior
  await test('Per-user rate limiter enforces quota, reports retryAfterSeconds, and resets after window', () => {
    const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 3 });
    const t0 = 1_700_000_000_000;
    assert.equal(limiter.check('userA', t0).allowed, true);
    assert.equal(limiter.check('userA', t0 + 1000).allowed, true);
    assert.equal(limiter.check('userA', t0 + 2000).allowed, true);

    const blocked = limiter.check('userA', t0 + 3000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok(blocked.retryAfterSeconds >= 57 && blocked.retryAfterSeconds <= 60);

    // Different user unaffected
    assert.equal(limiter.check('userB', t0 + 3000).allowed, true);

    // Window expires -> allowed again
    assert.equal(limiter.check('userA', t0 + 61_000).allowed, true);
  });

  // 12. Live HTTP API Security, Auth, Origin, & Error Sanitization Verification
  const baseUrl = 'http://localhost:3000';

  await test('GET /api/health returns 200 OK with security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    const body = (await res.json()) as { status: string; service: string };
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'CareerPilot AI');
  });

  await test('Untrusted cross-origin API requests are rejected with 403', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-phishing-site.example' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  await test('Protected API routes reject unauthenticated requests with 401', async () => {
    const postRoutes = [
      '/api/interviewPrep',
      '/api/interview/generate',
      '/api/interview/mock-feedback',
      '/api/gmail/sync',
      '/api/gmail/disconnect',
      '/api/resume/extract',
      '/api/resume/optimize',
      '/api/jobs/fetch-source',
      '/api/jobs/parse-text',
      '/api/jobs/match',
      '/api/reminders/draft-followup',
      '/api/applications/fingerprint',
    ];
    for (const route of postRoutes) {
      const res = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 401, `Expected 401 on POST ${route}, got ${res.status}`);
    }

    const statusRes = await fetch(`${baseUrl}/api/gmail/status`);
    assert.equal(statusRes.status, 401, `Expected 401 on GET /api/gmail/status, got ${statusRes.status}`);
  });

  await test('Protected API routes reject forged Bearer JWT tokens with 401 and no secret leaks', async () => {
    const fakeToken = 'eyJhbGciOiJub25lIn0.eyJ1aWQiOiJhdHRhY2tlciJ9.invalid';
    for (const endpoint of ['/api/interviewPrep', '/api/gmail/status', '/api/gmail/sync']) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method: endpoint === '/api/gmail/status' ? 'GET' : 'POST',
        headers: {
          Authorization: `Bearer ${fakeToken}`,
          'Content-Type': 'application/json',
        },
        body: endpoint === '/api/gmail/status' ? undefined : JSON.stringify({ company: 'X', jobTitle: 'Y' }),
      });
      assert.equal(res.status, 401, `Expected 401 for forged token on ${endpoint}`);
      const text = await res.text();
      assert.ok(!text.includes('GEMINI_API_KEY'));
      assert.ok(!text.includes('at Server.'));
    }
  });

  await test('Malformed JSON returns clean 400 error without stack traces', async () => {
    const res = await fetch(`${baseUrl}/api/interviewPrep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken":',
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error?: string };
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
    assert.ok(!JSON.stringify(body).includes('SyntaxError'));
  });

  // 13. Production Bundle Secret Scan & Vendor Chunk Splitting Verification
  await test('Built frontend bundle splits vendor chunks and does not expose server secrets', () => {
    const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
    if (!fs.existsSync(distAssetsDir)) {
      throw new Error('dist/assets directory not found — run npm run build before verifying bundle.');
    }
    const files = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));
    assert.ok(files.length >= 3, `Expected split vendor chunks in dist/assets, found ${files.length}`);
    const runtimeGeminiKey = process.env.GEMINI_API_KEY || '';
    for (const file of files) {
      const content = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
      assert.ok(!content.includes('GEMINI_API_KEY'), `Found GEMINI_API_KEY identifier in ${file}`);
      assert.ok(!content.includes('GOCSPX-'), `Found Google OAuth client secret in ${file}`);
      if (runtimeGeminiKey && runtimeGeminiKey !== 'MY_GEMINI_API_KEY' && runtimeGeminiKey.length > 10) {
        assert.ok(!content.includes(runtimeGeminiKey), `Found runtime GEMINI_API_KEY value in ${file}`);
      }
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
