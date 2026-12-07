import React, { useState } from 'react';
import {
  ShieldCheck,
  FileText,
  Mail,
  BarChart3,
  CheckCircle2,
  Compass,
  Loader2,
  RefreshCw,
  LogOut,
} from 'lucide-react';

interface AuthGateProps {
  onGoogleSignIn: () => Promise<void>;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailRegister: (fullName: string, email: string, password: string) => Promise<void>;
  error: string | null;
  infoMessage?: string | null;
  unverifiedEmail?: string | null;
  onResendVerification?: () => Promise<void>;
  onCheckVerification?: () => Promise<void>;
  onSignOut?: () => Promise<void>;
}

export function AuthGate({
  onGoogleSignIn,
  onEmailSignIn,
  onEmailRegister,
  error,
  infoMessage,
  unverifiedEmail,
  onResendVerification,
  onCheckVerification,
  onSignOut,
}: AuthGateProps) {
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);

  const handleGoogleClick = async () => {
    setLoadingGoogle(true);
    try {
      await onGoogleSignIn();
    } finally {
      setLoadingGoogle(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoadingEmail(true);
    try {
      if (authMode === 'register') {
        await onEmailRegister(fullName, email, password);
      } else {
        await onEmailSignIn(email, password);
      }
    } finally {
      setLoadingEmail(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white">
              <Compass className="w-4 h-4" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              CareerPilot AI
            </span>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
            Personal Job Search & Application Intelligence Platform
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-[1.15]">
            Your private command center for job discovery, truthful resume tailoring, and inbox tracking.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            CareerPilot AI keeps your original Master Resume intact, scores opportunities against your real background,
            prepares ATS-ready exports, monitors recruitment emails via Gmail read-only OAuth, and maintains a verified
            timeline of every application.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Factual Resume Optimization
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Extracts structured JSON from PDF/DOCX and shows every transparent before/after edit before export.
              </p>
            </div>
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Gmail Recruitment Intelligence
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Classifies recruiter messages across 11 categories and syncs verified status updates with manual review.
              </p>
            </div>
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Centralized Application Pipeline
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                13-stage tracking table, CSV export, interview preparation kits, follow-up reminders, and conversion analytics.
              </p>
            </div>
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                User-Controlled Handoff
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Never asks for job portal passwords, never fabricates skills, and never submits applications without approval.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          {unverifiedEmail ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-5">
              <div className="space-y-2">
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  Verify your email address
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  We sent a verification link to <span className="font-semibold text-slate-900 dark:text-slate-100">{unverifiedEmail}</span>.
                  Firestore security rules require a verified email before accessing your private workspace.
                </p>
              </div>

              {error && (
                <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg">
                  {error}
                </div>
              )}
              {infoMessage && (
                <div className="p-3.5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg">
                  {infoMessage}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={checkingVerify}
                  onClick={async () => {
                    if (!onCheckVerification) return;
                    setCheckingVerify(true);
                    try {
                      await onCheckVerification();
                    } finally {
                      setCheckingVerify(false);
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
                >
                  {checkingVerify ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  I&apos;ve Verified My Email — Continue
                </button>
                <button
                  type="button"
                  onClick={() => onResendVerification?.()}
                  className="w-full px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                >
                  Resend Verification Email
                </button>
                <button
                  type="button"
                  onClick={() => onSignOut?.()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign out and use a different account
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-5">
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  {authMode === 'signin' ? 'Sign in to your workspace' : 'Create your account'}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Use Google Sign-In (recommended for Gmail sync) or Email & Password authentication.
                </p>
              </div>

              {error && (
                <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg">
                  {error}
                </div>
              )}
              {infoMessage && (
                <div className="p-3.5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg">
                  {infoMessage}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleClick}
                disabled={loadingGoogle || loadingEmail}
                className="gsi-material-button w-full"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {loadingGoogle ? 'Signing in...' : 'Continue with Google'}
                  </span>
                </div>
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                <span className="px-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">or with email</span>
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
              </div>

              <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setAuthMode('signin')}
                  className={`py-1.5 font-medium rounded-md transition-colors ${
                    authMode === 'signin'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className={`py-1.5 font-medium rounded-md transition-colors ${
                    authMode === 'register'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3">
                {authMode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Morgan"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingEmail || loadingGoogle}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
                >
                  {loadingEmail && <Loader2 className="w-4 h-4 animate-spin" />}
                  {authMode === 'signin' ? 'Sign In with Email' : 'Register & Verify Email'}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                  <span>Strictly isolated per-user Firestore collections with verified security rules.</span>
                </div>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                  <span>Minimum-privilege Gmail read-only permission requested via Google OAuth 2.0.</span>
                </div>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                  <span>Original Master Resume is preserved immutably and never overwritten.</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
