import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Download,
  Plus,
  ExternalLink,
  Clock,
  CheckCircle2,
  Trash2,
  X,
  MessageSquareText,
  Copy,
  FileText,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Mail,
} from 'lucide-react';
import type {
  ApplicationDoc,
  ApplicationHistoryDoc,
  ApplicationStatus,
  CoverLetterDoc,
  RecruitmentEmailDoc,
  ResumeVersionDoc,
} from '../types/career';
import { APPLICATION_STATUSES } from '../types/career';
import {
  findDuplicateApplication,
  formatDisplayDate,
  formatStatusLabel,
  getLocalDateYmd,
  parseDateToLocalEpochMs,
} from '../lib/applicationUtils';
import {
  computeDedupeKey,
  createApplication,
  deleteApplication,
  updateApplicationNotes,
  updateApplicationStatus,
} from '../lib/firestoreService';
import { exportApplicationsToCsv, exportResumeToDocx, exportResumeToPdf } from '../lib/resumeExport';
import { ApplicationStatusBadge, EmailCategoryBadge, MatchScoreText } from './StatusBadge';
import { ConfirmDialog } from './ConfirmDialog';

interface ApplicationsViewProps {
  userId: string;
  applications: ApplicationDoc[];
  history: ApplicationHistoryDoc[];
  resumeVersions: ResumeVersionDoc[];
  coverLetters: CoverLetterDoc[];
  recruitmentEmails: RecruitmentEmailDoc[];
  onRefresh: () => Promise<void>;
  onOpenInterviewPrep: (appId: string) => void;
}

function formatTimestamp(ts: unknown): string {
  return formatDisplayDate(ts, '—');
}

function toEpochMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'string') return parseDateToLocalEpochMs(ts);
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().getTime();
  }
  return 0;
}

const PAGE_SIZE = 10;

