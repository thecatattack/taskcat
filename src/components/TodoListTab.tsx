import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  GanttChartSquare,
  Layers,
  LayoutGrid,
  List,
  StickyNote,
  User,
  Users,
} from 'lucide-react';
import { isTeamLeadershipRole } from '../lib/roster';
import {
  FULL_TEAM_LABEL,
  getTaskMemberAssignees,
  getTaskSubteams,
  isFullTeamRef,
  isSubteamParticipant,
  isTaskAssignedToFullTeam,
  normalizeSubteamList,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import {
  addDays,
  diffDays,
  formatISODate,
  formatShortDate,
  formatTaskDaysSummary,
  getTaskScheduledDates,
  getWeekdayLetter,
  parseISODate,
} from '../lib/wbs';
import type {
  ComputedTask,
  GanttWeek,
  ParticipantRef,
  Profile,
  Season,
  SeasonMember,
  TaskGroup,
  TaskStatus,
} from '../types/taskcat';
import { AvatarStack } from './AvatarChip';
import { CustomSelect } from './CustomSelect';
import {
  ClickableSubteamNames,
  MemberProfilePopup,
  SubteamMembersPopup,
  TaskNotesPopup,
  TaskStatusPopup,
} from './TaskPopups';

export type DateMode = 'single' | 'range';
export type GenerateByMode = 'all' | 'student' | 'subteam';
export type TodoViewMode = 'cards' | 'list';

export interface TodoListConfig {
  dateMode: DateMode;
  selectedDate: string;
  rangeStart: string;
  rangeEnd: string;
  rangeClickStage: 'start' | 'end';
  generateBy: GenerateByMode;
  selectedStudentId: string;
  selectedSubteam: string;
  includeTeamTasks: boolean;
  viewMode: TodoViewMode;
  pickerExpanded: boolean;
}

export function createDefaultTodoConfig(): TodoListConfig {
  const now = new Date();
  const today = formatISODate(now);
  return {
    dateMode: 'single',
    selectedDate: today,
    rangeStart: today,
    rangeEnd: formatISODate(addDays(now, 6)),
    rangeClickStage: 'start',
    generateBy: 'all',
    selectedStudentId: '',
    selectedSubteam: '',
    includeTeamTasks: true,
    viewMode:
      typeof window !== 'undefined' &&
      localStorage.getItem('taskcat_todo_view_mode') === 'list'
        ? 'list'
        : 'cards',
    pickerExpanded: true,
  };
}

interface TodoListTabProps {
  season: Season;
  seasonRoster: SeasonMember[];
  subteamOptions: string[];
  groups: TaskGroup[];
  weeks: GanttWeek[];
  allComputedTasks: ComputedTask[];
  profileMap: Map<string, Profile>;
  currentUser: Profile;
  canEdit?: boolean;
  config: TodoListConfig;
  onConfigChange: React.Dispatch<React.SetStateAction<TodoListConfig>>;
  onViewInGantt: (taskId: string) => void;
  onRefreshData: () => Promise<void>;
}

export const TodoListTab: React.FC<TodoListTabProps> = ({
  season,
  seasonRoster,
  subteamOptions,
  groups,
  weeks,
  allComputedTasks,
  profileMap,
  currentUser,
  canEdit = true,
  config,
  onConfigChange,
  onViewInGantt,
  onRefreshData,
}) => {
  const todayDate = useMemo(() => new Date(), []);
  const todayStr = formatISODate(todayDate);

  const {
    dateMode,
    selectedDate,
    rangeStart,
    rangeEnd,
    rangeClickStage,
    generateBy,
    selectedStudentId,
    selectedSubteam,
    includeTeamTasks,
    viewMode,
    pickerExpanded,
  } = config;

  const setDateMode = (next: DateMode) =>
    onConfigChange((prev) => ({ ...prev, dateMode: next }));
  const setSelectedDate = (next: string) =>
    onConfigChange((prev) => ({ ...prev, selectedDate: next }));
  const setRangeStart = (next: string) =>
    onConfigChange((prev) => ({ ...prev, rangeStart: next }));
  const setRangeEnd = (next: string) =>
    onConfigChange((prev) => ({ ...prev, rangeEnd: next }));
  const setRangeClickStage = (next: 'start' | 'end') =>
    onConfigChange((prev) => ({ ...prev, rangeClickStage: next }));
  const setGenerateBy = (next: GenerateByMode) =>
    onConfigChange((prev) => ({ ...prev, generateBy: next }));
  const setSelectedStudentId = (next: string) =>
    onConfigChange((prev) => ({ ...prev, selectedStudentId: next }));
  const setSelectedSubteam = (next: string) =>
    onConfigChange((prev) => ({ ...prev, selectedSubteam: next }));
  const setIncludeTeamTasks = (next: boolean) =>
    onConfigChange((prev) => ({ ...prev, includeTeamTasks: next }));
  const setViewMode = (next: TodoViewMode) =>
    onConfigChange((prev) => ({ ...prev, viewMode: next }));
  const setPickerExpanded = (updater: boolean | ((v: boolean) => boolean)) =>
    onConfigChange((prev) => ({
      ...prev,
      pickerExpanded:
        typeof updater === 'function' ? updater(prev.pickerExpanded) : updater,
    }));

  const [statusTask, setStatusTask] = useState<ComputedTask | null>(null);
  const [notesTask, setNotesTask] = useState<ComputedTask | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);
  const [selectedSubteamPopup, setSelectedSubteamPopup] = useState<string | null>(null);

  const groupMap = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups],
  );

  const sortedWeeks = useMemo(
    () => [...weeks].sort((a, b) => a.sort_order - b.sort_order),
    [weeks],
  );

  const weekRows = useMemo(() => {
    return sortedWeeks.map((week) => {
      const span = Math.max(1, Math.min(31, diffDays(week.start_date, week.end_date) + 1));
      const startObj = parseISODate(week.start_date);
      const days: { dateStr: string; letter: string; dayNum: number }[] = [];
      for (let i = 0; i < span; i++) {
        const d = addDays(startObj, i);
        const dateStr = formatISODate(d);
        days.push({
          dateStr,
          letter: getWeekdayLetter(dateStr),
          dayNum: d.getDate(),
        });
      }
      return { week, days };
    });
  }, [sortedWeeks]);

  // Build selectable students from season roster + any participants directly on tasks
  const studentChoices = useMemo(() => {
    const map = new Map<string, SeasonMember>();
    for (const m of seasonRoster) {
      map.set(m.id, m);
    }
    for (const t of allComputedTasks) {
      for (const p of [...(t.managers || []), ...(t.assignees || [])]) {
        if (isSubteamParticipant(p) || isFullTeamRef(p)) continue;
        if (map.has(p.id)) continue;
        const byName = Array.from(map.values()).find(
          (existing) => existing.name.toLowerCase() === p.name.toLowerCase(),
        );
        if (!byName) {
          map.set(p.id, {
            id: p.id,
            name: p.name,
            subteams: [],
            lead_for: [],
            avatar_url: p.avatar_url ?? null,
            profile_id: null,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [seasonRoster, allComputedTasks]);

  const rosterById = useMemo(
    () => new Map(seasonRoster.map((m) => [m.id, m])),
    [seasonRoster],
  );

  const rosterByName = useMemo(
    () => new Map(seasonRoster.map((m) => [m.name.toLowerCase(), m])),
    [seasonRoster],
  );

  const subteamChoices = useMemo(() => {
    const taskSubs = allComputedTasks.flatMap((t) => getTaskSubteams(t));
    const rosterSubs = seasonRoster.flatMap((m) => m.subteams || []);
    return normalizeSubteamList([...subteamOptions, ...rosterSubs, ...taskSubs]).filter(
      (st) => !isTeamLeadershipRole(st),
    );
  }, [subteamOptions, seasonRoster, allComputedTasks]);

  const activeStudent = useMemo(
    () =>
      studentChoices.find((s) => s.id === selectedStudentId) ||
      studentChoices[0] ||
      null,
    [studentChoices, selectedStudentId],
  );

  const activeSubteam = useMemo(() => {
    if (selectedSubteam === FULL_TEAM_LABEL) return FULL_TEAM_LABEL;
    if (selectedSubteam && subteamChoices.includes(selectedSubteam)) return selectedSubteam;
    return subteamChoices[0] || FULL_TEAM_LABEL;
  }, [selectedSubteam, subteamChoices]);

  const { effectiveStart, effectiveEnd } = useMemo(() => {
    if (dateMode === 'single') {
      return { effectiveStart: selectedDate, effectiveEnd: selectedDate };
    }
    const a = rangeStart || todayStr;
    const b = rangeEnd || a;
    return a <= b
      ? { effectiveStart: a, effectiveEnd: b }
      : { effectiveStart: b, effectiveEnd: a };
  }, [dateMode, selectedDate, rangeStart, rangeEnd, todayStr]);

  const tasksForSelection = useMemo(() => {
    if (!effectiveStart || !effectiveEnd) return [];

    return allComputedTasks.filter((t) => {
      const scheduled = getTaskScheduledDates(t);
      const inDateScope = scheduled.some((d) => d >= effectiveStart && d <= effectiveEnd);
      if (!inDateScope) return false;

      if (generateBy === 'all') return true;

      if (generateBy === 'student') {
        if (!activeStudent) return false;
        const studentNameLower = activeStudent.name.toLowerCase();
        const directMatch = [...(t.managers || []), ...(t.assignees || [])].some(
          (p) =>
            !isSubteamParticipant(p) &&
            !isFullTeamRef(p) &&
            (p.id === activeStudent.id || p.name.toLowerCase() === studentNameLower),
        );
        if (directMatch) return true;
        if (!includeTeamTasks) return false;
        if (isTaskAssignedToFullTeam(t)) return true;
        const studentSubs = new Set(
          (activeStudent.subteams || []).map((s) => s.toLowerCase()),
        );
        if (studentSubs.size === 0) return false;
        return getTaskSubteams(t).some((st) => studentSubs.has(st.toLowerCase()));
      }

      if (generateBy === 'subteam') {
        if (!activeSubteam) return false;
        if (activeSubteam === FULL_TEAM_LABEL) {
          return isTaskAssignedToFullTeam(t);
        }
        const subLower = activeSubteam.toLowerCase();
        const taskSubs = getTaskSubteams(t);
        if (taskSubs.some((st) => st.toLowerCase() === subLower)) return true;
        if (includeTeamTasks && isTaskAssignedToFullTeam(t)) return true;
        // Also match tasks without explicit subteam tags if an assigned/manager member belongs to that subteam
        if (taskSubs.length === 0 && !isTaskAssignedToFullTeam(t)) {
          const participants = [...(t.managers || []), ...(t.assignees || [])].filter(
            (p) => !isSubteamParticipant(p) && !isFullTeamRef(p),
          );
          return participants.some((p) => {
            const member =
              rosterById.get(p.id) || rosterByName.get(p.name.toLowerCase());
            return (member?.subteams || []).some(
              (ms) => ms.toLowerCase() === subLower,
            );
          });
        }
        return false;
      }

      return true;
    });
  }, [
    allComputedTasks,
    effectiveStart,
    effectiveEnd,
    generateBy,
    activeStudent,
    activeSubteam,
    includeTeamTasks,
    rosterById,
    rosterByName,
  ]);

  const dayCounts = useMemo(() => {
    let done = 0;
    let inProgress = 0;
    let notStarted = 0;
    for (const t of tasksForSelection) {
      if (t.status === 'done') done += 1;
      else if (t.status === 'in_progress') inProgress += 1;
      else notStarted += 1;
    }
    return { done, inProgress, notStarted };
  }, [tasksForSelection]);

  const formattedSelectedHeading = useMemo(() => {
    if (!effectiveStart) return 'Select a date';
    if (effectiveStart === effectiveEnd) {
      return parseISODate(effectiveStart).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    }
    const startLabel = parseISODate(effectiveStart).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const endLabel = parseISODate(effectiveEnd).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const spanDays = diffDays(effectiveStart, effectiveEnd) + 1;
    return `${startLabel} – ${endLabel} (${spanDays} days)`;
  }, [effectiveStart, effectiveEnd]);

  const scopeBadgeLabel = useMemo(() => {
    if (generateBy === 'student' && activeStudent) {
      return `For ${activeStudent.name}`;
    }
    if (generateBy === 'subteam' && activeSubteam) {
      return `For ${activeSubteam}`;
    }
    return null;
  }, [generateBy, activeStudent, activeSubteam]);

  const switchViewMode = (next: TodoViewMode) => {
    setViewMode(next);
    localStorage.setItem('taskcat_todo_view_mode', next);
  };

  const applyRangePreset = (preset: 'today' | 'this_week' | 'next_7') => {
    if (preset === 'today') {
      if (dateMode === 'single') {
        setSelectedDate(todayStr);
      } else {
        setRangeStart(todayStr);
        setRangeEnd(todayStr);
        setRangeClickStage('start');
      }
      return;
    }
    setDateMode('range');
    setRangeClickStage('start');
    if (preset === 'this_week') {
      const sunday = addDays(todayDate, -todayDate.getDay());
      const saturday = addDays(sunday, 6);
      setRangeStart(formatISODate(sunday));
      setRangeEnd(formatISODate(saturday));
    } else {
      setRangeStart(todayStr);
      setRangeEnd(formatISODate(addDays(todayDate, 6)));
    }
  };

  const handleDayCellClick = (dateStr: string) => {
    if (dateMode === 'single') {
      setSelectedDate(dateStr);
      return;
    }
    if (rangeClickStage === 'start') {
      setRangeStart(dateStr);
      setRangeEnd(dateStr);
      setRangeClickStage('end');
    } else {
      if (dateStr < rangeStart) {
        setRangeEnd(rangeStart);
        setRangeStart(dateStr);
      } else {
        setRangeEnd(dateStr);
      }
      setRangeClickStage('start');
    }
  };

  const handleWeekLabelClick = (week: GanttWeek) => {
    setDateMode('range');
    setRangeStart(week.start_date);
    setRangeEnd(week.end_date < week.start_date ? week.start_date : week.end_date);
    setRangeClickStage('start');
  };

  const handleSaveQuickStatus = async (status: TaskStatus, progressPercent: number) => {
    if (!canEdit || !statusTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    await supabase
      .from('tasks')
      .update({
        status,
        progress_percent: progressPercent,
        updated_at: new Date().toISOString(),
      })
      .eq('id', statusTask.id);

    await supabase.from('activity_logs').insert({
      season_id: season.id,
      task_id: statusTask.id,
      user_id: currentUser.id,
      actor_name: currentUser.display_name,
      action_type: 'task_status_updated',
      summary: `Updated status on ${statusTask.computed_wbs} "${statusTask.name}" to ${
        status === 'done'
          ? 'Done (100%)'
          : status === 'in_progress'
          ? `In Progress (${progressPercent}%)`
          : 'Not Started'
      }`,
      details: {},
    });

    await onRefreshData();
  };

  const handleSaveNotes = async (notes: string) => {
    if (!canEdit || !notesTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    await supabase
      .from('tasks')
      .update({ notes, updated_at: new Date().toISOString() })
      .eq('id', notesTask.id);

    await supabase.from('activity_logs').insert({
      season_id: season.id,
      task_id: notesTask.id,
      user_id: currentUser.id,
      actor_name: currentUser.display_name,
      action_type: 'task_notes_updated',
      summary: `Updated notes on ${notesTask.computed_wbs} "${notesTask.name}"`,
      details: {},
    });

    await onRefreshData();
  };

  return (
    <div className="space-y-6">
      {/* To-Do List Generator Controls */}
      <div className="surface-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Calendar className="w-4 h-4 text-red-500 shrink-0" />
            <div>
              <h2 className="text-base font-bold">To-Do List Generator</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Generate tasks for a single day or date range, filtered by everyone, a student, or a subteam.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Single Day vs Date Range Toggle */}
            <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => {
                  setDateMode('single');
                  setSelectedDate(effectiveStart || todayStr);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                  dateMode === 'single'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Calendar className="w-3 h-3" />
                Single Day
              </button>
              <button
                type="button"
                onClick={() => {
                  if (dateMode === 'single') {
                    setRangeStart(selectedDate || todayStr);
                    setRangeEnd(formatISODate(addDays(parseISODate(selectedDate || todayStr), 6)));
                    setRangeClickStage('start');
                  }
                  setDateMode('range');
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                  dateMode === 'range'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CalendarRange className="w-3 h-3" />
                Date Range
              </button>
            </div>

            {weekRows.length > 0 && (
              <button
                type="button"
                onClick={() => setPickerExpanded((v) => !v)}
                className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5 text-[var(--text-secondary)]"
              >
                <span>{pickerExpanded ? 'Hide Weeks' : 'Show Weeks'}</span>
                {pickerExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Date Controls + Generate By Scope Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
          {/* Date / Range Selector Box */}
          <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                {dateMode === 'single' ? 'Selected Date' : 'Date Range'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyRangePreset('today')}
                  className={`btn-alive px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                    effectiveStart === todayStr && effectiveEnd === todayStr
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => applyRangePreset('this_week')}
                  className="btn-alive px-2.5 py-1 rounded-lg border bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500 text-[11px] font-semibold transition-colors"
                >
                  This Week
                </button>
                <button
                  type="button"
                  onClick={() => applyRangePreset('next_7')}
                  className="btn-alive px-2.5 py-1 rounded-lg border bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500 text-[11px] font-semibold transition-colors"
                >
                  Next 7 Days
                </button>
              </div>
            </div>

            {dateMode === 'single' ? (
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                aria-label="Custom To-Do List Date"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-red-500">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">
                    From
                  </span>
                  <input
                    type="date"
                    value={rangeStart}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setRangeStart(val);
                      if (rangeEnd && val > rangeEnd) setRangeEnd(val);
                      setRangeClickStage('start');
                    }}
                    aria-label="To-Do List Start Date"
                    className="w-full bg-transparent text-xs font-mono-tabular focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus-within:border-red-500">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">
                    To
                  </span>
                  <input
                    type="date"
                    value={rangeEnd}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setRangeEnd(val);
                      if (rangeStart && val < rangeStart) setRangeStart(val);
                      setRangeClickStage('start');
                    }}
                    aria-label="To-Do List End Date"
                    className="w-full bg-transparent text-xs font-mono-tabular focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Generate By Student / Subteam Box */}
          <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Generate By
              </span>
              <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setGenerateBy('all')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    generateBy === 'all'
                      ? 'bg-red-600 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  Everyone
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGenerateBy('student');
                    if (!selectedStudentId && studentChoices[0]) {
                      setSelectedStudentId(studentChoices[0].id);
                    }
                  }}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    generateBy === 'student'
                      ? 'bg-red-600 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <User className="w-3 h-3" />
                  Student
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGenerateBy('subteam');
                    if (!selectedSubteam) {
                      setSelectedSubteam(subteamChoices[0] || FULL_TEAM_LABEL);
                    }
                  }}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    generateBy === 'subteam'
                      ? 'bg-red-600 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  Subteam
                </button>
              </div>
            </div>

            {generateBy === 'all' ? (
              <div className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                Showing all scheduled tasks across the whole team.
              </div>
            ) : generateBy === 'student' ? (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <CustomSelect
                  value={activeStudent?.id || ''}
                  onChange={setSelectedStudentId}
                  disabled={studentChoices.length === 0}
                  ariaLabel="Select student for To-Do List"
                  tone="surface"
                  className="flex-1 min-w-0"
                  placeholder="No students in season..."
                  options={studentChoices.map((s) => ({
                    value: s.id,
                    label: s.name,
                    description:
                      s.lead_for && s.lead_for.length > 0
                        ? `Lead: ${s.lead_for.join(', ')}`
                        : s.subteams.length > 0
                        ? s.subteams.join(' · ')
                        : undefined,
                  }))}
                />
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer shrink-0 select-none">
                  <input
                    type="checkbox"
                    checked={includeTeamTasks}
                    onChange={(e) => setIncludeTeamTasks(e.target.checked)}
                    className="accent-red-600 rounded"
                  />
                  <span>Include subteam & Full Team</span>
                </label>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <CustomSelect
                  value={activeSubteam}
                  onChange={setSelectedSubteam}
                  ariaLabel="Select subteam for To-Do List"
                  tone="surface"
                  className="flex-1 min-w-0"
                  options={[
                    ...subteamChoices.map((st) => ({ value: st, label: st })),
                    { value: FULL_TEAM_LABEL, label: FULL_TEAM_LABEL },
                  ]}
                />
                {activeSubteam !== FULL_TEAM_LABEL && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={includeTeamTasks}
                      onChange={(e) => setIncludeTeamTasks(e.target.checked)}
                      className="accent-red-600 rounded"
                    />
                    <span>Include Full Team</span>
                  </label>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Expandable Build & Comp Week + Day Selector Grid */}
        {pickerExpanded && weekRows.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-[var(--border-hairline)]">
            {dateMode === 'range' && (
              <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2 px-0.5">
                <span>
                  {rangeClickStage === 'start'
                    ? 'Click a day to start a new range, or click any week label to select that entire week.'
                    : `Range start: ${formatShortDate(rangeStart)} — now click an end day.`}
                </span>
              </div>
            )}
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {weekRows.map(({ week, days }) => {
                const isWholeWeekSelected =
                  dateMode === 'range' &&
                  effectiveStart === week.start_date &&
                  effectiveEnd === week.end_date;
                return (
                  <div
                    key={week.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
                  >
                    <button
                      type="button"
                      onClick={() => handleWeekLabelClick(week)}
                      title="Click to select this entire week as a date range"
                      className={`min-w-0 sm:w-44 shrink-0 text-left rounded-lg px-1.5 py-1 transition-colors ${
                        isWholeWeekSelected
                          ? 'bg-red-600/15 text-red-500'
                          : 'hover:bg-[var(--bg-surface)]'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{week.label}</div>
                      <div className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                        {formatShortDate(week.start_date)} – {formatShortDate(week.end_date)}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 flex-wrap flex-1">
                      {days.map((d) => {
                        const isEndpoint =
                          dateMode === 'single'
                            ? selectedDate === d.dateStr
                            : d.dateStr === effectiveStart || d.dateStr === effectiveEnd;
                        const isInRange =
                          dateMode === 'range' &&
                          d.dateStr > effectiveStart &&
                          d.dateStr < effectiveEnd;
                        const isToday = d.dateStr === todayStr;
                        return (
                          <button
                            key={d.dateStr}
                            type="button"
                            onClick={() => handleDayCellClick(d.dateStr)}
                            title={`${d.letter} · ${formatShortDate(d.dateStr)} (${d.dateStr})`}
                            className={`btn-alive w-8 h-9 rounded-lg border flex flex-col items-center justify-center leading-none transition-colors ${
                              isEndpoint
                                ? 'bg-red-600 text-white border-red-600 shadow-sm'
                                : isInRange
                                ? 'bg-red-600/20 text-red-500 border-red-500/45'
                                : isToday
                                ? 'bg-[var(--bg-surface)] text-red-500 border-red-500/60 hover:border-red-500'
                                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-red-500'
                            }`}
                          >
                            <span className="text-[10px] font-bold">{d.letter}</span>
                            <span className="text-[9px] font-mono-tabular opacity-80 mt-0.5">
                              {d.dayNum}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Selected Header, Summary & Cards/List Toggle */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold">{formattedSelectedHeading}</h3>
            {scopeBadgeLabel && (
              <span className="px-2.5 py-0.5 rounded-lg bg-red-600/15 border border-red-500/35 text-red-500 text-xs font-semibold">
                {scopeBadgeLabel}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] font-mono-tabular mt-0.5">
            {tasksForSelection.length}{' '}
            {tasksForSelection.length === 1 ? 'task' : 'tasks'} scheduled
            {tasksForSelection.length > 0 && (
              <>
                {' · '}
                <span className="text-emerald-500 font-semibold">{dayCounts.done} Done</span>
                {' · '}
                <span className="text-amber-500 font-semibold">
                  {dayCounts.inProgress} In Progress
                </span>
                {' · '}
                <span className="text-red-500 font-semibold">
                  {dayCounts.notStarted} Not Started
                </span>
              </>
            )}
          </p>
        </div>

        {/* Cards vs List View Toggle */}
        <div className="inline-flex p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => switchViewMode('cards')}
            className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'cards'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            Cards
          </button>
          <button
            type="button"
            onClick={() => switchViewMode('list')}
            className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'list'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            List
          </button>
        </div>
      </div>

      {/* Empty State or Cards / List Body */}
      {tasksForSelection.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center space-y-2">
          <ClipboardList className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-70" />
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            No tasks scheduled
            {effectiveStart === effectiveEnd
              ? ` for ${formatShortDate(effectiveStart)}`
              : ` from ${formatShortDate(effectiveStart)} to ${formatShortDate(effectiveEnd)}`}
            {scopeBadgeLabel ? ` (${scopeBadgeLabel.toLowerCase()})` : ''}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Try expanding the date range, switching the student/subteam filter, or assigning days in the Task Chart tab.
          </p>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {tasksForSelection.map((task) => {
            const group = groupMap.get(task.group_id);
            const fullTeam = isTaskAssignedToFullTeam(task);
            const subteams = getTaskSubteams(task);
            const members = getTaskMemberAssignees(task);
            const hasNotes = Boolean(task.notes?.trim());

            return (
              <article
                key={task.id}
                className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4 border-t-4"
                style={{ borderTopColor: group?.color || '#DC2626' }}
              >
                {/* Top: Group + WBS + Status Quick Edit */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: group?.color || '#DC2626' }}
                      />
                      <span className="text-[11px] font-semibold text-[var(--text-muted)] truncate">
                        {group?.name || 'Subsystem'}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                        · {task.computed_wbs}
                      </span>
                    </div>

                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => setStatusTask(task)}
                        title="Click to quick-edit task status"
                        className={`btn-alive px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                          task.status === 'done'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 hover:border-emerald-500'
                            : task.status === 'in_progress'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-500 hover:border-amber-500'
                            : 'bg-red-500/10 border-red-500/30 text-red-500 hover:border-red-500'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>
                          {task.status === 'done'
                            ? 'Done (100%)'
                            : task.status === 'in_progress'
                            ? `In Progress (${task.progress_percent}%)`
                            : 'Not Started'}
                        </span>
                      </button>
                    ) : (
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 shrink-0 ${
                          task.status === 'done'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                            : task.status === 'in_progress'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-500'
                            : 'bg-red-500/10 border-red-500/30 text-red-500'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>
                          {task.status === 'done'
                            ? 'Done (100%)'
                            : task.status === 'in_progress'
                            ? `In Progress (${task.progress_percent}%)`
                            : 'Not Started'}
                        </span>
                      </span>
                    )}
                  </div>

                  <h4 className="text-base font-bold leading-snug text-[var(--text-primary)]">
                    {task.name}
                  </h4>
                </div>

                {/* Metadata */}
                <div className="space-y-3 pt-3 border-t border-[var(--border-hairline)] text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] text-[var(--text-muted)] font-semibold mb-1">
                        Managers
                      </div>
                      <AvatarStack
                        participants={task.managers || []}
                        profileMap={profileMap}
                        onSelectParticipant={setSelectedParticipant}
                      />
                    </div>

                    <div>
                      <div className="text-[11px] text-[var(--text-muted)] font-semibold mb-1">
                        Assigned To
                      </div>
                      {!fullTeam && subteams.length === 0 && members.length === 0 ? (
                        <span className="text-[var(--text-muted)]">Unassigned</span>
                      ) : (
                        <div className="space-y-1">
                          {(fullTeam || subteams.length > 0) && (
                            <ClickableSubteamNames
                              fullTeam={fullTeam}
                              subteams={subteams}
                              onSelectSubteam={setSelectedSubteamPopup}
                            />
                          )}
                          {members.length > 0 && (
                            <AvatarStack
                              participants={members}
                              profileMap={profileMap}
                              onSelectParticipant={setSelectedParticipant}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]/70">
                    <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] truncate">
                      {formatTaskDaysSummary(task)}
                    </span>

                    <div className="flex items-center gap-1 shrink-0">
                      {(canEdit || hasNotes) && (
                        <button
                          type="button"
                          onClick={() => setNotesTask(task)}
                          className={`btn-alive px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[11px] font-semibold inline-flex items-center gap-1 ${
                            hasNotes ? 'text-amber-500' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          <StickyNote className="w-3.5 h-3.5" />
                          <span>{hasNotes ? 'Notes' : 'Add Note'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onViewInGantt(task.id)}
                        title="View task on Gantt chart"
                        aria-label={`View ${task.name} on Gantt chart`}
                        className="btn-alive px-2 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)] hover:text-red-500 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <GanttChartSquare className="w-3.5 h-3.5" />
                        <span>View on Gantt</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* List View */
        <div className="surface-card rounded-2xl overflow-hidden divide-y divide-[var(--border-hairline)]">
          {tasksForSelection.map((task) => {
            const group = groupMap.get(task.group_id);
            const fullTeam = isTaskAssignedToFullTeam(task);
            const subteams = getTaskSubteams(task);
            const members = getTaskMemberAssignees(task);
            const hasNotes = Boolean(task.notes?.trim());

            return (
              <div
                key={task.id}
                className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-l-4 hover:bg-[var(--bg-elevated)]/35 transition-colors"
                style={{ borderLeftColor: group?.color || '#DC2626' }}
              >
                {/* Left: WBS, Group, Task Name, Dates */}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono-tabular text-[var(--text-muted)]">
                      {task.computed_wbs}
                    </span>
                    <span className="font-semibold text-[var(--text-muted)] truncate">
                      {group?.name || 'Subsystem'}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="font-mono-tabular text-[var(--text-muted)]">
                      {formatTaskDaysSummary(task)}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-[var(--text-primary)] break-words">
                    {task.name}
                  </div>
                </div>

                {/* Middle: Managers & Assigned */}
                <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[var(--text-muted)] font-semibold">
                      Mgr:
                    </span>
                    <AvatarStack
                      participants={task.managers || []}
                      profileMap={profileMap}
                      maxVisible={3}
                      onSelectParticipant={setSelectedParticipant}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[var(--text-muted)] font-semibold">
                      Assigned:
                    </span>
                    {!fullTeam && subteams.length === 0 && members.length === 0 ? (
                      <span className="text-[var(--text-muted)]">Unassigned</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {(fullTeam || subteams.length > 0) && (
                          <ClickableSubteamNames
                            fullTeam={fullTeam}
                            subteams={subteams}
                            onSelectSubteam={setSelectedSubteamPopup}
                          />
                        )}
                        {members.length > 0 && (
                          <AvatarStack
                            participants={members}
                            profileMap={profileMap}
                            maxVisible={3}
                            onSelectParticipant={setSelectedParticipant}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Quick Status, Notes, View on Gantt */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => setStatusTask(task)}
                      title="Click to quick-edit task status"
                      className={`btn-alive px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 transition-colors ${
                        task.status === 'done'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 hover:border-emerald-500'
                          : task.status === 'in_progress'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-500 hover:border-amber-500'
                          : 'bg-red-500/10 border-red-500/30 text-red-500 hover:border-red-500'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {task.status === 'done'
                          ? 'Done (100%)'
                          : task.status === 'in_progress'
                          ? `In Progress (${task.progress_percent}%)`
                          : 'Not Started'}
                      </span>
                    </button>
                  ) : (
                    <span
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 ${
                        task.status === 'done'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                          : task.status === 'in_progress'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-500'
                          : 'bg-red-500/10 border-red-500/30 text-red-500'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {task.status === 'done'
                          ? 'Done (100%)'
                          : task.status === 'in_progress'
                          ? `In Progress (${task.progress_percent}%)`
                          : 'Not Started'}
                      </span>
                    </span>
                  )}

                  {(canEdit || hasNotes) && (
                    <button
                      type="button"
                      onClick={() => setNotesTask(task)}
                      className={`btn-alive px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[11px] font-semibold inline-flex items-center gap-1 ${
                        hasNotes ? 'text-amber-500' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <StickyNote className="w-3.5 h-3.5" />
                      <span>{hasNotes ? 'Notes' : 'Add Note'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onViewInGantt(task.id)}
                    title="View task on Gantt chart"
                    aria-label={`View ${task.name} on Gantt chart`}
                    className="btn-alive px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)] hover:text-red-500 text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <GanttChartSquare className="w-3.5 h-3.5" />
                    <span>View on Gantt</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {statusTask && (
        <TaskStatusPopup
          task={statusTask}
          onSaveStatus={handleSaveQuickStatus}
          onClose={() => setStatusTask(null)}
        />
      )}

      {notesTask && (
        <TaskNotesPopup
          task={notesTask}
          readOnly={!canEdit}
          onSaveNotes={handleSaveNotes}
          onClose={() => setNotesTask(null)}
        />
      )}

      {selectedParticipant && (
        <MemberProfilePopup
          participant={selectedParticipant}
          profileMap={profileMap}
          seasonTasks={allComputedTasks}
          seasonRoster={seasonRoster}
          onClose={() => setSelectedParticipant(null)}
        />
      )}

      {selectedSubteamPopup && (
        <SubteamMembersPopup
          subteamName={selectedSubteamPopup}
          seasonRoster={seasonRoster}
          profileMap={profileMap}
          onSelectMember={(member) => {
            setSelectedSubteamPopup(null);
            setSelectedParticipant(member);
          }}
          onClose={() => setSelectedSubteamPopup(null)}
        />
      )}
    </div>
  );
};
