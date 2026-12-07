/**
 * CareerPilot AI — Firestore Security Rules Specification Tests (Phase 0 TDD)
 * Verifies that all 12 Dirty Dozen adversarial payloads are rejected by firestore.rules.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  ruleGuard: string;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Application Create',
    operation: 'create',
    path: '/applications/app_spoof',
    auth: { uid: 'userA', email_verified: true },
    payload: { userId: 'userB', company: 'Acme', jobTitle: 'Engineer', location: 'Remote', matchScore: 80, status: 'DISCOVERED', dedupeKey: 'acme_eng', userApprovedSubmission: false },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidApplication enforces data.userId == request.auth.uid',
  },
  {
    id: 2,
    name: 'Unverified Email Read Attempt',
    operation: 'get',
    path: '/users/userA',
    auth: { uid: 'userA', email_verified: false },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isSignedIn() requires request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Cross-User PII Read on Candidate Profile',
    operation: 'get',
    path: '/candidate_profiles/userA',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isOwner(userId) strictly isolates PII to owner',
  },
  {
    id: 4,
    name: 'Unscoped List Query on Applications',
    operation: 'list',
    path: '/applications',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'allow list requires resource.data.userId == request.auth.uid',
  },
  {
    id: 5,
    name: 'Shadow / Ghost Field Injection on Job Source',
    operation: 'create',
    path: '/job_sources/src_ghost',
    auth: { uid: 'userA', email_verified: true },
    payload: { userId: 'userA', name: 'LinkedIn', platform: 'LinkedIn', url: 'https://linkedin.com/jobs', isAdmin: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidJobSource enforces data.keys().hasOnly(...)',
  },
  {
    id: 6,
    name: 'Master Resume Original Content Overwrite',
    operation: 'update',
    path: '/master_resumes/master_1',
    auth: { uid: 'userA', email_verified: true },
    payload: { rawText: 'Tampered content' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'master_resumes update only permits [title, updatedAt]',
  },
  {
    id: 7,
    name: 'Master Resume Deletion Attempt',
    operation: 'delete',
    path: '/master_resumes/master_1',
    auth: { uid: 'userA', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'master_resumes delete requires existing().isMaster == false',
  },
  {
    id: 8,
    name: 'Audit Trail Tampering on Application History',
    operation: 'update',
    path: '/application_history/hist_1',
    auth: { uid: 'userA', email_verified: true },
    payload: { note: 'Rewritten history' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'application_history has allow update: if false; allow delete: if false;',
  },
  {
    id: 9,
    name: 'ID Poisoning with Invalid Path Characters',
    operation: 'create',
    path: '/discovered_jobs/bad!id@with$poison',
    auth: { uid: 'userA', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidId(jobId) enforces ^[a-zA-Z0-9_\\-]+$ and <= 128 chars',
  },
  {
    id: 10,
    name: 'Client Timestamp Forgery',
    operation: 'create',
    path: '/applications/app_forged_ts',
    auth: { uid: 'userA', email_verified: true },
    payload: { userId: 'userA', company: 'Acme', jobTitle: 'SWE', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'incoming().createdAt == request.time rejects client-supplied timestamps',
  },
  {
    id: 11,
    name: 'Value Poisoning on Application Status Update',
    operation: 'update',
    path: '/applications/app_1',
    auth: { uid: 'userA', email_verified: true },
    payload: { status: 'INVALID_HACKED_STAGE' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidApplication wraps update and checks isValidApplicationStatus',
  },
  {
    id: 12,
    name: 'Orphaned Interview Preparation Record',
    operation: 'create',
    path: '/interview_preparation/prep_orphan',
    auth: { uid: 'userA', email_verified: true },
    payload: { userId: 'userA', applicationId: 'nonexistent_app' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'exists(/databases/$(database)/documents/applications/$(incoming().applicationId))',
  },
  {
    id: 13,
    name: 'Cross-User Application History Injection',
    operation: 'create',
    path: '/application_history/hist_cross_user',
    auth: { uid: 'userB', email_verified: true },
    payload: { userId: 'userB', applicationId: 'app_owned_by_userA', previousStatus: 'APPLIED', newStatus: 'INTERVIEW_SCHEDULED', source: 'MANUAL', note: 'Hijack' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'getAfter(/databases/$(database)/documents/applications/$(incoming().applicationId)).data.userId == request.auth.uid',
  },
];
