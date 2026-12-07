import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import multer from 'multer';
import mammoth from 'mammoth';
import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import {
  computeApplicationFingerprint,
  normalizeCompanyName,
  normalizeJobTitle,
  normalizeJobUrl,
} from './src/lib/applicationUtils.ts';
import {
  enforceResumeFactualIntegrity,
  SlidingWindowRateLimiter,
} from './src/lib/resumeIntegrity.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Load public Firebase config so server can verify Firebase ID tokens via Identity Toolkit
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  apiKey: string;
  projectId: string;
};

// Shared Gemini client (server-side only, User-Agent header per SDK telemetry policy)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const GEMINI_MODEL = 'gemini-4-hydrogen';

// ============================================================================
// Upstream Fetch Timeout & Gemini Retry + Timeout Wrapper
// ============================================================================
async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxRetries = 2, timeoutMs = 45_000): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(fn(), timeoutMs, 'AI generation request');
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('429') || msg.includes('503') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('UNAVAILABLE');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

// ============================================================================
// Per-User Sliding-Window Rate Limiting Middleware
// ============================================================================
const heavyAiLimiter = new SlidingWindowRateLimiter({ windowMs: 5 * 60_000, maxRequests: 12 });
const lightAiLimiter = new SlidingWindowRateLimiter({ windowMs: 5 * 60_000, maxRequests: 25 });
const gmailSyncLimiter = new SlidingWindowRateLimiter({ windowMs: 5 * 60_000, maxRequests: 6 });

function createUserRateLimitMiddleware(limiter: SlidingWindowRateLimiter, scopeLabel: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const key = `${scopeLabel}:${req.authUser?.uid || req.ip || 'anonymous'}`;
    const decision = limiter.check(key);
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      res.status(429).json({
        error: `Too many ${scopeLabel} requests. Please wait ${decision.retryAfterSeconds} seconds before trying again.`,
      });
      return;
    }
    next();
  };
}

const rateLimitHeavyAi = createUserRateLimitMiddleware(heavyAiLimiter, 'AI processing');
const rateLimitLightAi = createUserRateLimitMiddleware(lightAiLimiter, 'AI analysis');
const rateLimitGmailSync = createUserRateLimitMiddleware(gmailSyncLimiter, 'Gmail sync');

// ============================================================================
// Firebase Auth Verification Middleware (No IAM Admin SDK needed)
// ============================================================================
interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken || idToken.length > 4096) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }

    const verifyRes = await fetchWithTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      10_000
    );

    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Your session expired or is invalid. Please sign in again.' });
      return;
    }

    const data = (await verifyRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.email || !user.emailVerified) {
      res.status(403).json({ error: 'A verified account email is required to access this endpoint.' });
      return;
    }

    req.authUser = {
      uid: user.localId,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
    };
    next();
  } catch {
    console.error('Auth verification error: failed to reach Identity Toolkit');
    res.status(500).json({ error: 'Unable to verify authentication session.' });
  }
}

function sendSafeApiError(res: Response, err: unknown, fallbackMessage: string, contextLabel: string): void {
  if (err instanceof z.ZodError) {
    const firstIssue = err.issues[0];
    const pathLabel = firstIssue?.path?.length ? `${firstIssue.path.join('.')}: ` : '';
    res.status(400).json({
      error: `Invalid request data (${pathLabel}${firstIssue?.message || 'validation failed'}).`,
    });
    return;
  }
  if (err instanceof multer.MulterError) {
    res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the 8 MB limit.' : 'Invalid file upload payload.',
    });
    return;
  }
  const safeDetail = err instanceof Error ? err.message.replace(/key=[^&\s]+/gi, 'key=[REDACTED]') : 'Internal error';
  console.error(`${contextLabel}:`, safeDetail.slice(0, 300));
  res.status(500).json({ error: fallbackMessage });
}

// ============================================================================
// SSRF Protection for Permitted Public Job Source URLs
// ============================================================================
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    );
  }
  return true;
}

const RESTRICTED_SCRAPE_DOMAINS = [
  'linkedin.com',
  'www.linkedin.com',
  'naukri.com',
  'www.naukri.com',
  'indeed.com',
  'www.indeed.com',
  'in.indeed.com',
  'glassdoor.com',
  'www.glassdoor.com',
];

async function validatePublicFetchUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; restrictedPlatform?: boolean; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Please enter a valid http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// URLs are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { ok: false, reason: 'Private or local network URLs are not permitted.' };
  }

  if (RESTRICTED_SCRAPE_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
    return {
      ok: false,
      restrictedPlatform: true,
      reason: `${parsed.hostname} restricts automated scraping and login walls. CareerPilot AI respects platform policies—open the listing directly, paste the job description below, or use a public career feed (Greenhouse, Lever, Ashby, Remotive, Arbeitnow, or a public company career page).`,
    };
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, reason: 'Private IP addresses are not permitted.' };
    }
  } else {
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
        return { ok: false, reason: 'Target host resolved to a restricted network address.' };
      }
    } catch {
      return { ok: false, reason: 'Could not resolve the target website host.' };
    }
  }

  return { ok: true, url: parsed };
}

// ============================================================================
// Zod Schemas to Validate Gemini Output Before Returning to Client
// ============================================================================
const StructuredResumeSchema = z.object({
  personalInfo: z.object({
    fullName: z.string().max(140).default(''),
    email: z.string().max(254).default(''),
    phone: z.string().max(40).default(''),
    location: z.string().max(160).default(''),
    linkedinUrl: z.string().max(500).default(''),
    portfolioUrl: z.string().max(500).default(''),
    headline: z.string().max(240).default(''),
  }),
  summary: z.string().max(4000).default(''),
  workExperience: z.array(
    z.object({
      company: z.string().max(160),
      role: z.string().max(160),
      location: z.string().max(160).default(''),
      startDate: z.string().max(60).default(''),
      endDate: z.string().max(60).default(''),
      bullets: z.array(z.string().max(800)).max(20).default([]),
    })
  ).max(25).default([]),
  technicalSkills: z.array(z.string().max(100)).max(100).default([]),
  projects: z.array(
    z.object({
      name: z.string().max(180),
      description: z.string().max(1000).default(''),
      technologies: z.array(z.string().max(80)).max(25).default([]),
      link: z.string().max(500).optional().default(''),
      highlights: z.array(z.string().max(800)).max(15).default([]),
    })
  ).max(25).default([]),
  education: z.array(
    z.object({
      institution: z.string().max(180),
      degree: z.string().max(180).default(''),
      field: z.string().max(180).default(''),
      startDate: z.string().max(60).default(''),
      endDate: z.string().max(60).default(''),
      gpa: z.string().max(40).optional().default(''),
    })
  ).max(15).default([]),
  certifications: z.array(
    z.object({
      name: z.string().max(200),
      issuer: z.string().max(160).default(''),
      date: z.string().max(60).default(''),
    })
  ).max(30).default([]),
  achievements: z.array(z.string().max(500)).max(30).default([]),
  publicationsAndPatents: z.array(
    z.object({
      title: z.string().max(300),
      venue: z.string().max(200).default(''),
      date: z.string().max(60).default(''),
      url: z.string().max(500).optional().default(''),
    })
  ).max(25).default([]),
});

