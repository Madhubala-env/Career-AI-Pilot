import type {
  ApplicationDoc,
  ApplicationHistoryDoc,
  ApplicationStatus,
  DiscoveredJobDoc,
  EmailCategory,
} from '../types/career';
import { APPLICATION_STATUSES } from '../types/career';

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  DISCOVERED: 'Discovered',
  SHORTLISTED: 'Shortlisted',
  RESUME_GENERATED: 'Resume Generated',
  READY_TO_APPLY: 'Ready to Apply',
  APPLIED: 'Applied',
  APPLICATION_RECEIVED: 'Application Received',
  ASSESSMENT: 'Assessment',
  INTERVIEW_SCHEDULED: 'Interview Scheduled',
  INTERVIEW_COMPLETED: 'Interview Completed',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  NO_RESPONSE: 'No Response',
};

const LEGACY_STATUS_MAP: Record<string, ApplicationStatus> = {
  'RESUME GENERATED': 'RESUME_GENERATED',
  'READY TO APPLY': 'READY_TO_APPLY',
  'APPLICATION RECEIVED': 'APPLICATION_RECEIVED',
  INTERVIEW: 'INTERVIEW_SCHEDULED',
  'NO RESPONSE': 'NO_RESPONSE',
};

const VALID_STATUS_SET = new Set<string>(APPLICATION_STATUSES);

export function normalizeLegacyStatus(raw: string | undefined | null): ApplicationStatus {
  if (!raw) return 'DISCOVERED';
  const trimmed = raw.trim().toUpperCase();
  if (VALID_STATUS_SET.has(trimmed)) {
    return trimmed as ApplicationStatus;
  }
  if (LEGACY_STATUS_MAP[trimmed]) {
    return LEGACY_STATUS_MAP[trimmed];
  }
  const underscored = trimmed.replace(/\s+/g, '_');
  if (VALID_STATUS_SET.has(underscored)) {
    return underscored as ApplicationStatus;
  }
  return 'DISCOVERED';
}

export function formatStatusLabel(status: ApplicationStatus | string): string {
  const normalized = normalizeLegacyStatus(status);
  return APPLICATION_STATUS_LABELS[normalized] || normalized;
}

// ============================================================================
// Pure-TypeScript Synchronous SHA-256 (FIPS 180-4)
// Identical deterministic output in both Browser (ESM) and Node.js runtimes
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

// ============================================================================
// Application & Job Fingerprinting (Collision-Resistant SHA-256)
// ============================================================================

const LEGAL_SUFFIX_REGEX =
  /\b(inc\.?|incorporated|llc|l\.l\.c\.?|ltd\.?|limited|pvt\.?\s*ltd\.?|private\s+limited|corp\.?|corporation|plc|gmbh|co\.?)$/gi;

export function normalizeCompanyName(company: string): string {
  let clean = company
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.,/\\|()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Iteratively strip trailing legal entity suffixes (e.g. "Pvt Ltd")
  let prev = '';
  while (clean !== prev) {
    prev = clean;
    clean = clean.replace(LEGAL_SUFFIX_REGEX, '').trim();
  }
  return clean.replace(/\s+/g, ' ').trim();
}

export function normalizeJobTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\bsr\.?\b/g, 'senior')
    .replace(/\bjr\.?\b/g, 'junior')
    .replace(/[-–—_,.;:|()[\]{}!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Query parameters that distinguish specific job openings on boards/ATS systems
const JOB_ID_QUERY_PARAMS = new Set([
  'jk',
  'vjk',
  'jobid',
  'job_id',
  'currentjobid',
  'gh_jid',
  'jid',
  'ashby_jid',
  'id',
  'reqid',
  'req_id',
  'posting',
  'posting_id',
  'position',
  'position_id',
  'opening',
  'vacancy',
  'requisitionid',
]);

export function normalizeJobUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // Allow scheme-less URLs like "boards.greenhouse.io/acme/jobs/123"
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
      try {
        parsed = new URL(`https://${trimmed}`);
      } catch {
        return '';
      }
    } else {
      return '';
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let pathname = parsed.pathname.replace(/\/+/g, '/');
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  // Keep only canonical job-identifying query parameters, sorted deterministically
  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (JOB_ID_QUERY_PARAMS.has(lowerKey) && value.trim()) {
      keptParams.push([lowerKey, value.trim().toLowerCase()]);
    }
  });
  keptParams.sort(([a], [b]) => a.localeCompare(b));

  const queryPart =
    keptParams.length > 0
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';

  return `${host}${pathname}${queryPart}`;
}

