import React, { useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { formatTimestamp } from '../lib/wbs';
import type { ActivityLog } from '../types/taskcat';

interface ActivityLogTabProps {
  logs: ActivityLog[];
}

export const ActivityLogTab: React.FC<ActivityLogTabProps> = ({ logs }) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.actor_name.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.action_type.toLowerCase().includes(q),
    );
  }, [logs, query]);

  return (
    <div className="surface-card rounded-2xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-red-500" />
          <div>
            <h2 className="text-base font-bold">Season Activity Log</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Live audit feed of task edits, WBS changes, messages, and schedule updates.
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter activity..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-[var(--text-muted)]">
          No activity matches your filter yet.
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)]">
          {filtered.map((item) => (
            <div key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-[var(--text-primary)]">{item.actor_name}</span>
                <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                <span className="text-[var(--text-secondary)]">{item.summary}</span>
              </div>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                {formatTimestamp(item.created_at)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
