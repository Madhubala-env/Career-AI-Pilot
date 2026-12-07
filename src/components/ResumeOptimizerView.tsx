import React, { useState, useEffect } from 'react';
import {
  SlidersHorizontal,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  History,
  FileText,
  Briefcase,
  Copy,
} from 'lucide-react';
import type {
  ApplicationDoc,
  CoverLetterDoc,
  DiscoveredJobDoc,
  FormResponseItem,
  MasterResumeDoc,
  ResumeModification,
  ResumeVersionDoc,
  StructuredResume,
} from '../types/career';
import { apiPostJson } from '../lib/api';
import {
  attachApplicationMaterials,
  computeDedupeKey,
  createApplication,
  saveCoverLetter,
  saveResumeVersion,
} from '../lib/firestoreService';
import { exportResumeToDocx, exportResumeToPdf } from '../lib/resumeExport';
import { findDuplicateApplication } from '../lib/applicationUtils';
import { MatchScoreText } from './StatusBadge';

interface ResumeOptimizerViewProps {
  userId: string;
  masterResume: MasterResumeDoc | null;
  resumeVersions: ResumeVersionDoc[];
  coverLetters: CoverLetterDoc[];
  applications: ApplicationDoc[];
  prefillJob: DiscoveredJobDoc | null;
  onClearPrefill: () => void;
  onRefresh: () => Promise<void>;
  onGoToApplications: () => void;
}

interface OptimizationDraft {
  company: string;
  jobTitle: string;
  jobUrl: string;
  jobId?: string;
  compatibilityScore: number;
  matchedKeywords: string[];
  missingSkills: string[];
  relevantExperience: string[];
  modifications: ResumeModification[];
  optimizedResume: StructuredResume;
  coverLetter: string;
  formResponses: FormResponseItem[];
  integrityWarnings?: string[];
}