export function computeApplicationFingerprint(
  company: string,
  jobTitle: string,
  applicationUrl?: string | null
): string {
  const normCompany = normalizeCompanyName(company);
  const normTitle = normalizeJobTitle(jobTitle);
  const normUrl = normalizeJobUrl(applicationUrl);
  const canonical = `${normCompany}|${normTitle}|${normUrl || 'no_url'}`;
  return `fp256_${sha256Hex(canonical)}`;
}

// ============================================================================
// UID-Bound Deterministic Firestore Document IDs (Race-Safe Transactions)
// ============================================================================

function sanitizeUidSegment(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function buildDeterministicApplicationId(userId: string, fingerprint: string): string {
  const safeUid = sanitizeUidSegment(userId);
  const hashSegment = fingerprint.startsWith('fp256_')
    ? fingerprint.slice(6, 38)
    : sha256Hex(fingerprint).slice(0, 32);
  return `app_${safeUid}_${hashSegment}`;
}

export function buildDeterministicEmailId(userId: string, gmailMessageId: string): string {
  const safeUid = sanitizeUidSegment(userId);
  const msgHash = sha256Hex(gmailMessageId.trim()).slice(0, 32);
  return `em_${safeUid}_${msgHash}`;
}

export function buildDeterministicJobMatchId(userId: string, jobId: string): string {
  const safeUid = sanitizeUidSegment(userId);
  const jobHash = sha256Hex(jobId.trim()).slice(0, 32);
  return `match_${safeUid}_${jobHash}`;
}

export function buildDeterministicPrepId(userId: string, applicationId: string): string {
  const safeUid = sanitizeUidSegment(userId);
  const appHash = sha256Hex(applicationId.trim()).slice(0, 32);
  return `prep_${safeUid}_${appHash}`;
}

export function findDuplicateApplication(
  candidate: { company: string; jobTitle: string; applicationUrl?: string | null; jobId?: string },
  existingApplications: ApplicationDoc[]
): ApplicationDoc | null {
  const candidateFp = computeApplicationFingerprint(
    candidate.company,
    candidate.jobTitle,
    candidate.applicationUrl
  );
  const candidateCompany = normalizeCompanyName(candidate.company);
  const candidateTitle = normalizeJobTitle(candidate.jobTitle);
  const candidateUrl = normalizeJobUrl(candidate.applicationUrl);

  for (const app of existingApplications) {
    if (candidate.jobId && app.jobId && app.jobId === candidate.jobId) {
      return app;
    }

    // Recompute SHA-256 fingerprint for legacy fp_ records to preserve seamless compatibility
    const existingFp =
      app.dedupeKey && app.dedupeKey.startsWith('fp256_')
        ? app.dedupeKey
        : computeApplicationFingerprint(app.company, app.jobTitle, app.applicationUrl);

    if (existingFp === candidateFp) {
      return app;
    }

    const existingCompany = normalizeCompanyName(app.company);
    const existingTitle = normalizeJobTitle(app.jobTitle);
    const existingUrl = normalizeJobUrl(app.applicationUrl);

    // Same normalized URL (non-empty) for the same company is the exact same posting
    if (candidateUrl && existingUrl && candidateUrl === existingUrl && candidateCompany === existingCompany) {
      return app;
    }

    // Same company + same title where at least one record is missing a URL -> duplicate
    // If BOTH have distinct non-empty URLs (e.g. different req IDs at same company), do NOT merge!
    if (
      candidateCompany === existingCompany &&
      candidateTitle === existingTitle &&
      (!candidateUrl || !existingUrl)
    ) {
      return app;
    }
  }

  return null;
}

// ============================================================================
// Dashboard & Analytics Real-Data Pipeline Metrics
// ============================================================================

export interface PipelineMetrics {
  totalDiscovered: number;
  shortlistedJobs: number;
  submitted: number;
  acknowledged: number;
  assessments: number;
  interviews: number;
  offers: number;
  rejections: number;
  pending: number;
  appToInterviewRate: number;
  interviewToOfferRate: number;
}

const SUBMITTED_STATUS_SET = new Set<ApplicationStatus>([
  'APPLIED',
  'APPLICATION_RECEIVED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'SELECTED',
  'REJECTED',
  'NO_RESPONSE',
]);

const ACKNOWLEDGED_STATUS_SET = new Set<ApplicationStatus>([
  'APPLICATION_RECEIVED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'SELECTED',
  'REJECTED',
]);

const PENDING_STATUS_SET = new Set<ApplicationStatus>([
  'DISCOVERED',
  'SHORTLISTED',
  'RESUME_GENERATED',
  'READY_TO_APPLY',
  'APPLIED',
  'APPLICATION_RECEIVED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
]);

export function computePipelineMetrics(
  discoveredJobs: DiscoveredJobDoc[],
  applications: ApplicationDoc[]
): PipelineMetrics {
  const totalDiscovered = discoveredJobs.length;
  const shortlistedJobs = discoveredJobs.filter((j) => j.isShortlisted).length;
  const normalizedApps = applications.map((a) => normalizeLegacyStatus(a.status));

  const submitted = normalizedApps.filter((st) => SUBMITTED_STATUS_SET.has(st)).length;
  const acknowledged = normalizedApps.filter((st) => ACKNOWLEDGED_STATUS_SET.has(st)).length;
  const assessments = normalizedApps.filter((st) => st === 'ASSESSMENT').length;
  const interviews = normalizedApps.filter(
    (st) => st === 'INTERVIEW_SCHEDULED' || st === 'INTERVIEW_COMPLETED' || st === 'SELECTED'
  ).length;
  const offers = normalizedApps.filter((st) => st === 'SELECTED').length;
  const rejections = normalizedApps.filter((st) => st === 'REJECTED').length;
  const pending = normalizedApps.filter((st) => PENDING_STATUS_SET.has(st)).length;

  const appToInterviewRate = submitted > 0 ? Math.round((interviews / submitted) * 100) : 0;
  const interviewToOfferRate = interviews > 0 ? Math.round((offers / interviews) * 100) : 0;

  return {
    totalDiscovered,
    shortlistedJobs,
    submitted,
    acknowledged,
    assessments,
    interviews,
    offers,
    rejections,
    pending,
    appToInterviewRate,
    interviewToOfferRate,
  };
}

// ============================================================================
// Email Classification -> Application Status Precedence & Safety Guard
// ============================================================================

export function mapEmailCategoryToStatus(category: EmailCategory): ApplicationStatus | null {
  // Never map confirmation/received emails to APPLIED — preserve submission vs acknowledgement
  switch (category) {
    case 'Application Confirmation':
    case 'Application Received':
      return 'APPLICATION_RECEIVED';
    case 'Assessment Invitation':
      return 'ASSESSMENT';
    case 'Interview Invitation':
    case 'Interview Scheduled':
    case 'Interview Rescheduled':
      return 'INTERVIEW_SCHEDULED';
    case 'Shortlisting':
      return 'SHORTLISTED';
    case 'Offer Letter':
      return 'SELECTED';
    case 'Rejection':
      return 'REJECTED';
    default:
      return null;
  }
}

const STAGE_PROGRESS_RANK: Record<ApplicationStatus, number> = {
  DISCOVERED: 10,
  SHORTLISTED: 20,
  RESUME_GENERATED: 30,
  READY_TO_APPLY: 40,
  APPLIED: 50,
  APPLICATION_RECEIVED: 60,
  ASSESSMENT: 70,
  INTERVIEW_SCHEDULED: 80,
  INTERVIEW_COMPLETED: 85,
  NO_RESPONSE: 55,
  SELECTED: 100,
  REJECTED: 95,
  WITHDRAWN: 95,
};

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().getTime();
  }
  return 0;
}

