import React, { useState, useRef } from 'react';
import {
  Upload,
  Shield,
  Trash2,
  CheckCircle2,
  Code2,
  FileText,
  Save,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { CandidateProfile, MasterResumeDoc, StructuredResume } from '../types/career';
import { apiUploadFile, apiPostJson } from '../lib/api';
import { createMasterResume, deleteSecondaryResume, updateCandidateProfile } from '../lib/firestoreService';
import { ConfirmDialog } from './ConfirmDialog';

interface ResumeViewProps {
  userId: string;
  profile: CandidateProfile | null;
  resumes: MasterResumeDoc[];
  onRefresh: () => Promise<void>;
}

const WORK_MODES = ['Remote', 'Hybrid', 'Onsite'];
const EXPERIENCE_LEVELS = ['Entry Level (0-2 yrs)', 'Mid-Level (2-5 yrs)', 'Senior (5-8 yrs)', 'Staff / Lead (8+ yrs)', 'Principal / Executive'];

function splitCsv(val: string): string[] {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ResumeView({ userId, profile, resumes, onRefresh }: ResumeViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedResumeId, setSelectedResumeId] = useState<string>(
    resumes.find((r) => r.isMaster)?.id || resumes[0]?.id || ''
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pastedResumeText, setPastedResumeText] = useState('');
  const [resumeTitle, setResumeTitle] = useState('');
  const [showRawJson, setShowRawJson] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MasterResumeDoc | null>(null);

  // Editable candidate profile form state
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [email, setEmail] = useState(profile?.email || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [location, setLocation] = useState(profile?.location || '');
  const [headline, setHeadline] = useState(profile?.headline || '');
  const [linkedinUrl, setLinkedinUrl] = useState(profile?.linkedinUrl || '');
  const [portfolioUrl, setPortfolioUrl] = useState(profile?.portfolioUrl || '');
  const [preferredTitles, setPreferredTitles] = useState((profile?.preferredJobTitles || []).join(', '));
  const [preferredLocations, setPreferredLocations] = useState((profile?.preferredLocations || []).join(', '));
  const [workModes, setWorkModes] = useState<string[]>(profile?.workModes || ['Remote', 'Hybrid']);
  const [experienceLevel, setExperienceLevel] = useState(profile?.experienceLevel || 'Mid-Level (2-5 yrs)');
  const [expectedSalary, setExpectedSalary] = useState(profile?.expectedSalary || '');
  const [preferredIndustries, setPreferredIndustries] = useState((profile?.preferredIndustries || []).join(', '));
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null);

  const hasMaster = resumes.some((r) => r.isMaster);
  const activeResume =
    resumes.find((r) => r.id === selectedResumeId) ||
    resumes.find((r) => r.isMaster) ||
    resumes[0] ||
    null;

  const hydrateProfileFromResume = async (extracted: StructuredResume) => {
    const nextFullName = fullName || extracted.personalInfo.fullName;
    const nextEmail = email || extracted.personalInfo.email;
    const nextPhone = phone || extracted.personalInfo.phone;
    const nextLocation = location || extracted.personalInfo.location;
    const nextHeadline = headline || extracted.personalInfo.headline;
    const nextLinkedin = linkedinUrl || extracted.personalInfo.linkedinUrl;
    const nextPortfolio = portfolioUrl || extracted.personalInfo.portfolioUrl;

    setFullName(nextFullName);
    setEmail(nextEmail);
    setPhone(nextPhone);
    setLocation(nextLocation);
    setHeadline(nextHeadline);
    setLinkedinUrl(nextLinkedin);
    setPortfolioUrl(nextPortfolio);

    await updateCandidateProfile(userId, {
      fullName: nextFullName,
      email: nextEmail,
      phone: nextPhone,
      location: nextLocation,
      headline: nextHeadline,
      summary: extracted.summary,
      linkedinUrl: nextLinkedin,
      portfolioUrl: nextPortfolio,
      skills: extracted.technicalSkills,
      onboardingCompleted: true,
    });
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploadSuccess(null);
    setUploading(true);
    try {
      const result = await apiUploadFile<{
        fileName: string;
        fileType: 'pdf' | 'docx' | 'txt';
        rawText: string;
        structuredData: StructuredResume;
      }>('/api/resume/extract', file);

      const isMaster = !hasMaster;
      const saved = await createMasterResume({
        userId,
        title: resumeTitle.trim() || (isMaster ? 'Master Resume' : file.name.replace(/\.[^.]+$/, '')),
        fileName: result.fileName,
        fileType: result.fileType,
        isMaster,
        rawText: result.rawText,
        structuredData: result.structuredData,
      });

      if (isMaster) {
        await hydrateProfileFromResume(result.structuredData);
      }

      setSelectedResumeId(saved.id);
      setResumeTitle('');
      setUploadSuccess(
        isMaster
          ? 'Master Resume extracted and locked immutably. Your candidate profile has been populated.'
          : `Additional resume version "${saved.title}" extracted and saved.`
      );
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to extract resume.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteExtract = async () => {
    if (pastedResumeText.trim().length < 30) {
      setUploadError('Please paste at least a short resume text (30+ characters).');
      return;
    }
    setUploadError(null);
    setUploadSuccess(null);
    setUploading(true);
    try {
      const result = await apiPostJson<{
        fileName: string;
        fileType: 'pdf' | 'docx' | 'txt';
        rawText: string;
        structuredData: StructuredResume;
      }>('/api/resume/extract', {
        rawText: pastedResumeText,
        fileName: (resumeTitle.trim() || 'resume') + '.txt',
      });

      const isMaster = !hasMaster;
      const saved = await createMasterResume({
        userId,
        title: resumeTitle.trim() || (isMaster ? 'Master Resume' : `Resume Version ${resumes.length + 1}`),
        fileName: result.fileName,
        fileType: result.fileType,
        isMaster,
        rawText: result.rawText,
        structuredData: result.structuredData,
      });

      if (isMaster) {
        await hydrateProfileFromResume(result.structuredData);
      }

      setSelectedResumeId(saved.id);
      setPastedResumeText('');
      setResumeTitle('');
      setPasteMode(false);
      setUploadSuccess(
        isMaster
          ? 'Master Resume extracted and locked immutably.'
          : `Additional resume version "${saved.title}" saved.`
      );
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to extract pasted resume.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileSavedMsg(null);
    try {
      await updateCandidateProfile(userId, {
        fullName,
        email,
        phone,
        location,
        headline,
        linkedinUrl,
        portfolioUrl,
        preferredJobTitles: splitCsv(preferredTitles),
        preferredLocations: splitCsv(preferredLocations),
        workModes,
        experienceLevel,
        expectedSalary,
        preferredIndustries: splitCsv(preferredIndustries),
        onboardingCompleted: true,
      });
      setProfileSavedMsg('Candidate profile and job preferences saved to Firestore.');
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const toggleWorkMode = (mode: string) => {
    setWorkModes((prev) => (prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]));
  };

  const handleDeleteSecondary = async () => {
    if (!deleteTarget || deleteTarget.isMaster) return;
    await deleteSecondaryResume(deleteTarget.id);
    setDeleteTarget(null);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            My Resume & Candidate Profile
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Upload your PDF or DOCX resume to extract structured career data. Your original Master Resume is never overwritten.
          </p>
        </div>
      </div>

      {uploadError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}
      {uploadSuccess && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{uploadSuccess}</span>
        </div>
      )}

      {/* Upload & Stored Versions Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {hasMaster ? 'Upload Additional Resume Version' : 'Upload Original Master Resume'}
            </h2>
            <button
              type="button"
              onClick={() => setPasteMode((v) => !v)}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              {pasteMode ? 'Upload PDF/DOCX File' : 'Or Paste Text'}
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Version Label (optional)
              </label>
              <input
                type="text"
                value={resumeTitle}
                onChange={(e) => setResumeTitle(e.target.value)}
                placeholder={hasMaster ? 'e.g., Backend Focus 2026' : 'Master Resume'}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            {!pasteMode ? (
              <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-6 text-center space-y-3">
                <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto" />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Select a PDF, DOCX, or TXT resume
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Validated on server (max 8 MB) · Extracted via Gemini AI
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
                >
                  {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {uploading ? 'Extracting Structured Data...' : 'Choose Resume File'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <textarea
                  rows={7}
                  value={pastedResumeText}
                  onChange={(e) => setPastedResumeText(e.target.value)}
                  placeholder="Paste full resume text here..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handlePasteExtract}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
                >
                  {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                  {uploading ? 'Extracting via Gemini...' : 'Extract & Save Resume'}
                </button>
              </div>
            )}
          </div>

          {/* Stored Resumes List */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Saved Uploaded Resumes ({resumes.length})
            </div>
            {resumes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No resumes uploaded yet. Your first upload is saved as your immutable Master Resume.
              </p>
            ) : (
              <div className="space-y-2">
                {resumes.map((r) => (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      activeResume?.id === r.id
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                    onClick={() => setSelectedResumeId(r.id)}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {r.title}
                        </span>
                        {r.isMaster && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <Shield className="w-3 h-3" /> Master
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {r.fileName} · {r.fileType.toUpperCase()}
                      </div>
                    </div>
                    {!r.isMaster && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(r);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        aria-label="Delete secondary resume"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Candidate Profile & Preferences Form */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Candidate Profile & Job Preferences
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Used by the Job Matching Engine to rank opportunities.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Profile
            </button>
          </div>

          {profileSavedMsg && (
            <div className="p-3 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg">
              {profileSavedMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Headline</label>
              <input
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g., Senior Full-Stack Engineer"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">LinkedIn URL</label>
              <input
                type="url"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                placeholder="https://linkedin.com/in/..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Portfolio / GitHub URL</label>
              <input
                type="url"
                value={portfolioUrl}
                onChange={(e) => setPortfolioUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Preferred Job Titles (comma-separated)
              </label>
              <input
                type="text"
                value={preferredTitles}
                onChange={(e) => setPreferredTitles(e.target.value)}
                placeholder="Software Engineer, Backend Engineer, AI Engineer"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Preferred Locations (comma-separated)
              </label>
              <input
                type="text"
                value={preferredLocations}
                onChange={(e) => setPreferredLocations(e.target.value)}
                placeholder="Bengaluru, Hyderabad, Remote"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Experience Level</label>
              <select
                value={experienceLevel}
                onChange={(e) => setExperienceLevel(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {EXPERIENCE_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Expected Salary</label>
              <input
                type="text"
                value={expectedSalary}
                onChange={(e) => setExpectedSalary(e.target.value)}
                placeholder="e.g., $120k - $150k / 25 - 35 LPA"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Preferred Industries (comma-separated)
              </label>
              <input
                type="text"
                value={preferredIndustries}
                onChange={(e) => setPreferredIndustries(e.target.value)}
                placeholder="SaaS, FinTech, Cloud Infrastructure, Developer Tools"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Work Mode Preferences
              </label>
              <div className="flex flex-wrap gap-2">
                {WORK_MODES.map((mode) => {
                  const selected = workModes.includes(mode);
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => toggleWorkMode(mode)}
                      className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        selected
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* Extracted Structured Resume Display */}
      {activeResume && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Structured Resume Extraction — {activeResume.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeResume.isMaster
                  ? 'Immutable Master Source of Truth · Protected against overwrite or deletion'
                  : 'Additional uploaded resume version'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRawJson((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              <Code2 className="w-3.5 h-3.5" />
              {showRawJson ? 'Structured View' : 'Inspect JSON'}
            </button>
          </div>

          {showRawJson ? (
            <pre className="p-6 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-[540px] bg-slate-50 dark:bg-slate-950">
              {JSON.stringify(activeResume.structuredData, null, 2)}
            </pre>
          ) : (
            <div className="p-6 space-y-6 text-sm">
              {/* Personal Info & Summary */}
              <div className="space-y-2 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {activeResume.structuredData.personalInfo.fullName || 'Unnamed Candidate'}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                  {[
                    activeResume.structuredData.personalInfo.email,
                    activeResume.structuredData.personalInfo.phone,
                    activeResume.structuredData.personalInfo.location,
                    activeResume.structuredData.personalInfo.linkedinUrl,
                    activeResume.structuredData.personalInfo.portfolioUrl,
                  ]
                    .filter(Boolean)
                    .map((item, idx) => (
                      <span key={idx}>{item}</span>
                    ))}
                </div>
                {activeResume.structuredData.summary && (
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed pt-2">
                    {activeResume.structuredData.summary}
                  </p>
                )}
              </div>

              {/* Technical Skills */}
              {activeResume.structuredData.technicalSkills.length > 0 && (
                <div className="space-y-2 pb-5 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Technical Skills</h3>
                  <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                    {activeResume.structuredData.technicalSkills.join(' · ')}
                  </p>
                </div>
              )}

              {/* Work Experience */}
              {activeResume.structuredData.workExperience.length > 0 && (
                <div className="space-y-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Work Experience</h3>
                  {activeResume.structuredData.workExperience.map((exp, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {exp.role} — {exp.company}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {[exp.startDate, exp.endDate].filter(Boolean).join(' – ')}
                        </div>
                      </div>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300 text-[13.5px]">
                        {exp.bullets.map((b, bi) => (
                          <li key={bi}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              {/* Projects */}
              {activeResume.structuredData.projects.length > 0 && (
                <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Projects</h3>
                  {activeResume.structuredData.projects.map((proj, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {proj.name}
                        {proj.technologies.length > 0 && (
                          <span className="font-normal text-xs text-slate-500 dark:text-slate-400 ml-2">
                            {proj.technologies.join(', ')}
                          </span>
                        )}
                      </div>
                      {proj.description && (
                        <p className="text-slate-700 dark:text-slate-300 text-[13.5px]">{proj.description}</p>
                      )}
                      {proj.highlights.length > 0 && (
                        <ul className="list-disc pl-5 space-y-0.5 text-slate-600 dark:text-slate-400 text-xs">
                          {proj.highlights.map((h, hi) => (
                            <li key={hi}>{h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Education, Certifications, Achievements, Publications */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {activeResume.structuredData.education.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Education</h3>
                    {activeResume.structuredData.education.map((edu, idx) => (
                      <div key={idx} className="text-sm">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{edu.institution}</div>
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          {[edu.degree, edu.field].filter(Boolean).join(' in ')} · {[edu.startDate, edu.endDate].filter(Boolean).join(' – ')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {activeResume.structuredData.certifications.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Certifications</h3>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {activeResume.structuredData.certifications.map((c, idx) => (
                        <li key={idx}>
                          <span className="font-medium">{c.name}</span>
                          {c.issuer ? ` — ${c.issuer}` : ''} {c.date ? `(${c.date})` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeResume.structuredData.achievements.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Achievements</h3>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {activeResume.structuredData.achievements.map((a, idx) => (
                        <li key={idx}>{a}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeResume.structuredData.publicationsAndPatents.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Publications & Patents
                    </h3>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {activeResume.structuredData.publicationsAndPatents.map((p, idx) => (
                        <li key={idx}>
                          <span className="font-medium">{p.title}</span>
                          {p.venue ? ` — ${p.venue}` : ''} {p.date ? `(${p.date})` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Resume Version"
        description={`Delete "${deleteTarget?.title}"? Your original Master Resume remains protected.`}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={handleDeleteSecondary}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