const OptimizationResponseSchema = z.object({
  compatibilityScore: z.number().min(0).max(100),
  matchedKeywords: z.array(z.string().max(100)).max(80),
  missingSkills: z.array(z.string().max(100)).max(80),
  relevantExperience: z.array(z.string().max(400)).max(40),
  modifications: z.array(
    z.object({
      section: z.string().max(120),
      before: z.string().max(1200),
      after: z.string().max(1200),
      reason: z.string().max(600),
    })
  ).max(60),
  optimizedResume: StructuredResumeSchema,
  coverLetter: z.string().max(15000),
  formResponses: z.array(
    z.object({
      question: z.string().max(300),
      answer: z.string().max(1500),
    })
  ).max(15),
});

const ExtractedJobSchema = z.object({
  title: z.string().max(200),
  company: z.string().max(160),
  location: z.string().max(160).default('Not specified'),
  workMode: z.string().max(40).default('Not specified'),
  employmentType: z.string().max(60).default('Full-time'),
  experienceRequired: z.string().max(120).default('Not specified'),
  salaryRange: z.string().max(120).default('Not disclosed'),
  description: z.string().max(40000),
  requiredSkills: z.array(z.string().max(80)).max(60).default([]),
  preferredSkills: z.array(z.string().max(80)).max(60).default([]),
  applicationUrl: z.string().max(1000).default(''),
  postedDate: z.string().max(64).default(''),
});

const JobMatchSchema = z.object({
  overallScore: z.number().min(0).max(100),
  skillScore: z.number().min(0).max(100),
  experienceScore: z.number().min(0).max(100),
  qualificationScore: z.number().min(0).max(100),
  locationScore: z.number().min(0).max(100),
  matchedSkills: z.array(z.string().max(80)).max(60),
  missingSkills: z.array(z.string().max(80)).max(60),
  explanation: z.string().max(2000),
  recommendations: z.array(z.string().max(300)).max(20),
});

const EMAIL_CATEGORY_LIST = [
  'Application Confirmation',
  'Application Received',
  'Assessment Invitation',
  'Interview Invitation',
  'Interview Scheduled',
  'Interview Rescheduled',
  'Rejection',
  'Shortlisting',
  'Offer Letter',
  'Additional Information Required',
  'Other Recruitment Communication',
] as const;

const EmailClassificationSchema = z.object({
  isRecruitmentRelated: z.boolean(),
  category: z.enum(EMAIL_CATEGORY_LIST),
  extractedCompany: z.string().max(160),
  extractedJobTitle: z.string().max(200),
  applicationReference: z.string().max(120),
  detectedStatus: z.string().max(60),
  interviewDate: z.string().max(120),
  importantInstructions: z.string().max(2000),
  matchedApplicationId: z.string().max(128),
  matchConfidence: z.number().min(0).max(100),
  needsManualConfirmation: z.boolean(),
});

const InterviewPrepSchema = z.object({
  technicalQuestions: z.array(
    z.object({
      question: z.string().max(500),
      focusArea: z.string().max(120),
      suggestedAnswer: z.string().max(2000),
    })
  ).max(30),
  hrQuestions: z.array(
    z.object({
      question: z.string().max(500),
      focusArea: z.string().max(120),
      suggestedAnswer: z.string().max(2000),
    })
  ).max(30),
  jdQuestions: z.array(
    z.object({
      question: z.string().max(500),
      focusArea: z.string().max(120),
      suggestedAnswer: z.string().max(2000),
    })
  ).max(30),
  resumeQuestions: z.array(
    z.object({
      question: z.string().max(500),
      focusArea: z.string().max(120),
      suggestedAnswer: z.string().max(2000),
    })
  ).max(30),
  preparationTopics: z.array(z.string().max(200)).max(25).default([]),
  companyNotes: z.string().max(10000),
});

// ============================================================================
// Multer Upload Configuration (Validated PDF, DOCX, TXT up to 8 MB)
// ============================================================================
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

function validateFileBuffer(file: Express.Multer.File): { ok: true; fileType: 'pdf' | 'docx' | 'txt' } | { ok: false; error: string } {
  const ext = path.extname(file.originalname).toLowerCase();
  const buf = file.buffer;
  if (!buf || buf.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }

  // PDF magic bytes: %PDF-
  if (ext === '.pdf' || file.mimetype === 'application/pdf') {
    const header = buf.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      return { ok: false, error: 'File does not have a valid PDF signature.' };
    }
    return { ok: true, fileType: 'pdf' };
  }

  // DOCX magic bytes: PK\x03\x04 (ZIP container)
  if (
    ext === '.docx' ||
    file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
      return { ok: false, error: 'File does not have a valid DOCX archive signature.' };
    }
    return { ok: true, fileType: 'docx' };
  }

  if (ext === '.txt' || file.mimetype === 'text/plain') {
    return { ok: true, fileType: 'txt' };
  }

  return { ok: false, error: 'Unsupported file format. Please upload a PDF, DOCX, or TXT resume.' };
}

