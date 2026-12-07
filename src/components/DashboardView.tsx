import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FileUp,
  Search,
  SlidersHorizontal,
  Mail,
  Calendar,
  Briefcase,
} from 'lucide-react';
import type {
  ApplicationDoc,
  CandidateProfile,
  DiscoveredJobDoc,
  InterviewDoc,
  MasterResumeDoc,
  NavSection,
  RecruitmentEmailDoc,
  ReminderDoc,
} from '../types/career';
import { ApplicationStatusBadge, MatchScoreText } from './StatusBadge';
import { computePipelineMetrics } from '../lib/applicationUtils';

interface DashboardViewProps {
  profile: CandidateProfile | null;
  masterResume: MasterResumeDoc | null;
  discoveredJobs: DiscoveredJobDoc[];
  applications: ApplicationDoc[];
  recruitmentEmails: RecruitmentEmailDoc[];
  interviews: InterviewDoc[];
  reminders: ReminderDoc[];
  gmailConnected: boolean;
  onNavigate: (nav: NavSection) => void;
}

export function DashboardView({
  profile,
  masterResume,
  discoveredJobs,
  applications,
  recruitmentEmails,
  interviews,
  reminders,
  gmailConnected,
  onNavigate,
}: DashboardViewProps) {
  const metrics = computePipelineMetrics(discoveredJobs, applications);
  const pendingReminders = reminders.filter((r) => r.status === 'PENDING');
  const emailsNeedingReview = recruitmentEmails.filter((e) => e.needsManualConfirmation && !e.userConfirmed);

  const checklist = [
    {
      label: 'Upload Master Resume (PDF/DOCX)',
      done: Boolean(masterResume),
      action: () => onNavigate('resume'),
      cta: 'Upload Resume',
    },
    {
      label: 'Complete Candidate Preferences',
      done: Boolean(profile?.onboardingCompleted && (profile.preferredJobTitles?.length || 0) > 0),
      action: () => onNavigate('resume'),
      cta: 'Edit Profile',
    },
    {
      label: 'Add a Job Source or Job Description',
      done: discoveredJobs.length > 0,
      action: () => onNavigate('find-jobs'),
      cta: 'Find Jobs',
    },
    {
      label: 'Connect Gmail for Email Intelligence',
      done: gmailConnected,
      action: () => onNavigate('email-intelligence'),
      cta: 'Connect Gmail',
    },
  ];

  const completedSteps = checklist.filter((c) => c.done).length;
  const recentApps = [...applications]
    .sort((a, b) => (b.applicationDate || '').localeCompare(a.applicationDate || ''))
    .slice(0, 6);

  const upcomingInterviews = interviews.filter((i) => i.status === 'SCHEDULED' || i.status === 'RESCHEDULED').slice(0, 4);

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Welcome back{profile?.fullName ? `, ${profile.fullName.split(' ')[0]}` : ''}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Real-time overview of your job discovery pipeline, tailored resumes, and verified application milestones.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('resume-optimizer')}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            Optimize Resume
          </button>
          <button
            type="button"
            onClick={() => onNavigate('find-jobs')}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            Add Job Listing
          </button>
        </div>
      </div>

      {/* Complete 9-Metric Pipeline Strip + Action Items (Calculated strictly from Firestore data) */}
      <section className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {[
            { label: 'Total Discovered Jobs', value: metrics.totalDiscovered, sub: 'Saved & parsed listings' },
            { label: 'Shortlisted Jobs', value: metrics.shortlistedJobs, sub: 'Ready for optimization' },
            { label: 'Applications Submitted', value: metrics.submitted, sub: `${applications.length} total tracked` },
            { label: 'Applications Acknowledged', value: metrics.acknowledged, sub: 'Recruiter / ATS confirmed' },
            { label: 'Assessments', value: metrics.assessments, sub: 'Active coding / test stages' },
            { label: 'Interviews', value: metrics.interviews, sub: `${upcomingInterviews.length} upcoming scheduled` },
            { label: 'Offers / Selections', value: metrics.offers, sub: metrics.submitted > 0 ? `${metrics.interviewToOfferRate}% interview-to-offer` : 'No submissions yet' },
            { label: 'Rejections', value: metrics.rejections, sub: 'Closed roles' },
            { label: 'Pending Applications', value: metrics.pending, sub: 'Active in-progress pipeline' },
            { label: 'Action Items', value: pendingReminders.length + emailsNeedingReview.length, sub: `${emailsNeedingReview.length} email reviews` },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
            >
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
              <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50 mt-1.5 font-mono tabular-nums">
                {kpi.value}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">{kpi.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Setup Checklist (shown until all 4 core setup steps are completed) */}
      {completedSteps < checklist.length && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Complete Workspace Setup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {completedSteps} of {checklist.length} onboarding milestones completed
              </p>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
              {Math.round((completedSteps / checklist.length) * 100)}%
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {checklist.map((step) => (
              <div
                key={step.label}
                className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span
                    className={`text-sm truncate ${
                      step.done
                        ? 'text-slate-500 dark:text-slate-400 line-through'
                        : 'text-slate-900 dark:text-slate-100 font-medium'
                    }`}
                  >
                    {step.label}
                  </span>
                </div>
                {!step.done && (
                  <button
                    type="button"
                    onClick={step.action}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    {step.cta}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main Split: Recent Applications + Action Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Recent Applications
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('applications')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              View all <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentApps.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Briefcase className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No applications tracked yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Start by uploading your Master Resume, discovering or pasting a job description, and generating a tailored ATS resume.
              </p>
              <button
                type="button"
                onClick={() => onNavigate(masterResume ? 'find-jobs' : 'resume')}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                {masterResume ? 'Discover & Match Jobs' : 'Upload Master Resume'}
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Company & Role</th>
                    <th className="px-4 py-2.5 font-medium text-right">Match</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-5 py-2.5 font-medium text-right">Applied</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {recentApps.map((app) => (
                    <tr
                      key={app.id}
                      onClick={() => onNavigate('applications')}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{app.company}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                          {app.jobTitle} · {app.location}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <MatchScoreText score={app.matchScore} />
                      </td>
                      <td className="px-4 py-3">
                        <ApplicationStatusBadge status={app.status} />
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {app.applicationDate || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 space-y-6">
          {/* Quick Workflows */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Agent Workflows
            </h2>
            <div className="space-y-2">
              {[
                { icon: FileUp, label: 'Manage Master Resume', nav: 'resume' as NavSection },
                { icon: Search, label: 'Add Job Source / Posting', nav: 'find-jobs' as NavSection },
                { icon: SlidersHorizontal, label: 'Tailor Resume & Cover Letter', nav: 'resume-optimizer' as NavSection },
                { icon: Mail, label: 'Sync Gmail Recruitment Inbox', nav: 'email-intelligence' as NavSection },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.nav)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <item.icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    {item.label}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ))}
            </div>
          </div>

          {/* Upcoming Interviews */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Upcoming Interviews
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('interview-prep')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Prep Kits
              </button>
            </div>
            {upcomingInterviews.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                No scheduled interviews yet. Verified interview invites from Gmail or manually scheduled interviews will appear here.
              </p>
            ) : (
              <div className="space-y-2.5">
                {upcomingInterviews.map((intv) => (
                  <div
                    key={intv.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{intv.company}</div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">{intv.jobTitle}</div>
                    <div className="flex items-center gap-1.5 text-xs font-mono text-emerald-700 dark:text-emerald-400 pt-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {intv.scheduledAt}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
