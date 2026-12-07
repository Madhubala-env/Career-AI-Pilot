import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildDeterministicApplicationId,
  buildDeterministicEmailId,
  buildDeterministicJobMatchId,
  buildDeterministicPrepId,
  computeApplicationFingerprint,
  getLocalDateYmd,
  normalizeLegacyStatus,
} from './applicationUtils';
import type {
  ApplicationDoc,
  ApplicationHistoryDoc,
  ApplicationStatus,
  AuditLogDoc,
  CandidateProfile,
  CoverLetterDoc,
  DiscoveredJobDoc,
  InterviewDoc,
  InterviewPreparationDoc,
  JobMatchDoc,
  JobSourceDoc,
  MasterResumeDoc,
  RecruitmentEmailDoc,
  ReminderDoc,
  ReminderIntervals,
  ResumeVersionDoc,
  UserDoc,
} from '../types/career';

export const DEFAULT_REMINDER_INTERVALS: ReminderIntervals = {
  noAcknowledgementDays: 5,
  followUpDays: 7,
  assessmentAlertHours: 24,
  interviewAlertHours: 24,
};

export function createSafeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function sanitizeIdSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
}

export function computeDedupeKey(company: string, jobTitle: string, url?: string): string {
  return computeApplicationFingerprint(company, jobTitle, url);
}