export function canEmailUpdateApplicationStatus(
  app: ApplicationDoc,
  appHistory: ApplicationHistoryDoc[],
  proposedStatus: ApplicationStatus,
  emailReceivedAt: string
): { allowed: boolean; reason?: string } {
  const currentStatus = normalizeLegacyStatus(app.status);

  if (proposedStatus === 'APPLIED') {
    return {
      allowed: false,
      reason: 'Emails never mark an application as APPLIED; explicit user submission confirmation is required.',
    };
  }

  if (currentStatus === proposedStatus) {
    return { allowed: false, reason: 'Application is already in this status.' };
  }

  // Never automatically overwrite terminal user-confirmed outcomes
  if (currentStatus === 'SELECTED' || currentStatus === 'WITHDRAWN') {
    return {
      allowed: false,
      reason: `Current status ${currentStatus} is terminal and will not be overwritten automatically.`,
    };
  }

  // Prevent older emails from overwriting newer manual updates
  const emailMs = Date.parse(emailReceivedAt) || 0;
  const latestManualMs = appHistory
    .filter((h) => h.applicationId === app.id && h.source === 'MANUAL')
    .reduce((max, h) => Math.max(max, toMillis(h.createdAt)), 0);

  if (emailMs > 0 && latestManualMs > emailMs + 60_000) {
    return {
      allowed: false,
      reason: 'A newer user-confirmed status update exists; email routed to manual review.',
    };
  }

  // Prevent stage regression (e.g., delayed confirmation email overwriting ASSESSMENT or INTERVIEW_SCHEDULED)
  const currentRank = STAGE_PROGRESS_RANK[currentStatus] ?? 0;
  const proposedRank = STAGE_PROGRESS_RANK[proposedStatus] ?? 0;
  if (proposedRank < currentRank) {
    return {
      allowed: false,
      reason: `Email status ${proposedStatus} precedes current stage ${currentStatus}; requires manual confirmation.`,
    };
  }

  return { allowed: true };
}

