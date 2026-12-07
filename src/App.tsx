import React, { useEffect, useState, useCallback } from 'react';
import type { User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import {
  clearGmailAccessToken,
  connectGmailWithGoogle,
  formatAuthError,
  getGmailAccessToken,
  logoutUser,
  registerWithEmail,
  reloadCurrentUser,
  resendVerificationEmail,
  signInWithEmail,
  signInWithGoogle,
  subscribeToAuth,
  testFirestoreConnection,
} from './lib/firebase';
import { apiPostJson } from './lib/api';
import { findDuplicateApplication } from './lib/applicationUtils';
import {
  computeDedupeKey,
  createApplication,
  DEFAULT_REMINDER_INTERVALS,
  ensureUserAndProfile,
  loadAllUserData,
  updateUserGmailStatus,
  updateUserTheme,
} from './lib/firestoreService';
import type {
  ApplicationDoc,
  ApplicationHistoryDoc,
  AuditLogDoc,
  CandidateProfile,
  CoverLetterDoc,
  DiscoveredJobDoc,
  InterviewDoc,
  InterviewPreparationDoc,
  JobMatchDoc,
  JobSourceDoc,
  MasterResumeDoc,
  NavSection,
  RecruitmentEmailDoc,
  ReminderDoc,
  ResumeVersionDoc,
  UserDoc,
} from './types/career';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { SidebarLayout } from './components/SidebarLayout';
import { DashboardView } from './components/DashboardView';
import { ResumeView } from './components/ResumeView';
import { FindJobsView } from './components/FindJobsView';
import { JobMatchesView } from './components/JobMatchesView';
import { ResumeOptimizerView } from './components/ResumeOptimizerView';
import { ApplicationsView } from './components/ApplicationsView';
import { EmailIntelligenceView } from './components/EmailIntelligenceView';
import { InterviewPrepView } from './components/InterviewPrepView';
import { RemindersView } from './components/RemindersView';
import { AnalyticsView } from './components/AnalyticsView';
import { SettingsView } from './components/SettingsView';

function CareerPilotWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [gmailConnectedInSession, setGmailConnectedInSession] = useState(false);

  // Persisted Firestore collections
  const [userDoc, setUserDoc] = useState<UserDoc | null>(null);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [masterResumes, setMasterResumes] = useState<MasterResumeDoc[]>([]);
  const [resumeVersions, setResumeVersions] = useState<ResumeVersionDoc[]>([]);
  const [coverLetters, setCoverLetters] = useState<CoverLetterDoc[]>([]);
  const [jobSources, setJobSources] = useState<JobSourceDoc[]>([]);
  const [discoveredJobs, setDiscoveredJobs] = useState<DiscoveredJobDoc[]>([]);
  const [jobMatches, setJobMatches] = useState<JobMatchDoc[]>([]);
  const [applications, setApplications] = useState<ApplicationDoc[]>([]);
  const [applicationHistory, setApplicationHistory] = useState<ApplicationHistoryDoc[]>([]);
  const [recruitmentEmails, setRecruitmentEmails] = useState<RecruitmentEmailDoc[]>([]);
  const [interviews, setInterviews] = useState<InterviewDoc[]>([]);
  const [reminders, setReminders] = useState<ReminderDoc[]>([]);
  const [interviewPreps, setInterviewPreps] = useState<InterviewPreparationDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);

  // Cross-module handoff context
  const [prefillOptimizeJob, setPrefillOptimizeJob] = useState<DiscoveredJobDoc | null>(null);
  const [prepTargetAppId, setPrepTargetAppId] = useState<string | null>(null);

  useEffect(() => {
    testFirestoreConnection();
    const unsub = subscribeToAuth((user) => {
      setAuthUser(user);
      setGmailConnectedInSession(Boolean(getGmailAccessToken()));
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const refreshData = useCallback(async () => {
    if (!authUser || !authUser.emailVerified) return;
    const { userDoc: uDoc, profileDoc } = await ensureUserAndProfile({
      uid: authUser.uid,
      email: authUser.email || '',
      displayName: authUser.displayName || '',
      photoURL: authUser.photoURL || '',
    });
    setUserDoc(uDoc);
    setProfile(profileDoc);
    if (uDoc.theme === 'dark' || uDoc.theme === 'light') {
      setTheme(uDoc.theme);
    }

    const all = await loadAllUserData(authUser.uid);
    setMasterResumes(all.masterResumes);
    setResumeVersions(all.resumeVersions);
    setCoverLetters(all.coverLetters);
    setJobSources(all.jobSources);
    setDiscoveredJobs(all.discoveredJobs);
    setJobMatches(all.jobMatches);
    setApplications(all.applications);
    setApplicationHistory(all.applicationHistory);
    setRecruitmentEmails(all.recruitmentEmails);
    setInterviews(all.interviews);
    setReminders(all.reminders);
    setInterviewPreps(all.interviewPreps);
    setAuditLogs(all.auditLogs);
  }, [authUser]);

  useEffect(() => {
    if (!authReady || !authUser || !authUser.emailVerified) return;
    let cancelled = false;
    setDataLoading(true);
    refreshData()
      .catch((err) => {
        console.error('Failed loading CareerPilot workspace:', err);
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Unable to load workspace data.');
        }
      })
      .finally(() => {
        if (!cancelled) setDataLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, refreshData]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      // Basic Google Sign-In only; request restricted gmail.readonly scope incrementally
      // when the user explicitly connects Gmail in Email Intelligence.
      const result = await signInWithGoogle(false);
      setGmailConnectedInSession(Boolean(result.gmailAccessToken));
      if (result.user.email) {
        await ensureUserAndProfile({
          uid: result.user.uid,
          email: result.user.email,
          displayName: result.user.displayName || '',
          photoURL: result.user.photoURL || '',
        });
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  };

  const handleEmailRegister = async (fullName: string, email: string, password: string) => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      await registerWithEmail(fullName, email, password);
      setAuthInfo('Account created! Please check your inbox and verify your email address before continuing.');
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  };

  const handleResendVerification = async () => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      await resendVerificationEmail();
      setAuthInfo('Verification link resent. Please check your inbox and spam folder.');
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  };

  const handleCheckVerification = async () => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      const refreshed = await reloadCurrentUser();
      if (refreshed?.emailVerified) {
        setAuthUser({ ...refreshed } as User);
      } else {
        setAuthError('Your email is still not verified yet. Click the verification link in your inbox, then try again.');
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  };

  const handleConnectGmail = async (loginHint?: string) => {
    const result = await connectGmailWithGoogle(loginHint);
    const connected = Boolean(result.gmailAccessToken);
    setGmailConnectedInSession(connected);
    if (connected && authUser) {
      await updateUserGmailStatus(authUser.uid, true, result.user.email || loginHint || '');
      await refreshData();
    }
  };

  const handleDisconnectGmail = async () => {
    try {
      await apiPostJson('/api/gmail/disconnect', {}, { optionalGmailToken: true });
    } catch {
      // Clear local session token even if remote revocation fails
    } finally {
      clearGmailAccessToken();
      setGmailConnectedInSession(false);
      if (authUser) {
        await updateUserGmailStatus(authUser.uid, false, '');
        await refreshData();
      }
    }
  };

  const handleToggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (authUser) {
      await updateUserTheme(authUser.uid, next);
    }
  };

  const handleLogout = async () => {
    await logoutUser();
    setGmailConnectedInSession(false);
    setUserDoc(null);
    setProfile(null);
    setAuthError(null);
    setAuthInfo(null);
  };

  const handleStartApplicationFromJob = async (job: DiscoveredJobDoc, matchScore: number) => {
    if (!authUser) return;
    const dedupeKey = computeDedupeKey(job.company, job.title, job.applicationUrl);
    const exists = findDuplicateApplication(
      {
        company: job.company,
        jobTitle: job.title,
        applicationUrl: job.applicationUrl,
        jobId: job.id,
      },
      applications
    );
    if (!exists) {
      await createApplication(
        {
          userId: authUser.uid,
          jobId: job.id,
          company: job.company,
          jobTitle: job.title,
          location: job.location,
          platform: job.platform || 'Other',
          matchScore: Math.round(matchScore),
          applicationUrl: job.applicationUrl,
          applicationDate: '',
          status: job.isShortlisted ? 'SHORTLISTED' : 'DISCOVERED',
          dedupeKey,
          notes: '',
          userApprovedSubmission: false,
        },
        `Started tracking application from discovered job (${job.platform || 'Job Discovery'})`
      );
      await refreshData();
    }
    setActiveNav('applications');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Initializing CareerPilot AI...
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthGate
        onGoogleSignIn={handleGoogleSignIn}
        onEmailSignIn={handleEmailSignIn}
        onEmailRegister={handleEmailRegister}
        error={authError}
        infoMessage={authInfo}
      />
    );
  }

  if (!authUser.emailVerified) {
    return (
      <AuthGate
        onGoogleSignIn={handleGoogleSignIn}
        onEmailSignIn={handleEmailSignIn}
        onEmailRegister={handleEmailRegister}
        error={authError}
        infoMessage={authInfo}
        unverifiedEmail={authUser.email || 'your email address'}
        onResendVerification={handleResendVerification}
        onCheckVerification={handleCheckVerification}
        onSignOut={handleLogout}
      />
    );
  }

  const primaryMasterResume =
    masterResumes.find((r) => r.isMaster) || masterResumes[0] || null;
  const pendingReminders = reminders.filter((r) => r.status === 'PENDING');
  const emailsNeedingReview = recruitmentEmails.filter((e) => e.needsManualConfirmation && !e.userConfirmed);

  return (
    <SidebarLayout
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      userDisplayName={profile?.fullName || authUser.displayName || 'Candidate'}
      userEmail={authUser.email || ''}
      userPhotoUrl={authUser.photoURL || undefined}
      onLogout={handleLogout}
      pendingReminders={pendingReminders}
      emailsNeedingReview={emailsNeedingReview}
    >
      {dataLoading ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          Loading your CareerPilot AI workspace...
        </div>
      ) : (
        <>
          {activeNav === 'dashboard' && (
            <DashboardView
              profile={profile}
              masterResume={primaryMasterResume}
              discoveredJobs={discoveredJobs}
              applications={applications}
              recruitmentEmails={recruitmentEmails}
              interviews={interviews}
              reminders={reminders}
              gmailConnected={gmailConnectedInSession}
              onNavigate={setActiveNav}
            />
          )}

          {activeNav === 'resume' && (
            <ResumeView
              userId={authUser.uid}
              profile={profile}
              resumes={masterResumes}
              onRefresh={refreshData}
            />
          )}

          {activeNav === 'find-jobs' && (
            <FindJobsView
              userId={authUser.uid}
              masterResume={primaryMasterResume}
              profile={profile}
              jobSources={jobSources}
              discoveredJobs={discoveredJobs}
              jobMatches={jobMatches}
              onRefresh={refreshData}
              onOptimizeJob={(job) => {
                setPrefillOptimizeJob(job);
                setActiveNav('resume-optimizer');
              }}
              onStartApplication={handleStartApplicationFromJob}
            />
          )}

          {activeNav === 'job-matches' && (
            <JobMatchesView
              userId={authUser.uid}
              masterResume={primaryMasterResume}
              profile={profile}
              discoveredJobs={discoveredJobs}
              jobMatches={jobMatches}
              onRefresh={refreshData}
              onOptimizeJob={(job) => {
                setPrefillOptimizeJob(job);
                setActiveNav('resume-optimizer');
              }}
              onStartApplication={handleStartApplicationFromJob}
            />
          )}

          {activeNav === 'resume-optimizer' && (
            <ResumeOptimizerView
              userId={authUser.uid}
              masterResume={primaryMasterResume}
              resumeVersions={resumeVersions}
              coverLetters={coverLetters}
              applications={applications}
              prefillJob={prefillOptimizeJob}
              onClearPrefill={() => setPrefillOptimizeJob(null)}
              onRefresh={refreshData}
              onGoToApplications={() => setActiveNav('applications')}
            />
          )}

          {activeNav === 'applications' && (
            <ApplicationsView
              userId={authUser.uid}
              applications={applications}
              history={applicationHistory}
              resumeVersions={resumeVersions}
              coverLetters={coverLetters}
              recruitmentEmails={recruitmentEmails}
              onRefresh={refreshData}
              onOpenInterviewPrep={(appId) => {
                setPrepTargetAppId(appId);
                setActiveNav('interview-prep');
              }}
            />
          )}

          {activeNav === 'email-intelligence' && (
            <EmailIntelligenceView
              userId={authUser.uid}
              gmailConnected={gmailConnectedInSession}
              gmailEmail={userDoc?.gmailEmail || authUser.email || ''}
              lastGmailSyncAt={userDoc?.lastGmailSyncAt}
              applications={applications}
              history={applicationHistory}
              emails={recruitmentEmails}
              onConnectGmail={handleConnectGmail}
              onDisconnectGmail={handleDisconnectGmail}
              onRefresh={refreshData}
            />
          )}

          {activeNav === 'interview-prep' && (
            <InterviewPrepView
              userId={authUser.uid}
              masterResume={primaryMasterResume}
              resumeVersions={resumeVersions}
              discoveredJobs={discoveredJobs}
              applications={applications}
              preps={interviewPreps}
              initialAppId={prepTargetAppId}
              onClearInitialApp={() => setPrepTargetAppId(null)}
              onRefresh={refreshData}
            />
          )}

          {activeNav === 'reminders' && (
            <RemindersView
              userId={authUser.uid}
              profile={profile}
              applications={applications}
              interviews={interviews}
              reminders={reminders}
              intervals={userDoc?.reminderIntervals || DEFAULT_REMINDER_INTERVALS}
              onRefresh={refreshData}
            />
          )}

          {activeNav === 'analytics' && (
            <AnalyticsView
              discoveredJobs={discoveredJobs}
              jobMatches={jobMatches}
              applications={applications}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              userId={authUser.uid}
              userDoc={userDoc}
              theme={theme}
              onToggleTheme={handleToggleTheme}
              gmailConnected={gmailConnectedInSession}
              onConnectGmail={handleConnectGmail}
              onDisconnectGmail={handleDisconnectGmail}
              auditLogs={auditLogs}
              onRefresh={refreshData}
            />
          )}
        </>
      )}
    </SidebarLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CareerPilotWorkspace />
    </ErrorBoundary>
  );
}
