# CareerPilot AI

CareerPilot AI is a full-stack personal AI career platform for structured resume management, factual ATS resume optimization, compliant job discovery and compatibility scoring, user-controlled application tracking across a 13-stage lifecycle, read-only Gmail recruitment email intelligence, interview preparation with mock feedback, follow-up reminders, and real-time analytics.

---

## 1. Product Overview

- **Immutable Master Resume & Profile**: Upload PDF, DOCX, or TXT resumes (validated via server-side magic-byte inspection and an 8 MB limit), extract structured career JSON via Gemini, lock the original Master Resume against accidental overwrite or deletion, and manage multiple resume versions alongside candidate job preferences.
- **AI Resume Optimization Agent**: Compare any job description against your Master Resume, compute a compatibility score, identify matched keywords and genuinely missing skills, reorder skills and projects, sharpen bullets, generate a tailored cover letter and form Q&A responses, inspect a side-by-side modification diff, and export clean ATS-friendly PDF and DOCX files. A server-side factual integrity verifier locks employer names, roles, dates, institutions, degrees, certifications, publications, and grounded skills strictly to the Master Resume.
- **Compliant Job Discovery & Matching Engine**: Save job source URLs, fetch public non-restricted career pages (with SSRF protection blocking private/loopback IP ranges and explicit respect for restricted login-walled platforms), or paste job descriptions directly. Score compatibility across skills, experience, qualifications, and location.
- **Centralized 13-Stage Application Tracker**: Race-safe duplicate prevention using SHA-256 normalized fingerprints (`fp256_<64hex>`) and UID-bound deterministic Firestore transactions. Enforces explicit user confirmation before marking any role `APPLIED`, records immutable chronological status history (`MANUAL`, `GMAIL_AI`, `SYSTEM`), and exports RFC-4180 CSV with spreadsheet formula-injection protection.
- **Gmail Email Intelligence (Read-Only OAuth 2.0)**: Connects via client-side Google OAuth 2.0 (`gmail.readonly`), keeps access tokens strictly in memory during the session, supports clean revocation/disconnect, deduplicates messages transactionally by Gmail Message ID, classifies recruitment communications across 11 categories, routes uncertain or conflicting updates to a manual review queue, and protects newer manual and terminal statuses from overwrite.
- **Interview Prep, Follow-Up Reminders & Analytics**: Generates tailored technical, HR, JD, and resume-deep-dive questions plus interactive mock feedback, drafts follow-up emails for manual sending, and computes all pipeline metrics and charts strictly from Firestore records.

---

## 2. Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Recharts, jsPDF, `docx`
- **Backend**: Express (Node.js / `tsx`), Zod validation, Multer (in-memory uploads), Mammoth (DOCX text extraction)
- **Database & Auth**: Firebase Authentication (Google Sign-In & Email/Password with email verification) and Cloud Firestore with strict per-user security rules
- **AI Engine**: Google Gemini API via official `@google/genai` SDK (server-side only)
- **Email Integration**: Google Gmail REST API v1 via client-side OAuth 2.0 (`gmail.readonly`)

---

## 3. Architecture Overview

```text
Browser (React SPA)
 ├── Firebase Auth (Google + Email/Password, verified email enforced)
 ├── Cloud Firestore (15 user-scoped collections, UID-bound transactional IDs,
 │                    immutable application_history & audit_logs)
 ├── Client-Side Google OAuth 2.0 (gmail.readonly token in memory only)
 └── Authenticated API calls (Bearer Firebase ID token + optional X-Gmail-Access-Token)
        │
        ▼
Express Backend (server.ts)
 ├── Same-Origin / Allowed-Origin Guard & Security Headers
 ├── Firebase ID Token Verification (Identity Toolkit lookup, 10s timeout)
 ├── Per-User Sliding-Window Rate Limiting (AI heavy, AI light, Gmail sync)
 ├── Server-Side Gemini API Calls (45s timeout + bounded transient retry)
 ├── Deterministic Post-Optimization Factual Integrity Guard
 ├── SSRF-Hardened Public Job Source Fetcher
 └── Read-Only Gmail API Proxy & Token Revocation (/api/gmail/*)
```

---

## 4. Local Development Setup