function safeParseJson<T>(raw: string | undefined, fallbackMsg: string): T {
  if (!raw) throw new Error(fallbackMsg);
  const trimmed = raw.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  return JSON.parse(trimmed) as T;
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf-8');
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractEmailBody(payload?: GmailPayloadPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts && payload.parts.length > 0) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractEmailBody(part);
      if (nested) return nested;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data).replace(/<[^>]+>/g, ' ');
  }
  return '';
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// Express App Initialization
// ============================================================================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

// Strict same-origin / allowed-origin check for API routes (never wildcard '*' on authenticated endpoints)
const configuredAppOrigin = (() => {
  try {
    return process.env.APP_URL ? new URL(process.env.APP_URL).origin : '';
  } catch {
    return '';
  }
})();

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  const origin = req.headers.origin;
  if (origin) {
    const hostHeader = req.headers.host || '';
    const sameHostHttp = `http://${hostHeader}`;
    const sameHostHttps = `https://${hostHeader}`;
    const isAllowed =
      origin === sameHostHttp ||
      origin === sameHostHttps ||
      (configuredAppOrigin && origin === configuredAppOrigin);

    if (!isAllowed) {
      res.status(403).json({ error: 'Cross-origin API requests from untrusted origins are not permitted.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Gmail-Access-Token');
    res.status(204).end();
    return;
  }
  next();
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'CareerPilot AI' });
});

// Application fingerprint validation helper (authenticated)
app.post('/api/applications/fingerprint', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const schema = z.object({
      company: z.string().min(1).max(160),
      jobTitle: z.string().min(1).max(200),
      applicationUrl: z.string().max(1000).optional().default(''),
    });
    const input = schema.parse(req.body);
    res.json({
      userId: req.authUser!.uid,
      normalizedCompany: normalizeCompanyName(input.company),
      normalizedJobTitle: normalizeJobTitle(input.jobTitle),
      normalizedUrl: normalizeJobUrl(input.applicationUrl),
      fingerprint: computeApplicationFingerprint(input.company, input.jobTitle, input.applicationUrl),
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to compute application fingerprint.', 'Fingerprint error');
  }
});

// 1. Resume Upload & Structured Extraction (PDF, DOCX, TXT)
app.post('/api/resume/extract', requireFirebaseAuth, rateLimitHeavyAi, upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    let rawText = '';
    let fileType: 'pdf' | 'docx' | 'txt' = 'txt';
    let fileName = 'pasted-resume.txt';
    let pdfInlineData: { mimeType: string; data: string } | null = null;

    if (req.file) {
      const check = validateFileBuffer(req.file);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      fileType = check.fileType;
      fileName = req.file.originalname.slice(0, 255);

      if (fileType === 'docx') {
        const result = await mammoth.extractRawText({ buffer: req.file.buffer });
        rawText = result.value.trim();
        if (!rawText) {
          res.status(400).json({ error: 'No readable text could be extracted from this DOCX file.' });
          return;
        }
      } else if (fileType === 'txt') {
        rawText = req.file.buffer.toString('utf-8').trim();
        if (!rawText) {
          res.status(400).json({ error: 'The uploaded text resume is empty.' });
          return;
        }
      } else {
        // PDF: let Gemini read the PDF directly for maximum layout fidelity
        pdfInlineData = {
          mimeType: 'application/pdf',
          data: req.file.buffer.toString('base64'),
        };
      }
    } else if (typeof req.body?.rawText === 'string' && req.body.rawText.trim().length > 20) {
      rawText = req.body.rawText.trim().slice(0, 120000);
      fileName = typeof req.body.fileName === 'string' ? req.body.fileName.slice(0, 255) : 'resume.txt';
    } else {
      res.status(400).json({ error: 'Please upload a PDF/DOCX resume file or provide resume text.' });
      return;
    }

    const extractPrompt = `You are a precision resume parser for CareerPilot AI.
Extract EVERY factual detail from the provided resume into structured JSON.
STRICT RULES:
- Never invent, infer, or fabricate skills, dates, companies, degrees, or achievements.
- Preserve exact company names, job titles, employment dates, metrics, and wording.
- If a section is absent in the resume, return an empty array or empty string.
- Also include "rawText" containing the full plain-text transcription of the resume (if the input was a PDF, transcribe all readable text faithfully).`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        rawText: { type: Type.STRING },
        structuredData: {
          type: Type.OBJECT,
          properties: {
            personalInfo: {
              type: Type.OBJECT,
              properties: {
                fullName: { type: Type.STRING },
                email: { type: Type.STRING },
                phone: { type: Type.STRING },
                location: { type: Type.STRING },
                linkedinUrl: { type: Type.STRING },
                portfolioUrl: { type: Type.STRING },
                headline: { type: Type.STRING },
              },
              required: ['fullName', 'email', 'phone', 'location', 'linkedinUrl', 'portfolioUrl', 'headline'],
            },
            summary: { type: Type.STRING },
            workExperience: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  company: { type: Type.STRING },
                  role: { type: Type.STRING },
                  location: { type: Type.STRING },
                  startDate: { type: Type.STRING },
                  endDate: { type: Type.STRING },
                  bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['company', 'role', 'location', 'startDate', 'endDate', 'bullets'],
              },
            },
            technicalSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
            projects: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  description: { type: Type.STRING },
                  technologies: { type: Type.ARRAY, items: { type: Type.STRING } },
                  link: { type: Type.STRING },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['name', 'description', 'technologies', 'highlights'],
              },
            },
            education: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  institution: { type: Type.STRING },
                  degree: { type: Type.STRING },
                  field: { type: Type.STRING },
                  startDate: { type: Type.STRING },
                  endDate: { type: Type.STRING },
                  gpa: { type: Type.STRING },
                },
                required: ['institution', 'degree', 'field', 'startDate', 'endDate'],
              },
            },
            certifications: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  issuer: { type: Type.STRING },
                  date: { type: Type.STRING },
                },
                required: ['name', 'issuer', 'date'],
              },
            },
            achievements: { type: Type.ARRAY, items: { type: Type.STRING } },
            publicationsAndPatents: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  venue: { type: Type.STRING },
                  date: { type: Type.STRING },
                  url: { type: Type.STRING },
                },
                required: ['title', 'venue', 'date'],
              },
            },
          },
          required: [
            'personalInfo',
            'summary',
            'workExperience',
            'technicalSkills',
            'projects',
            'education',
            'certifications',
            'achievements',
            'publicationsAndPatents',
          ],
        },
      },
      required: ['rawText', 'structuredData'],
    };

    const contents = pdfInlineData
      ? {
          parts: [
            { inlineData: pdfInlineData },
            { text: extractPrompt },
          ],
        }
      : `${extractPrompt}\n\nRESUME TEXT:\n${rawText}`;

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      })
    );

    const parsed = safeParseJson<{ rawText?: string; structuredData: unknown }>(
      aiResponse.text,
      'Gemini returned an empty extraction response.'
    );
    const validatedStructured = StructuredResumeSchema.parse(parsed.structuredData);
    const finalRawText = (rawText || parsed.rawText || JSON.stringify(validatedStructured)).slice(0, 120000);

    res.json({
      fileName,
      fileType,
      rawText: finalRawText,
      structuredData: validatedStructured,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to extract resume.', 'Resume extraction error');
  }
});

