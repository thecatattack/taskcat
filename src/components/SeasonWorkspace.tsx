import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckSquare,
  Crown,
  Edit3,
  Eye,
  GanttChartSquare,
  Globe,
  History,
  ListTree,
  Lock,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  canViewSeason,
  encodeSeasonMetadata,
  getUserSeasonRole,
  normalizeSeasonMembers,
  parseGroupDefaultManagers,
  parseSeasonPermissions,
  parseSeasonRoster,
  seasonMemberToParticipant,
} from '../lib/roster';
import { getSupabaseClient } from '../lib/supabase';
import { buildComputedTasksByGroup } from '../lib/wbs';
import type {
  ActivityLog,
  ColorMode,
  GanttWeek,
  ParticipantRef,
  Profile,
  Season,
  SeasonMember,
  Task,
  TaskGroup,
} from '../types/taskcat';
import { ActivityLogTab } from './ActivityLogTab';
import { GanttChartTab } from './GanttChartTab';
import { OverviewTab } from './OverviewTab';
import { SeasonPermissionsModal } from './SeasonPermissionsModal';
import { SeasonRosterEditor } from './SeasonRosterEditor';
import { TaskChartTab } from './TaskChartTab';
import {
  TodoListTab,
  createDefaultTodoConfig,
  type TodoListConfig,
} from './TodoListTab';

export type SeasonTabId = 'overview' | 'tasks' | 'gantt' | 'todo' | 'activity';

interface SeasonWorkspaceProps {
  seasonId: string;
  activeTab: SeasonTabId;
  allSeasons: Season[];
  profiles: Profile[];
  currentUser: Profile;
  subteamOptions: string[];
  colorMode: ColorMode;
  onChangeTab: (tab: SeasonTabId) => void;
  onBackHome: () => void;
  onSeasonUpdated?: (season: Season) => void;
  onSeasonDeleted: () => void;
}