// ============================================================================
// Audit Logging Helper
// ============================================================================
export async function recordAuditLog(
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  const id = createSafeId('audit');
  const path = `audit_logs/${id}`;
  try {
    await setDoc(doc(db, 'audit_logs', id), {
      userId,
      action: action.slice(0, 120),
      entityType: entityType.slice(0, 80),
      entityId: entityId.slice(0, 128),
      summary: summary.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// User & Candidate Profile
// ============================================================================
export async function ensureUserAndProfile(authUser: {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
}): Promise<{ userDoc: UserDoc; profileDoc: CandidateProfile }> {
  const uid = authUser.uid;
  const userRef = doc(db, 'users', uid);
  const profileRef = doc(db, 'candidate_profiles', uid);

  let userDoc: UserDoc;
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const payload = {
        userId: uid,
        email: authUser.email.slice(0, 254),
        displayName: (authUser.displayName || authUser.email.split('@')[0]).slice(0, 120),
        photoURL: (authUser.photoURL || '').slice(0, 500),
        theme: 'light' as const,
        gmailConnected: false,
        gmailEmail: '',
        lastGmailSyncAt: '',
        reminderIntervals: DEFAULT_REMINDER_INTERVALS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, payload);
      userDoc = { id: uid, ...payload };
    } else {
      userDoc = { id: snap.id, ...(snap.data() as Omit<UserDoc, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  let profileDoc: CandidateProfile;
  try {
    const snap = await getDoc(profileRef);
    if (!snap.exists()) {
      const payload = {
        userId: uid,
        fullName: (authUser.displayName || '').slice(0, 140),
        email: authUser.email.slice(0, 254),
        phone: '',
        location: '',
        headline: '',
        summary: '',
        linkedinUrl: '',
        portfolioUrl: '',
        preferredJobTitles: [] as string[],
        preferredLocations: [] as string[],
        workModes: ['Remote', 'Hybrid'] as string[],
        experienceLevel: 'Mid-Senior',
        expectedSalary: '',
        preferredIndustries: [] as string[],
        skills: [] as string[],
        onboardingCompleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(profileRef, payload);
      profileDoc = { id: uid, ...payload };
    } else {
      profileDoc = { id: snap.id, ...(snap.data() as Omit<CandidateProfile, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `candidate_profiles/${uid}`);
  }

  return { userDoc, profileDoc };
}

export async function updateUserTheme(uid: string, theme: 'light' | 'dark'): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), { theme, updatedAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateUserReminderIntervals(
  uid: string,
  reminderIntervals: ReminderIntervals
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), { reminderIntervals, updatedAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateUserGmailStatus(
  uid: string,
  gmailConnected: boolean,
  gmailEmail: string,
  lastGmailSyncAt?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      gmailConnected,
      gmailEmail: gmailEmail.slice(0, 254),
      lastGmailSyncAt: (lastGmailSyncAt ?? new Date().toISOString()).slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateCandidateProfile(
  uid: string,
  updates: Partial<Omit<CandidateProfile, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.fullName !== undefined) clean.fullName = updates.fullName.slice(0, 140);
    if (updates.email !== undefined) clean.email = updates.email.slice(0, 254);
    if (updates.phone !== undefined) clean.phone = updates.phone.slice(0, 40);
    if (updates.location !== undefined) clean.location = updates.location.slice(0, 160);
    if (updates.headline !== undefined) clean.headline = updates.headline.slice(0, 240);
    if (updates.summary !== undefined) clean.summary = updates.summary.slice(0, 4000);
    if (updates.linkedinUrl !== undefined) clean.linkedinUrl = updates.linkedinUrl.slice(0, 500);
    if (updates.portfolioUrl !== undefined) clean.portfolioUrl = updates.portfolioUrl.slice(0, 500);
    if (updates.preferredJobTitles !== undefined) clean.preferredJobTitles = updates.preferredJobTitles.slice(0, 20);
    if (updates.preferredLocations !== undefined) clean.preferredLocations = updates.preferredLocations.slice(0, 20);
    if (updates.workModes !== undefined) clean.workModes = updates.workModes.slice(0, 5);
    if (updates.experienceLevel !== undefined) clean.experienceLevel = updates.experienceLevel.slice(0, 80);
    if (updates.expectedSalary !== undefined) clean.expectedSalary = updates.expectedSalary.slice(0, 120);
    if (updates.preferredIndustries !== undefined) clean.preferredIndustries = updates.preferredIndustries.slice(0, 20);
    if (updates.skills !== undefined) clean.skills = updates.skills.slice(0, 100);
    if (updates.onboardingCompleted !== undefined) clean.onboardingCompleted = updates.onboardingCompleted;

    await updateDoc(doc(db, 'candidate_profiles', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidate_profiles/${uid}`);
  }
}

// ============================================================================
// Generic Scoped Collection Loader (Bounded with limit for Quota Efficiency)
// ============================================================================
export async function loadUserCollection<T extends { id: string }>(
  colName: string,
  userId: string,
  maxDocs = 200
): Promise<T[]> {
  try {
    const q = query(collection(db, colName), where('userId', '==', userId), limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colName);
  }
}

export async function loadAllUserData(userId: string) {
  const [
    masterResumes,
    resumeVersions,
    coverLetters,
    jobSources,
    discoveredJobs,
    jobMatches,
    applications,
    applicationHistory,
    recruitmentEmails,
    interviews,
    reminders,
    interviewPreps,
    auditLogs,
  ] = await Promise.all([
    loadUserCollection<MasterResumeDoc>('master_resumes', userId, 50),
    loadUserCollection<ResumeVersionDoc>('resume_versions', userId, 150),
    loadUserCollection<CoverLetterDoc>('cover_letters', userId, 150),
    loadUserCollection<JobSourceDoc>('job_sources', userId, 100),
    loadUserCollection<DiscoveredJobDoc>('discovered_jobs', userId, 200),
    loadUserCollection<JobMatchDoc>('job_matches', userId, 200),
    loadUserCollection<ApplicationDoc>('applications', userId, 250),
    loadUserCollection<ApplicationHistoryDoc>('application_history', userId, 400),
    loadUserCollection<RecruitmentEmailDoc>('recruitment_emails', userId, 200),
    loadUserCollection<InterviewDoc>('interviews', userId, 100),
    loadUserCollection<ReminderDoc>('reminders', userId, 150),
    loadUserCollection<InterviewPreparationDoc>('interview_preparation', userId, 100),
    loadUserCollection<AuditLogDoc>('audit_logs', userId, 100),
  ]);

  return {
    masterResumes,
    resumeVersions,
    coverLetters,
    jobSources,
    discoveredJobs,
    jobMatches,
    applications: applications.map((a) => ({
      ...a,
      status: normalizeLegacyStatus(a.status),
    })),
    applicationHistory: applicationHistory.map((h) => ({
      ...h,
      newStatus: normalizeLegacyStatus(h.newStatus),
    })),
    recruitmentEmails,
    interviews,
    reminders,
    interviewPreps,
    auditLogs,
  };
}

// ============================================================================
// Master Resumes (Original Master Resume Never Overwritten)
// ============================================================================
export async function createMasterResume(
  data: Omit<MasterResumeDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<MasterResumeDoc> {
  const id = createSafeId('res');
  const payload = {
    userId: data.userId,
    title: data.title.slice(0, 160),
    fileName: data.fileName.slice(0, 255),
    fileType: data.fileType,
    isMaster: data.isMaster,
    rawText: data.rawText.slice(0, 120000),
    structuredData: data.structuredData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'master_resumes', id), payload);
    await recordAuditLog(
      data.userId,
      data.isMaster ? 'MASTER_RESUME_CREATED' : 'RESUME_UPLOADED',
      'master_resumes',
      id,
      `Uploaded ${data.fileName} (${data.isMaster ? 'Master Resume' : 'Additional Version'})`
    );
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `master_resumes/${id}`);
  }
}

export async function deleteSecondaryResume(resumeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'master_resumes', resumeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `master_resumes/${resumeId}`);
  }
}

// ============================================================================
// Customized Resume Versions & Cover Letters
// ============================================================================
export async function saveResumeVersion(
  data: Omit<ResumeVersionDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<ResumeVersionDoc> {
  const id = createSafeId('rver');
  const payload = {
    userId: data.userId,
    masterResumeId: data.masterResumeId,
    applicationId: data.applicationId || '',
    company: data.company.slice(0, 160),
    jobTitle: data.jobTitle.slice(0, 160),
    jobUrl: (data.jobUrl || '').slice(0, 1000),
    versionNumber: data.versionNumber,
    compatibilityScore: Math.max(0, Math.min(100, Math.round(data.compatibilityScore))),
    matchedKeywords: data.matchedKeywords.slice(0, 80),
    missingSkills: data.missingSkills.slice(0, 80),
    relevantExperience: (data.relevantExperience || []).slice(0, 40),
    modifications: data.modifications.slice(0, 60),
    optimizedResume: data.optimizedResume,
    approvedByUser: data.approvedByUser,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'resume_versions', id), payload);
    await recordAuditLog(
      data.userId,
      'RESUME_VERSION_SAVED',
      'resume_versions',
      id,
      `Saved customized resume v${data.versionNumber} for ${data.jobTitle} at ${data.company} (Score: ${payload.compatibilityScore}%)`
    );
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `resume_versions/${id}`);
  }
}

export async function saveCoverLetter(
  data: Omit<CoverLetterDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<CoverLetterDoc> {
  const id = createSafeId('cl');
  const payload = {
    userId: data.userId,
    masterResumeId: data.masterResumeId,
    resumeVersionId: data.resumeVersionId || '',
    applicationId: data.applicationId || '',
    company: data.company.slice(0, 160),
    jobTitle: data.jobTitle.slice(0, 200),
    content: data.content.slice(0, 15000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'cover_letters', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `cover_letters/${id}`);
  }
}

// ============================================================================
// Job Sources, Discovered Jobs & Job Matches
// ============================================================================
export async function createJobSource(
  data: Omit<JobSourceDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<JobSourceDoc> {
  const id = createSafeId('jsrc');
  const payload = {
    userId: data.userId,
    name: data.name.slice(0, 160),
    platform: data.platform,
    url: data.url.slice(0, 1000),
    notes: (data.notes || '').slice(0, 500),
    lastCheckedAt: data.lastCheckedAt || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'job_sources', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `job_sources/${id}`);
  }
}

export async function updateJobSourceChecked(sourceId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'job_sources', sourceId), {
      lastCheckedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `job_sources/${sourceId}`);
  }
}

export async function deleteJobSource(sourceId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'job_sources', sourceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `job_sources/${sourceId}`);
  }
}

export async function createDiscoveredJob(
  data: Omit<DiscoveredJobDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<DiscoveredJobDoc> {
  const id = createSafeId('job');
  const payload = {
    userId: data.userId,
    sourceId: data.sourceId || '',
    title: data.title.slice(0, 200),
    company: data.company.slice(0, 160),
    location: (data.location || 'Not specified').slice(0, 160),
    workMode: (data.workMode || 'Not specified').slice(0, 40),
    employmentType: (data.employmentType || 'Full-time').slice(0, 60),
    experienceRequired: (data.experienceRequired || 'Not specified').slice(0, 120),
    salaryRange: (data.salaryRange || 'Not disclosed').slice(0, 120),
    description: data.description.slice(0, 40000),
    requiredSkills: data.requiredSkills.slice(0, 60),
    preferredSkills: (data.preferredSkills || []).slice(0, 60),
    applicationUrl: (data.applicationUrl || '').slice(0, 1000),
    postedDate: (data.postedDate || '').slice(0, 64),
    platform: (data.platform || 'Other').slice(0, 60),
    dedupeHash: data.dedupeHash.slice(0, 128),
    isShortlisted: data.isShortlisted,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'discovered_jobs', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `discovered_jobs/${id}`);
  }
}

export async function toggleJobShortlist(jobId: string, isShortlisted: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'discovered_jobs', jobId), {
      isShortlisted,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `discovered_jobs/${jobId}`);
  }
}

export async function deleteDiscoveredJob(jobId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'discovered_jobs', jobId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `discovered_jobs/${jobId}`);
  }
}

export async function saveJobMatch(
  data: Omit<JobMatchDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<JobMatchDoc> {
  const id = buildDeterministicJobMatchId(data.userId, data.jobId);
  const payload = {
    userId: data.userId,
    jobId: data.jobId,
    masterResumeId: data.masterResumeId,
    overallScore: Math.max(0, Math.min(100, Math.round(data.overallScore))),
    skillScore: Math.max(0, Math.min(100, Math.round(data.skillScore ?? data.overallScore))),
    experienceScore: Math.max(0, Math.min(100, Math.round(data.experienceScore ?? data.overallScore))),
    qualificationScore: Math.max(0, Math.min(100, Math.round(data.qualificationScore ?? data.overallScore))),
    locationScore: Math.max(0, Math.min(100, Math.round(data.locationScore ?? data.overallScore))),
    matchedSkills: data.matchedSkills.slice(0, 60),
    missingSkills: data.missingSkills.slice(0, 60),
    explanation: data.explanation.slice(0, 2000),
    recommendations: (data.recommendations || []).slice(0, 20),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    const matchRef = doc(db, 'job_matches', id);
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(matchRef);
      if (existingSnap.exists()) {
        tx.update(matchRef, {
          overallScore: payload.overallScore,
          skillScore: payload.skillScore,
          experienceScore: payload.experienceScore,
          qualificationScore: payload.qualificationScore,
          locationScore: payload.locationScore,
          matchedSkills: payload.matchedSkills,
          missingSkills: payload.missingSkills,
          explanation: payload.explanation,
          recommendations: payload.recommendations,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(matchRef, payload);
      }
    });
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `job_matches/${id}`);
  }
}

// ============================================================================
// Applications & Immutable History Timeline (Race-Safe Transactional Creation)
// ============================================================================
export async function createApplication(
  data: Omit<ApplicationDoc, 'id' | 'createdAt' | 'updatedAt'>,
  historyNote: string,
  historySource: 'MANUAL' | 'GMAIL_AI' | 'SYSTEM' = 'SYSTEM'
): Promise<{ application: ApplicationDoc; history: ApplicationHistoryDoc | null; alreadyExisted?: boolean }> {
  const normalizedStatus = normalizeLegacyStatus(data.status);
  const fingerprint =
    data.dedupeKey && data.dedupeKey.startsWith('fp256_')
      ? data.dedupeKey.slice(0, 128)
      : computeApplicationFingerprint(data.company, data.jobTitle, data.applicationUrl);

  const id = buildDeterministicApplicationId(data.userId, fingerprint);
  const histId = createSafeId('hist');
  const auditId = createSafeId('audit');

  const payload = {
    userId: data.userId,
    jobId: data.jobId || '',
    company: data.company.trim().slice(0, 160),
    jobTitle: data.jobTitle.trim().slice(0, 200),
    location: (data.location || 'Not specified').trim().slice(0, 160),
    platform: (data.platform || 'Other').slice(0, 60),
    matchScore: Math.max(0, Math.min(100, Math.round(data.matchScore))),
    resumeVersionId: data.resumeVersionId || '',
    resumeVersionLabel: (data.resumeVersionLabel || '').slice(0, 120),
    coverLetterId: data.coverLetterId || '',
    applicationUrl: (data.applicationUrl || '').trim().slice(0, 1000),
    applicationDate: (data.applicationDate || '').slice(0, 64),
    status: normalizedStatus,
    formResponses: (data.formResponses || []).slice(0, 30),
    lastEmailReceivedAt: (data.lastEmailReceivedAt || '').slice(0, 64),
    lastEmailSubject: (data.lastEmailSubject || '').slice(0, 300),
    applicationReference: (data.applicationReference || '').slice(0, 120),
    dedupeKey: fingerprint,
    notes: (data.notes || '').slice(0, 4000),
    userApprovedSubmission: Boolean(data.userApprovedSubmission),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const historyPayload = {
    userId: data.userId,
    applicationId: id,
    previousStatus: 'NONE',
    newStatus: normalizedStatus,
    source: historySource,
    note: historyNote.slice(0, 1000),
    emailId: '',
    createdAt: serverTimestamp(),
  };

  const auditPayload = {
    userId: data.userId,
    action: 'APPLICATION_CREATED',
    entityType: 'applications',
    entityId: id,
    summary: `Created application for ${payload.jobTitle} at ${payload.company} (${normalizedStatus})`.slice(0, 1000),
    createdAt: serverTimestamp(),
  };

  try {
    // Race-safe atomic transaction: read deterministic doc ID first so concurrent requests
    // for the same user + SHA-256 fingerprint never create duplicate applications.
    const appRef = doc(db, 'applications', id);
    const histRef = doc(db, 'application_history', histId);
    const auditRef = doc(db, 'audit_logs', auditId);

    const txResult = await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(appRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as Omit<ApplicationDoc, 'id'>;
        return {
          application: {
            id: existingSnap.id,
            ...existingData,
            status: normalizeLegacyStatus(existingData.status),
          } as ApplicationDoc,
          history: null,
          alreadyExisted: true,
        };
      }

      tx.set(appRef, payload);
      tx.set(histRef, historyPayload);
      tx.set(auditRef, auditPayload);

      return {
        application: { id, ...payload } as ApplicationDoc,
        history: { id: histId, ...historyPayload } as ApplicationHistoryDoc,
        alreadyExisted: false,
      };
    });

    return txResult;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `applications/${id}`);
  }
}

export async function addApplicationHistory(
  data: Omit<ApplicationHistoryDoc, 'id' | 'createdAt'>
): Promise<ApplicationHistoryDoc> {
  const id = createSafeId('hist');
  const payload = {
    userId: data.userId,
    applicationId: data.applicationId,
    previousStatus: data.previousStatus.slice(0, 40),
    newStatus: normalizeLegacyStatus(data.newStatus),
    source: data.source,
    note: data.note.slice(0, 1000),
    emailId: data.emailId || '',
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'application_history', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `application_history/${id}`);
  }
}

export async function updateApplicationStatus(
  userId: string,
  app: ApplicationDoc,
  newStatus: ApplicationStatus,
  source: 'MANUAL' | 'GMAIL_AI' | 'SYSTEM',
  note: string,
  options?: {
    emailId?: string;
    lastEmailReceivedAt?: string;
    lastEmailSubject?: string;
    applicationReference?: string;
    markApprovedSubmission?: boolean;
    resumeVersionId?: string;
    resumeVersionLabel?: string;
  }
): Promise<ApplicationHistoryDoc> {
  const normalizedNext = normalizeLegacyStatus(newStatus);
  const histId = createSafeId('hist');
  const auditId = createSafeId('audit');

  const historyPayload = {
    userId,
    applicationId: app.id,
    previousStatus: normalizeLegacyStatus(app.status),
    newStatus: normalizedNext,
    source,
    note: note.slice(0, 1000),
    emailId: options?.emailId || '',
    createdAt: serverTimestamp(),
  };

  const auditPayload = {
    userId,
    action: 'APPLICATION_STATUS_UPDATED',
    entityType: 'applications',
    entityId: app.id,
    summary: `${app.company} (${app.jobTitle}): ${app.status} -> ${normalizedNext} [${source}]`.slice(0, 1000),
    createdAt: serverTimestamp(),
  };

  try {
    // Atomic multi-document commit: application update + immutable history + audit log
    const batch = writeBatch(db);
    const appRef = doc(db, 'applications', app.id);

    if (options?.markApprovedSubmission) {
      const updatePayload: Record<string, unknown> = {
        status: normalizedNext,
        applicationDate: app.applicationDate || getLocalDateYmd(),
        userApprovedSubmission: true,
        updatedAt: serverTimestamp(),
      };
      if (options.resumeVersionId !== undefined) {
        updatePayload.resumeVersionId = options.resumeVersionId;
        updatePayload.resumeVersionLabel = (options.resumeVersionLabel || 'Master Resume').slice(0, 120);
      }
      batch.update(appRef, updatePayload);
    } else if (options?.lastEmailReceivedAt || options?.lastEmailSubject || options?.applicationReference) {
      batch.update(appRef, {
        status: normalizedNext,
        lastEmailReceivedAt: (options.lastEmailReceivedAt ?? app.lastEmailReceivedAt ?? '').slice(0, 64),
        lastEmailSubject: (options.lastEmailSubject ?? app.lastEmailSubject ?? '').slice(0, 300),
        applicationReference: (options.applicationReference ?? app.applicationReference ?? '').slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(appRef, {
        status: normalizedNext,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'application_history', histId), historyPayload);
    batch.set(doc(db, 'audit_logs', auditId), auditPayload);
    await batch.commit();

    return { id: histId, ...historyPayload };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `applications/${app.id}`);
  }
}

export async function attachApplicationMaterials(
  applicationId: string,
  updates: {
    resumeVersionId?: string;
    resumeVersionLabel?: string;
    coverLetterId?: string;
    formResponses?: ApplicationDoc['formResponses'];
    status?: ApplicationStatus;
  }
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.resumeVersionId !== undefined) clean.resumeVersionId = updates.resumeVersionId;
    if (updates.resumeVersionLabel !== undefined) clean.resumeVersionLabel = updates.resumeVersionLabel.slice(0, 120);
    if (updates.coverLetterId !== undefined) clean.coverLetterId = updates.coverLetterId;
    if (updates.formResponses !== undefined) clean.formResponses = updates.formResponses.slice(0, 30);
    if (updates.status !== undefined) clean.status = updates.status;

    await updateDoc(doc(db, 'applications', applicationId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `applications/${applicationId}`);
  }
}

export async function updateApplicationNotes(applicationId: string, notes: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'applications', applicationId), {
      notes: notes.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `applications/${applicationId}`);
  }
}

export async function deleteApplication(applicationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'applications', applicationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `applications/${applicationId}`);
  }
}

// ============================================================================
// Recruitment Emails (Race-Safe Deduplication by UID + SHA-256 Message ID)
// ============================================================================
export async function saveRecruitmentEmail(
  data: Omit<RecruitmentEmailDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<RecruitmentEmailDoc | null> {
  const id = buildDeterministicEmailId(data.userId, data.gmailMessageId);
  try {
    const emailRef = doc(db, 'recruitment_emails', id);
    const payload = {
      userId: data.userId,
      gmailMessageId: data.gmailMessageId.slice(0, 128),
      threadId: (data.threadId || '').slice(0, 128),
      sender: data.sender.slice(0, 300),
      subject: data.subject.slice(0, 400),
      receivedAt: data.receivedAt.slice(0, 64),
      snippet: (data.snippet || '').slice(0, 2000),
      bodyPreview: (data.bodyPreview || '').slice(0, 12000),
      category: data.category,
      extractedCompany: data.extractedCompany.slice(0, 160),
      extractedJobTitle: (data.extractedJobTitle || '').slice(0, 200),
      applicationReference: (data.applicationReference || '').slice(0, 120),
      detectedStatus: (data.detectedStatus || '').slice(0, 60),
      interviewDate: (data.interviewDate || '').slice(0, 120),
      importantInstructions: (data.importantInstructions || '').slice(0, 2000),
      matchedApplicationId: data.matchedApplicationId || '',
      matchConfidence: Math.max(0, Math.min(100, Math.round(data.matchConfidence))),
      needsManualConfirmation: data.needsManualConfirmation,
      userConfirmed: data.userConfirmed,
      statusSynced: data.statusSynced,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const created = await runTransaction(db, async (tx) => {
      const existing = await tx.get(emailRef);
      if (existing.exists()) {
        return null; // Already processed — strictly prevent duplicate processing
      }
      tx.set(emailRef, payload);
      return { id, ...payload } as RecruitmentEmailDoc;
    });

    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `recruitment_emails/${id}`);
  }
}

export async function confirmAndUpdateEmail(
  emailId: string,
  updates: {
    category: RecruitmentEmailDoc['category'];
    extractedCompany: string;
    extractedJobTitle: string;
    matchedApplicationId: string;
    detectedStatus: string;
    needsManualConfirmation: boolean;
    userConfirmed: boolean;
    statusSynced: boolean;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'recruitment_emails', emailId), {
      category: updates.category,
      extractedCompany: updates.extractedCompany.slice(0, 160),
      extractedJobTitle: updates.extractedJobTitle.slice(0, 200),
      matchedApplicationId: updates.matchedApplicationId,
      detectedStatus: updates.detectedStatus.slice(0, 60),
      needsManualConfirmation: updates.needsManualConfirmation,
      userConfirmed: updates.userConfirmed,
      statusSynced: updates.statusSynced,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `recruitment_emails/${emailId}`);
  }
}

// ============================================================================
// Interviews, Reminders & Interview Preparation
// ============================================================================
export async function createInterview(
  data: Omit<InterviewDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<InterviewDoc> {
  const id = createSafeId('int');
  const payload = {
    userId: data.userId,
    applicationId: data.applicationId,
    company: data.company.slice(0, 160),
    jobTitle: data.jobTitle.slice(0, 200),
    interviewType: (data.interviewType || 'Technical / Hiring').slice(0, 80),
    scheduledAt: data.scheduledAt.slice(0, 80),
    locationOrLink: (data.locationOrLink || '').slice(0, 500),
    status: data.status,
    notes: (data.notes || '').slice(0, 2000),
    emailId: data.emailId || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'interviews', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `interviews/${id}`);
  }
}

export async function createReminder(
  data: Omit<ReminderDoc, 'id' | 'createdAt' | 'updatedAt'>
): Promise<ReminderDoc> {
  const id = createSafeId('rem');
  const payload = {
    userId: data.userId,
    applicationId: data.applicationId || '',
    type: data.type,
    title: data.title.slice(0, 200),
    description: (data.description || '').slice(0, 1000),
    dueAt: data.dueAt.slice(0, 64),
    status: data.status,
    draftFollowUpText: (data.draftFollowUpText || '').slice(0, 4000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'reminders', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reminders/${id}`);
  }
}

export async function updateReminderStatus(
  reminderId: string,
  status: 'COMPLETED' | 'DISMISSED'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reminders', reminderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reminders/${reminderId}`);
  }
}

export async function updateReminderDraft(
  reminderId: string,
  draftFollowUpText: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reminders', reminderId), {
      draftFollowUpText: draftFollowUpText.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reminders/${reminderId}`);
  }
}

export async function saveInterviewPreparation(
  data: Omit<InterviewPreparationDoc, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<InterviewPreparationDoc> {
  const id = existingId || buildDeterministicPrepId(data.userId, data.applicationId);
  try {
    const prepRef = doc(db, 'interview_preparation', id);
    const payload = {
      userId: data.userId,
      applicationId: data.applicationId,
      company: data.company.slice(0, 160),
      jobTitle: data.jobTitle.slice(0, 200),
      technicalQuestions: data.technicalQuestions.slice(0, 30),
      hrQuestions: data.hrQuestions.slice(0, 30),
      jdQuestions: data.jdQuestions.slice(0, 30),
      resumeQuestions: data.resumeQuestions.slice(0, 30),
      preparationTopics: (data.preparationTopics || []).slice(0, 30),
      companyNotes: data.companyNotes.slice(0, 10000),
      mockSessions: data.mockSessions.slice(0, 20),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(prepRef);
      if (snap.exists()) {
        tx.update(prepRef, {
          technicalQuestions: payload.technicalQuestions,
          hrQuestions: payload.hrQuestions,
          jdQuestions: payload.jdQuestions,
          resumeQuestions: payload.resumeQuestions,
          preparationTopics: payload.preparationTopics,
          companyNotes: payload.companyNotes,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(prepRef, payload);
      }
    });
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `interview_preparation/${id}`);
  }
}

export async function appendMockInterviewSession(
  prepId: string,
  mockSessions: InterviewPreparationDoc['mockSessions']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'interview_preparation', prepId), {
      mockSessions: mockSessions.slice(0, 20),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `interview_preparation/${prepId}`);
  }
}