// 2. AI Resume Optimization Agent (Strict Factual Accuracy)
app.post('/api/resume/optimize', requireFirebaseAuth, rateLimitHeavyAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      masterResume: StructuredResumeSchema,
      jobDescription: z.string().min(30).max(40000),
      company: z.string().min(1).max(160),
      jobTitle: z.string().min(1).max(160),
      jobUrl: z.string().max(1000).optional().default(''),
    });
    const input = bodySchema.parse(req.body);

    const systemInstruction = `You are the CareerPilot AI Resume Optimization Agent.
STRICT ACCURACY RULES (ZERO EXCEPTIONS):
1. NEVER invent professional experience, roles, projects, or metrics.
2. NEVER fabricate technical skills or claim proficiency in a technology not evidenced in the Master Resume.
3. NEVER alter company names, job titles, employment dates, degrees, institutions, certifications, or factual achievements.
4. NEVER insert a job-description keyword into the optimized resume unless the candidate genuinely has relevant experience or knowledge in the Master Resume. Put all genuinely absent skills into "missingSkills" instead.
5. Every modification MUST be transparently recorded in the "modifications" array with exact before/after text and factual justification.
6. Reorder technicalSkills and prioritize projects strictly by relevance to the target job description.
7. Rewrite the summary and sharpen experience bullets for ATS clarity using ONLY truthful facts from the Master Resume.
8. Generate a tailored, natural, factual cover letter and 4-6 concise application form Q&A responses grounded strictly in the Master Resume.`;

    const prompt = `TARGET ROLE: ${input.jobTitle} at ${input.company}
JOB URL: ${input.jobUrl || 'Not provided'}

JOB DESCRIPTION:
${input.jobDescription}

CANDIDATE MASTER RESUME (ABSOLUTE SOURCE OF TRUTH):
${JSON.stringify(input.masterResume)}`;

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              compatibilityScore: { type: Type.NUMBER },
              matchedKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              relevantExperience: { type: Type.ARRAY, items: { type: Type.STRING } },
              modifications: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    section: { type: Type.STRING },
                    before: { type: Type.STRING },
                    after: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['section', 'before', 'after', 'reason'],
                },
              },
              optimizedResume: {
                type: Type.OBJECT,
                properties: {
                  personalInfo: {
                    type: Type.OBJECT,
                    properties: {
                      fullName: { type: Type.STRING },
                      email: { type: Type.STRING },
                      phone: { type: Type.STRING },
                      location: { type: Type.STRING },
                      linkedinUrl: { type: Type.STRING },
                      portfolioUrl: { type: Type.STRING },
                      headline: { type: Type.STRING },
                    },
                    required: ['fullName', 'email', 'phone', 'location', 'linkedinUrl', 'portfolioUrl', 'headline'],
                  },
                  summary: { type: Type.STRING },
                  workExperience: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        company: { type: Type.STRING },
                        role: { type: Type.STRING },
                        location: { type: Type.STRING },
                        startDate: { type: Type.STRING },
                        endDate: { type: Type.STRING },
                        bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['company', 'role', 'location', 'startDate', 'endDate', 'bullets'],
                    },
                  },
                  technicalSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
                  projects: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        description: { type: Type.STRING },
                        technologies: { type: Type.ARRAY, items: { type: Type.STRING } },
                        link: { type: Type.STRING },
                        highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['name', 'description', 'technologies', 'highlights'],
                    },
                  },
                  education: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        institution: { type: Type.STRING },
                        degree: { type: Type.STRING },
                        field: { type: Type.STRING },
                        startDate: { type: Type.STRING },
                        endDate: { type: Type.STRING },
                        gpa: { type: Type.STRING },
                      },
                      required: ['institution', 'degree', 'field', 'startDate', 'endDate'],
                    },
                  },
                  certifications: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        issuer: { type: Type.STRING },
                        date: { type: Type.STRING },
                      },
                      required: ['name', 'issuer', 'date'],
                    },
                  },
                  achievements: { type: Type.ARRAY, items: { type: Type.STRING } },
                  publicationsAndPatents: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        venue: { type: Type.STRING },
                        date: { type: Type.STRING },
                        url: { type: Type.STRING },
                      },
                      required: ['title', 'venue', 'date'],
                    },
                  },
                },
                required: [
                  'personalInfo',
                  'summary',
                  'workExperience',
                  'technicalSkills',
                  'projects',
                  'education',
                  'certifications',
                  'achievements',
                  'publicationsAndPatents',
                ],
              },
              coverLetter: { type: Type.STRING },
              formResponses: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    answer: { type: Type.STRING },
                  },
                  required: ['question', 'answer'],
                },
              },
            },
            required: [
              'compatibilityScore',
              'matchedKeywords',
              'missingSkills',
              'relevantExperience',
              'modifications',
              'optimizedResume',
              'coverLetter',
              'formResponses',
            ],
          },
        },
      })
    );

    const parsed = safeParseJson<unknown>(aiResponse.text, 'Gemini failed to optimize resume.');
    const validated = OptimizationResponseSchema.parse(parsed);
    const { sanitized, integrityWarnings } = enforceResumeFactualIntegrity(input.masterResume, validated);
    res.json({
      ...sanitized,
      integrityWarnings,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to optimize resume.', 'Resume optimization error');
  }
});

