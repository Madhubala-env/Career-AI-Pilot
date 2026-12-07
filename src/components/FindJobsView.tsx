import React, { useState } from 'react';
import {
  Plus,
  Globe,
  ExternalLink,
  Trash2,
  Loader2,
  Bookmark,
  BookmarkCheck,
  Target,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  FileText,
  Eye,
  X,
} from 'lucide-react';
import type {
  CandidateProfile,
  DiscoveredJobDoc,
  JobMatchDoc,
  JobPlatform,
  JobSourceDoc,
  MasterResumeDoc,
} from '../types/career';
import { apiPostJson } from '../lib/api';
import {
  computeDedupeKey,
  createDiscoveredJob,
  createJobSource,
  deleteDiscoveredJob,
  deleteJobSource,
  saveJobMatch,
  toggleJobShortlist,
  updateJobSourceChecked,
} from '../lib/firestoreService';
import { MatchScoreText } from './StatusBadge';

interface FindJobsViewProps {
  userId: string;
  masterResume: MasterResumeDoc | null;
  profile: CandidateProfile | null;
  jobSources: JobSourceDoc[];
  discoveredJobs: DiscoveredJobDoc[];
  jobMatches: JobMatchDoc[];
  onRefresh: () => Promise<void>;
  onOptimizeJob: (job: DiscoveredJobDoc) => void;
  onStartApplication: (job: DiscoveredJobDoc, matchScore: number) => Promise<void>;
}