// ============================================================================
// Timezone-Safe Date Formatting & CSV Formula-Injection Neutralization
// ============================================================================

const YMD_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FORMULA_TRIGGER_REGEX = /^[\s]*[=+\-@\t\r]/;

export function getLocalDateYmd(dateInput: Date = new Date()): string {
  const y = dateInput.getFullYear();
  const m = String(dateInput.getMonth() + 1).padStart(2, '0');
  const d = String(dateInput.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalDateOffsetYmd(offsetDays: number, baseDate: Date = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays);
  return getLocalDateYmd(d);
}

export function formatIsoDateSafe(ts: unknown): string {
  if (!ts) return '';
  if (typeof ts === 'string') {
    const trimmed = ts.trim();
    if (!trimmed) return '';
    // Preserve calendar YYYY-MM-DD strings verbatim so they never shift across timezones
    if (YMD_ONLY_REGEX.test(trimmed)) {
      return trimmed;
    }
    const ymdPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (ymdPrefix) {
      return ymdPrefix[1];
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return getLocalDateYmd(new Date(parsed));
    }
    return trimmed.slice(0, 10);
  }
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return getLocalDateYmd((ts as { toDate: () => Date }).toDate());
  }
  if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
    return getLocalDateYmd(ts);
  }
  return '';
}

export function formatDisplayDate(ts: unknown, fallback = '—'): string {
  const formatted = formatIsoDateSafe(ts);
  return formatted || fallback;
}

export function parseDateToLocalEpochMs(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const trimmed = dateStr.trim();
  if (YMD_ONLY_REGEX.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0).getTime();
  }
  return Date.parse(trimmed) || 0;
}

export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  // Normalize CRLF/CR inside cells to LF so row delimiters remain consistent
  str = str.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (FORMULA_TRIGGER_REGEX.test(str) || str.startsWith('\t') || str.startsWith('\r')) {
    str = `'${str}`;
  }

  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildApplicationsCsv(applications: ApplicationDoc[]): string {
  const headers = [
    'Company',
    'Job Title',
    'Location',
    'Platform',
    'Match Score',
    'Resume Version',
    'Application Date',
    'Current Status',
    'Last Email Received',
    'Last Updated',
    'Application Reference',
    'Application URL',
    'Notes',
  ];

  const rows = applications.map((a) =>
    [
      a.company,
      a.jobTitle,
      a.location,
      a.platform || 'Other',
      `${Math.round(a.matchScore)}%`,
      a.resumeVersionLabel || 'Master Resume',
      formatIsoDateSafe(a.applicationDate),
      normalizeLegacyStatus(a.status),
      formatIsoDateSafe(a.lastEmailReceivedAt),
      formatIsoDateSafe(a.updatedAt),
      a.applicationReference || '',
      a.applicationUrl || '',
      a.notes || '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}
