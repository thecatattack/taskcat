import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Edit3,
  GanttChartSquare,
  History,
  ListTree,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import { buildComputedTasksByGroup } from '../lib/wbs';
import type {
  ActivityLog,
  ColorMode,
  ColumnKey,
  GanttWeek,
  Profile,
  Season,
  Task,
  TaskGroup,
} from '../types/taskcat';
import { ActivityLogTab } from './ActivityLogTab';
import { GanttChartTab } from './GanttChartTab';
import { OverviewTab } from './OverviewTab';
import { TaskChartTab } from './TaskChartTab';

export type SeasonTabId = 'overview' | 'tasks' | 'gantt' | 'activity';

interface SeasonWorkspaceProps {
  seasonId: string;
  activeTab: SeasonTabId;
  profiles: Profile[];
  currentUser: Profile;
  subteamOptions: string[];
  colorMode: ColorMode;
  onChangeTab: (tab: SeasonTabId) => void;
  onBackHome: () => void;
  onSeasonDeleted: () => void;
}

const COLUMN_OPTIONS: { key: ColumnKey; label: string }[] = [
  { key: 'wbs', label: 'WBS Number' },
  { key: 'name', label: 'Task Name' },
  { key: 'managers', label: 'Managers' },
  { key: 'assignees', label: 'Assigned To' },
  { key: 'start_date', label: 'Assigned Days' },
  { key: 'status', label: 'Status' },
];

