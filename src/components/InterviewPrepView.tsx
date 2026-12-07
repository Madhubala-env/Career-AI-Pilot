import React, { useState, useEffect } from 'react';
import {
  MessageSquareText,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Send,
  BookOpen,
} from 'lucide-react';
import type {
  ApplicationDoc,
  DiscoveredJobDoc,
  InterviewPreparationDoc,
  InterviewQuestionItem,
  MasterResumeDoc,
  ResumeVersionDoc,
} from '../types/career';
import { apiPostJson } from '../lib/api';
import { formatStatusLabel } from '../lib/applicationUtils';
import { appendMockInterviewSession, saveInterviewPreparation } from '../lib/firestoreService';

interface InterviewPrepViewProps {
  userId: string;
  masterResume: MasterResumeDoc | null;
  resumeVersions: ResumeVersionDoc[];
  discoveredJobs: DiscoveredJobDoc[];
  applications: ApplicationDoc[];
  preps: InterviewPreparationDoc[];
  initialAppId: string | null;
  onClearInitialApp: () => void;
  onRefresh: () => Promise<void>;
}

export function InterviewPrepView({
  userId,
  masterResume,
  resumeVersions,
  discoveredJobs,
  applications,
  preps,
  initialAppId,
  onClearInitialApp,
  onRefresh,
}: InterviewPrepViewProps) {
  const [selectedAppId, setSelectedAppId] = useState<string>(initialAppId || applications[0]?.id || '');
  const [activeTab, setActiveTab] = useState<'technical' | 'hr' | 'jd' | 'resume' | 'notes' | 'mock'>('technical');
  const [generating, setGenerating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Mock interview state
  const [mockQuestion, setMockQuestion] = useState('');
  const [mockAnswer, setMockAnswer] = useState('');
  const [evaluatingMock, setEvaluatingMock] = useState(false);

  useEffect(() => {
    if (initialAppId) {
      setSelectedAppId(initialAppId);
      onClearInitialApp();
    } else if (!selectedAppId && applications.length > 0) {
      setSelectedAppId(applications[0].id);
    }
  }, [initialAppId, applications, selectedAppId, onClearInitialApp]);

  const selectedApp = applications.find((a) => a.id === selectedAppId) || null;
  const currentPrep = preps.find((p) => p.applicationId === selectedAppId) || null;

  const handleGeneratePrep = async () => {
    if (!selectedApp || !masterResume) {
      setFeedback({ type: 'error', text: 'Select a tracked application and ensure your Master Resume is uploaded.' });
      return;
    }
    setGenerating(true);
    setFeedback(null);
    try {
      const linkedResume =
        resumeVersions.find((v) => v.id === selectedApp.resumeVersionId)?.optimizedResume ||
        masterResume.structuredData;
      const linkedJob = discoveredJobs.find((j) => j.id === selectedApp.jobId);

      const res = await apiPostJson<{
        technicalQuestions: InterviewQuestionItem[];
        hrQuestions: InterviewQuestionItem[];
        jdQuestions: InterviewQuestionItem[];
        resumeQuestions: InterviewQuestionItem[];
        preparationTopics?: string[];
        companyNotes: string;
      }>('/api/interviewPrep', {
        company: selectedApp.company,
        jobTitle: selectedApp.jobTitle,
        jobDescription: linkedJob?.description || '',
        resume: linkedResume,
      });

      await saveInterviewPreparation(
        {
          userId,
          applicationId: selectedApp.id,
          company: selectedApp.company,
          jobTitle: selectedApp.jobTitle,
          technicalQuestions: res.technicalQuestions,
          hrQuestions: res.hrQuestions,
          jdQuestions: res.jdQuestions,
          resumeQuestions: res.resumeQuestions,
          preparationTopics: res.preparationTopics || [],
          companyNotes: res.companyNotes,
          mockSessions: currentPrep?.mockSessions || [],
        },
        currentPrep?.id
      );

      setFeedback({
        type: 'success',
        text: `Generated and saved interview preparation kit for ${selectedApp.company}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to generate interview prep.' });
    } finally {
      setGenerating(false);
    }
  };

  const handleEvaluateMockAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApp || !currentPrep || !mockQuestion.trim() || !mockAnswer.trim()) return;
    setEvaluatingMock(true);
    setFeedback(null);
    try {
      const res = await apiPostJson<{
        score: number;
        feedback: string;
        strengths: string[];
        improvements: string[];
      }>('/api/interview/mock-feedback', {
        company: selectedApp.company,
        jobTitle: selectedApp.jobTitle,
        question: mockQuestion.trim(),
        userAnswer: mockAnswer.trim(),
        resumeSummary: masterResume?.structuredData.summary || '',
      });

      const updatedSessions = [
        {
          question: mockQuestion.trim(),
          userAnswer: mockAnswer.trim(),
          feedback: res.feedback,
          strengths: res.strengths,
          improvements: res.improvements,
          score: Math.round(res.score),
          createdAt: new Date().toISOString(),
        },
        ...(currentPrep.mockSessions || []),
      ].slice(0, 20);

      await appendMockInterviewSession(currentPrep.id, updatedSessions);
      setMockAnswer('');
      setFeedback({ type: 'success', text: `Mock answer evaluated (Score: ${Math.round(res.score)}%).` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Mock evaluation failed.' });
    } finally {
      setEvaluatingMock(false);
    }
  };

  const renderQuestionList = (items: InterviewQuestionItem[]) => (
    <div className="space-y-4">
      {items.map((item, idx) => (
        <div
          key={idx}
          className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {idx + 1}. {item.question}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="text-xs text-slate-500 dark:text-slate-400">{item.focusArea}</span>
              <button
                type="button"
                onClick={() => {
                  setMockQuestion(item.question);
                  setActiveTab('mock');
                }}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Practice in Mock
              </button>
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-slate-900 dark:text-slate-100 block mb-1">
              Suggested Answer (Grounded in Your Resume):
            </span>
            {item.suggestedAnswer}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Interview Preparation Agent
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Generate technical, HR, job-description, and resume-specific questions with truthful suggested answers and practice mock interviews.
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Application Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex-1 max-w-md">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Target Application
          </label>
          <select
            value={selectedAppId}
            onChange={(e) => setSelectedAppId(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            {applications.length === 0 ? (
              <option value="">No tracked applications yet</option>
            ) : (
              applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company} — {a.jobTitle} ({formatStatusLabel(a.status)})
                </option>
              ))
            )}
          </select>
        </div>

        <button
          type="button"
          disabled={generating || !selectedApp || !masterResume}
          onClick={handleGeneratePrep}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpen className="w-4 h-4" />}
          {generating ? 'Generating Prep Pack...' : currentPrep ? 'Regenerate Prep Pack' : 'Generate Interview Prep Pack'}
        </button>
      </div>

      {!currentPrep ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
          <MessageSquareText className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No interview preparation generated for this application yet
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Select a tracked application above and click "Generate Interview Prep Pack" to build technical, HR, JD, and resume-specific questions grounded in your genuine experience.
          </p>
        </div>
      ) : (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 pt-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
            {[
              { id: 'technical' as const, label: `Technical (${currentPrep.technicalQuestions.length})` },
              { id: 'hr' as const, label: `HR & Behavioral (${currentPrep.hrQuestions.length})` },
              { id: 'jd' as const, label: `Job Description (${currentPrep.jdQuestions.length})` },
              { id: 'resume' as const, label: `Resume Deep-Dive (${currentPrep.resumeQuestions.length})` },
              { id: 'notes' as const, label: 'Topics & Company Notes' },
              { id: 'mock' as const, label: `Mock Interview (${currentPrep.mockSessions.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === t.id
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-6">
            {activeTab === 'technical' && renderQuestionList(currentPrep.technicalQuestions)}
            {activeTab === 'hr' && renderQuestionList(currentPrep.hrQuestions)}
            {activeTab === 'jd' && renderQuestionList(currentPrep.jdQuestions)}
            {activeTab === 'resume' && renderQuestionList(currentPrep.resumeQuestions)}
            {activeTab === 'notes' && (
              <div className="max-w-3xl space-y-6">
                {currentPrep.preparationTopics && currentPrep.preparationTopics.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Core Preparation Topics ({currentPrep.preparationTopics.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {currentPrep.preparationTopics.map((topic, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-800 dark:text-slate-200"
                        >
                          {idx + 1}. {topic}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Company & Role Preparation Notes
                  </h3>
                  <div className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                    {currentPrep.companyNotes}
                  </div>
                </div>
              </div>
            )}
            {activeTab === 'mock' && (
              <div className="space-y-6">
                <form onSubmit={handleEvaluateMockAnswer} className="space-y-3 max-w-3xl">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Interview Question
                    </label>
                    <input
                      type="text"
                      required
                      value={mockQuestion}
                      onChange={(e) => setMockQuestion(e.target.value)}
                      placeholder="Select 'Practice in Mock' on any question or type a custom question..."
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Your Practice Answer
                    </label>
                    <textarea
                      rows={5}
                      required
                      value={mockAnswer}
                      onChange={(e) => setMockAnswer(e.target.value)}
                      placeholder="Draft your spoken response using STAR (Situation, Task, Action, Result)..."
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={evaluatingMock}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
                  >
                    {evaluatingMock ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    {evaluatingMock ? 'Evaluating Response...' : 'Evaluate & Save Mock Answer'}
                  </button>
                </form>

                {currentPrep.mockSessions.length > 0 && (
                  <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Recorded Mock Sessions
                    </h3>
                    {currentPrep.mockSessions.map((ms, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {ms.question}
                          </span>
                          <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                            {ms.score}%
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-400">{ms.feedback}</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                          <div>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 block mb-1">
                              Strengths
                            </span>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                              {ms.strengths.map((s, si) => (
                                <li key={si}>{s}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <span className="font-semibold text-amber-700 dark:text-amber-400 block mb-1">
                              Areas to Sharpen
                            </span>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                              {ms.improvements.map((im, ii) => (
                                <li key={ii}>{im}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
