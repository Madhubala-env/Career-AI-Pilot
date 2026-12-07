import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import type { ApplicationDoc, DiscoveredJobDoc, JobMatchDoc } from '../types/career';
import { computePipelineMetrics, formatIsoDateSafe, formatStatusLabel, getLocalDateYmd } from '../lib/applicationUtils';

interface AnalyticsViewProps {
  discoveredJobs: DiscoveredJobDoc[];
  jobMatches: JobMatchDoc[];
  applications: ApplicationDoc[];
}

const CHART_COLORS = ['#2563EB', '#0D9488', '#D97706', '#16A34A', '#4F46E5', '#DC2626', '#64748B'];

export function AnalyticsView({ discoveredJobs, jobMatches, applications }: AnalyticsViewProps) {
  const stats = useMemo(() => computePipelineMetrics(discoveredJobs, applications), [discoveredJobs, applications]);

  // Chart 1: Applications by Month
  const appsByMonth = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of applications) {
      const dateStr = formatIsoDateSafe(app.applicationDate) || formatIsoDateSafe(app.createdAt) || getLocalDateYmd();
      const ym = dateStr.slice(0, 7);
      counts.set(ym, (counts.get(ym) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count }));
  }, [applications]);

  // Chart 2: Applications by Company
  const appsByCompany = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of applications) {
      counts.set(app.company, (counts.get(app.company) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([company, count]) => ({ company, count }));
  }, [applications]);

  // Chart 3: Application Status Distribution
  const statusDistribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of applications) {
      const label = formatStatusLabel(app.status);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, value]) => ({ name, value }));
  }, [applications]);

  // Chart 4: Most Frequently Requested Skills
  const topSkills = useMemo(() => {
    const counts = new Map<string, number>();
    for (const job of discoveredJobs) {
      for (const skill of job.requiredSkills || []) {
        const clean = skill.trim();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([skill, count]) => ({ skill, count }));
  }, [discoveredJobs]);

  // Chart 5: Match Score Distribution
  const matchDistribution = useMemo(() => {
    const buckets = [
      { range: '0-39%', count: 0 },
      { range: '40-59%', count: 0 },
      { range: '60-74%', count: 0 },
      { range: '75-89%', count: 0 },
      { range: '90-100%', count: 0 },
    ];
    const scores = [
      ...jobMatches.map((m) => m.overallScore),
      ...applications.filter((a) => !a.jobId && a.matchScore > 0).map((a) => a.matchScore),
    ];
    for (const s of scores) {
      if (s < 40) buckets[0].count++;
      else if (s < 60) buckets[1].count++;
      else if (s < 75) buckets[2].count++;
      else if (s < 90) buckets[3].count++;
      else buckets[4].count++;
    }
    return buckets;
  }, [jobMatches, applications]);

  const kpis = [
    { label: 'Total Jobs Discovered', value: stats.totalDiscovered },
    { label: 'Jobs Shortlisted', value: stats.shortlistedJobs },
    { label: 'Applications Submitted', value: stats.submitted },
    { label: 'Applications Acknowledged', value: stats.acknowledged },
    { label: 'Assessments Received', value: stats.assessments },
    { label: 'Interviews Scheduled', value: stats.interviews },
    { label: 'Offers Received', value: stats.offers },
    { label: 'Rejections', value: stats.rejections },
    { label: 'Pending Applications', value: stats.pending },
    { label: 'App -> Interview Rate', value: `${stats.appToInterviewRate}%` },
    { label: 'Interview -> Offer Rate', value: `${stats.interviewToOfferRate}%` },
  ];

  const renderEmptyChart = (label: string) => (
    <div className="h-60 flex items-center justify-center text-xs text-slate-400">
      {label}
    </div>
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Analytics Dashboard
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Live funnel metrics, conversion rates, and skill-demand analytics calculated strictly from your Firestore database records.
        </p>
      </div>

      {/* 11 Real Database KPIs */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{k.label}</div>
            <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1.5">
              {k.value}
            </div>
          </div>
        ))}
      </section>

      {/* Interactive Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Applications by Month */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Applications by Month
          </h2>
          {appsByMonth.length === 0 ? (
            renderEmptyChart('Track applications to visualize monthly volume.')
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={appsByMonth}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Applications" fill="#2563EB" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Application Status Distribution */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Application Status Distribution
          </h2>
          {statusDistribution.length === 0 ? (
            renderEmptyChart('No application statuses recorded yet.')
          ) : (
            <div className="h-64 flex flex-col sm:flex-row items-center gap-4">
              <div className="w-full sm:w-1/2 h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusDistribution}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {statusDistribution.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full sm:w-1/2 space-y-1.5 text-xs overflow-y-auto max-h-56">
                {statusDistribution.map((entry, idx) => (
                  <div key={entry.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="truncate text-slate-700 dark:text-slate-300">{entry.name}</span>
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {entry.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Applications by Company */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Applications by Company
          </h2>
          {appsByCompany.length === 0 ? (
            renderEmptyChart('Add applications to compare company pipelines.')
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={appsByCompany} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis dataKey="company" type="category" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Applications" fill="#0D9488" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Most Frequently Requested Skills */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Most Frequently Requested Skills
          </h2>
          {topSkills.length === 0 ? (
            renderEmptyChart('Discover or paste job listings to analyze top requested skills.')
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topSkills} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis dataKey="skill" type="category" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Job Mentions" fill="#4F46E5" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Job Match Score Distribution */}
        <section className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Job Match Score Distribution
          </h2>
          {matchDistribution.every((b) => b.count === 0) ? (
            renderEmptyChart('Run Job Match scoring to view your compatibility score distribution.')
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={matchDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Jobs" fill="#16A34A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