export function ApplicationsView({
  userId,
  applications,
  history,
  resumeVersions,
  coverLetters,
  recruitmentEmails,
  onRefresh,
  onOpenInterviewPrep,
}: ApplicationsViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | '7D' | '30D' | '90D'>('ALL');
  const [minMatchFilter, setMinMatchFilter] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'newest' | 'updated' | 'score' | 'company'>('newest');
  const [page, setPage] = useState(1);

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [approveSubmitApp, setApproveSubmitApp] = useState<ApplicationDoc | null>(null);
  const [submitResumeVersionId, setSubmitResumeVersionId] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<ApplicationDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Add application form state
  const [newCompany, setNewCompany] = useState('');
  const [newJobTitle, setNewJobTitle] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newPlatform, setNewPlatform] = useState('LinkedIn');
  const [newMatchScore, setNewMatchScore] = useState(75);
  const [newStatus, setNewStatus] = useState<ApplicationStatus>('SHORTLISTED');

  // Notes edit state inside drawer
  const [notesDraft, setNotesDraft] = useState('');

  const openSubmissionConfirmation = (app: ApplicationDoc) => {
    setApproveSubmitApp(app);
    setSubmitResumeVersionId(app.resumeVersionId || '');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (approveSubmitApp) {
        setApproveSubmitApp(null);
      } else if (showAddModal) {
        setShowAddModal(false);
      } else if (selectedAppId) {
        setSelectedAppId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [approveSubmitApp, showAddModal, selectedAppId]);

  const filteredApps = useMemo(() => {
    const now = Date.now();
    const dayMs = 86400000;
    const term = searchTerm.trim().toLowerCase();

    return applications
      .filter((a) => {
        if (term && !a.company.toLowerCase().includes(term) && !a.jobTitle.toLowerCase().includes(term)) {
          return false;
        }
        if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
        if (a.matchScore < minMatchFilter) return false;
        if (dateFilter !== 'ALL') {
          const refMs = a.applicationDate ? parseDateToLocalEpochMs(a.applicationDate) : toEpochMs(a.createdAt);
          const days = dateFilter === '7D' ? 7 : dateFilter === '30D' ? 30 : 90;
          if (!refMs || now - refMs > days * dayMs) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'updated') return toEpochMs(b.updatedAt) - toEpochMs(a.updatedAt);
        if (sortBy === 'score') return b.matchScore - a.matchScore;
        if (sortBy === 'company') return a.company.localeCompare(b.company);
        const aTime = (a.applicationDate ? parseDateToLocalEpochMs(a.applicationDate) : 0) || toEpochMs(a.createdAt);
        const bTime = (b.applicationDate ? parseDateToLocalEpochMs(b.applicationDate) : 0) || toEpochMs(b.createdAt);
        return bTime - aTime;
      });
  }, [applications, searchTerm, statusFilter, dateFilter, minMatchFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredApps.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageApps = filteredApps.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const selectedApp = applications.find((a) => a.id === selectedAppId) || null;
  const selectedHistory = useMemo(() => {
    if (!selectedApp) return [];
    return history
      .filter((h) => h.applicationId === selectedApp.id)
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  }, [history, selectedApp]);

  const selectedEmails = useMemo(() => {
    if (!selectedApp) return [];
    return recruitmentEmails
      .filter((e) => e.matchedApplicationId === selectedApp.id)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }, [recruitmentEmails, selectedApp]);

  const selectedResumeVersion = selectedApp?.resumeVersionId
    ? resumeVersions.find((r) => r.id === selectedApp.resumeVersionId) || null
    : null;
  const selectedCoverLetter = selectedApp?.coverLetterId
    ? coverLetters.find((c) => c.id === selectedApp.coverLetterId) || null
    : null;

  const handleManualStatusChange = async (app: ApplicationDoc, nextStatus: ApplicationStatus) => {
    if (app.status === nextStatus) return;
    if (nextStatus === 'APPLIED' && !app.userApprovedSubmission) {
      openSubmissionConfirmation(app);
      return;
    }
    setFeedback(null);
    try {
      await updateApplicationStatus(
        userId,
        app,
        nextStatus,
        'MANUAL',
        `Manually updated status from ${app.status} to ${nextStatus}`
      );
      setFeedback({
        type: 'success',
        text: `Updated ${app.company} (${app.jobTitle}) to ${formatStatusLabel(nextStatus)}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    }
  };

  const handleConfirmSubmission = async () => {
    if (!approveSubmitApp) return;
    setBusy(true);
    setFeedback(null);
    try {
      const chosenResume = resumeVersions.find((v) => v.id === submitResumeVersionId);
      const chosenLabel = chosenResume
        ? `v${chosenResume.versionNumber} — ${chosenResume.company} (${chosenResume.jobTitle})`
        : approveSubmitApp.resumeVersionLabel || 'Master Resume';

      await updateApplicationStatus(
        userId,
        approveSubmitApp,
        'APPLIED',
        'MANUAL',
        `User explicitly confirmed application submission using ${chosenLabel}`,
        {
          markApprovedSubmission: true,
          resumeVersionId: chosenResume ? chosenResume.id : approveSubmitApp.resumeVersionId || '',
          resumeVersionLabel: chosenLabel,
        }
      );
      setFeedback({
        type: 'success',
        text: `Recorded verified submission for ${approveSubmitApp.jobTitle} at ${approveSubmitApp.company}.`,
      });
      setApproveSubmitApp(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record submission.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateManualApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const dedupeKey = computeDedupeKey(newCompany, newJobTitle, newUrl);
    const duplicate = findDuplicateApplication(
      {
        company: newCompany,
        jobTitle: newJobTitle,
        applicationUrl: newUrl,
      },
      applications
    );
    if (duplicate) {
      setFeedback({
        type: 'error',
        text: `Duplicate application detected: "${duplicate.jobTitle}" at ${duplicate.company} is already tracked (${formatStatusLabel(duplicate.status)}).`,
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const isApplied = newStatus === 'APPLIED';
      await createApplication(
        {
          userId,
          company: newCompany.trim(),
          jobTitle: newJobTitle.trim(),
          location: newLocation.trim() || 'Not specified',
          platform: newPlatform,
          matchScore: Number(newMatchScore) || 0,
          applicationUrl: newUrl.trim(),
          applicationDate: isApplied ? getLocalDateYmd() : '',
          status: newStatus,
          dedupeKey,
          notes: '',
          userApprovedSubmission: isApplied,
        },
        `Application added manually (${newStatus})`,
        'MANUAL'
      );
      setNewCompany('');
      setNewJobTitle('');
      setNewLocation('');
      setNewUrl('');
      setShowAddModal(false);
      setFeedback({ type: 'success', text: 'Application added to tracker.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create application.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteApp = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteApplication(deleteTarget.id);
      if (selectedAppId === deleteTarget.id) setSelectedAppId(null);
      setDeleteTarget(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            My Applications
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Centralized 13-stage tracking table with chronological history, user-controlled portal handoff, and CSV export.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={filteredApps.length === 0}
            onClick={() => exportApplicationsToCsv(filteredApps)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" /> Add Application
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Search, Filter & Sort Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setPage(1);
            }}
            placeholder="Search company or job title..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <option value="ALL">All Statuses ({applications.length})</option>
          {APPLICATION_STATUSES.map((st) => (
            <option key={st} value={st}>
              {formatStatusLabel(st)}
            </option>
          ))}
        </select>

        <select
          value={dateFilter}
          onChange={(e) => {
            setDateFilter(e.target.value as 'ALL' | '7D' | '30D' | '90D');
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <option value="ALL">Any Application Date</option>
          <option value="7D">Last 7 Days</option>
          <option value="30D">Last 30 Days</option>
          <option value="90D">Last 90 Days</option>
        </select>

        <select
          value={minMatchFilter}
          onChange={(e) => {
            setMinMatchFilter(Number(e.target.value));
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <option value={0}>Any Match Score</option>
          <option value={50}>Match 50%+</option>
          <option value={70}>Match 70%+</option>
          <option value={80}>Match 80%+</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'newest' | 'updated' | 'score' | 'company')}
          className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <option value="newest">Sort: Application Date</option>
          <option value="updated">Sort: Last Updated</option>
          <option value="score">Sort: Highest Match Score</option>
          <option value="company">Sort: Company (A-Z)</option>
        </select>
      </div>

      {/* Main Applications Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {pageApps.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">No applications found</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {applications.length === 0
                ? 'Track your first job from Find Jobs, Resume Optimizer, or click "Add Application" above.'
                : 'No applications match your current search and filter criteria.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Company</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Job Title</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Location</th>
                  <th className="px-3 py-3 font-medium text-right whitespace-nowrap">Match</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Resume Version</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Applied Date</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Current Status</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Last Email</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Last Updated</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">URL</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {pageApps.map((app) => (
                  <tr
                    key={app.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {app.company}
                    </td>
                    <td className="px-4 py-3 text-slate-800 dark:text-slate-200 max-w-[200px] truncate">
                      {app.jobTitle}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {app.location}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <MatchScoreText score={app.matchScore} />
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {app.resumeVersionLabel || 'Master Resume'}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {app.applicationDate || '—'}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <select
                        value={app.status}
                        onChange={(e) => handleManualStatusChange(app, e.target.value as ApplicationStatus)}
                        aria-label={`Status for ${app.company}`}
                        className="px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                      >
                        {APPLICATION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {formatStatusLabel(st)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {app.lastEmailReceivedAt ? app.lastEmailReceivedAt.slice(0, 10) : '—'}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(app.updatedAt)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {app.applicationUrl && /^https?:\/\//i.test(app.applicationUrl) ? (
                        <a
                          href={app.applicationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Open <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAppId(app.id);
                            setNotesDraft(app.notes || '');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md"
                        >
                          Handoff & Timeline
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenInterviewPrep(app.id)}
                          className="p-1.5 text-slate-500 hover:text-blue-600 rounded-md"
                          title="Interview Preparation"
                        >
                          <MessageSquareText className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(app)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                          title="Delete Application"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums">
            Showing {filteredApps.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, filteredApps.length)} of {filteredApps.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 border border-slate-200 dark:border-slate-700 rounded-md disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono tabular-nums">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 border border-slate-200 dark:border-slate-700 rounded-md disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Application Handoff & Chronological Timeline Drawer */}
      {selectedApp && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/40" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    {selectedApp.jobTitle}
                  </h2>
                  <ApplicationStatusBadge status={selectedApp.status} />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {selectedApp.company} · {selectedApp.location} · Match{' '}
                  <MatchScoreText score={selectedApp.matchScore} />
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAppId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
                aria-label="Close panel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* User-Controlled Portal Handoff Box */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                User-Controlled Application Handoff
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                CareerPilot AI never bypasses portal login controls or submits applications without your explicit approval.
                Review your tailored resume and form responses, open the official listing to submit, then confirm submission below.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {selectedApp.applicationUrl && /^https?:\/\//i.test(selectedApp.applicationUrl) && (
                  <a
                    href={selectedApp.applicationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                  >
                    Open Job Listing <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {!selectedApp.userApprovedSubmission && (
                  <button
                    type="button"
                    onClick={() => openSubmissionConfirmation(selectedApp)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve & Mark as Applied
                  </button>
                )}
                {selectedResumeVersion && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        exportResumeToPdf(
                          selectedResumeVersion.optimizedResume,
                          `${selectedApp.company}_${selectedApp.jobTitle}_v${selectedResumeVersion.versionNumber}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" /> Resume PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        exportResumeToDocx(
                          selectedResumeVersion.optimizedResume,
                          `${selectedApp.company}_${selectedApp.jobTitle}_v${selectedResumeVersion.versionNumber}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" /> Resume DOCX
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Cover Letter & Form Responses */}
            {selectedCoverLetter && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tailored Cover Letter</h3>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(selectedCoverLetter.content)}
                    className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
                <div className="p-3.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg max-h-40 overflow-y-auto whitespace-pre-line text-slate-700 dark:text-slate-300">
                  {selectedCoverLetter.content}
                </div>
              </div>
            )}

            {selectedApp.formResponses && selectedApp.formResponses.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Prepared Application Form Responses
                </h3>
                <div className="space-y-2">
                  {selectedApp.formResponses.map((fr, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2 font-semibold text-slate-900 dark:text-slate-100">
                        <span>{fr.question}</span>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(fr.answer)}
                          className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                        >
                          Copy
                        </button>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">{fr.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Notes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Application Notes</h3>
                <button
                  type="button"
                  onClick={async () => {
                    await updateApplicationNotes(selectedApp.id, notesDraft);
                    setFeedback({ type: 'success', text: 'Application notes saved.' });
                    await onRefresh();
                  }}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Save Notes
                </button>
              </div>
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Recruiter contact, referral details, compensation notes..."
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            {/* Associated Recruitment Emails */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" /> Associated Recruitment Emails ({selectedEmails.length})
              </h3>
              {selectedEmails.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No recruitment emails linked to this application yet. Sync Gmail in Email Intelligence to automatically match recruiter updates.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {selectedEmails.map((em) => (
                    <div
                      key={em.id}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <EmailCategoryBadge category={em.category} />
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {em.receivedAt ? em.receivedAt.slice(0, 10) : '—'}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{em.subject}</div>
                      <div className="text-slate-500 dark:text-slate-400 truncate">From: {em.sender}</div>
                      {em.importantInstructions && (
                        <p className="text-slate-700 dark:text-slate-300 pt-0.5">{em.importantInstructions}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Chronological Application Timeline */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Chronological Status Timeline ({selectedHistory.length})
              </h3>
              {selectedHistory.length === 0 ? (
                <p className="text-xs text-slate-500">No history events recorded yet.</p>
              ) : (
                <ol className="space-y-3 border-l border-slate-200 dark:border-slate-800 ml-2 pl-4">
                  {selectedHistory.map((h) => (
                    <li key={h.id} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <ApplicationStatusBadge status={h.newStatus} />
                        <span className="text-slate-400">
                          from {h.previousStatus === 'NONE' ? 'Initial' : formatStatusLabel(h.previousStatus)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-[11px] text-slate-500">{h.source}</span>
                        <span className="font-mono text-[11px] text-slate-400 ml-auto">
                          {formatTimestamp(h.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{h.note}</p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manual Add Application Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleCreateManualApp}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Add Tracked Application
              </h2>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Company</label>
                <input
                  type="text"
                  required
                  value={newCompany}
                  onChange={(e) => setNewCompany(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Job Title</label>
                <input
                  type="text"
                  required
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Location</label>
                <input
                  type="text"
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  placeholder="Remote / Bengaluru"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Initial Stage</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as ApplicationStatus)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  {APPLICATION_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {formatStatusLabel(st)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Platform</label>
                <select
                  value={newPlatform}
                  onChange={(e) => setNewPlatform(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="LinkedIn">LinkedIn</option>
                  <option value="Naukri">Naukri</option>
                  <option value="Indeed">Indeed</option>
                  <option value="Company Career Page">Company Career Page</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Match Score (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={newMatchScore}
                  onChange={(e) => setNewMatchScore(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Application URL</label>
                <input
                  type="url"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
              >
                {busy ? 'Saving...' : 'Save Application'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Explicit Application Submission Confirmation Modal */}
      {approveSubmitApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Confirm Application Submission
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Verify these details before recording today&apos;s submission date and updating status to Applied.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproveSubmitApp(null)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="Close confirmation dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2.5 text-xs">
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Company</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {approveSubmitApp.company}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Job Title</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {approveSubmitApp.jobTitle}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Application URL</span>
                <span className="text-right truncate max-w-[300px]">
                  {approveSubmitApp.applicationUrl && /^https?:\/\//i.test(approveSubmitApp.applicationUrl) ? (
                    <a
                      href={approveSubmitApp.applicationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                    >
                      {approveSubmitApp.applicationUrl}
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="text-slate-400">Not specified</span>
                  )}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Selected Resume Version Submitted
              </label>
              <select
                value={submitResumeVersionId}
                onChange={(e) => setSubmitResumeVersionId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="">Master Resume (Original)</option>
                {resumeVersions.map((rv) => (
                  <option key={rv.id} value={rv.id}>
                    v{rv.versionNumber} — {rv.company} ({rv.jobTitle}) · {rv.compatibilityScore}% match
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setApproveSubmitApp(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmSubmission}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {busy ? 'Recording Submission...' : 'Confirm & Mark Applied'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Application"
        description={`Remove "${deleteTarget?.jobTitle}" at ${deleteTarget?.company} from your applications tracker?`}
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={handleDeleteApp}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