// 3. Permitted Public Job Source Fetch & Extraction (SSRF-safe, Respects Auth/Platform Rules)
app.post('/api/jobs/fetch-source', requireFirebaseAuth, rateLimitLightAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      url: z.string().min(5).max(1000),
      platform: z.string().max(60).optional().default('Other'),
    });
    const input = bodySchema.parse(req.body);

    const urlCheck = await validatePublicFetchUrl(input.url);
    if (!urlCheck.ok) {
      res.status(urlCheck.restrictedPlatform ? 422 : 400).json({
        error: urlCheck.reason,
        restrictedPlatform: Boolean(urlCheck.restrictedPlatform),
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    let rawBody = '';
    let contentType = '';
    try {
      const fetchRes = await fetch(urlCheck.url.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'CareerPilotAI-PermittedFeedReader/1.0',
          Accept: 'application/json, application/rss+xml, application/xml, text/html, text/plain',
        },
        redirect: 'follow',
      });
      if (!fetchRes.ok) {
        res.status(422).json({
          error: `The target page returned HTTP ${fetchRes.status}. If it requires login or blocks automated fetches, copy and paste the job description directly instead.`,
        });
        return;
      }
      contentType = fetchRes.headers.get('content-type') || '';
      rawBody = (await fetchRes.text()).slice(0, 350000);
    } finally {
      clearTimeout(timer);
    }

    const cleanedText = contentType.includes('json') || contentType.includes('xml')
      ? rawBody.slice(0, 60000)
      : stripHtmlToText(rawBody).slice(0, 45000);

    if (cleanedText.length < 40) {
      res.status(422).json({
        error: 'Could not extract readable job listing content from this page (it may render dynamically behind client-side scripts or authentication). Please paste the job description directly.',
      });
      return;
    }

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Extract up to 8 real job listings found in this public career page / feed content from ${urlCheck.url.toString()}.
If the page is a single job posting, return an array of 1 job.
NEVER invent or fabricate jobs. If no real job listings are present in the text, return an empty array [].

CONTENT:
${cleanedText}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              jobs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    company: { type: Type.STRING },
                    location: { type: Type.STRING },
                    workMode: { type: Type.STRING },
                    employmentType: { type: Type.STRING },
                    experienceRequired: { type: Type.STRING },
                    salaryRange: { type: Type.STRING },
                    description: { type: Type.STRING },
                    requiredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
                    preferredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
                    applicationUrl: { type: Type.STRING },
                    postedDate: { type: Type.STRING },
                  },
                  required: ['title', 'company', 'location', 'description', 'requiredSkills'],
                },
              },
            },
            required: ['jobs'],
          },
        },
      })
    );

    const parsed = safeParseJson<{ jobs?: unknown[] }>(aiResponse.text, 'Failed to parse jobs from source.');
    const jobs = (parsed.jobs || [])
      .map((j) => {
        const result = ExtractedJobSchema.safeParse(j);
        if (!result.success) return null;
        return {
          ...result.data,
          applicationUrl: result.data.applicationUrl || urlCheck.url.toString(),
          platform: input.platform,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({ jobs });
  } catch (err) {
    sendSafeApiError(res, err, 'Unable to fetch public job source.', 'Job source fetch error');
  }
});

// 4. Parse User-Provided Job Description Text
app.post('/api/jobs/parse-text', requireFirebaseAuth, rateLimitLightAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      rawText: z.string().min(30).max(40000),
      applicationUrl: z.string().max(1000).optional().default(''),
      platform: z.string().max(60).optional().default('Other'),
    });
    const input = bodySchema.parse(req.body);

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Extract structured job posting information from the following job description text. Do not invent facts not present in the text.

JOB DESCRIPTION TEXT:
${input.rawText}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              company: { type: Type.STRING },
              location: { type: Type.STRING },
              workMode: { type: Type.STRING },
              employmentType: { type: Type.STRING },
              experienceRequired: { type: Type.STRING },
              salaryRange: { type: Type.STRING },
              description: { type: Type.STRING },
              requiredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              preferredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              applicationUrl: { type: Type.STRING },
              postedDate: { type: Type.STRING },
            },
            required: ['title', 'company', 'location', 'description', 'requiredSkills'],
          },
        },
      })
    );

    const parsed = safeParseJson<unknown>(aiResponse.text, 'Could not parse job description.');
    const validated = ExtractedJobSchema.parse(parsed);
    res.json({
      ...validated,
      description: validated.description || input.rawText,
      applicationUrl: input.applicationUrl || validated.applicationUrl,
      platform: input.platform,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to parse job description.', 'Parse job text error');
  }
});

// 5. Job Matching Engine
app.post('/api/jobs/match', requireFirebaseAuth, rateLimitLightAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      masterResume: StructuredResumeSchema,
      candidateProfile: z.object({
        preferredJobTitles: z.array(z.string()).default([]),
        preferredLocations: z.array(z.string()).default([]),
        workModes: z.array(z.string()).default([]),
        experienceLevel: z.string().optional().default(''),
        expectedSalary: z.string().optional().default(''),
        preferredIndustries: z.array(z.string()).default([]),
      }),
      job: z.object({
        title: z.string(),
        company: z.string(),
        location: z.string(),
        workMode: z.string().optional().default(''),
        employmentType: z.string().optional().default(''),
        experienceRequired: z.string().optional().default(''),
        description: z.string(),
        requiredSkills: z.array(z.string()).default([]),
      }),
    });
    const input = bodySchema.parse(req.body);

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Evaluate how well this candidate matches the job listing based strictly on the Master Resume and Candidate Preferences.
Calculate scores from 0 to 100 for:
- overallScore (weighted composite)
- skillScore (technical skill alignment)
- experienceScore (relevant years, responsibilities, seniority)
- qualificationScore (education, certifications, required qualifications)
- locationScore (location and remote/hybrid/onsite alignment)
Provide a clear, honest explanation of why this job does or does not match, list matchedSkills (strictly evidenced in resume) and missingSkills, plus 2-4 concrete recommendations.

CANDIDATE PREFERENCES:
${JSON.stringify(input.candidateProfile)}

MASTER RESUME:
${JSON.stringify(input.masterResume)}

