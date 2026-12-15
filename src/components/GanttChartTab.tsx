import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  CalendarCog,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { getTaskSubteams, isTaskAssignedToFullTeam } from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import {
  addDays,
  diffDays,
  formatISODate,
  formatShortDate,
  formatTaskDaysVerbose,
  getTaskScheduledDates,
  getVisibleTasksInGroup,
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
import { TaskFormModal, type TaskFormPayload } from './TaskFormModal';
import {
  ClickableSubteamNames,
  MemberProfilePopup,
  SubteamMembersPopup,
  TaskNotesPopup,
  TaskStatusPopup,
} from './TaskPopups';

interface GanttChartTabProps {
  season: Season;
  seasonRoster: SeasonMember[];
  groups: TaskGroup[];
  computedByGroup: Map<string, ComputedTask[]>;
  allComputedTasks: ComputedTask[];
  weeks: GanttWeek[];
  subteamOptions: string[];
  profiles: Profile[];
  profileMap: Map<string, Profile>;
  currentUser: Profile;
  canEdit?: boolean;
  focusedTaskId?: string | null;
  onClearFocusedTask?: () => void;
  onReturnToTodo?: () => void;
  onRefreshData: () => Promise<void>;
}

const DAY_LETTERS = ['U', 'M', 'T', 'W', 'R', 'F', 'S'];
const DAY_WIDTH = 28;
const ROW_HEIGHT = 38;
const LABEL_COL_WIDTH = 260;

type GanttRow =
  | { kind: 'group'; group: TaskGroup; wbsPrefix: string }
  | { kind: 'task'; task: ComputedTask; groupColor: string };

export const GanttChartTab: React.FC<GanttChartTabProps> = ({
  season,
  seasonRoster,
  groups,
  computedByGroup,
  allComputedTasks,
  weeks,
  subteamOptions,
  profileMap,
  currentUser,
  canEdit = true,
  focusedTaskId,
  onClearFocusedTask,
  onReturnToTodo,
  onRefreshData,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [showTodayLine, setShowTodayLine] = useState<boolean>(
    () => localStorage.getItem('taskcat_gantt_show_today') !== 'false',
  );
  const [selectedTask, setSelectedTask] = useState<ComputedTask | null>(null);
  const [editingTask, setEditingTask] = useState<ComputedTask | null>(null);
  const [statusTask, setStatusTask] = useState<ComputedTask | null>(null);
  const [notesTask, setNotesTask] = useState<ComputedTask | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);
  const [selectedSubteam, setSelectedSubteam] = useState<string | null>(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [returnTodoTask, setReturnTodoTask] = useState<{
    id: string;
    wbs: string;
    name: string;
  } | null>(null);

  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const rowElementByTaskId = useRef<Map<string, HTMLDivElement>>(new Map());

  const activeSelectedTask = useMemo(
    () =>
      selectedTask
        ? allComputedTasks.find((t) => t.id === selectedTask.id) || selectedTask
        : null,
    [selectedTask, allComputedTasks],
  );

  // Manage Weeks Modal
  const [showWeeksModal, setShowWeeksModal] = useState(false);
  const [editableWeeks, setEditableWeeks] = useState<GanttWeek[]>([]);
  const [savingWeeks, setSavingWeeks] = useState(false);

  const sortedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order);
  const sortedWeeks = [...weeks].sort((a, b) => a.sort_order - b.sort_order);

  // Build day columns across all configured weeks
  const { weekColumns, allDays, timelineStart } = useMemo(() => {
    const cols: { week: GanttWeek; days: { dateStr: string; letter: string; isWeekEnd: boolean }[] }[] = [];
    const daysList: { dateStr: string; letter: string; isWeekEnd: boolean }[] = [];

    for (const w of sortedWeeks) {
      const span = Math.max(1, Math.min(31, diffDays(w.start_date, w.end_date) + 1));
      const wDays: { dateStr: string; letter: string; isWeekEnd: boolean }[] = [];
      const startObj = parseISODate(w.start_date);
      for (let i = 0; i < span; i++) {
        const d = addDays(startObj, i);
        const info = {
          dateStr: formatISODate(d),
          letter: DAY_LETTERS[d.getDay()],
          isWeekEnd: i === span - 1,
        };
        wDays.push(info);
        daysList.push(info);
      }
      cols.push({ week: w, days: wDays });
    }

    return {
      weekColumns: cols,
      allDays: daysList,
      timelineStart: daysList[0]?.dateStr || null,
    };
  }, [sortedWeeks]);

  const dayIndexByDate = useMemo(() => {
    const map = new Map<string, number>();
    allDays.forEach((d, idx) => map.set(d.dateStr, idx));
    return map;
  }, [allDays]);

  const todayStr = formatISODate(new Date());
  const todayIndex = dayIndexByDate.get(todayStr);

  const toggleTodayLine = () => {
    setShowTodayLine((prev) => {
      const next = !prev;
      localStorage.setItem('taskcat_gantt_show_today', String(next));
      return next;
    });
  };

  // Flatten visible rows (groups + collapsible tasks)
  const rows: GanttRow[] = useMemo(() => {
    const list: GanttRow[] = [];
    sortedGroups.forEach((group, gIdx) => {
      list.push({ kind: 'group', group, wbsPrefix: `${gIdx + 1}` });
      const groupTasks = computedByGroup.get(group.id) || [];
      const visible = getVisibleTasksInGroup(groupTasks, collapsedIds);
      for (const task of visible) {
        list.push({ kind: 'task', task, groupColor: group.color });
      }
    });
    return list;
  }, [sortedGroups, computedByGroup, collapsedIds]);

  // Compute bar segments for tasks (supporting non-contiguous days)
  const barGeometryByTaskId = useMemo(() => {
    const map = new Map<
      string,
      {
        segments: { left: number; width: number; startIdx: number; endIdx: number }[];
      }
    >();
    if (!timelineStart || allDays.length === 0) return map;

    rows.forEach((row, rowIndex) => {
      if (row.kind !== 'task') return;
      const t = row.task;
      const scheduled = getTaskScheduledDates(t);
      if (scheduled.length === 0) return;

      const indices = Array.from(
        new Set(
          scheduled
            .map((d) => dayIndexByDate.get(d))
            .filter((idx): idx is number => idx !== undefined && idx >= 0 && idx < allDays.length),
        ),
      ).sort((a, b) => a - b);

      if (indices.length === 0) return;

      const segments: { left: number; width: number; startIdx: number; endIdx: number }[] = [];
      let segStart = indices[0];
      let segEnd = indices[0];

      for (let i = 1; i < indices.length; i++) {
        if (indices[i] === segEnd + 1) {
          segEnd = indices[i];
        } else {
          segments.push({
            startIdx: segStart,
            endIdx: segEnd,
            left: segStart * DAY_WIDTH,
            width: (segEnd - segStart + 1) * DAY_WIDTH,
          });
          segStart = indices[i];
          segEnd = indices[i];
        }
      }
      segments.push({
        startIdx: segStart,
        endIdx: segEnd,
        left: segStart * DAY_WIDTH,
        width: (segEnd - segStart + 1) * DAY_WIDTH,
      });

      map.set(t.id, { segments });
    });

    return map;
  }, [rows, allDays, timelineStart, dayIndexByDate]);

  // Expand collapsed ancestors if a focused task is requested
  useEffect(() => {
    if (!focusedTaskId) return;
    const taskById = new Map(allComputedTasks.map((t) => [t.id, t]));
    const ancestorsToExpand: string[] = [];
    let curr = taskById.get(focusedTaskId);
    while (curr?.parent_task_id) {
      ancestorsToExpand.push(curr.parent_task_id);
      curr = taskById.get(curr.parent_task_id);
    }
    if (ancestorsToExpand.length > 0) {
      setCollapsedIds((prev) => {
        const hasAnyCollapsed = ancestorsToExpand.some((id) => prev.has(id));
        if (!hasAnyCollapsed) return prev;
        const next = new Set(prev);
        ancestorsToExpand.forEach((id) => next.delete(id));
        return next;
      });
    }
  }, [focusedTaskId, allComputedTasks]);

  // Scroll focused task row and its bar segment into view, highlight momentarily, and show temporary Back to To-Do button
  useEffect(() => {
    if (!focusedTaskId) return;
    const rowIndex = rows.findIndex(
      (r) => r.kind === 'task' && r.task.id === focusedTaskId,
    );
    if (rowIndex === -1) return;

    const targetTask = rows[rowIndex];
    if (targetTask.kind !== 'task') return;

    const rafId = window.requestAnimationFrame(() => {
      const viewport = scrollViewportRef.current;
      const geo = barGeometryByTaskId.get(focusedTaskId);
      if (viewport) {
        const headerHeight = 62;
        const visibleRowsHeight = Math.max(120, viewport.clientHeight - headerHeight);
        const targetTop = Math.max(
          0,
          rowIndex * ROW_HEIGHT - Math.round(visibleRowsHeight / 2) + Math.round(ROW_HEIGHT / 2),
        );
        let targetLeft = viewport.scrollLeft;
        if (geo && geo.segments.length > 0) {
          const firstSeg = geo.segments[0];
          const visibleTimelineW = Math.max(200, viewport.clientWidth - LABEL_COL_WIDTH);
          targetLeft = Math.max(0, firstSeg.left - Math.round(visibleTimelineW / 3));
        }
        viewport.scrollTo({ top: targetTop, left: targetLeft, behavior: 'smooth' });
      } else {
        rowElementByTaskId.current
          .get(focusedTaskId)
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }

      setHighlightedTaskId(focusedTaskId);
      setReturnTodoTask({
        id: targetTask.task.id,
        wbs: targetTask.task.computed_wbs,
        name: targetTask.task.name,
      });
      onClearFocusedTask?.();
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [focusedTaskId, rows, barGeometryByTaskId, onClearFocusedTask]);

  useEffect(() => {
    if (!highlightedTaskId) return;
    const timer = window.setTimeout(() => setHighlightedTaskId(null), 4500);
    return () => window.clearTimeout(timer);
  }, [highlightedTaskId]);

  useEffect(() => {
    if (!returnTodoTask) return;
    const timer = window.setTimeout(() => setReturnTodoTask(null), 12000);
    return () => window.clearTimeout(timer);
  }, [returnTodoTask]);

  const toggleCollapse = (taskId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  /* Week Editor Actions */
  const openManageWeeks = () => {
    setEditableWeeks(sortedWeeks.map((w) => ({ ...w })));
    setShowWeeksModal(true);
  };

  const addWeekRow = () => {
    const last = editableWeeks[editableWeeks.length - 1];
    const nextStart = last ? addDays(parseISODate(last.end_date), 1) : new Date();
    const nextEnd = addDays(nextStart, 6);
    setEditableWeeks((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}-${Math.random()}`,
        season_id: season.id,
        label: `Week ${prev.length + 1}`,
        start_date: formatISODate(nextStart),
        end_date: formatISODate(nextEnd),
        sort_order: prev.length,
      },
    ]);
  };

  const moveWeek = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= editableWeeks.length) return;
    const copy = [...editableWeeks];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    setEditableWeeks(copy.map((w, i) => ({ ...w, sort_order: i })));
  };

  const saveWeeks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setSavingWeeks(true);
    try {
      await supabase.from('gantt_weeks').delete().eq('season_id', season.id);
      if (editableWeeks.length > 0) {
        const rowsToInsert = editableWeeks.map((w, idx) => ({
          season_id: season.id,
          label: w.label.trim() || `Week ${idx + 1}`,
          start_date: w.start_date,
          end_date: w.end_date < w.start_date ? w.start_date : w.end_date,
          sort_order: idx,
        }));
        await supabase.from('gantt_weeks').insert(rowsToInsert);
      }
      await supabase.from('activity_logs').insert({
        season_id: season.id,
        user_id: currentUser.id,
        actor_name: currentUser.display_name,
        action_type: 'gantt_weeks_updated',
        summary: `Updated Gantt week schedule (${editableWeeks.length} weeks)`,
        details: {},
      });
      setShowWeeksModal(false);
      await onRefreshData();
    } finally {
      setSavingWeeks(false);
    }
  };

  const handleSaveEditedTask = async (payload: TaskFormPayload) => {
    if (!canEdit || !editingTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    await supabase
      .from('tasks')
      .update({
        group_id: payload.group_id,
        wbs_number: payload.wbs_number,
        name: payload.name,
        notes: payload.notes,
        managers: payload.managers,
        assignees: payload.assignees,
        start_date: payload.start_date,
        end_date: payload.end_date,
        status: payload.status,
        progress_percent: payload.progress_percent,
        updated_at: new Date().toISOString(),
      })
      .eq('id', editingTask.id);

    if (payload.group_id !== editingTask.group_id) {
      const kidsMap = new Map<string, ComputedTask[]>();
      for (const t of allComputedTasks) {
        if (t.parent_task_id) {
          const list = kidsMap.get(t.parent_task_id) || [];
          list.push(t);
          kidsMap.set(t.parent_task_id, list);
        }
      }
      const descendantIds: string[] = [];
      const stack = [editingTask.id];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        for (const ch of kidsMap.get(curr) || []) {
          descendantIds.push(ch.id);
          stack.push(ch.id);
        }
      }
      if (descendantIds.length > 0) {
        await supabase
          .from('tasks')
          .update({ group_id: payload.group_id })
          .in('id', descendantIds);
      }
    }

    await supabase.from('activity_logs').insert({
      season_id: season.id,
      task_id: editingTask.id,
      user_id: currentUser.id,
      actor_name: currentUser.display_name,
      action_type: 'task_updated',
      summary: `Updated ${editingTask.computed_wbs} "${payload.name}" (${
        payload.status === 'done'
          ? 'Done'
          : payload.status === 'in_progress'
          ? `${payload.progress_percent}%`
          : 'Not Started'
      })`,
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

  const totalTimelineWidth = Math.max(400, allDays.length * DAY_WIDTH);
  const totalRowsHeight = Math.max(120, rows.length * ROW_HEIGHT);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Season Gantt Timeline</h2>
          <p className="text-xs text-[var(--text-muted)]">
            {canEdit
              ? 'Click any bar to inspect task details or customize week dates.'
              : 'Click any bar or task name to inspect task details.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {returnTodoTask && onReturnToTodo && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-red-600/15 border border-red-500 shadow-sm animate-modal-pop">
              <button
                type="button"
                onClick={() => {
                  setReturnTodoTask(null);
                  onReturnToTodo();
                }}
                className="btn-alive inline-flex items-center gap-1.5 text-xs font-semibold text-red-500 hover:text-red-400"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to To-Do List</span>
              </button>
              <span
                className="hidden sm:inline text-[11px] font-mono-tabular text-[var(--text-secondary)] truncate max-w-[180px]"
                title={`${returnTodoTask.wbs} ${returnTodoTask.name}`}
              >
                · {returnTodoTask.wbs} {returnTodoTask.name}
              </span>
              <button
                type="button"
                onClick={() => setReturnTodoTask(null)}
                className="p-0.5 rounded hover:bg-red-500/20 text-[var(--text-muted)] hover:text-red-500"
                aria-label="Dismiss return to To-Do list button"
                title="Dismiss"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={toggleTodayLine}
            className={`btn-alive px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
              showTodayLine
                ? 'bg-red-600/15 border-red-500 text-red-500'
                : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            {showTodayLine ? 'Hide Today' : 'Show Today'}
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={openManageWeeks}
              className="btn-alive px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <CalendarCog className="w-3.5 h-3.5" />
              Edit Build & Comp Weeks
            </button>
          )}
        </div>
      </div>

      {/* Main Gantt Scrollable Viewport */}
      {sortedWeeks.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center">
          <p className="text-sm text-[var(--text-secondary)] mb-4">
            No weeks configured for this season yet.
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={openManageWeeks}
              className="btn-alive px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
            >
              Add Weeks
            </button>
          )}
        </div>
      ) : (
        <div className="surface-card rounded-2xl overflow-hidden">
          <div ref={scrollViewportRef} className="overflow-auto max-h-[72vh]">
            <div
              className="relative"
              style={{ width: `${LABEL_COL_WIDTH + totalTimelineWidth}px` }}
            >
              {/* Top Sticky X-Axis Header */}
              <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] sticky top-0 z-30 shadow-[0_2px_8px_rgba(0,0,0,0.08)]">
                {/* Left Corner Label */}
                <div
                  style={{ width: `${LABEL_COL_WIDTH}px` }}
                  className="shrink-0 sticky left-0 z-40 bg-[var(--bg-elevated)] border-r border-[var(--border-hairline)] px-4 flex items-center text-xs font-bold text-[var(--text-secondary)]"
                >
                  WBS / Task Hierarchy
                </div>

                {/* Week Columns & U M T W R F S Sub-Header */}
                <div className="flex">
                  {weekColumns.map(({ week, days }) => (
                    <div
                      key={week.id}
                      style={{ width: `${days.length * DAY_WIDTH}px` }}
                      className="border-r border-[var(--border-hairline)] shrink-0"
                    >
                      <div className="px-2 py-1.5 text-center border-b border-[var(--border-hairline)]">
                        <div className="text-xs font-bold truncate">{week.label}</div>
                        <div className="text-[10px] font-mono-tabular text-[var(--text-muted)] truncate">
                          {formatShortDate(week.start_date)} – {formatShortDate(week.end_date)}
                        </div>
                      </div>
                      <div className="flex">
                        {days.map((d) => {
                          const isToday = showTodayLine && d.dateStr === todayStr;
                          return (
                            <div
                              key={d.dateStr}
                              style={{ width: `${DAY_WIDTH}px` }}
                              title={isToday ? `${d.dateStr} (Today)` : d.dateStr}
                              className={`text-center py-1 text-[10px] font-mono-tabular font-semibold border-r border-[var(--border-hairline)]/40 last:border-r-0 ${
                                isToday ? 'bg-red-600 text-white' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {d.letter}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Rows Body */}
              {rows.length === 0 ? (
                <div className="p-10 text-center text-xs text-[var(--text-muted)]">
                  Add task groups and tasks with dates in the Task Chart tab to see them plotted on
                  the Gantt timeline.
                </div>
              ) : (
                <div className="relative" style={{ height: `${totalRowsHeight}px` }}>
                  {/* Background Day Gridlines */}
                  <div
                    className="absolute top-0 bottom-0 flex pointer-events-none"
                    style={{ left: `${LABEL_COL_WIDTH}px`, width: `${totalTimelineWidth}px` }}
                  >
                    {allDays.map((d, i) => (
                      <div
                        key={d.dateStr + i}
                        style={{ width: `${DAY_WIDTH}px` }}
                        className={`h-full border-r ${
                          d.isWeekEnd
                            ? 'border-[var(--border-hairline)]'
                            : 'border-[var(--border-hairline)]/30'
                        } ${showTodayLine && d.dateStr === todayStr ? 'bg-red-500/10' : ''}`}
                      />
                    ))}
                  </div>

                  {/* Today Marker Bar */}
                  {showTodayLine && todayIndex !== undefined && (
                    <div
                      aria-label="Today marker"
                      className="absolute top-0 bottom-0 pointer-events-none z-[15]"
                      style={{
                        left: `${LABEL_COL_WIDTH + todayIndex * DAY_WIDTH + DAY_WIDTH / 2 - 1}px`,
                      }}
                    >
                      <div className="w-[2px] h-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]" />
                      <span className="absolute top-0 -translate-x-1/2 px-1.5 py-0.5 rounded-b bg-red-600 text-white text-[9px] font-mono-tabular font-bold leading-none whitespace-nowrap">
                        Today
                      </span>
                    </div>
                  )}

                  {/* Interactive Rows */}
                  {rows.map((row, idx) => {
                    if (row.kind === 'group') {
                      return (
                        <div
                          key={`g-${row.group.id}`}
                          style={{ height: `${ROW_HEIGHT}px` }}
                          className="flex items-center border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/55"
                        >
                          <div
                            style={{ width: `${LABEL_COL_WIDTH}px` }}
                            className="shrink-0 sticky left-0 z-20 h-full bg-[var(--bg-elevated)] border-r border-[var(--border-hairline)] px-4 flex items-center gap-2"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: row.group.color }}
                            />
                            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                              {row.wbsPrefix}
                            </span>
                            <span className="text-xs font-bold truncate">{row.group.name}</span>
                          </div>
                        </div>
                      );
                    }

                    const t = row.task;
                    const geo = barGeometryByTaskId.get(t.id);
                    const isCollapsed = collapsedIds.has(t.id);
                    const pct =
                      t.status === 'done'
                        ? 100
                        : t.status === 'not_started'
                        ? 0
                        : t.progress_percent;

                    const isHighlighted = highlightedTaskId === t.id;

                    return (
                      <div
                        key={`t-${t.id}-${idx}`}
                        ref={(el) => {
                          if (el) rowElementByTaskId.current.set(t.id, el);
                          else rowElementByTaskId.current.delete(t.id);
                        }}
                        style={{ height: `${ROW_HEIGHT}px` }}
                        className={`flex items-center border-b border-[var(--border-hairline)]/60 transition-all duration-300 ${
                          isHighlighted
                            ? 'bg-red-500/15 dark:bg-red-500/20 ring-2 ring-inset ring-red-500 shadow-[inset_0_0_20px_rgba(239,68,68,0.22)]'
                            : 'hover:bg-[var(--bg-elevated)]/30'
                        }`}
                      >
                        {/* Sticky Task Name Column */}
                        <div
                          style={{ width: `${LABEL_COL_WIDTH}px` }}
                          className={`shrink-0 sticky left-0 z-20 h-full border-r px-3 flex items-center gap-1.5 transition-all duration-300 ${
                            isHighlighted
                              ? 'bg-red-50 dark:bg-red-950/80 border-r-red-500/60 shadow-[inset_4px_0_0_0_#ef4444]'
                              : 'bg-[var(--bg-surface)] border-[var(--border-hairline)]'
                          }`}
                        >
                          <div
                            className="flex items-center gap-1 min-w-0 flex-1"
                            style={{ paddingLeft: `${t.depth * 14}px` }}
                          >
                            {t.has_children ? (
                              <button
                                type="button"
                                onClick={() => toggleCollapse(t.id)}
                                className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            ) : (
                              <span className="w-4 shrink-0" />
                            )}
                            <span
                              className={`font-mono-tabular text-[11px] shrink-0 ${
                                isHighlighted
                                  ? 'text-red-500 font-bold'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {t.computed_wbs}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedTask(t)}
                              className={`text-xs truncate hover:text-red-500 text-left min-w-0 ${
                                isHighlighted
                                  ? 'font-bold text-red-600 dark:text-red-300'
                                  : 'font-medium'
                              }`}
                              title={t.name}
                            >
                              {t.name}
                            </button>
                            {Boolean(t.notes?.trim()) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNotesTask(t);
                                }}
                                className="btn-alive p-1 rounded-md hover:bg-[var(--bg-elevated)] text-amber-500 shrink-0"
                                title="View or edit task notes"
                                aria-label={`Open notes for ${t.name}`}
                              >
                                <StickyNote className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Timeline Bar Area */}
                        <div className="relative h-full flex-1">
                          {geo ? (
                            geo.segments.map((seg, sIdx) => {
                              const singleDay = seg.startIdx === seg.endIdx;
                              const dayLabel = allDays[seg.startIdx]?.letter || '';
                              return (
                                <button
                                  key={`${t.id}-seg-${sIdx}`}
                                  type="button"
                                  onClick={() => setSelectedTask(t)}
                                  style={{
                                    left: `${seg.left}px`,
                                    width: `${seg.width}px`,
                                    backgroundColor: `${row.groupColor}33`,
                                    borderColor: row.groupColor,
                                  }}
                                  className={`btn-alive absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden flex items-center justify-center px-1 text-left transition-all duration-300 ${
                                    isHighlighted
                                      ? 'z-20 ring-2 ring-red-500 dark:ring-amber-300 ring-offset-2 ring-offset-[var(--bg-surface)] shadow-[0_0_18px_rgba(239,68,68,0.65)] animate-pulse'
                                      : 'z-10'
                                  }`}
                                  title={`${t.computed_wbs} ${t.name} · ${formatTaskDaysVerbose(getTaskScheduledDates(t))} (${pct}%)`}
                                >
                                  <span
                                    style={{ width: `${pct}%`, backgroundColor: row.groupColor }}
                                    className="absolute inset-y-0 left-0 opacity-75 pointer-events-none"
                                  />
                                  <span className="relative z-10 text-[10px] font-semibold text-white drop-shadow truncate">
                                    {singleDay ? dayLabel : t.name}
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] italic">
                              No days in range
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Block Click Detail Popup */}
      {activeSelectedTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setSelectedTask(null)}
        >
          <div
            className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
              <div className="min-w-0">
                <div className="text-xs font-mono-tabular text-red-500 font-semibold">
                  WBS {activeSelectedTask.computed_wbs}
                </div>
                <h3 className="text-lg font-bold mt-0.5">{activeSelectedTask.name}</h3>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTask(activeSelectedTask);
                      setSelectedTask(null);
                    }}
                    className="btn-alive px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit Task
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedTask(null)}
                  className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="pt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex flex-col justify-between gap-1.5">
                  <div className="text-[var(--text-muted)]">Status</div>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => setStatusTask(activeSelectedTask)}
                      title="Click to quick-edit task status"
                      className={`btn-alive w-fit px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 transition-colors ${
                        activeSelectedTask.status === 'done'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 hover:border-emerald-500'
                          : activeSelectedTask.status === 'in_progress'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-500 hover:border-amber-500'
                          : 'bg-red-500/10 border-red-500/30 text-red-500 hover:border-red-500'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {activeSelectedTask.status === 'done'
                          ? 'Done (100%)'
                          : activeSelectedTask.status === 'in_progress'
                          ? `In Progress (${activeSelectedTask.progress_percent}%)`
                          : 'Not Started'}
                      </span>
                    </button>
                  ) : (
                    <div
                      className={`w-fit px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 ${
                        activeSelectedTask.status === 'done'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                          : activeSelectedTask.status === 'in_progress'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-500'
                          : 'bg-red-500/10 border-red-500/30 text-red-500'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {activeSelectedTask.status === 'done'
                          ? 'Done (100%)'
                          : activeSelectedTask.status === 'in_progress'
                          ? `In Progress (${activeSelectedTask.progress_percent}%)`
                          : 'Not Started'}
                      </span>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[var(--text-muted)] mb-1">Assigned Days</div>
                  <div className="font-semibold font-mono-tabular text-[var(--text-primary)] leading-relaxed">
                    {formatTaskDaysVerbose(getTaskScheduledDates(activeSelectedTask))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="text-[var(--text-muted)] font-semibold mb-1.5">Team / Sub-Teams</div>
                  <div className="space-y-0.5">
                    {isTaskAssignedToFullTeam(activeSelectedTask) ||
                    getTaskSubteams(activeSelectedTask).length > 0 ? (
                      <ClickableSubteamNames
                        fullTeam={isTaskAssignedToFullTeam(activeSelectedTask)}
                        fullTeamLabel="Full Team (Everyone)"
                        subteams={getTaskSubteams(activeSelectedTask)}
                        onSelectSubteam={setSelectedSubteam}
                      />
                    ) : (
                      <p className="text-[var(--text-muted)]">None</p>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-muted)] font-semibold mb-1.5">Managers</div>
                  <AvatarStack
                    participants={activeSelectedTask.managers || []}
                    profileMap={profileMap}
                    onSelectParticipant={setSelectedParticipant}
                  />
                </div>
                <div>
                  <div className="text-[var(--text-muted)] font-semibold mb-1.5">Assigned To</div>
                  <AvatarStack
                    participants={activeSelectedTask.assignees || []}
                    profileMap={profileMap}
                    onSelectParticipant={setSelectedParticipant}
                  />
                </div>
              </div>

              <div>
                <div className="text-[var(--text-muted)] font-semibold mb-1">Notes</div>
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] whitespace-pre-wrap">
                  {activeSelectedTask.notes || 'No notes written for this task.'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manage Weeks Modal */}
      {showWeeksModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowWeeksModal(false)}
        >
          <div
            className="w-full max-w-2xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <div>
                <h3 className="text-base font-bold">Edit Build & Competition Weeks</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Rename, reorder, add, remove, or assign real calendar dates to each Gantt week.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWeeksModal(false)}
                className="p-1 text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={saveWeeks} className="flex-1 overflow-y-auto pt-4 space-y-2.5 pr-1">
              {editableWeeks.map((w, idx) => (
                <div
                  key={w.id}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
                >
                  <input
                    type="text"
                    value={w.label}
                    onChange={(e) => {
                      const next = [...editableWeeks];
                      next[idx] = { ...w, label: e.target.value };
                      setEditableWeeks(next);
                    }}
                    className="sm:col-span-4 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-semibold"
                  />
                  <input
                    type="date"
                    value={w.start_date}
                    onChange={(e) => {
                      const next = [...editableWeeks];
                      next[idx] = { ...w, start_date: e.target.value };
                      setEditableWeeks(next);
                    }}
                    className="sm:col-span-3 px-2 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                  <input
                    type="date"
                    value={w.end_date}
                    onChange={(e) => {
                      const next = [...editableWeeks];
                      next[idx] = { ...w, end_date: e.target.value };
                      setEditableWeeks(next);
                    }}
                    className="sm:col-span-3 px-2 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                  <div className="sm:col-span-2 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => moveWeek(idx, -1)}
                      disabled={idx === 0}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveWeek(idx, 1)}
                      disabled={idx === editableWeeks.length - 1}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditableWeeks((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1 text-[var(--text-muted)] hover:text-red-500"
                      title="Remove week"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={addWeekRow}
                  className="btn-alive px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Week
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowWeeksModal(false)}
                    className="btn-alive px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingWeeks}
                    className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                  >
                    {savingWeeks ? 'Saving...' : 'Save Weeks'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingTask && (
        <TaskFormModal
          mode="edit"
          initialTask={editingTask}
          defaultGroupId={editingTask.group_id}
          defaultParentTaskId={editingTask.parent_task_id || null}
          groups={sortedGroups}
          weeks={weeks}
          allTasks={allComputedTasks}
          subteamOptions={subteamOptions}
          seasonRoster={seasonRoster}
          currentUser={currentUser}
          onSave={handleSaveEditedTask}
          onClose={() => setEditingTask(null)}
        />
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

      {selectedSubteam && (
        <SubteamMembersPopup
          subteamName={selectedSubteam}
          seasonRoster={seasonRoster}
          profileMap={profileMap}
          onSelectMember={(member) => {
            setSelectedSubteam(null);
            setSelectedParticipant(member);
          }}
          onClose={() => setSelectedSubteam(null)}
        />
      )}
    </div>
  );
};
