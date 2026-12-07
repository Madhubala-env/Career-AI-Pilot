import React, { useState } from 'react';
import { Target, SlidersHorizontal, Bookmark, BookmarkCheck, ExternalLink, Loader2, CheckCircle2, AlertCircle, Eye, X } from 'lucide-react';
import type { CandidateProfile, DiscoveredJobDoc, JobMatchDoc, MasterResumeDoc } from '../types/career';
import { apiPostJson } from '../lib/api';
import { saveJobMatch, toggleJobShortlist } from '../lib/firestoreService';
import { MatchScoreText } from './StatusBadge';

interface JobMatchesViewProps {
  userId: string;
  masterResume: MasterResumeDoc | null;
  profile: CandidateProfile | null;
  discoveredJobs: DiscoveredJobDoc[];
  jobMatches: JobMatchDoc[];
  onRefresh: () => Promise<void>;
  onOptimizeJob: (job: DiscoveredJobDoc) => void;
  onStartApplication: (job: DiscoveredJobDoc, matchScore: number) => Promise<void>;
}

export function JobMatchesView({
  userId,
  masterResume,
  profile,
  discoveredJobs,
  jobMatches,
  onRefresh,
  onOptimizeJob,
  onStartApplication,
}: JobMatchesViewProps) {
  const [minScore, setMinScore] = useState(0);
  const [shortlistedOnly, setShortlistedOnly] = useState(false);
  const [scoringAll, setScoringAll] = useState(false);
  const [selectedDetailJob, setSelectedDetailJob] = useState<DiscoveredJobDoc | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const matchMap = new Map(jobMatches.map((m) => [m.jobId, m]));

  const ranked = discoveredJobs
    .map((job) => ({ job, match: matchMap.get(job.id) || null }))
    .filter(({ job, match }) => {
      if (shortlistedOnly && !job.isShortlisted) return false;
      if (minScore > 0 && (!match || match.overallScore < minScore)) return false;
      return true;
    })
    .sort((a, b) => (b.match?.overallScore ?? -1) - (a.match?.overallScore ?? -1));

  const unscored = discoveredJobs.filter((j) => !matchMap.has(j.id));

  const handleScoreUnscored = async () => {
    if (!masterResume || unscored.length === 0) return;
    setScoringAll(true);
    setMessage(null);
    let scored = 0;
    try {
      for (const job of unscored.slice(0, 6)) {
        const res = await apiPostJson<{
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
          ...res,
        });
        scored++;
      }
      setMessage(`Scored ${scored} job listing${scored === 1 ? '' : 's'} against your Master Resume.`);
      await onRefresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Error scoring jobs.');
    } finally {
      setScoringAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Job Matches
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Jobs ranked in descending order of compatibility across skills, experience, qualifications, and location preferences.
          </p>
        </div>
        {unscored.length > 0 && masterResume && (
          <button
            type="button"
            disabled={scoringAll}
            onClick={handleScoreUnscored}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {scoringAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Target className="w-4 h-4" />}
            {scoringAll ? 'Evaluating Matches...' : `Score ${unscored.length} Unscored Job${unscored.length === 1 ? '' : 's'}`}
          </button>
        )}
      </div>

      {!masterResume && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Upload your Master Resume in My Resume to unlock AI compatibility scoring and match explanations.
        </div>
      )}

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {message}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
              Minimum Match:
            </label>
            <select
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <option value={0}>All scores</option>
              <option value={50}>50%+</option>
              <option value={70}>70%+</option>
              <option value={80}>80%+</option>
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={shortlistedOnly}
              onChange={(e) => setShortlistedOnly(e.target.checked)}
              className="rounded border-slate-300"
            />
            Shortlisted only
          </label>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          Showing {ranked.length} of {discoveredJobs.length} opportunities
        </div>
      </div>

      {/* Ranked Match Cards */}
      {ranked.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
          <Target className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">No matching jobs to display</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Add job listings in Find Jobs or adjust your score filter above.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {ranked.map(({ job, match }) => (
            <article
              key={job.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                      {job.title}
                    </h2>
                    {match ? (
                      <span className="text-sm">
                        <MatchScoreText score={match.overallScore} /> match
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Not scored yet</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-2 gap-y-1">
                    <span className="font-medium text-slate-800 dark:text-slate-200">{job.company}</span>
                    <span>·</span>
                    <span>{job.location}</span>
                    {job.workMode && (
                      <>
                        <span>·</span>
                        <span>{job.workMode}</span>
                      </>
                    )}
                    {job.employmentType && (
                      <>
                        <span>·</span>
                        <span>{job.employmentType}</span>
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
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap ${
                      job.isShortlisted
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                        : 'text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {job.isShortlisted ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                    {job.isShortlisted ? 'Shortlisted' : 'Shortlist'}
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
                    Customize Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartApplication(job, match?.overallScore ?? 0)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                  >
                    Track Application
                  </button>
                  {job.applicationUrl && /^https?:\/\//i.test(job.applicationUrl) && (
                    <a
                      href={job.applicationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 text-slate-500 hover:text-blue-600 rounded-md"
                      title="Open job posting"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>

              {match && (
                <>
                  {/* Sub-Score Breakdown */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {[
                      { label: 'Technical Skills', val: match.skillScore ?? match.overallScore },
                      { label: 'Experience & Seniority', val: match.experienceScore ?? match.overallScore },
                      { label: 'Qualifications', val: match.qualificationScore ?? match.overallScore },
                      { label: 'Location & Work Mode', val: match.locationScore ?? match.overallScore },
                    ].map((s) => (
                      <div key={s.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500 dark:text-slate-400">{s.label}</span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {Math.round(s.val)}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                            style={{ width: `${Math.min(100, Math.max(0, s.val))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Explanation */}
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{match.explanation}</p>

                  {/* Matched & Missing Skills */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">Matched Skills: </span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {match.matchedSkills.length > 0 ? match.matchedSkills.join(' · ') : 'None identified'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">Skill Gaps: </span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {match.missingSkills.length > 0 ? match.missingSkills.join(' · ') : 'No major gaps'}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Job Details Drawer */}
      {selectedDetailJob && (() => {
        const detailMatch = matchMap.get(selectedDetailJob.id);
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
                  <SlidersHorizontal className="w-3.5 h-3.5" /> Customize Resume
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
                {selectedDetailJob.applicationUrl && /^https?:\/\//i.test(selectedDetailJob.applicationUrl) && (
                  <a
                    href={selectedDetailJob.applicationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Open Posting <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {detailMatch && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Compatibility Assessment</div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{detailMatch.explanation}</p>
                  {detailMatch.recommendations && detailMatch.recommendations.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400 pt-1">
                      {detailMatch.recommendations.map((rec, idx) => (
                        <li key={idx}>{rec}</li>
                      ))}
                    </ul>
                  )}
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
