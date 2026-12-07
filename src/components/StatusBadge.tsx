import React from 'react';
import type { ApplicationStatus, EmailCategory, ReminderType } from '../types/career';
import { formatStatusLabel, normalizeLegacyStatus } from '../lib/applicationUtils';

const STATUS_STYLES: Record<ApplicationStatus, string> = {
  DISCOVERED: 'text-slate-700 bg-slate-100 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700',
  SHORTLISTED: 'text-indigo-700 bg-indigo-50 border-indigo-200 dark:text-indigo-300 dark:bg-indigo-950/60 dark:border-indigo-800',
  RESUME_GENERATED: 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-300 dark:bg-sky-950/60 dark:border-sky-800',
  READY_TO_APPLY: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-300 dark:bg-blue-950/60 dark:border-blue-800',
  APPLIED: 'text-blue-800 bg-blue-100/80 border-blue-200 dark:text-blue-200 dark:bg-blue-900/50 dark:border-blue-700',
  APPLICATION_RECEIVED: 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-300 dark:bg-teal-950/60 dark:border-teal-800',
  ASSESSMENT: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-800',
  INTERVIEW_SCHEDULED: 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-800',
  INTERVIEW_COMPLETED: 'text-emerald-900 bg-emerald-100/80 border-emerald-300 dark:text-emerald-200 dark:bg-emerald-900/50 dark:border-emerald-700',
  SELECTED: 'text-green-800 bg-green-100 border-green-300 dark:text-green-200 dark:bg-green-950/70 dark:border-green-700',
  REJECTED: 'text-red-700 bg-red-50 border-red-200 dark:text-red-300 dark:bg-red-950/60 dark:border-red-800',
  WITHDRAWN: 'text-slate-600 bg-slate-100 border-slate-200 dark:text-slate-400 dark:bg-slate-800/80 dark:border-slate-700',
  NO_RESPONSE: 'text-orange-800 bg-orange-50 border-orange-200 dark:text-orange-300 dark:bg-orange-950/60 dark:border-orange-800',
};

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  const normalized = normalizeLegacyStatus(status);
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium tracking-tight border rounded-md whitespace-nowrap ${STATUS_STYLES[normalized] || STATUS_STYLES.DISCOVERED}`}
    >
      {formatStatusLabel(normalized)}
    </span>
  );
}

export function EmailCategoryBadge({ category }: { category: EmailCategory }) {
  let cls = 'text-slate-700 bg-slate-100 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700';
  if (category === 'Offer Letter') {
    cls = 'text-green-800 bg-green-100 border-green-300 dark:text-green-200 dark:bg-green-950/70 dark:border-green-700';
  } else if (
    category === 'Interview Invitation' ||
    category === 'Interview Scheduled' ||
    category === 'Interview Rescheduled' ||
    category === 'Shortlisting'
  ) {
    cls = 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-800';
  } else if (category === 'Assessment Invitation' || category === 'Additional Information Required') {
    cls = 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-800';
  } else if (category === 'Rejection') {
    cls = 'text-red-700 bg-red-50 border-red-200 dark:text-red-300 dark:bg-red-950/60 dark:border-red-800';
  } else if (category === 'Application Confirmation' || category === 'Application Received') {
    cls = 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-300 dark:bg-teal-950/60 dark:border-teal-800';
  }

  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-md whitespace-nowrap ${cls}`}>
      {category}
    </span>
  );
}

export function ReminderTypeLabel({ type }: { type: ReminderType }) {
  const labels: Record<ReminderType, string> = {
    NO_ACKNOWLEDGEMENT: 'No Acknowledgement',
    UPCOMING_INTERVIEW: 'Upcoming Interview',
    PENDING_ASSESSMENT: 'Pending Assessment',
    FOLLOW_UP: 'Application Follow-up',
    RECRUITER_ACTION: 'Recruiter Action Needed',
  };
  return <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{labels[type]}</span>;
}

export function MatchScoreText({ score }: { score: number }) {
  const rounded = Math.round(score);
  const tone =
    rounded >= 80
      ? 'text-emerald-700 dark:text-emerald-400'
      : rounded >= 60
        ? 'text-blue-700 dark:text-blue-400'
        : rounded >= 40
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-red-700 dark:text-red-400';

  return <span className={`font-mono font-semibold tabular-nums ${tone}`}>{rounded}%</span>;
}