export const SeasonWorkspace: React.FC<SeasonWorkspaceProps> = ({
  seasonId,
  activeTab,
  profiles,
  currentUser,
  subteamOptions,
  colorMode,
  onChangeTab,
  onBackHome,
  onSeasonDeleted,
}) => {
  const [season, setSeason] = useState<Season | null>(null);
  const [groups, setGroups] = useState<TaskGroup[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [weeks, setWeeks] = useState<GanttWeek[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [chatCountByTaskId, setChatCountByTaskId] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [loading, setLoading] = useState(true);

  const [showEditSeason, setShowEditSeason] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  const [showSettings, setShowSettings] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const loadSeasonBundle = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [sRes, gRes, tRes, wRes, lRes, cRes] = await Promise.all([
      supabase.from('seasons').select('*').eq('id', seasonId).single(),
      supabase.from('task_groups').select('*').eq('season_id', seasonId).order('sort_order'),
      supabase.from('tasks').select('*').eq('season_id', seasonId).order('sort_order'),
      supabase.from('gantt_weeks').select('*').eq('season_id', seasonId).order('sort_order'),
      supabase
        .from('activity_logs')
        .select('*')
        .eq('season_id', seasonId)
        .order('created_at', { ascending: false })
        .limit(200),
      supabase.from('task_chat_messages').select('task_id').eq('season_id', seasonId),
    ]);

    if (sRes.data) setSeason(sRes.data as Season);
    if (gRes.data) setGroups(gRes.data as TaskGroup[]);
    if (tRes.data) setTasks(tRes.data as Task[]);
    if (wRes.data) setWeeks(wRes.data as GanttWeek[]);
    if (lRes.data) setLogs(lRes.data as ActivityLog[]);
    if (cRes.data) {
      const counts = new Map<string, number>();
      for (const row of cRes.data as Array<{ task_id: string }>) {
        counts.set(row.task_id, (counts.get(row.task_id) || 0) + 1);
      }
      setChatCountByTaskId(counts);
    }
    setLoading(false);
  }, [seasonId]);

  useEffect(() => {
    setLoading(true);
    loadSeasonBundle();

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`season-sync-${seasonId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_groups', filter: `season_id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `season_id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'gantt_weeks', filter: `season_id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_logs', filter: `season_id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_chat_messages', filter: `season_id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [seasonId, loadSeasonBundle]);

  const computedByGroup = useMemo(
    () => buildComputedTasksByGroup(groups, tasks),
    [groups, tasks],
  );

  const allComputedTasks = useMemo(
    () => Array.from(computedByGroup.values()).flat(),
    [computedByGroup],
  );

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const handleSaveSeasonMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!season || !editName.trim()) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const { data } = await supabase
      .from('seasons')
      .update({
        name: editName.trim(),
        description: editDesc.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', season.id)
      .select('*')
      .single();

    if (data) setSeason(data as Season);
    await supabase.from('activity_logs').insert({
      season_id: season.id,
      user_id: currentUser.id,
      actor_name: currentUser.display_name,
      action_type: 'season_updated',
      summary: `Updated season details for "${editName.trim()}"`,
      details: {},
    });
    setShowEditSeason(false);
    await loadSeasonBundle();
  };

  const toggleColumn = async (col: ColumnKey) => {
    if (!season) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const current = new Set<ColumnKey>(
      season.visible_columns?.length
        ? season.visible_columns
        : ['wbs', 'name', 'managers', 'assignees', 'start_date', 'status'],
    );
    if (col === 'start_date') {
      const hasDays = current.has('start_date') || current.has('end_date');
      if (hasDays) {
        if (current.size <= 1) return;
        current.delete('start_date');
        current.delete('end_date');
      } else {
        current.add('start_date');
      }
    } else if (current.has(col)) {
      if (current.size <= 1) return; // Keep at least 1 column visible
      current.delete(col);
    } else {
      current.add(col);
    }
    const nextCols = Array.from(current);
    const { data } = await supabase
      .from('seasons')
      .update({ visible_columns: nextCols })
      .eq('id', season.id)
      .select('*')
      .single();
    if (data) setSeason(data as Season);
  };

  const handleDeleteSeason = async () => {
    if (!season) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('seasons').delete().eq('id', season.id);
    onSeasonDeleted();
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <div className="surface-card rounded-2xl h-32 animate-pulse mb-6" />
        <div className="surface-card rounded-2xl h-96 animate-pulse" />
      </div>
    );
  }

  if (!season) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center">
        <div className="surface-card rounded-2xl p-8">
          <h2 className="text-lg font-bold mb-2">Season not found</h2>
          <p className="text-sm text-[var(--text-secondary)] mb-5">
            This season may have been deleted or you don’t have access.
          </p>
          <button
            type="button"
            onClick={onBackHome}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
          >
            Back to Seasons
          </button>
        </div>
      </div>
    );
  }

  const tabs: { id: SeasonTabId; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'tasks', label: 'Task Chart', icon: <ListTree className="w-4 h-4" /> },
    { id: 'gantt', label: 'Gantt Chart', icon: <GanttChartSquare className="w-4 h-4" /> },
    { id: 'activity', label: 'Activity Log', icon: <History className="w-4 h-4" /> },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Season Header */}
      <div className="surface-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onBackHome}
            className="btn-alive p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)] shrink-0 mt-0.5"
            title="Back to Seasons"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">{season.name}</h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
              {season.description || 'No description set for this season.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setEditName(season.name);
              setEditDesc(season.description || '');
              setShowEditSeason(true);
            }}
            className="btn-alive px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Edit Season
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="btn-alive px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Display Columns
          </button>
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="btn-alive px-3 py-2 rounded-xl bg-red-600/10 border border-red-600/30 hover:bg-red-600 hover:text-white text-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Season
          </button>
        </div>
      </div>

      {/* 4 Season Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] w-fit">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`btn-alive px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap ${
                active
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      {activeTab === 'overview' && (
        <OverviewTab
          season={season}
          groups={groups}
          tasks={allComputedTasks}
          profiles={profiles}
          colorMode={colorMode}
          onSeasonUpdated={setSeason}
        />
      )}

      {activeTab === 'tasks' && (
        <TaskChartTab
          season={season}
          groups={groups}
          weeks={weeks}
          subteamOptions={subteamOptions}
          computedByGroup={computedByGroup}
          allComputedTasks={allComputedTasks}
          profiles={profiles}
          profileMap={profileMap}
          currentUser={currentUser}
          activityLogs={logs}
          chatCountByTaskId={chatCountByTaskId}
          onRefreshData={loadSeasonBundle}
        />
      )}

      {activeTab === 'gantt' && (
        <GanttChartTab
          season={season}
          groups={groups}
          computedByGroup={computedByGroup}
          allComputedTasks={allComputedTasks}
          weeks={weeks}
          profileMap={profileMap}
          currentUser={currentUser}
          onRefreshData={loadSeasonBundle}
        />
      )}

      {activeTab === 'activity' && <ActivityLogTab logs={logs} />}

      {/* Edit Season Modal */}
      {showEditSeason && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowEditSeason(false)}
        >
          <div
            className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <h3 className="text-base font-bold">Edit Season Details</h3>
              <button type="button" onClick={() => setShowEditSeason(false)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <form onSubmit={handleSaveSeasonMeta} className="space-y-4 pt-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Season Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 resize-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditSeason(false)}
                  className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-alive px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Season Settings (Visible Columns) Modal */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="w-full max-w-sm surface-card rounded-2xl p-6 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <h3 className="text-base font-bold">Task Chart Columns</h3>
              <button type="button" onClick={() => setShowSettings(false)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-3 mb-3">
              Choose which task fields appear in this season’s Task Chart tables.
            </p>
            <div className="space-y-2">
              {COLUMN_OPTIONS.map((col) => {
                const checked =
                  col.key === 'start_date'
                    ? (season.visible_columns || []).includes('start_date') ||
                      (season.visible_columns || []).includes('end_date')
                    : (season.visible_columns || []).includes(col.key);
                return (
                  <label
                    key={col.key}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer"
                  >
                    <span>{col.label}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleColumn(col.key)}
                      className="accent-red-600 rounded"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Delete Season Confirmation */}
      {showDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowDeleteConfirm(false)}
        >
          <div
            className="w-full max-w-sm surface-card rounded-2xl p-6 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-red-500">Delete Entire Season?</h3>
            <p className="text-xs text-[var(--text-secondary)] mt-2 leading-relaxed">
              This will permanently delete <strong>{season.name}</strong> along with all task
              groups, tasks, task chat messages, and Gantt weeks. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteSeason}
                className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Delete Season
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