JOB LISTING:
${JSON.stringify(input.job)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallScore: { type: Type.NUMBER },
              skillScore: { type: Type.NUMBER },
              experienceScore: { type: Type.NUMBER },
              qualificationScore: { type: Type.NUMBER },
              locationScore: { type: Type.NUMBER },
              matchedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              explanation: { type: Type.STRING },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'overallScore',
              'skillScore',
              'experienceScore',
              'qualificationScore',
              'locationScore',
              'matchedSkills',
              'missingSkills',
              'explanation',
              'recommendations',
            ],
          },
        },
      })
    );

    const parsed = safeParseJson<unknown>(aiResponse.text, 'Failed to evaluate job match.');
    const validated = JobMatchSchema.parse(parsed);
    res.json(validated);
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to score job match.', 'Job match error');
  }
});

// 6a. Gmail Connection Status Check (Validates Active Session OAuth Token)
app.get('/api/gmail/status', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const gmailToken = req.headers['x-gmail-access-token'];
    if (typeof gmailToken !== 'string' || !gmailToken.trim()) {
      res.json({
        connected: false,
        email: '',
        needsGmailReconnect: true,
      });
      return;
    }

    const profileRes = await fetchWithTimeout(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      { headers: { Authorization: `Bearer ${gmailToken.trim()}` } },
      12_000
    );
    if (profileRes.status === 401 || profileRes.status === 403) {
      res.json({
        connected: false,
        email: '',
        needsGmailReconnect: true,
        reason: 'Gmail OAuth token expired or revoked.',
      });
      return;
    }
    if (!profileRes.ok) {
      res.status(502).json({ error: `Gmail API status check failed (HTTP ${profileRes.status}).` });
      return;
    }
    const profile = (await profileRes.json()) as { emailAddress?: string; messagesTotal?: number };
    res.json({
      connected: true,
      email: profile.emailAddress || '',
      messagesTotal: profile.messagesTotal ?? 0,
      needsGmailReconnect: false,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Unable to verify Gmail connection status.', 'Gmail status error');
  }
});

// 6b. Gmail Disconnect & OAuth Token Revocation
app.post('/api/gmail/disconnect', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const gmailToken = req.headers['x-gmail-access-token'];
    let revokedAtGoogle = false;

    if (typeof gmailToken === 'string' && gmailToken.trim()) {
      const revokeRes = await fetchWithTimeout(
        'https://oauth2.googleapis.com/revoke',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: gmailToken.trim() }).toString(),
        },
        10_000
      );
      // Google returns 200 on success, 400 if token already expired/revoked
      revokedAtGoogle = revokeRes.ok;
    }

    res.json({
      disconnected: true,
      revokedAtGoogle,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to revoke Gmail token.', 'Gmail disconnect error');
  }
});