export function ResumeOptimizerView({
  userId,
  masterResume,
  resumeVersions,
  coverLetters,
  applications,
  prefillJob,
  onClearPrefill,
  onRefresh,
  onGoToApplications,
}: ResumeOptimizerViewProps) {
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [prefillJobId, setPrefillJobId] = useState<string | undefined>(undefined);

  const [optimizing, setOptimizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<OptimizationDraft | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<ResumeVersionDoc | null>(null);
  const [activeTab, setActiveTab] = useState<'diff' | 'preview' | 'cover-letter' | 'form-qa'>('diff');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (prefillJob) {
      setCompany(prefillJob.company);
      setJobTitle(prefillJob.title);
      setJobUrl(prefillJob.applicationUrl || '');
      setJobDescription(prefillJob.description);
      setPrefillJobId(prefillJob.id);
      setDraft(null);
      setSelectedVersion(null);
      onClearPrefill();
    }
  }, [prefillJob, onClearPrefill]);

  const handleRunOptimization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterResume) {
      setFeedback({ type: 'error', text: 'Please upload your Master Resume in My Resume first.' });
      return;
    }
    if (jobDescription.trim().length < 30) {
      setFeedback({ type: 'error', text: 'Please paste a full job description (at least 30 characters).' });
      return;
    }
    setOptimizing(true);
    setFeedback(null);
    setSelectedVersion(null);
    try {
      const res = await apiPostJson<{
        compatibilityScore: number;
        matchedKeywords: string[];
        missingSkills: string[];
        relevantExperience: string[];
        modifications: ResumeModification[];
        optimizedResume: StructuredResume;
        coverLetter: string;
        formResponses: FormResponseItem[];
        integrityWarnings?: string[];
      }>('/api/resume/optimize', {
        masterResume: masterResume.structuredData,
        jobDescription: jobDescription.trim(),
        company: company.trim(),
        jobTitle: jobTitle.trim(),
        jobUrl: jobUrl.trim(),
      });

      setDraft({
        company: company.trim(),
        jobTitle: jobTitle.trim(),
        jobUrl: jobUrl.trim(),
        jobId: prefillJobId,
        ...res,
      });
      setActiveTab('diff');
      setFeedback({
        type: 'success',
        text: 'Draft tailored resume generated. Review every modification carefully before approving and saving.',
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Resume optimization failed.' });
    } finally {
      setOptimizing(false);
    }
  };

  const handleApproveAndSave = async () => {
    if (!draft || !masterResume) return;
    setSaving(true);
    setFeedback(null);
    try {
      const existingForCompany = resumeVersions.filter(
        (v) =>
          v.company.toLowerCase() === draft.company.toLowerCase() &&
          v.jobTitle.toLowerCase() === draft.jobTitle.toLowerCase()
      );
      const nextVersionNumber = existingForCompany.length + 1;

      const savedVersion = await saveResumeVersion({
        userId,
        masterResumeId: masterResume.id,
        company: draft.company,
        jobTitle: draft.jobTitle,
        jobUrl: draft.jobUrl,
        versionNumber: nextVersionNumber,
        compatibilityScore: draft.compatibilityScore,
        matchedKeywords: draft.matchedKeywords,
        missingSkills: draft.missingSkills,
        relevantExperience: draft.relevantExperience,
        modifications: draft.modifications,
        optimizedResume: draft.optimizedResume,
        approvedByUser: true,
      });

      const savedLetter = await saveCoverLetter({
        userId,
        masterResumeId: masterResume.id,
        resumeVersionId: savedVersion.id,
        company: draft.company,
        jobTitle: draft.jobTitle,
        content: draft.coverLetter,
      });

      // Automatically link to existing application or create a RESUME_GENERATED record (never APPLIED!)
      const dedupeKey = computeDedupeKey(draft.company, draft.jobTitle, draft.jobUrl);
      const existingApp = findDuplicateApplication(
        {
          company: draft.company,
          jobTitle: draft.jobTitle,
          applicationUrl: draft.jobUrl,
          jobId: draft.jobId,
        },
        applications
      );

      if (existingApp) {
        await attachApplicationMaterials(existingApp.id, {
          resumeVersionId: savedVersion.id,
          resumeVersionLabel: `${draft.company} v${nextVersionNumber}`,
          coverLetterId: savedLetter.id,
          formResponses: draft.formResponses,
          status:
            existingApp.status === 'DISCOVERED' || existingApp.status === 'SHORTLISTED'
              ? 'RESUME_GENERATED'
              : existingApp.status,
        });
      } else {
        await createApplication(
          {
            userId,
            jobId: draft.jobId || '',
            company: draft.company,
            jobTitle: draft.jobTitle,
            location: draft.optimizedResume.personalInfo.location || 'Not specified',
            platform: draft.jobUrl.includes('linkedin.com')
              ? 'LinkedIn'
              : draft.jobUrl.includes('naukri.com')
                ? 'Naukri'
                : draft.jobUrl.includes('indeed.com')
                  ? 'Indeed'
                  : 'Company Career Page',
            matchScore: draft.compatibilityScore,
            resumeVersionId: savedVersion.id,
            resumeVersionLabel: `${draft.company} v${nextVersionNumber}`,
            coverLetterId: savedLetter.id,
            applicationUrl: draft.jobUrl,
            applicationDate: '',
            status: 'RESUME_GENERATED',
            formResponses: draft.formResponses,
            dedupeKey,
            notes: '',
            userApprovedSubmission: false,
          },
          `Generated tailored resume v${nextVersionNumber} and cover letter (${Math.round(draft.compatibilityScore)}% match)`
        );
      }

      setSelectedVersion(savedVersion);
      setDraft(null);
      setFeedback({
        type: 'success',
        text: `Approved & saved Resume v${nextVersionNumber}, cover letter, and linked application record. You can now export PDF/DOCX or proceed to My Applications.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save customized resume.' });
    } finally {
      setSaving(false);
    }
  };

  const activeData = draft
    ? {
        isUnsavedDraft: true,
        company: draft.company,
        jobTitle: draft.jobTitle,
        compatibilityScore: draft.compatibilityScore,
        matchedKeywords: draft.matchedKeywords,
        missingSkills: draft.missingSkills,
        relevantExperience: draft.relevantExperience,
        modifications: draft.modifications,
        optimizedResume: draft.optimizedResume,
        coverLetter: draft.coverLetter,
        formResponses: draft.formResponses,
        label: `${draft.company}_${draft.jobTitle}_Tailored`,
      }
    : selectedVersion
      ? {
          isUnsavedDraft: false,
          company: selectedVersion.company,
          jobTitle: selectedVersion.jobTitle,
          compatibilityScore: selectedVersion.compatibilityScore,
          matchedKeywords: selectedVersion.matchedKeywords,
          missingSkills: selectedVersion.missingSkills,
          relevantExperience: selectedVersion.relevantExperience || [],
          modifications: selectedVersion.modifications,
          optimizedResume: selectedVersion.optimizedResume,
          coverLetter:
            coverLetters.find((c) => c.resumeVersionId === selectedVersion.id)?.content ||
            'No cover letter linked to this version.',
          formResponses:
            applications.find((a) => a.resumeVersionId === selectedVersion.id)?.formResponses || [],
          label: `${selectedVersion.company}_${selectedVersion.jobTitle}_v${selectedVersion.versionNumber}`,
        }
      : null;

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            AI Resume Optimization Agent
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Tailor your Master Resume truthfully for any target role, inspect every before/after edit, and export ATS-ready PDF or DOCX.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          Strict factual accuracy · Zero fabricated skills
        </div>
      </div>

      {!masterResume && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Upload your original Master Resume in My Resume before optimizing for a job description.
        </div>
      )}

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

      {/* Input Form + Version History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleRunOptimization}
          className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Target Job Details
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Company Name</label>
              <input
                type="text"
                required
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="e.g., Stripe"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Job Title</label>
              <input
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="e.g., Backend Software Engineer"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Job Posting URL (optional)
              </label>
              <input
                type="url"
                value={jobUrl}
                onChange={(e) => setJobUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Job Description Text
            </label>
            <textarea
              rows={7}
              required
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste the complete job description, required skills, and responsibilities..."
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={optimizing || !masterResume}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
          >
            {optimizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <SlidersHorizontal className="w-4 h-4" />}
            {optimizing ? 'Analyzing JD & Tailoring Resume...' : 'Analyze & Generate Customized Resume'}
          </button>
        </form>

        {/* Version History Sidebar */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" />
              Version History ({resumeVersions.length})
            </h2>
          </div>
          {resumeVersions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              Approved customized resumes will appear here with full version history.
            </p>
          ) : (
            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
              {resumeVersions.map((ver) => (
                <button
                  key={ver.id}
                  type="button"
                  onClick={() => {
                    setDraft(null);
                    setSelectedVersion(ver);
                  }}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    selectedVersion?.id === ver.id
                      ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {ver.company} · v{ver.versionNumber}
                    </span>
                    <MatchScoreText score={ver.compatibilityScore} />
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{ver.jobTitle}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Review, Diff, Preview, Cover Letter & Export Panel */}
      {activeData && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {draft?.integrityWarnings && draft.integrityWarnings.length > 0 && activeData.isUnsavedDraft && (
            <div className="px-6 py-3.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/80 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-semibold">Factual Integrity Verification Applied</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {draft.integrityWarnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {activeData.jobTitle} — {activeData.company}
                </h2>
                <MatchScoreText score={activeData.compatibilityScore} />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeData.isUnsavedDraft
                  ? 'Pending your review · Inspect every modification below before saving to version history'
                  : 'Approved version saved to Firestore'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeData.isUnsavedDraft ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleApproveAndSave}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {saving ? 'Saving...' : 'Approve & Save Final Resume'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoToApplications}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-lg whitespace-nowrap"
                >
                  <Briefcase className="w-3.5 h-3.5" /> Open in My Applications
                </button>
              )}

              <button
                type="button"
                onClick={() => exportResumeToPdf(activeData.optimizedResume, activeData.label)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" /> Export PDF
              </button>
              <button
                type="button"
                onClick={() => exportResumeToDocx(activeData.optimizedResume, activeData.label)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" /> Export DOCX
              </button>
            </div>
          </div>

          {/* Keyword Analysis Summary Strip */}
          <div className="px-6 py-4 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                Matched Keywords ({activeData.matchedKeywords.length}):{' '}
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                {activeData.matchedKeywords.join(' · ') || 'None'}
              </span>
            </div>
            <div>
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                Missing Skills — Not Added to Resume ({activeData.missingSkills.length}):{' '}
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                {activeData.missingSkills.join(' · ') || 'None'}
              </span>
            </div>
          </div>

          {/* Interactive Tabs */}
          <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
            {[
              { id: 'diff' as const, label: `Modifications (${activeData.modifications.length})` },
              { id: 'preview' as const, label: 'ATS Resume Preview' },
              { id: 'cover-letter' as const, label: 'Tailored Cover Letter' },
              { id: 'form-qa' as const, label: `Form Responses (${activeData.formResponses.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === t.id
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-6">
            {activeTab === 'diff' && (
              <div className="space-y-4">
                {activeData.modifications.length === 0 ? (
                  <p className="text-sm text-slate-500">No text modifications were required.</p>
                ) : (
                  activeData.modifications.map((mod, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{mod.section}</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">{mod.reason}</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-semibold text-slate-500 mb-1">Original (Master Resume)</div>
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{mod.before || '—'}</p>
                        </div>
                        <div className="p-3 rounded-md bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900">
                          <div className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                            Optimized (Factual Edit)
                          </div>
                          <p className="text-slate-900 dark:text-slate-100 leading-relaxed">{mod.after}</p>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'preview' && (
              <div className="max-w-3xl mx-auto p-6 sm:p-8 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-5 text-sm">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                    {activeData.optimizedResume.personalInfo.fullName}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    {[
                      activeData.optimizedResume.personalInfo.email,
                      activeData.optimizedResume.personalInfo.phone,
                      activeData.optimizedResume.personalInfo.location,
                      activeData.optimizedResume.personalInfo.linkedinUrl,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                {activeData.optimizedResume.summary && (
                  <div className="space-y-1">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Summary</h3>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {activeData.optimizedResume.summary}
                    </p>
                  </div>
                )}
                {activeData.optimizedResume.technicalSkills.length > 0 && (
                  <div className="space-y-1">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                      Technical Skills (Ordered by Relevance)
                    </h3>
                    <p className="text-slate-800 dark:text-slate-200">
                      {activeData.optimizedResume.technicalSkills.join(', ')}
                    </p>
                  </div>
                )}
                {activeData.optimizedResume.workExperience.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Work Experience</h3>
                    {activeData.optimizedResume.workExperience.map((exp, i) => (
                      <div key={i} className="space-y-1">
                        <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
                          <span>
                            {exp.role} — {exp.company}
                          </span>
                          <span className="font-mono text-xs text-slate-500">
                            {exp.startDate} – {exp.endDate}
                          </span>
                        </div>
                        <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300 text-[13px]">
                          {exp.bullets.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                {activeData.optimizedResume.projects.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Prioritized Projects</h3>
                    {activeData.optimizedResume.projects.map((p, i) => (
                      <div key={i} className="space-y-0.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{p.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'cover-letter' && (
              <div className="max-w-3xl space-y-3">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => copyText(activeData.coverLetter, 'cover-letter')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedId === 'cover-letter' ? 'Copied' : 'Copy Cover Letter'}
                  </button>
                </div>
                <div className="p-6 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-800 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                  {activeData.coverLetter}
                </div>
              </div>
            )}

            {activeTab === 'form-qa' && (
              <div className="space-y-3">
                {activeData.formResponses.length === 0 ? (
                  <p className="text-sm text-slate-500">No form responses generated for this version.</p>
                ) : (
                  activeData.formResponses.map((qa, i) => (
                    <div
                      key={i}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{qa.question}</div>
                        <button
                          type="button"
                          onClick={() => copyText(qa.answer, `qa-${i}`)}
                          className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                        >
                          {copiedId === `qa-${i}` ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{qa.answer}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
