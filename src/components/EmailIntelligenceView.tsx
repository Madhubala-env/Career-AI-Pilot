import React, { useState } from 'react';
import {
  Mail,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Shield,
  Link2,
  Calendar,
  Unlink,
  ShieldCheck,
} from 'lucide-react';
import type {
  ApplicationDoc,
  ApplicationHistoryDoc,
  EmailCategory,
  RecruitmentEmailDoc,
} from '../types/career';
import { EMAIL_CATEGORIES } from '../types/career';
import { apiGetJson, apiPostJson } from '../lib/api';
import {
  canEmailUpdateApplicationStatus,
  formatStatusLabel,
  getLocalDateOffsetYmd,
  mapEmailCategoryToStatus,
} from '../lib/applicationUtils';
import {
  confirmAndUpdateEmail,
  createInterview,
  createReminder,
  saveRecruitmentEmail,
  updateApplicationStatus,
  updateUserGmailStatus,
} from '../lib/firestoreService';
import { EmailCategoryBadge } from './StatusBadge';

interface EmailIntelligenceViewProps {
  userId: string;
  gmailConnected: boolean;
  gmailEmail: string;
  lastGmailSyncAt?: string;
  applications: ApplicationDoc[];
  history: ApplicationHistoryDoc[];
  emails: RecruitmentEmailDoc[];
  onConnectGmail: (loginHint?: string) => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function EmailIntelligenceView({
  userId,
  gmailConnected,
  gmailEmail,
  lastGmailSyncAt,
  applications,
  history,
  emails,
  onConnectGmail,
  onDisconnectGmail,
  onRefresh,
}: EmailIntelligenceViewProps) {
  const [loginHint, setLoginHint] = useState(gmailEmail || '');
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [nextPageToken, setNextPageToken] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'needs-review'>('all');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Per-email manual correction draft state
  const [edits, setEdits] = useState<
    Record<string, { category: EmailCategory; matchedApplicationId: string; extractedCompany: string; extractedJobTitle: string }>
  >({});
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const handleConnect = async () => {
    setConnecting(true);
    setFeedback(null);
    try {
      await onConnectGmail(loginHint.trim() || undefined);
      setNextPageToken('');
      setFeedback({
        type: 'success',
        text: 'Gmail connected with read-only OAuth permission. Click "Sync Gmail Inbox" to scan recruitment emails.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect Gmail.';
      setFeedback({
        type: 'error',
        text: /access_denied|popup-closed/i.test(msg)
          ? 'Gmail authorization was cancelled or blocked by Google OAuth Testing mode. If you saw Error 403: access_denied, add your Gmail address under Google Cloud Console → Google Auth Platform → Audience → Test users for project fourth-stack-f4cnq, then retry.'
          : msg,
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setFeedback(null);
    try {
      await onDisconnectGmail();
      setNextPageToken('');
      setFeedback({
        type: 'success',
        text: 'Gmail OAuth token revoked and disconnected from this session.',
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to disconnect Gmail.' });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleCheckStatus = async () => {
    setCheckingStatus(true);
    setFeedback(null);
    try {
      const status = await apiGetJson<{
        connected: boolean;
        emailAddress?: string;
        needsReconnect?: boolean;
        reason?: string;
      }>('/api/gmail/status', { optionalGmailToken: true });
      if (status.connected) {
        setFeedback({
          type: 'success',
          text: `Live Gmail OAuth session verified for ${status.emailAddress || gmailEmail}.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: status.reason || 'Gmail session token is expired or disconnected. Click Reconnect Account to authorize.',
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Could not check Gmail status.' });
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleSyncGmail = async (pageTokenToLoad?: string) => {
    setSyncing(true);
    setFeedback(null);
    try {
      const existingMessageIds = emails.map((e) => e.gmailMessageId);
      const res = await apiPostJson<{
        gmailEmail: string;
        scannedCount: number;
        nextPageToken?: string;
        newProcessed: Array<{
          gmailMessageId: string;
          threadId: string;
          sender: string;
          subject: string;
          receivedAt: string;
          snippet: string;
          bodyPreview: string;
          category: EmailCategory;
          extractedCompany: string;
          extractedJobTitle: string;
          applicationReference: string;
          detectedStatus: string;
          interviewDate: string;
          importantInstructions: string;
          matchedApplicationId: string;
          matchConfidence: number;
          needsManualConfirmation: boolean;
        }>;
      }>(
        '/api/gmail/sync',
        {
          existingMessageIds,
          applications: applications.map((a) => ({
            id: a.id,
            company: a.company,
            jobTitle: a.jobTitle,
            status: a.status,
            applicationReference: a.applicationReference || '',
          })),
          maxResults: 20,
          pageToken: pageTokenToLoad || undefined,
        },
        { includeGmailToken: true }
      );

      setNextPageToken(res.nextPageToken || '');

      let savedCount = 0;
      let autoSyncedCount = 0;
      let guardedForReviewCount = 0;

      for (const item of res.newProcessed || []) {
        const safeStatus = mapEmailCategoryToStatus(item.category);
        const targetApp = item.matchedApplicationId
          ? applications.find((a) => a.id === item.matchedApplicationId)
          : undefined;

        let shouldAutoSync = !item.needsManualConfirmation && Boolean(targetApp) && Boolean(safeStatus);
        let guardReason = '';
        if (shouldAutoSync && targetApp && safeStatus) {
          const guard = canEmailUpdateApplicationStatus(targetApp, history, safeStatus, item.receivedAt);
          if (!guard.allowed) {
            shouldAutoSync = false;
            guardReason = guard.reason || 'Requires manual confirmation to protect newer status.';
            guardedForReviewCount++;
          }
        }

        const needsReview = item.needsManualConfirmation || Boolean(guardReason);

        const saved = await saveRecruitmentEmail({
          userId,
          gmailMessageId: item.gmailMessageId,
          threadId: item.threadId,
          sender: item.sender,
          subject: item.subject,
          receivedAt: item.receivedAt,
          snippet: item.snippet,
          bodyPreview: item.bodyPreview,
          category: item.category,
          extractedCompany: item.extractedCompany,
          extractedJobTitle: item.extractedJobTitle,
          applicationReference: item.applicationReference,
          detectedStatus: safeStatus || '',
          interviewDate: item.interviewDate,
          importantInstructions: guardReason
            ? `${item.importantInstructions ? `${item.importantInstructions} · ` : ''}[Held for review: ${guardReason}]`
            : item.importantInstructions,
          matchedApplicationId: item.matchedApplicationId,
          matchConfidence: item.matchConfidence,
          needsManualConfirmation: needsReview,
          userConfirmed: false,
          statusSynced: Boolean(shouldAutoSync && safeStatus),
        });

        if (!saved) continue;
        savedCount++;

        if (shouldAutoSync && safeStatus && targetApp) {
          await updateApplicationStatus(
            userId,
            targetApp,
            safeStatus,
            'GMAIL_AI',
            `Verified Gmail event (${item.category}): "${item.subject}"`,
            {
              emailId: saved.id,
              lastEmailReceivedAt: item.receivedAt,
              lastEmailSubject: item.subject,
              applicationReference: item.applicationReference || targetApp.applicationReference,
            }
          );
          autoSyncedCount++;

          if (safeStatus === 'INTERVIEW_SCHEDULED' && item.interviewDate) {
            await createInterview({
              userId,
              applicationId: targetApp.id,
              company: targetApp.company,
              jobTitle: targetApp.jobTitle,
              interviewType: item.category,
              scheduledAt: item.interviewDate,
              locationOrLink: '',
              status: item.category === 'Interview Rescheduled' ? 'RESCHEDULED' : 'SCHEDULED',
              notes: item.importantInstructions || item.subject,
              emailId: saved.id,
            });
          }
          if (item.category === 'Additional Information Required' || item.category === 'Assessment Invitation') {
            await createReminder({
              userId,
              applicationId: targetApp.id,
              type: item.category === 'Assessment Invitation' ? 'PENDING_ASSESSMENT' : 'RECRUITER_ACTION',
              title: `${item.category}: ${targetApp.company}`,
              description: item.importantInstructions || item.subject,
              dueAt: getLocalDateOffsetYmd(2),
              status: 'PENDING',
            });
          }
        }
      }

      await updateUserGmailStatus(userId, true, res.gmailEmail || gmailEmail, new Date().toISOString());
      setFeedback({
        type: 'success',
        text: `Scanned ${res.scannedCount} inbox message(s). Stored ${savedCount} new recruitment email(s), auto-synced ${autoSyncedCount} verified update(s)${
          guardedForReviewCount > 0
            ? `, and held ${guardedForReviewCount} update(s) for manual review to protect newer statuses`
            : ''
        }.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to synchronize Gmail. Try reconnecting your Gmail account.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleManualConfirm = async (em: RecruitmentEmailDoc) => {
    setConfirmingId(em.id);
    setFeedback(null);
    try {
      const edit = edits[em.id] || {
        category: em.category,
        matchedApplicationId: em.matchedApplicationId || '',
        extractedCompany: em.extractedCompany,
        extractedJobTitle: em.extractedJobTitle || '',
      };
      const safeStatus = mapEmailCategoryToStatus(edit.category);
      const targetApp = applications.find((a) => a.id === edit.matchedApplicationId);

      let synced = false;
      if (targetApp && safeStatus) {
        await updateApplicationStatus(
          userId,
          targetApp,
          safeStatus,
          'GMAIL_AI',
          `Confirmed Gmail classification (${edit.category}): "${em.subject}"`,
          {
            emailId: em.id,
            lastEmailReceivedAt: em.receivedAt,
            lastEmailSubject: em.subject,
            applicationReference: em.applicationReference || targetApp.applicationReference,
          }
        );
        synced = true;

        if (safeStatus === 'INTERVIEW_SCHEDULED' && em.interviewDate) {
          await createInterview({
            userId,
            applicationId: targetApp.id,
            company: targetApp.company,
            jobTitle: targetApp.jobTitle,
            interviewType: edit.category,
            scheduledAt: em.interviewDate,
            locationOrLink: '',
            status: edit.category === 'Interview Rescheduled' ? 'RESCHEDULED' : 'SCHEDULED',
            notes: em.importantInstructions || em.subject,
            emailId: em.id,
          });
        }
      }

      await confirmAndUpdateEmail(em.id, {
        category: edit.category,
        extractedCompany: edit.extractedCompany,
        extractedJobTitle: edit.extractedJobTitle,
        matchedApplicationId: edit.matchedApplicationId,
        detectedStatus: safeStatus || '',
        needsManualConfirmation: false,
        userConfirmed: true,
        statusSynced: synced,
      });

      setFeedback({
        type: 'success',
        text: synced && targetApp
          ? `Confirmed email and updated ${targetApp.company} to ${formatStatusLabel(safeStatus!)}.`
          : 'Email classification confirmed and saved.',
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to confirm email.' });
    } finally {
      setConfirmingId(null);
    }
  };

  const reviewQueue = emails.filter((e) => e.needsManualConfirmation && !e.userConfirmed);
  const displayed = (filterMode === 'needs-review' ? reviewQueue : emails).sort((a, b) =>
    b.receivedAt.localeCompare(a.receivedAt)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Gmail Email Intelligence Agent
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Monitors recruitment communications via read-only Google OAuth 2.0, classifies recruiter updates across 11 categories, and syncs verified milestones.
          </p>
        </div>
        {gmailConnected && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSyncGmail()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {syncing ? 'Scanning Inbox...' : 'Sync Gmail Inbox'}
            </button>
            {nextPageToken && (
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSyncGmail(nextPageToken)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                Load Older Messages
              </button>
            )}
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Connection Status Panel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        {!gmailConnected ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Mail className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                Gmail Connection Required
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Connect your Gmail account via Google OAuth 2.0 (<code className="font-mono text-xs">gmail.readonly</code>).
                CareerPilot AI never requests your Gmail password, keeps OAuth tokens strictly in memory during your session, and preserves the distinction between application submission and acknowledgement.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <input
                  type="email"
                  value={loginHint}
                  onChange={(e) => setLoginHint(e.target.value)}
                  placeholder="you@gmail.com"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg w-72"
                />
                <button
                  type="button"
                  disabled={connecting}
                  onClick={handleConnect}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                  {connecting ? 'Connecting...' : 'Connect Gmail via Google OAuth'}
                </button>
              </div>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6">
              <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <Shield className="w-3.5 h-3.5 text-emerald-600" /> Minimum-Privilege Read-Only Access
              </div>
              <div>No passwords requested or stored</div>
              <div>Deduplicated by Gmail Message ID</div>
              <div>Manual review queue for uncertain matches</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Gmail Connected — {gmailEmail || 'Authorized Google Account'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Read-only OAuth active · {emails.length} recruitment email{emails.length === 1 ? '' : 's'} tracked
                {lastGmailSyncAt ? ` · Last synced ${new Date(lastGmailSyncAt).toLocaleString()}` : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={checkingStatus}
                onClick={handleCheckStatus}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                {checkingStatus ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                Verify Live Status
              </button>
              <button
                type="button"
                disabled={connecting}
                onClick={handleConnect}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                Switch / Reconnect
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                {disconnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
                Disconnect
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="inline-flex p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              filterMode === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            All Recruitment Emails ({emails.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('needs-review')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              filterMode === 'needs-review'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Needs Manual Confirmation ({reviewQueue.length})
          </button>
        </div>
      </div>

      {/* Email List */}
      {displayed.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
          <Mail className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {filterMode === 'needs-review'
              ? 'No emails awaiting manual confirmation'
              : 'No recruitment emails synced yet'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Connect Gmail and run Sync Gmail Inbox to classify real recruitment communications from your inbox. No synthetic or mock emails are generated.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayed.map((em) => {
            const edit = edits[em.id] || {
              category: em.category,
              matchedApplicationId: em.matchedApplicationId || '',
              extractedCompany: em.extractedCompany,
              extractedJobTitle: em.extractedJobTitle || '',
            };
            const matchedApp = applications.find((a) => a.id === em.matchedApplicationId);

            return (
              <article
                key={em.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <EmailCategoryBadge category={em.category} />
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {em.matchConfidence}% confidence
                      </span>
                      {em.needsManualConfirmation && !em.userConfirmed && (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                          · Manual confirmation required
                        </span>
                      )}
                      {em.statusSynced && (
                        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          · Synced to application
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      {em.subject}
                    </h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5">
                      <span>From: {em.sender}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(em.receivedAt).toLocaleString()}
                      </span>
                      {em.applicationReference && (
                        <>
                          <span>·</span>
                          <span className="font-mono">Ref: {em.applicationReference}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs bg-slate-50 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800 rounded-lg p-3.5">
                  <div>
                    <span className="text-slate-500 block">Extracted Company & Role</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {em.extractedCompany || 'Unknown'} {em.extractedJobTitle ? `— ${em.extractedJobTitle}` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Matched Application</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                      <Link2 className="w-3 h-3 text-slate-400" />
                      {matchedApp ? `${matchedApp.company} (${matchedApp.jobTitle})` : 'Unlinked'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Interview Date / Key Action</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                      {em.interviewDate ? (
                        <>
                          <Calendar className="w-3 h-3 text-emerald-600" /> {em.interviewDate}
                        </>
                      ) : (
                        em.importantInstructions || 'No urgent action extracted'
                      )}
                    </span>
                  </div>
                </div>

                {em.snippet && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
                    {em.snippet}
                  </p>
                )}

                {/* Manual Correction & Confirmation Controls */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Classification</label>
                    <select
                      value={edit.category}
                      onChange={(e) =>
                        setEdits((prev) => ({
                          ...prev,
                          [em.id]: { ...edit, category: e.target.value as EmailCategory },
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      {EMAIL_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-[220px] flex-1 max-w-sm">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Link to Application</label>
                    <select
                      value={edit.matchedApplicationId}
                      onChange={(e) =>
                        setEdits((prev) => ({
                          ...prev,
                          [em.id]: { ...edit, matchedApplicationId: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="">— No linked application —</option>
                      {applications.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.company} — {a.jobTitle} ({formatStatusLabel(a.status)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={confirmingId === em.id}
                    onClick={() => handleManualConfirm(em)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                  >
                    {confirmingId === em.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    {edit.matchedApplicationId ? 'Confirm & Sync Status' : 'Save Classification'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