// 6c. Gmail Integration & Email Intelligence Agent (Real Gmail API via OAuth Bearer Token + Pagination)
app.post('/api/gmail/sync', requireFirebaseAuth, rateLimitGmailSync, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const gmailToken = req.headers['x-gmail-access-token'];
    if (typeof gmailToken !== 'string' || !gmailToken.trim()) {
      res.status(401).json({
        error: 'Gmail access token is missing or expired. Please reconnect your Gmail account.',
        needsGmailReconnect: true,
      });
      return;
    }

    const bodySchema = z.object({
      existingMessageIds: z.array(z.string().max(128)).max(1500).default([]),
      applications: z.array(
        z.object({
          id: z.string().max(128),
          company: z.string().max(160),
          jobTitle: z.string().max(200),
          status: z.string().max(60),
          applicationReference: z.string().max(120).optional().default(''),
        })
      ).max(300).default([]),
      maxResults: z.number().int().min(1).max(30).optional().default(20),
      pageToken: z.string().max(256).optional(),
    });
    const input = bodySchema.parse(req.body);
    const existingSet = new Set(input.existingMessageIds);

    // Verify Gmail profile email
    const profileRes = await fetchWithTimeout(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      { headers: { Authorization: `Bearer ${gmailToken.trim()}` } },
      12_000
    );
    if (profileRes.status === 401 || profileRes.status === 403) {
      res.status(401).json({
        error: 'Gmail authorization expired or insufficient permissions. Please reconnect Gmail.',
        needsGmailReconnect: true,
      });
      return;
    }
    if (!profileRes.ok) {
      res.status(502).json({ error: `Gmail API profile error (HTTP ${profileRes.status}).` });
      return;
    }
    const gmailProfile = (await profileRes.json()) as { emailAddress?: string };

    // Query recruitment-related messages with pagination support
    const queryStr = encodeURIComponent(
      '(application OR interview OR recruiter OR assessment OR shortlisted OR "thank you for applying" OR "offer letter" OR "coding challenge" OR careers OR hiring) newer_than:180d'
    );
    const pageParam = input.pageToken ? `&pageToken=${encodeURIComponent(input.pageToken)}` : '';
    const listRes = await fetchWithTimeout(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${queryStr}&maxResults=${input.maxResults}${pageParam}`,
      { headers: { Authorization: `Bearer ${gmailToken.trim()}` } },
      12_000
    );
    if (listRes.status === 401 || listRes.status === 403) {
      res.status(401).json({
        error: 'Gmail authorization expired during sync. Please reconnect Gmail.',
        needsGmailReconnect: true,
      });
      return;
    }
    if (!listRes.ok) {
      res.status(502).json({ error: `Failed to list Gmail messages (HTTP ${listRes.status}).` });
      return;
    }
    const listData = (await listRes.json()) as {
      messages?: Array<{ id: string; threadId: string }>;
      nextPageToken?: string;
    };
    const candidates = (listData.messages || []).filter((m) => !existingSet.has(m.id)).slice(0, 12);

    if (candidates.length === 0) {
      res.json({
        gmailEmail: gmailProfile.emailAddress || '',
        scannedCount: (listData.messages || []).length,
        nextPageToken: listData.nextPageToken || null,
        newProcessed: [],
      });
      return;
    }

    // Fetch details for each unseen message
    const rawMessages: Array<{
      gmailMessageId: string;
      threadId: string;
      sender: string;
      subject: string;
      receivedAt: string;
      snippet: string;
      bodyPreview: string;
    }> = [];

    for (const msg of candidates) {
      const msgRes = await fetchWithTimeout(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msg.id)}?format=full`,
        { headers: { Authorization: `Bearer ${gmailToken.trim()}` } },
        12_000
      );
      if (!msgRes.ok) continue;
      const detail = (await msgRes.json()) as {
        id: string;
        threadId?: string;
        snippet?: string;
        internalDate?: string;
        payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
      };
      const headers = detail.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      const sender = getHeader('From').slice(0, 300) || 'Unknown Sender';
      const subject = getHeader('Subject').slice(0, 400) || '(No Subject)';
      const dateHeader = getHeader('Date');
      const receivedAt = detail.internalDate
        ? new Date(Number(detail.internalDate)).toISOString()
        : dateHeader
          ? new Date(dateHeader).toISOString()
          : new Date().toISOString();
      const bodyText = extractEmailBody(detail.payload).replace(/\s+/g, ' ').trim().slice(0, 3500);

      rawMessages.push({
        gmailMessageId: detail.id,
        threadId: detail.threadId || msg.threadId || '',
        sender,
        subject,
        receivedAt,
        snippet: (detail.snippet || '').slice(0, 2000),
        bodyPreview: bodyText || (detail.snippet || '').slice(0, 2000),
      });
    }

    // Classify all fetched emails in one structured Gemini call
    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `You are the CareerPilot AI Email Intelligence Agent.
Classify each email below.
CRITICAL RULES:
1. Set isRecruitmentRelated=false for newsletters, job alert digests, marketing emails, or unrelated personal emails.
2. For recruitment emails, pick the exact category from:
   ${EMAIL_CATEGORY_LIST.join(', ')}.
3. Match against the user's EXISTING APPLICATIONS using company name, job title, sender domain, application reference, and email context.
4. Set matchedApplicationId to the exact matching application "id", or "" if none matches.
5. Set matchConfidence (0-100). If matchConfidence < 80 or matchedApplicationId is empty, set needsManualConfirmation=true.
6. IMPORTANT STATUS DISTINCTION:
   - Never output detectedStatus = "APPLIED" merely because an application confirmation or acknowledgement email arrived!
   - For "Application Confirmation" or "Application Received", set detectedStatus = "APPLICATION_RECEIVED" (preserving the distinction between user submission and company acknowledgement).
   - For "Assessment Invitation", set detectedStatus = "ASSESSMENT".
   - For "Interview Invitation" / "Interview Scheduled" / "Interview Rescheduled", set detectedStatus = "INTERVIEW_SCHEDULED".
   - For "Offer Letter", set detectedStatus = "SELECTED".
   - For "Rejection", set detectedStatus = "REJECTED".
   - For "Shortlisting", set detectedStatus = "SHORTLISTED".
   - Otherwise set detectedStatus = "".

EXISTING APPLICATIONS:
${JSON.stringify(input.applications)}

EMAILS TO CLASSIFY (return array in the exact same order, with matching gmailMessageId):
${JSON.stringify(rawMessages)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              results: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    gmailMessageId: { type: Type.STRING },
                    isRecruitmentRelated: { type: Type.BOOLEAN },
                    category: { type: Type.STRING },
                    extractedCompany: { type: Type.STRING },
                    extractedJobTitle: { type: Type.STRING },
                    applicationReference: { type: Type.STRING },
                    detectedStatus: { type: Type.STRING },
                    interviewDate: { type: Type.STRING },
                    importantInstructions: { type: Type.STRING },
                    matchedApplicationId: { type: Type.STRING },
                    matchConfidence: { type: Type.NUMBER },
                    needsManualConfirmation: { type: Type.BOOLEAN },
                  },
                  required: [
                    'gmailMessageId',
                    'isRecruitmentRelated',
                    'category',
                    'extractedCompany',
                    'extractedJobTitle',
                    'applicationReference',
                    'detectedStatus',
                    'interviewDate',
                    'importantInstructions',
                    'matchedApplicationId',
                    'matchConfidence',
                    'needsManualConfirmation',
                  ],
                },
              },
            },
            required: ['results'],
          },
        },
      })
    );

    const parsed = safeParseJson<{ results?: Array<Record<string, unknown>> }>(
      aiResponse.text,
      'Failed to classify Gmail messages.'
    );

    const byId = new Map(rawMessages.map((m) => [m.gmailMessageId, m]));
    const newProcessed: Array<Record<string, unknown>> = [];

    for (const item of parsed.results || []) {
      const msgId = typeof item.gmailMessageId === 'string' ? item.gmailMessageId : '';
      const raw = byId.get(msgId);
      if (!raw) continue;

      const check = EmailClassificationSchema.safeParse(item);
      if (!check.success || !check.data.isRecruitmentRelated) continue;

      // Enforce status safety rule server-side: never emit APPLIED from email receipt
      let safeDetectedStatus = check.data.detectedStatus.trim().toUpperCase().replace(/\s+/g, '_');
      if (safeDetectedStatus === 'APPLIED') {
        safeDetectedStatus = 'APPLICATION_RECEIVED';
      } else if (safeDetectedStatus === 'INTERVIEW') {
        safeDetectedStatus = 'INTERVIEW_SCHEDULED';
      }

      const validAppIds = new Set(input.applications.map((a) => a.id));
      const matchedApplicationId = validAppIds.has(check.data.matchedApplicationId)
        ? check.data.matchedApplicationId
        : '';

      const needsManualConfirmation =
        check.data.needsManualConfirmation ||
        !matchedApplicationId ||
        check.data.matchConfidence < 80;

      newProcessed.push({
        gmailMessageId: raw.gmailMessageId,
        threadId: raw.threadId,
        sender: raw.sender,
        subject: raw.subject,
        receivedAt: raw.receivedAt,
        snippet: raw.snippet,
        bodyPreview: raw.bodyPreview,
        category: check.data.category,
        extractedCompany: check.data.extractedCompany,
        extractedJobTitle: check.data.extractedJobTitle,
        applicationReference: check.data.applicationReference,
        detectedStatus: safeDetectedStatus,
        interviewDate: check.data.interviewDate,
        importantInstructions: check.data.importantInstructions,
        matchedApplicationId,
        matchConfidence: check.data.matchConfidence,
        needsManualConfirmation,
      });
    }

    res.json({
      gmailEmail: gmailProfile.emailAddress || '',
      scannedCount: rawMessages.length,
      nextPageToken: listData.nextPageToken || null,
      newProcessed,
    });
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to synchronize Gmail.', 'Gmail sync error');
  }
});

// 7. Interview Preparation Generator (Available at both /api/interviewPrep and /api/interview/generate)
async function handleInterviewPrepGenerate(req: AuthenticatedRequest, res: Response) {
  try {
    const bodySchema = z.object({
      company: z.string().min(1).max(160),
      jobTitle: z.string().min(1).max(200),
      jobDescription: z.string().max(40000).optional().default(''),
      resume: StructuredResumeSchema,
    });
    const input = bodySchema.parse(req.body);

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Generate a comprehensive, tailored Interview Preparation Pack for ${input.jobTitle} at ${input.company}.
STRICT ACCURACY RULE: All suggested answers MUST be grounded strictly in the candidate's genuine experience, projects, and skills from the provided resume—never fabricate stories or skills.
Generate:
- 6 technicalQuestions
- 5 hrQuestions (behavioral & HR)
- 5 jdQuestions (based specifically on the job description)
- 5 resumeQuestions (deep-dive questions based on the candidate's resume projects/experience)
- 6-8 preparationTopics (focused study areas tailored to this role, tech stack, and company)
- companyNotes (focused preparation brief on role expectations, key themes, and questions to ask the interviewer)

JOB DESCRIPTION:
${input.jobDescription || 'Not provided; tailor using role title, company, and candidate resume.'}

CANDIDATE RESUME:
${JSON.stringify(input.resume)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              technicalQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    focusArea: { type: Type.STRING },
                    suggestedAnswer: { type: Type.STRING },
                  },
                  required: ['question', 'focusArea', 'suggestedAnswer'],
                },
              },
              hrQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    focusArea: { type: Type.STRING },
                    suggestedAnswer: { type: Type.STRING },
                  },
                  required: ['question', 'focusArea', 'suggestedAnswer'],
                },
              },
              jdQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    focusArea: { type: Type.STRING },
                    suggestedAnswer: { type: Type.STRING },
                  },
                  required: ['question', 'focusArea', 'suggestedAnswer'],
                },
              },
              resumeQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    focusArea: { type: Type.STRING },
                    suggestedAnswer: { type: Type.STRING },
                  },
                  required: ['question', 'focusArea', 'suggestedAnswer'],
                },
              },
              preparationTopics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              companyNotes: { type: Type.STRING },
            },
            required: [
              'technicalQuestions',
              'hrQuestions',
              'jdQuestions',
              'resumeQuestions',
              'preparationTopics',
              'companyNotes',
            ],
          },
        },
      })
    );

    const parsed = safeParseJson<unknown>(aiResponse.text, 'Failed to generate interview preparation.');
    const validated = InterviewPrepSchema.parse(parsed);
    res.json(validated);
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to generate interview preparation.', 'Interview prep error');
  }
}

app.post('/api/interviewPrep', requireFirebaseAuth, rateLimitHeavyAi, handleInterviewPrepGenerate);
app.post('/api/interview/generate', requireFirebaseAuth, rateLimitHeavyAi, handleInterviewPrepGenerate);

// 8. Mock Interview Answer Evaluation
app.post('/api/interview/mock-feedback', requireFirebaseAuth, rateLimitLightAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      company: z.string().min(1).max(160),
      jobTitle: z.string().min(1).max(200),
      question: z.string().min(5).max(800),
      userAnswer: z.string().min(5).max(5000),
      resumeSummary: z.string().max(4000).optional().default(''),
    });
    const input = bodySchema.parse(req.body);

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Evaluate this candidate's mock interview response for ${input.jobTitle} at ${input.company}.
Be constructive, specific, and realistic. Score from 0 to 100.

QUESTION: ${input.question}
CANDIDATE ANSWER: ${input.userAnswer}
CANDIDATE BACKGROUND SUMMARY: ${input.resumeSummary}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.NUMBER },
              feedback: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['score', 'feedback', 'strengths', 'improvements'],
          },
        },
      })
    );

    const parsed = safeParseJson<{
      score: number;
      feedback: string;
      strengths: string[];
      improvements: string[];
    }>(aiResponse.text, 'Failed to evaluate mock answer.');
    res.json(parsed);
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to evaluate mock response.', 'Mock feedback error');
  }
});

// 9. Follow-up Email Draft Generator (User-Controlled — Never Auto-Sent)
app.post('/api/reminders/draft-followup', requireFirebaseAuth, rateLimitLightAi, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const bodySchema = z.object({
      company: z.string().min(1).max(160),
      jobTitle: z.string().min(1).max(200),
      candidateName: z.string().max(140),
      status: z.string().max(60),
      applicationDate: z.string().max(64).optional().default(''),
      reminderType: z.string().max(60),
    });
    const input = bodySchema.parse(req.body);

    const aiResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Write a concise, professional follow-up email draft for ${input.candidateName || 'the candidate'} regarding their ${input.jobTitle} application at ${input.company}.
Current status: ${input.status}
Application date: ${input.applicationDate || 'recently'}
Reminder context: ${input.reminderType}
Return JSON with "subject" and "body". Keep it polite, brief (under 140 words), and ready for user review before manual sending.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING },
              body: { type: Type.STRING },
            },
            required: ['subject', 'body'],
          },
        },
      })
    );

    const parsed = safeParseJson<{ subject: string; body: string }>(aiResponse.text, 'Failed to draft follow-up.');
    res.json(parsed);
  } catch (err) {
    sendSafeApiError(res, err, 'Failed to draft follow-up email.', 'Follow-up draft error');
  }
});

// Sanitized API error middleware (catches Multer / malformed JSON errors without stack traces)
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Malformed JSON request body.' });
    return;
  }
  sendSafeApiError(res, err, 'An unexpected server error occurred.', 'Unhandled API error');
});

// ============================================================================
// Vite Dev Middleware or Static Production Build
// ============================================================================
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CareerPilot AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
