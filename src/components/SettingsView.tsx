import React, { useState } from 'react';
import { Save, Shield, Sun, Moon, Mail, Loader2, CheckCircle2, History, Unlink } from 'lucide-react';
import type { AuditLogDoc, ReminderIntervals, UserDoc } from '../types/career';
import { updateUserReminderIntervals } from '../lib/firestoreService';

interface SettingsViewProps {
  userId: string;
  userDoc: UserDoc | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  gmailConnected: boolean;
  onConnectGmail: (loginHint?: string) => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  auditLogs: AuditLogDoc[];
  onRefresh: () => Promise<void>;
}

export function SettingsView({
  userId,
  userDoc,
  theme,
  onToggleTheme,
  gmailConnected,
  onConnectGmail,
  onDisconnectGmail,
  auditLogs,
  onRefresh,
}: SettingsViewProps) {
  const [intervals, setIntervals] = useState<ReminderIntervals>(
    userDoc?.reminderIntervals || {
      noAcknowledgementDays: 5,
      followUpDays: 7,
      assessmentAlertHours: 24,
      interviewAlertHours: 24,
    }
  );
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSaveIntervals = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      await updateUserReminderIntervals(userId, intervals);
      setSavedMsg('Reminder intervals updated in Firestore.');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setSavedMsg(null);
    try {
      await onDisconnectGmail();
      setSavedMsg('Gmail access token revoked and session disconnected.');
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Settings & Audit Trail
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Configure appearance, reminder intervals, Gmail OAuth connectivity, and inspect your immutable operation audit log.
        </p>
      </div>

      {savedMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {savedMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Appearance & Integrations */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <div className="space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Appearance
            </h2>
            <div className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Interface Theme</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Currently using {theme === 'dark' ? 'Dark' : 'Light'} mode
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                Switch to {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            </div>
          </div>

          <div className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Gmail OAuth 2.0 Integration
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {gmailConnected ? 'Connected (Read-Only)' : 'Not Connected in Session'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {userDoc?.gmailEmail || 'madhubalaj2804@gmail.com'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onConnectGmail(userDoc?.gmailEmail || 'madhubalaj2804@gmail.com')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {gmailConnected ? 'Reconnect Gmail' : 'Connect Gmail'}
                </button>
                {gmailConnected && (
                  <button
                    type="button"
                    disabled={disconnecting}
                    onClick={handleDisconnect}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg whitespace-nowrap disabled:opacity-60"
                  >
                    {disconnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
                    Disconnect
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Shield className="w-4 h-4 text-emerald-600" /> Security & Privacy Safeguards
            </div>
            <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc pl-4">
              <li>All Gemini AI calls execute exclusively on the server; API keys never reach the browser.</li>
              <li>Gmail tokens stay strictly in memory and are cleared automatically on sign-out.</li>
              <li>LinkedIn and job portal credentials are never requested or stored.</li>
              <li>Firestore security rules restrict all 15 collections strictly to your verified user ID.</li>
            </ul>
          </div>
        </section>

        {/* Reminder Intervals */}
        <form
          onSubmit={handleSaveIntervals}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Configurable Reminder Intervals
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Controls when CareerPilot AI flags applications for acknowledgement checks, follow-up drafts, and upcoming assessments/interviews.
          </p>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                No Acknowledgement Alert (days after applying)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={intervals.noAcknowledgementDays}
                onChange={(e) =>
                  setIntervals((prev) => ({ ...prev, noAcknowledgementDays: Number(e.target.value) || 5 }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Application Follow-up Interval (days after submission)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={intervals.followUpDays}
                onChange={(e) =>
                  setIntervals((prev) => ({ ...prev, followUpDays: Number(e.target.value) || 7 }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Pending Assessment Lead Time (hours)
              </label>
              <input
                type="number"
                min={1}
                max={168}
                value={intervals.assessmentAlertHours}
                onChange={(e) =>
                  setIntervals((prev) => ({ ...prev, assessmentAlertHours: Number(e.target.value) || 24 }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Upcoming Interview Lead Time (hours)
              </label>
              <input
                type="number"
                min={1}
                max={168}
                value={intervals.interviewAlertHours}
                onChange={(e) =>
                  setIntervals((prev) => ({ ...prev, interviewAlertHours: Number(e.target.value) || 24 }))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Intervals
          </button>
        </form>
      </div>

      {/* Immutable Audit Trail */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Operation Audit Log ({auditLogs.length})
          </h2>
        </div>
        {auditLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Audit records will appear here as you upload resumes, save tailored versions, approve applications, and sync Gmail.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {auditLogs.slice(0, 30).map((log) => (
              <div key={log.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{log.action}</span>
                  <p className="text-slate-600 dark:text-slate-400">{log.summary}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 shrink-0">{log.entityType}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
