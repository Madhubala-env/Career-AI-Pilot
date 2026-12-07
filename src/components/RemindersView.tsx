import React, { useState } from 'react';
import {
  Bell,
  Plus,
  Check,
  X,
  Mail,
  Loader2,
  Copy,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';
import type {
  ApplicationDoc,
  CandidateProfile,
  InterviewDoc,
  ReminderDoc,
  ReminderIntervals,
  ReminderType,
} from '../types/career';
import { apiPostJson } from '../lib/api';
import { getLocalDateOffsetYmd, getLocalDateYmd, parseDateToLocalEpochMs } from '../lib/applicationUtils';
import { createReminder, updateReminderDraft, updateReminderStatus } from '../lib/firestoreService';
import { ReminderTypeLabel } from './StatusBadge';

interface RemindersViewProps {
  userId: string;
  profile: CandidateProfile | null;
  applications: ApplicationDoc[];
  interviews: InterviewDoc[];
  reminders: ReminderDoc[];
  intervals: ReminderIntervals;
  onRefresh: () => Promise<void>;
}

export function RemindersView({
  userId,
  profile,
  applications,
  interviews,
  reminders,
  intervals,
  onRefresh,
}: RemindersViewProps) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<ReminderType>('FOLLOW_UP');
  const [applicationId, setApplicationId] = useState('');
  const [dueAt, setDueAt] = useState(getLocalDateOffsetYmd(3));
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const pendingReminders = reminders
    .filter((r) => r.status === 'PENDING')
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const completedReminders = reminders.filter((r) => r.status !== 'PENDING');

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await createReminder({
        userId,
        applicationId: applicationId || '',
        type,
        title: title.trim(),
        description: description.trim(),
        dueAt,
        status: 'PENDING',
      });
      setTitle('');
      setDescription('');
      setStatusMsg('Reminder created.');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleScanSmartReminders = async () => {
    setScanning(true);
    setStatusMsg(null);
    const now = Date.now();
    const dayMs = 86400000;
    const existingKeys = new Set(
      pendingReminders.map((r) => `${r.applicationId || ''}|${r.type}`)
    );
    let created = 0;

    try {
      for (const app of applications) {
        if (app.status === 'APPLIED' && app.applicationDate) {
          const daysSince = Math.floor((now - parseDateToLocalEpochMs(app.applicationDate)) / dayMs);
          if (daysSince >= intervals.noAcknowledgementDays && !existingKeys.has(`${app.id}|NO_ACKNOWLEDGEMENT`)) {
            await createReminder({
              userId,
              applicationId: app.id,
              type: 'NO_ACKNOWLEDGEMENT',
              title: `No acknowledgement from ${app.company} (${app.jobTitle})`,
              description: `Applied ${daysSince} days ago with no confirmation email received yet.`,
              dueAt: getLocalDateYmd(),
              status: 'PENDING',
            });
            existingKeys.add(`${app.id}|NO_ACKNOWLEDGEMENT`);
            created++;
          }
        }
        if (
          (app.status === 'APPLICATION_RECEIVED' || app.status === 'APPLIED') &&
          app.applicationDate
        ) {
          const daysSince = Math.floor((now - parseDateToLocalEpochMs(app.applicationDate)) / dayMs);
          if (daysSince >= intervals.followUpDays && !existingKeys.has(`${app.id}|FOLLOW_UP`)) {
            await createReminder({
              userId,
              applicationId: app.id,
              type: 'FOLLOW_UP',
              title: `Follow up with ${app.company} — ${app.jobTitle}`,
              description: `${daysSince} days since submission. Draft a polite follow-up email for manual review.`,
              dueAt: getLocalDateYmd(),
              status: 'PENDING',
            });
            existingKeys.add(`${app.id}|FOLLOW_UP`);
            created++;
          }
        }
        if (app.status === 'ASSESSMENT' && !existingKeys.has(`${app.id}|PENDING_ASSESSMENT`)) {
          await createReminder({
            userId,
            applicationId: app.id,
            type: 'PENDING_ASSESSMENT',
            title: `Complete assessment for ${app.company}`,
            description: `Role: ${app.jobTitle}. Check email instructions for submission deadline.`,
            dueAt: getLocalDateYmd(new Date(now + intervals.assessmentAlertHours * 3600000)),
            status: 'PENDING',
          });
          existingKeys.add(`${app.id}|PENDING_ASSESSMENT`);
          created++;
        }
      }

      for (const intv of interviews) {
        if (
          (intv.status === 'SCHEDULED' || intv.status === 'RESCHEDULED') &&
          !existingKeys.has(`${intv.applicationId}|UPCOMING_INTERVIEW`)
        ) {
          await createReminder({
            userId,
            applicationId: intv.applicationId,
            type: 'UPCOMING_INTERVIEW',
            title: `Upcoming interview: ${intv.company} (${intv.jobTitle})`,
            description: `Scheduled: ${intv.scheduledAt}. Review your Interview Preparation pack.`,
            dueAt: intv.scheduledAt.slice(0, 10) || getLocalDateYmd(),
            status: 'PENDING',
          });
          existingKeys.add(`${intv.applicationId}|UPCOMING_INTERVIEW`);
          created++;
        }
      }

      setStatusMsg(
        created > 0
          ? `Generated ${created} reminder${created === 1 ? '' : 's'} based on your configured intervals.`
          : 'No new automated reminders needed right now.'
      );
      await onRefresh();
    } finally {
      setScanning(false);
    }
  };

  const handleDraftFollowUp = async (rem: ReminderDoc) => {
    const app = applications.find((a) => a.id === rem.applicationId);
    setDraftingId(rem.id);
    try {
      const res = await apiPostJson<{ subject: string; body: string }>('/api/reminders/draft-followup', {
        company: app?.company || rem.title,
        jobTitle: app?.jobTitle || 'Role',
        candidateName: profile?.fullName || 'Candidate',
        status: app?.status || 'APPLIED',
        applicationDate: app?.applicationDate || '',
        reminderType: rem.type,
      });
      const formatted = `Subject: ${res.subject}\n\n${res.body}`;
      await updateReminderDraft(rem.id, formatted);
      await onRefresh();
    } finally {
      setDraftingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Follow-Up & Reminders
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Track unacknowledged applications, upcoming interviews, assessments, and recruiter actions. Follow-up emails are drafted for your review and never sent automatically.
          </p>
        </div>
        <button
          type="button"
          disabled={scanning}
          onClick={handleScanSmartReminders}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
        >
          {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Scan Applications for Reminders
        </button>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Create Custom Reminder */}
        <form
          onSubmit={handleAddReminder}
          className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5 h-fit"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Create Reminder
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Follow up with Stripe recruiter"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Reminder Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ReminderType)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <option value="NO_ACKNOWLEDGEMENT">No Acknowledgement</option>
              <option value="UPCOMING_INTERVIEW">Upcoming Interview</option>
              <option value="PENDING_ASSESSMENT">Pending Assessment</option>
              <option value="FOLLOW_UP">Application Follow-up</option>
              <option value="RECRUITER_ACTION">Recruiter Action Required</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Linked Application (optional)
            </label>
            <select
              value={applicationId}
              onChange={(e) => setApplicationId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <option value="">— None —</option>
              {applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company} — {a.jobTitle}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Due Date</label>
            <input
              type="date"
              required
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Notes</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg disabled:opacity-60"
          >
            <Plus className="w-4 h-4" /> Add Reminder
          </button>
        </form>

        {/* Active Reminders Queue */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
              Pending Reminders ({pendingReminders.length})
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" /> Follow-ups require manual user send
            </span>
          </div>

          {pendingReminders.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <Bell className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">No pending reminders</div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Create a custom reminder or click "Scan Applications for Reminders" using your Settings intervals ({intervals.noAcknowledgementDays}d acknowledgement / {intervals.followUpDays}d follow-up).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {pendingReminders.map((rem) => (
                <article
                  key={rem.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <ReminderTypeLabel type={rem.type} />
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono text-xs tabular-nums text-slate-500">Due {rem.dueAt}</span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{rem.title}</h3>
                      {rem.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400">{rem.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={draftingId === rem.id}
                        onClick={() => handleDraftFollowUp(rem)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-lg whitespace-nowrap"
                      >
                        {draftingId === rem.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                        Draft Follow-up
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateReminderStatus(rem.id, 'COMPLETED');
                          await onRefresh();
                        }}
                        className="p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg"
                        title="Mark completed"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateReminderStatus(rem.id, 'DISMISSED');
                          await onRefresh();
                        }}
                        className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                        title="Dismiss"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {rem.draftFollowUpText && (
                    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          Draft Follow-up (Review before manual send)
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(rem.draftFollowUpText || '');
                              setCopiedId(rem.id);
                              setTimeout(() => setCopiedId(null), 1500);
                            }}
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            <Copy className="w-3 h-3" /> {copiedId === rem.id ? 'Copied' : 'Copy Draft'}
                          </button>
                          <a
                            href={`https://mail.google.com/mail/?view=cm&fs=1&body=${encodeURIComponent(rem.draftFollowUpText)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Open Gmail Compose <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                        {rem.draftFollowUpText}
                      </p>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {completedReminders.length > 0 && (
            <div className="pt-4">
              <div className="text-xs font-medium text-slate-500 mb-2">
                Completed / Dismissed ({completedReminders.length})
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {completedReminders.slice(0, 8).map((r) => (
                  <div key={r.id} className="px-4 py-2.5 flex items-center justify-between text-xs text-slate-500">
                    <span className="line-through truncate">{r.title}</span>
                    <span className="font-mono text-[11px]">{r.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