### Prerequisites

- Node.js 20+ (Node 22+ recommended)
- npm 10+
- A Firebase project with Authentication and Cloud Firestore enabled
- A Google Gemini API key

### Install & Run Locally

```bash
npm install
cp .env.example .env
# Populate GEMINI_API_KEY and APP_URL in .env
npm run dev
```

The development server runs Express with Vite middleware on `http://localhost:3000`.

---

## 5. Environment Variables

Configure these variables in `.env` (for local development) or your hosting provider's secret manager (for production). Never commit real secrets to version control.

| Variable | Required | Where Used | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Server (`server.ts`) | Server-side Google Gemini API key. Never exposed to the client bundle. |
| `APP_URL` | Recommended | Server (`server.ts`) | Canonical deployed origin (e.g., `https://your-app.example.com`) allowed for API requests. |
| `PORT` | Optional | Server (`server.ts`) | HTTP listen port (defaults to `3000`). |
| `NODE_ENV` | Optional | Server (`server.ts`) | Set to `production` when serving the compiled `dist/` bundle. |

---

## 6. Firebase Setup

1. Create or select a Firebase project and enable **Cloud Firestore** and **Firebase Authentication** (enable **Google** and **Email/Password** sign-in providers).
2. Place your public web app config in `firebase-applet-config.json` (contains public Firebase client identifiers and `firestoreDatabaseId`—never store admin service-account private keys in this repository).
3. Lint and deploy Firestore security rules before inviting users:

```bash
npx eslint firestore.rules
firebase deploy --only firestore:rules
```

Security highlights in `firestore.rules`:
- Default-deny catch-all rule (`match /{document=**} { allow read, write: if false; }`).
- Verified email required (`request.auth.token.email_verified == true`).
- Strict `userId == request.auth.uid` ownership checks on all 15 collections.
- UID-bound deterministic document IDs (`app_<uid>_<hash>`, `em_<uid>_<hash>`, `match_<uid>_<hash>`, `prep_<uid>_<hash>`) enabling race-safe `runTransaction` creation without leaking document existence across users.
- Immutable `application_history` and `audit_logs` (`allow update, delete: if false`), and deletion lock on the original Master Resume (`existing().isMaster == false`).

---

## 7. Gmail OAuth Setup

CareerPilot AI uses **client-side OAuth 2.0** with the minimum-privilege read-only scope:

- Scope: `https://www.googleapis.com/auth/gmail.readonly`

Setup checklist in Google Cloud Console:
1. Enable the **Gmail API** in your Google Cloud project.
2. Configure the **OAuth consent screen** and add your test/production user emails (or submit for verification before public release).
3. Add your local (`http://localhost:3000`) and production origins to **Authorized JavaScript origins** for the Firebase/Google OAuth client.
4. No Gmail password is ever requested, and no OAuth client secret or Gmail access token is persisted to disk or Firestore.

---

## 8. Gemini API Setup

1. Obtain an API key from Google AI Studio or Google Cloud Vertex/Gemini.
2. Set `GEMINI_API_KEY` as a server-only environment secret.
3. All Gemini calls execute exclusively in `server.ts` behind Firebase Auth verification and per-user sliding-window rate limits.

---

## 9. Build & Verification Commands

```bash
# Type-check TypeScript without emitting
npm run lint

# Lint Firestore security rules
npx eslint firestore.rules

# Build production frontend bundle (with vendor chunk splitting)
npm run build

# Run the automated verification suite (requires dev/prod server on port 3000 and built dist/)
npx tsx tests/verify-all.ts
```

---

## 10. Deployment Instructions

1. Ensure `GEMINI_API_KEY` and `APP_URL` are configured in your production environment secrets.
2. Deploy `firestore.rules` to your production Firebase project.
3. Build the production frontend assets:

```bash
npm run build
```

4. Start the production server (`NODE_ENV=production`):

```bash
NODE_ENV=production npm start
```

5. Verify `GET /api/health` returns `{"status":"ok","service":"CareerPilot AI"}`, confirm unauthenticated calls to `/api/*` return `401`, and verify your production domain is listed in Firebase Auth Authorized Domains and Google OAuth Authorized JavaScript Origins.