export const SeasonWorkspace: React.FC<SeasonWorkspaceProps> = ({
  seasonId,
  activeTab,
  allSeasons,
  profiles,
  currentUser,
  subteamOptions,
  colorMode,
  onChangeTab,
  onBackHome,
  onSeasonUpdated,
  onSeasonDeleted,
}) => {
  const [season, setSeason] = useState<Season | null>(null);
  const [groups, setGroups] = useState<TaskGroup[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [weeks, setWeeks] = useState<GanttWeek[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [showEditSeason, setShowEditSeason] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  const [showRosterModal, setShowRosterModal] = useState(false);
  const [rosterDraft, setRosterDraft] = useState<SeasonMember[]>([]);
  const [savingRoster, setSavingRoster] = useState(false);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [focusedGanttTaskId, setFocusedGanttTaskId] = useState<string | null>(null);
  const [todoConfig, setTodoConfig] = useState<TodoListConfig>(() =>
    createDefaultTodoConfig(),
  );
  const savedTodoScrollYRef = useRef<number | null>(null);
  const restoreTodoScrollRef = useRef(false);

  useEffect(() => {
    setTodoConfig(createDefaultTodoConfig());
    savedTodoScrollYRef.current = null;
    restoreTodoScrollRef.current = false;
  }, [seasonId]);

  useEffect(() => {
    if (activeTab === 'todo' && restoreTodoScrollRef.current) {
      restoreTodoScrollRef.current = false;
      const targetY = savedTodoScrollYRef.current;
      savedTodoScrollYRef.current = null;
      if (targetY !== null) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetY, behavior: 'auto' });
        });
      }
    }
  }, [activeTab]);

  const loadSeasonBundle = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [sRes, gRes, tRes, wRes, lRes] = await Promise.all([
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
    ]);

    if (sRes.error) {
      setSeason(null);
    } else if (sRes.data) {
      setSeason(sRes.data as Season);
    }
    if (gRes.data) setGroups(gRes.data as TaskGroup[]);
    if (tRes.data) setTasks(tRes.data as Task[]);
    if (wRes.data) setWeeks(wRes.data as GanttWeek[]);
    if (lRes.data) setLogs(lRes.data as ActivityLog[]);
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
        { event: 'UPDATE', schema: 'public', table: 'seasons', filter: `id=eq.${seasonId}` },
        () => loadSeasonBundle(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_logs', filter: `season_id=eq.${seasonId}` },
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

  const seasonRoster = useMemo(() => parseSeasonRoster(season), [season]);
  const groupDefaultManagers = useMemo(() => parseGroupDefaultManagers(season), [season]);
  const seasonPermissions = useMemo(() => parseSeasonPermissions(season), [season]);
  const userRole = useMemo(
    () => getUserSeasonRole(season, currentUser.id),
    [season, currentUser.id],
  );
  const isOwner = userRole === 'owner';
  const canEdit = userRole === 'owner' || userRole === 'editor';
  const canView = canViewSeason(season, currentUser.id);
  const ownerProfile = useMemo(
    () =>
      seasonPermissions.owner_id
        ? profileMap.get(seasonPermissions.owner_id) || null
        : null,
    [seasonPermissions.owner_id, profileMap],
  );

  const handleSaveSeasonMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!season || !canEdit || !editName.trim()) return;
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

    if (data) {
      const updated = data as Season;
      setSeason(updated);
      onSeasonUpdated?.(updated);
    }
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

  const handleOpenRosterModal = () => {
    setRosterDraft(
      seasonRoster.map((m) => ({
        ...m,
        subteams: [...m.subteams],
        lead_for: [...(m.lead_for || [])],
      })),
    );
    setShowRosterModal(true);
  };

  const handleSaveRoster = async () => {
    if (!season || !canEdit) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSavingRoster(true);
    try {
      const cleanRoster = normalizeSeasonMembers(rosterDraft);
      const rosterById = new Map(cleanRoster.map((m) => [m.id, m]));
      const syncedGroupManagers: Record<string, ParticipantRef> = {};
      for (const [gId, mgr] of Object.entries(groupDefaultManagers)) {
        const matched = rosterById.get(mgr.id);
        if (matched) {
          syncedGroupManagers[gId] = seasonMemberToParticipant(matched);
        }
      }
      const encoded = encodeSeasonMetadata(
        cleanRoster,
        syncedGroupManagers,
        seasonPermissions,
      );

      const { data } = await supabase
        .from('seasons')
        .update({
          visible_columns: encoded,
          updated_at: new Date().toISOString(),
        })
        .eq('id', season.id)
        .select('*')
        .single();

      if (data) {
        const updated = data as Season;
        setSeason(updated);
        onSeasonUpdated?.(updated);
      }

      // Keep existing task participant display names synced if any roster member was renamed
      const nameById = new Map(cleanRoster.map((m) => [m.id, m.name]));
      const tasksToSync = tasks.filter((t) => {
        const mgrChanged = (t.managers || []).some(
          (p) => nameById.has(p.id) && nameById.get(p.id) !== p.name,
        );
        const assChanged = (t.assignees || []).some(
          (p) => nameById.has(p.id) && nameById.get(p.id) !== p.name,
        );
        return mgrChanged || assChanged;
      });

      if (tasksToSync.length > 0) {
        await Promise.all(
          tasksToSync.map((t) =>
            supabase
              .from('tasks')
              .update({
                managers: (t.managers || []).map((p) =>
                  nameById.has(p.id) ? { ...p, name: nameById.get(p.id)! } : p,
                ),
                assignees: (t.assignees || []).map((p) =>
                  nameById.has(p.id) ? { ...p, name: nameById.get(p.id)! } : p,
                ),
              })
              .eq('id', t.id),
          ),
        );
      }

      await supabase.from('activity_logs').insert({
        season_id: season.id,
        user_id: currentUser.id,
        actor_name: currentUser.display_name,
        action_type: 'season_roster_updated',
        summary: `Updated team member list (${cleanRoster.length} ${
          cleanRoster.length === 1 ? 'member' : 'members'
        })`,
        details: { member_count: cleanRoster.length },
      });

      setShowRosterModal(false);
      await loadSeasonBundle();
    } finally {
      setSavingRoster(false);
    }
  };

  const handleDeleteSeason = async () => {
    if (!season || !isOwner) return;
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

  if (!canView) {
    return (
      <div className="max-w-md mx-auto px-4 py-14 text-center">
        <div className="surface-card rounded-2xl p-8 space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-600/30 text-red-500 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold">Access Restricted</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
              This season is currently restricted. Ask{' '}
              <strong className="text-[var(--text-primary)]">
                {ownerProfile?.display_name || 'the season owner'}
              </strong>{' '}
              or an Admin to share viewer or editor access with your account.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackHome}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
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
    { id: 'todo', label: 'To-Do List', icon: <CheckSquare className="w-4 h-4" /> },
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
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                {season.name}
              </h1>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-[11px] font-semibold shrink-0 ${
                  userRole === 'owner'
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-500'
                    : userRole === 'editor'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-500'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                {userRole === 'owner' ? (
                  <>
                    <Crown className="w-3 h-3" />
                    Owner
                  </>
                ) : userRole === 'editor' ? (
                  <>
                    <Edit3 className="w-3 h-3" />
                    Can Edit
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    View Only
                  </>
                )}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-medium shrink-0 ${
                  seasonPermissions.general_access === 'private'
                    ? 'bg-red-500/10 border-red-500/25 text-red-500'
                    : seasonPermissions.general_access === 'everyone_edit'
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-500'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-muted)]'
                }`}
                title="Season sharing setting"
              >
                {seasonPermissions.general_access === 'private' ? (
                  <>
                    <Lock className="w-3 h-3" />
                    Restricted
                  </>
                ) : seasonPermissions.general_access === 'everyone_edit' ? (
                  <>
                    <Globe className="w-3 h-3" />
                    Team-Wide Edit
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    Team View Only
                  </>
                )}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
              {season.description || 'No description set for this season.'}
            </p>
            {!canEdit && (
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                View-only access · Ask{' '}
                <strong className="text-[var(--text-primary)]">
                  {ownerProfile?.display_name || 'the season owner'}
                </strong>{' '}
                or an Admin for edit permissions.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isOwner && (
            <button
              type="button"
              onClick={() => setShowPermissionsModal(true)}
              className="btn-alive px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share & Permissions
            </button>
          )}
          {canEdit && (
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
          )}
          <button
            type="button"
            onClick={handleOpenRosterModal}
            className="btn-alive px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Users className="w-3.5 h-3.5 text-red-500" />
            Team Members ({seasonRoster.length})
          </button>
          {isOwner && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="btn-alive px-3 py-2 rounded-xl bg-red-600/10 border border-red-600/30 hover:bg-red-600 hover:text-white text-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Season
            </button>
          )}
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
          groups={groups}
          tasks={allComputedTasks}
          weeks={weeks}
          subteamOptions={subteamOptions}
          profiles={profiles}
          seasonRoster={seasonRoster}
          colorMode={colorMode}
        />
      )}

      {activeTab === 'tasks' && (
        <TaskChartTab
          season={season}
          seasonRoster={seasonRoster}
          groupDefaultManagers={groupDefaultManagers}
          groups={groups}
          weeks={weeks}
          subteamOptions={subteamOptions}
          computedByGroup={computedByGroup}
          allComputedTasks={allComputedTasks}
          profiles={profiles}
          profileMap={profileMap}
          currentUser={currentUser}
          activityLogs={logs}
          canEdit={canEdit}
          onSeasonUpdated={(updated) => {
            setSeason(updated);
            onSeasonUpdated?.(updated);
          }}
          onRefreshData={loadSeasonBundle}
        />
      )}

      {activeTab === 'gantt' && (
        <GanttChartTab
          season={season}
          seasonRoster={seasonRoster}
          groups={groups}
          computedByGroup={computedByGroup}
          allComputedTasks={allComputedTasks}
          weeks={weeks}
          subteamOptions={subteamOptions}
          profiles={profiles}
          profileMap={profileMap}
          currentUser={currentUser}
          canEdit={canEdit}
          focusedTaskId={focusedGanttTaskId}
          onClearFocusedTask={() => setFocusedGanttTaskId(null)}
          onReturnToTodo={() => {
            setFocusedGanttTaskId(null);
            restoreTodoScrollRef.current = true;
            onChangeTab('todo');
          }}
          onRefreshData={loadSeasonBundle}
        />
      )}

      {activeTab === 'todo' && (
        <TodoListTab
          season={season}
          seasonRoster={seasonRoster}
          subteamOptions={subteamOptions}
          groups={groups}
          weeks={weeks}
          allComputedTasks={allComputedTasks}
          profileMap={profileMap}
          currentUser={currentUser}
          canEdit={canEdit}
          config={todoConfig}
          onConfigChange={setTodoConfig}
          onViewInGantt={(taskId) => {
            savedTodoScrollYRef.current = window.scrollY;
            setFocusedGanttTaskId(taskId);
            onChangeTab('gantt');
          }}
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

      {/* Edit Season Team Members Modal */}
      {showRosterModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowRosterModal(false)}
        >
          <div
            className="w-full max-w-2xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <div>
                <h3 className="text-base font-bold">Season Team Members · {season.name}</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Manage names, sub-team affiliations, and export/import rosters for this season.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRosterModal(false)}
                className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pt-4 pr-1">
              <SeasonRosterEditor
                members={rosterDraft}
                onChange={setRosterDraft}
                subteamOptions={subteamOptions}
                existingSeasons={allSeasons.filter((s) => s.id !== season.id)}
                seasonNameForExport={season.name}
                readOnly={!canEdit}
              />
            </div>

            <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => setShowRosterModal(false)}
                className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
              >
                {canEdit ? 'Cancel' : 'Close'}
              </button>
              {canEdit && (
                <button
                  type="button"
                  disabled={savingRoster}
                  onClick={handleSaveRoster}
                  className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {savingRoster ? 'Saving...' : 'Save Team List'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Share & Permissions Modal (Owner only) */}
      {showPermissionsModal && isOwner && (
        <SeasonPermissionsModal
          season={season}
          accounts={profiles}
          currentUser={currentUser}
          onUpdated={(updated) => {
            setSeason(updated);
            onSeasonUpdated?.(updated);
            loadSeasonBundle();
          }}
          onClose={() => setShowPermissionsModal(false)}
        />
      )}

      {/* Delete Season Confirmation */}
      {showDeleteConfirm && isOwner && (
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
              groups, tasks, and Gantt weeks. This cannot be undone.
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
