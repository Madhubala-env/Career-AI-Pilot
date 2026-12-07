# CareerPilot AI — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document across all 15 collections contains a `userId` field that must strictly equal `request.auth.uid`, and `request.auth.token.email_verified == true` is required for all reads and writes.
2. **PII Isolation**: `/users/{userId}` and `/candidate_profiles/{userId}` contain email, phone, and personal career metadata; only the owner (`request.auth.uid == userId`) can read or write them.
3. **Immutable Master Resume**: Original uploaded resumes in `/master_resumes/{resumeId}` cannot have `rawText`, `fileName`, `fileType`, `structuredData`, or `isMaster` overwritten after creation, and documents with `isMaster == true` cannot be deleted.
4. **Append-Only Audit Trails**: `/application_history/{historyId}` and `/audit_logs/{logId}` are strictly append-only (updates and deletes denied).
5. **Relational Integrity**: `resume_versions`, `cover_letters`, `job_matches`, `application_history`, `interviews`, and `interview_preparation` verify parent document existence and ownership on `create`.
6. **Temporal Integrity**: All `createdAt` fields on `create` and `updatedAt` fields on `create`/`update` must equal `request.time`.
7. **Volumetric & Key Guarding**: All IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string and list has explicit upper bounds, and all creates/updates enforce `hasAll` + `hasOnly` / `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Identity Spoofing on Create**: User A attempts to create `/applications/app1` with `userId: "userB"`.
2. **Unverified Email Bypass**: Authenticated token with `email_verified: false` attempts to read `/users/userA`.
3. **Cross-User PII Read**: User B attempts `get` on `/candidate_profiles/userA`.
4. **Unscoped List Query**: User B attempts `list` on `/applications` without filtering `userId == "userB"`.
5. **Shadow / Ghost Field Injection**: User A creates `/job_sources/src1` with extra field `isAdmin: true`.
6. **Master Resume Overwrite Attack**: User A attempts to `update` `rawText` or `isMaster` on `/master_resumes/master1`.
7. **Master Resume Deletion Attack**: User A attempts to `delete` `/master_resumes/master1` where `isMaster == true`.
8. **Audit Trail Tampering**: User A attempts to `update` or `delete` `/application_history/hist1`.
9. **ID Poisoning Attack**: User A attempts to create `/discovered_jobs/<200-char-invalid-id!@#>` with invalid characters/size.
10. **Timestamp Forgery**: User A attempts to create `/applications/app2` with a backdated client timestamp instead of `request.time`.
11. **Value Poisoning on Update**: User A updates `/applications/app1` setting `status: "HACKED_STATUS"` (outside the 12-stage enum).
12. **Orphaned Relational Record**: User A creates `/interview_preparation/prep1` pointing to a non-existent `applicationId: "missingApp"`.