const PLATFORMS: JobPlatform[] = ['LinkedIn', 'Naukri', 'Indeed', 'Company Career Page', 'Other'];

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function FindJobsView({
  userId,
  masterResume,
  profile,
  jobSources,
  discoveredJobs,
  jobMatches,
  onRefresh,
  onOptimizeJob,
  onStartApplication,
}: FindJobsViewProps) {
  const [sourceName, setSourceName] = useState('');
  const [sourcePlatform, setSourcePlatform] = useState<JobPlatform>('Company Career Page');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceNotes, setSourceNotes] = useState('');
  const [savingSource, setSavingSource] = useState(false);

  const [pasteUrl, setPasteUrl] = useState('');
  const [pastePlatform, setPastePlatform] = useState<JobPlatform>('LinkedIn');
  const [pasteText, setPasteText] = useState('');
  const [parsingJob, setParsingJob] = useState(false);

  const [fetchingSourceId, setFetchingSourceId] = useState<string | null>(null);
  const [scoringJobId, setScoringJobId] = useState<string | null>(null);
  const [selectedDetailJob, setSelectedDetailJob] = useState<DiscoveredJobDoc | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const matchByJobId = new Map(jobMatches.map((m) => [m.jobId, m]));
  const existingHashes = new Set(discoveredJobs.map((j) => j.dedupeHash));

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceName.trim() || !isSafeHttpUrl(sourceUrl.trim())) {
      setFeedback({ type: 'error', text: 'Enter a source name and a valid http(s) URL.' });
      return;
    }
    setSavingSource(true);
    setFeedback(null);
    try {
      await createJobSource({
        userId,
        name: sourceName.trim(),
        platform: sourcePlatform,
        url: sourceUrl.trim(),
        notes: sourceNotes.trim(),
      });
      setSourceName('');
      setSourceUrl('');
      setSourceNotes('');
      setFeedback({ type: 'success', text: 'Job source saved to Firestore.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save job source.' });
    } finally {
      setSavingSource(false);
    }
  };

  const handleFetchFromSource = async (source: JobSourceDoc) => {
    setFetchingSourceId(source.id);
    setFeedback(null);
    try {
      const res = await apiPostJson<{
        jobs: Array<{
          title: string;
          company: string;
          location: string;
          workMode: string;
          employmentType: string;
          experienceRequired: string;
          salaryRange: string;
          description: string;
          requiredSkills: string[];
          preferredSkills: string[];
          applicationUrl: string;
          postedDate: string;
          platform: string;
        }>;
      }>('/api/jobs/fetch-source', { url: source.url, platform: source.platform });

      let added = 0;
      let duplicates = 0;
      for (const j of res.jobs || []) {
        const hash = computeDedupeKey(j.company, j.title, j.applicationUrl);
        if (existingHashes.has(hash)) {
          duplicates++;
          continue;
        }
        existingHashes.add(hash);
        await createDiscoveredJob({
          userId,
          sourceId: source.id,
          title: j.title,
          company: j.company,
          location: j.location,
          workMode: j.workMode,
          employmentType: j.employmentType,
          experienceRequired: j.experienceRequired,
          salaryRange: j.salaryRange,
          description: j.description,
          requiredSkills: j.requiredSkills,
          preferredSkills: j.preferredSkills,
          applicationUrl: j.applicationUrl || source.url,
          postedDate: j.postedDate,
          platform: source.platform,
          dedupeHash: hash,
          isShortlisted: false,
        });
        added++;
      }

      await updateJobSourceChecked(source.id);
      setFeedback({
        type: 'success',
        text:
          added > 0
            ? `Extracted ${added} new job listing${added === 1 ? '' : 's'} from ${source.name}${duplicates > 0 ? ` (${duplicates} duplicate skipped)` : ''}.`
            : duplicates > 0
              ? `All ${duplicates} listing(s) from ${source.name} were already discovered.`
              : `No open listings were found in the public response for ${source.name}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to fetch listings from this source.',
      });
    } finally {
      setFetchingSourceId(null);
    }
  };

  const handleParseJobDescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pasteText.trim().length < 30) {
      setFeedback({ type: 'error', text: 'Please paste a job description (at least 30 characters).' });
      return;
    }
    if (pasteUrl.trim() && !isSafeHttpUrl(pasteUrl.trim())) {
      setFeedback({ type: 'error', text: 'Application URL must start with http:// or https://.' });
      return;
    }

    setParsingJob(true);
    setFeedback(null);
    try {
      const parsed = await apiPostJson<{
        title: string;
        company: string;
        location: string;
        workMode: string;
        employmentType: string;
        experienceRequired: string;
        salaryRange: string;
        description: string;
        requiredSkills: string[];
        preferredSkills: string[];
        applicationUrl: string;
        postedDate: string;
      }>('/api/jobs/parse-text', {
        rawText: pasteText.trim(),
        applicationUrl: pasteUrl.trim(),
        platform: pastePlatform,
      });

      const hash = computeDedupeKey(parsed.company, parsed.title, parsed.applicationUrl || pasteUrl.trim());
      if (existingHashes.has(hash)) {
        setFeedback({
          type: 'error',
          text: `Duplicate job detected: "${parsed.title}" at ${parsed.company} is already in your discovered jobs.`,
        });
        return;
      }

      const savedJob = await createDiscoveredJob({
        userId,
        title: parsed.title,
        company: parsed.company,
        location: parsed.location,
        workMode: parsed.workMode,
        employmentType: parsed.employmentType,
        experienceRequired: parsed.experienceRequired,
        salaryRange: parsed.salaryRange,
        description: parsed.description || pasteText.trim(),
        requiredSkills: parsed.requiredSkills,
        preferredSkills: parsed.preferredSkills,
        applicationUrl: pasteUrl.trim() || parsed.applicationUrl,
        postedDate: parsed.postedDate,
        platform: pastePlatform,
        dedupeHash: hash,
        isShortlisted: false,
      });

      // Automatically score against Master Resume if available
      if (masterResume) {
        try {
          const matchRes = await apiPostJson<{
            overallScore: number;
            skillScore: number;
            experienceScore: number;
            qualificationScore: number;
            locationScore: number;
            matchedSkills: string[];
            missingSkills: string[];
            explanation: string;
            recommendations: string[];
          }>('/api/jobs/match', {
            masterResume: masterResume.structuredData,
            candidateProfile: {
              preferredJobTitles: profile?.preferredJobTitles || [],
              preferredLocations: profile?.preferredLocations || [],
              workModes: profile?.workModes || [],
              experienceLevel: profile?.experienceLevel || '',
              expectedSalary: profile?.expectedSalary || '',
              preferredIndustries: profile?.preferredIndustries || [],
            },
            job: {
              title: savedJob.title,
              company: savedJob.company,
              location: savedJob.location,
              workMode: savedJob.workMode,
              employmentType: savedJob.employmentType,
              experienceRequired: savedJob.experienceRequired,
              description: savedJob.description,
              requiredSkills: savedJob.requiredSkills,
            },
          });

          await saveJobMatch({
            userId,
            jobId: savedJob.id,
            masterResumeId: masterResume.id,
            ...matchRes,
          });
        } catch (scoreErr) {
          console.warn('Auto match scoring skipped:', scoreErr);
        }
      }

      setPasteText('');
      setPasteUrl('');
      setFeedback({
        type: 'success',
        text: `Extracted "${savedJob.title}" at ${savedJob.company}${masterResume ? ' and calculated match score.' : '.'}`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to parse job description.' });
    } finally {
      setParsingJob(false);
    }
  };

  const handleScoreJob = async (job: DiscoveredJobDoc) => {
    if (!masterResume) {
      setFeedback({ type: 'error', text: 'Upload your Master Resume first to calculate job compatibility scores.' });
      return;
    }
    setScoringJobId(job.id);
    setFeedback(null);
    try {
      const matchRes = await apiPostJson<{
        overallScore: number;
        skillScore: number;
        experienceScore: number;
        qualificationScore: number;
        locationScore: number;
        matchedSkills: string[];
        missingSkills: string[];
        explanation: string;
        recommendations: string[];
      }>('/api/jobs/match', {
        masterResume: masterResume.structuredData,
        candidateProfile: {
          preferredJobTitles: profile?.preferredJobTitles || [],
          preferredLocations: profile?.preferredLocations || [],
          workModes: profile?.workModes || [],
          experienceLevel: profile?.experienceLevel || '',
          expectedSalary: profile?.expectedSalary || '',
          preferredIndustries: profile?.preferredIndustries || [],
        },
        job: {
          title: job.title,
          company: job.company,
          location: job.location,
          workMode: job.workMode,
          employmentType: job.employmentType,
          experienceRequired: job.experienceRequired,
          description: job.description,
          requiredSkills: job.requiredSkills,
        },
      });
      await saveJobMatch({
        userId,
        jobId: job.id,
        masterResumeId: masterResume.id,
        ...matchRes,
      });
      setFeedback({ type: 'success', text: `Calculated ${Math.round(matchRes.overallScore)}% match for ${job.company}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to score job.' });
    } finally {
      setScoringJobId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Find Jobs & Manage Sources
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Save permitted job search URLs, fetch open listings from public career feeds, or paste job descriptions directly from LinkedIn, Naukri, or Indeed.
        </p>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Two-Column Input Area: Add Job Source + Extract Pasted Job */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleAddSource}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Add Job Source
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Bookmark LinkedIn/Naukri/Indeed search links or connect public career pages and JSON/RSS feeds.
            </p>
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Source Name</label>
              <input
                type="text"
                required
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                placeholder="e.g., Stripe Engineering Careers or Remotive API"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Platform</label>
              <select
                value={sourcePlatform}
                onChange={(e) => setSourcePlatform(e.target.value as JobPlatform)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">URL</label>
              <input
                type="url"
                required
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://remotive.com/api/remote-jobs?limit=5"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Notes (optional)</label>
              <input
                type="text"
                value={sourceNotes}
                onChange={(e) => setSourceNotes(e.target.value)}
                placeholder="Target team, search filters, etc."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={savingSource}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
            >
              {savingSource ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Save Job Source
            </button>
          </div>
        </form>

        <form
          onSubmit={handleParseJobDescription}
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Extract Job Posting from Description
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              For LinkedIn, Naukri, Indeed, or login-protected portals, paste the posting text and URL. Gemini extracts structured skills, detects duplicates, and scores compatibility.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Job Posting URL (optional)
              </label>
              <input
                type="url"
                value={pasteUrl}
                onChange={(e) => setPasteUrl(e.target.value)}
                placeholder="https://www.linkedin.com/jobs/view/..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Platform</label>
              <select
                value={pastePlatform}
                onChange={(e) => setPastePlatform(e.target.value as JobPlatform)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Job Description Text
            </label>
            <textarea
              rows={6}
              required
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste the complete job title, company, location, responsibilities, and required qualifications..."
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={parsingJob}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
          >
            {parsingJob ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            {parsingJob ? 'Extracting & Scoring...' : 'Extract Job & Calculate Match'}
          </button>
        </form>
      </div>

      {/* Saved Job Sources */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Saved Job Sources ({jobSources.length})
          </h2>
        </div>
        {jobSources.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No job sources saved yet. Add a LinkedIn/Naukri/Indeed search bookmark or a public company career feed above.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {jobSources.map((src) => {
              const isRestrictedBoard = ['LinkedIn', 'Naukri', 'Indeed'].includes(src.platform);
              return (
                <div key={src.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="truncate">{src.name}</span>
                      <span className="text-xs font-normal text-slate-500">· {src.platform}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xl">{src.url}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isSafeHttpUrl(src.url) && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Open Portal <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {!isRestrictedBoard && (
                      <button
                        type="button"
                        disabled={fetchingSourceId === src.id}
                        onClick={() => handleFetchFromSource(src)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      >
                        {fetchingSourceId === src.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Fetch Public Listings
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteJobSource(src.id);
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                      aria-label="Delete job source"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Discovered Jobs List */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Discovered Jobs ({discoveredJobs.length})
          </h2>
        </div>
        {discoveredJobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No jobs discovered yet. Paste a job description above or fetch from a public company career page.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {discoveredJobs.map((job) => {
              const match = matchByJobId.get(job.id);
              return (
                <div key={job.id} className="p-6 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                          {job.title}
                        </h3>
                        {match && <MatchScoreText score={match.overallScore} />}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{job.company}</span>
                        <span>·</span>
                        <span>{job.location}</span>
                        {job.workMode && job.workMode !== 'Not specified' && (
                          <>
                            <span>·</span>
                            <span>{job.workMode}</span>
                          </>
                        )}
                        {job.experienceRequired && job.experienceRequired !== 'Not specified' && (
                          <>
                            <span>·</span>
                            <span>{job.experienceRequired}</span>
                          </>
                        )}
                        {job.platform && (
                          <>
                            <span>·</span>
                            <span>{job.platform}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleJobShortlist(job.id, !job.isShortlisted);
                          await onRefresh();
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          job.isShortlisted
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                            : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {job.isShortlisted ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                        {job.isShortlisted ? 'Shortlisted' : 'Shortlist'}
                      </button>

                      <button
                        type="button"
                        disabled={scoringJobId === job.id}
                        onClick={() => handleScoreJob(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-60"
                      >
                        {scoringJobId === job.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Target className="w-3.5 h-3.5" />}
                        {match ? 'Re-Score' : 'Score Match'}
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedDetailJob(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Details
                      </button>

                      <button
                        type="button"
                        onClick={() => onOptimizeJob(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Optimize Resume
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartApplication(job, match?.overallScore ?? 0)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                      >
                        Track Application
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          await deleteDiscoveredJob(job.id);
                          await onRefresh();
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        aria-label="Delete discovered job"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {job.requiredSkills.length > 0 && (
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Required skills: </span>
                      {job.requiredSkills.slice(0, 14).join(' · ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Job Details Slide-Over Drawer */}
      {selectedDetailJob && (() => {
        const detailMatch = matchByJobId.get(selectedDetailJob.id);
        return (
          <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/40" role="dialog" aria-modal="true">
            <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto p-6 space-y-6">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                      {selectedDetailJob.title}
                    </h2>
                    {detailMatch && <MatchScoreText score={detailMatch.overallScore} />}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedDetailJob.company} · {selectedDetailJob.location} · {selectedDetailJob.workMode || 'Not specified'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetailJob(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
                  aria-label="Close job details"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Employment Type</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedDetailJob.employmentType || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Experience</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedDetailJob.experienceRequired || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Compensation</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedDetailJob.salaryRange || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Source</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedDetailJob.platform || 'Other'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedDetailJob;
                    setSelectedDetailJob(null);
                    onOptimizeJob(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" /> Optimize Resume for Role
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const target = selectedDetailJob;
                    setSelectedDetailJob(null);
                    await onStartApplication(target, detailMatch?.overallScore ?? 0);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                >
                  Track Application
                </button>
                {selectedDetailJob.applicationUrl && isSafeHttpUrl(selectedDetailJob.applicationUrl) && (
                  <a
                    href={selectedDetailJob.applicationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Open Listing <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {selectedDetailJob.requiredSkills.length > 0 && (
                <div className="space-y-1.5 text-xs">
                  <h3 className="font-semibold text-slate-700 dark:text-slate-300">Required Skills</h3>
                  <p className="text-slate-600 dark:text-slate-400">{selectedDetailJob.requiredSkills.join(' · ')}</p>
                </div>
              )}

              {selectedDetailJob.preferredSkills && selectedDetailJob.preferredSkills.length > 0 && (
                <div className="space-y-1.5 text-xs">
                  <h3 className="font-semibold text-slate-700 dark:text-slate-300">Preferred Skills</h3>
                  <p className="text-slate-600 dark:text-slate-400">{selectedDetailJob.preferredSkills.join(' · ')}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Full Job Description</h3>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {selectedDetailJob.description || 'No description captured.'}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
