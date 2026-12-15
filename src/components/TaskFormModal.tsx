import React, { useMemo, useState } from 'react';
import { BarChart3, Calendar, Layers, Plus, Users, X } from 'lucide-react';
import {
  DEFAULT_SUBTEAMS,
  getTaskMemberAssignees,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
  makeFullTeamParticipant,
  makeSubteamParticipant,
  normalizeSubteamList,
} from '../lib/subteams';
import {
  addDays,
  diffDays,
  encodeScheduledDates,
  formatISODate,
  formatShortDate,
  formatTaskDaysVerbose,
  getTaskScheduledDates,
  getWeekdayLetter,
  normalizeDateList,
  parseISODate,
} from '../lib/wbs';
import type {
  ComputedTask,
  GanttWeek,
  ParticipantRef,
  Profile,
  SeasonMember,
  TaskGroup,
  TaskStatus,
} from '../types/taskcat';
import { CustomSelect } from './CustomSelect';
import { ParticipantPicker } from './ParticipantPicker';

export interface TaskFormPayload {
  group_id: string;
  parent_task_id: string | null;
  wbs_number: string;
  name: string;
  notes: string;
  managers: ParticipantRef[];
  assignees: ParticipantRef[];
  start_date: string | null;
  end_date: string | null;
  status: TaskStatus;
  progress_percent: number;
}

interface TaskFormModalProps {
  mode: 'create' | 'edit';
  initialTask?: ComputedTask | null;
  defaultGroupId: string;
  defaultParentTaskId?: string | null;
  groups: TaskGroup[];
  groupDefaultManagers?: Record<string, ParticipantRef>;
  weeks?: GanttWeek[];
  allTasks?: ComputedTask[];
  subteamOptions?: string[];
  seasonRoster: SeasonMember[];
  currentUser: Profile;
  onSave: (payload: TaskFormPayload) => Promise<void>;
  onClose: () => void;
}

export const TaskFormModal: React.FC<TaskFormModalProps> = ({
  mode,
  initialTask,
  defaultGroupId,
  defaultParentTaskId = null,
  groups,
  groupDefaultManagers = {},
  weeks = [],
  allTasks = [],
  subteamOptions = DEFAULT_SUBTEAMS,
  seasonRoster,
  currentUser,
  onSave,
  onClose,
}) => {
  const [groupId, setGroupId] = useState(initialTask?.group_id || defaultGroupId);
  const [name, setName] = useState(initialTask?.name || '');
  const [notes, setNotes] = useState(initialTask?.notes || '');
  const [managers, setManagers] = useState<ParticipantRef[]>(() => {
    if (mode === 'edit') return initialTask?.managers || [];
    const initialGroupId = initialTask?.group_id || defaultGroupId;
    const defMgr = groupDefaultManagers[initialGroupId];
    return defMgr ? [defMgr] : [];
  });
  const [managersDirty, setManagersDirty] = useState(false);
  const [assignees, setAssignees] = useState<ParticipantRef[]>(() =>
    initialTask ? getTaskMemberAssignees(initialTask) : [],
  );
  const [assignFullTeam, setAssignFullTeam] = useState<boolean>(() =>
    initialTask ? isTaskAssignedToFullTeam(initialTask) : false,
  );
  const [selectedSubteams, setSelectedSubteams] = useState<string[]>(() =>
    initialTask ? getTaskSubteams(initialTask) : [],
  );
  const [selectedDates, setSelectedDates] = useState<string[]>(() =>
    initialTask ? getTaskScheduledDates(initialTask) : [],
  );
  const [customDate, setCustomDate] = useState('');
  const [showDayWorkload, setShowDayWorkload] = useState<boolean>(
    () => localStorage.getItem('taskcat_task_form_day_workload') === 'true',
  );
  const [hoveredWorkloadDate, setHoveredWorkloadDate] = useState<string | null>(null);
  const [status, setStatus] = useState<TaskStatus>(initialTask?.status || 'not_started');
  const [progress, setProgress] = useState<number>(
    initialTask?.status === 'done'
      ? 100
      : initialTask?.status === 'in_progress'
      ? initialTask.progress_percent
      : 0,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggleShowDayWorkload = () => {
    setShowDayWorkload((prev) => {
      const next = !prev;
      localStorage.setItem('taskcat_task_form_day_workload', String(next));
      return next;
    });
  };

  const workloadByDate = useMemo(() => {
    const map = new Map<
      string,
      { total: number; active: number; done: number; tasks: ComputedTask[] }
    >();
    for (const t of allTasks) {
      if (mode === 'edit' && initialTask && t.id === initialTask.id) continue;
      for (const dateStr of getTaskScheduledDates(t)) {
        const entry = map.get(dateStr) || {
          total: 0,
          active: 0,
          done: 0,
          tasks: [],
        };
        entry.total += 1;
        if (t.status === 'done') entry.done += 1;
        else entry.active += 1;
        entry.tasks.push(t);
        map.set(dateStr, entry);
      }
    }
    return map;
  }, [allTasks, mode, initialTask]);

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

  const weekDateSet = useMemo(() => {
    const set = new Set<string>();
    for (const row of weekRows) {
      for (const d of row.days) set.add(d.dateStr);
    }
    return set;
  }, [weekRows]);

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const extraCustomDates = useMemo(
    () => selectedDates.filter((d) => !weekDateSet.has(d)),
    [selectedDates, weekDateSet],
  );

  const toggleDate = (dateStr: string) => {
    setSelectedDates((prev) =>
      prev.includes(dateStr)
        ? prev.filter((d) => d !== dateStr)
        : normalizeDateList([...prev, dateStr]),
    );
  };

  const toggleWholeWeek = (weekDays: { dateStr: string }[]) => {
    const allSelected = weekDays.every((d) => selectedSet.has(d.dateStr));
    const weekStrs = weekDays.map((d) => d.dateStr);
    if (allSelected) {
      const removeSet = new Set(weekStrs);
      setSelectedDates((prev) => prev.filter((d) => !removeSet.has(d)));
    } else {
      setSelectedDates((prev) => normalizeDateList([...prev, ...weekStrs]));
    }
  };

  const addCustomDate = () => {
    if (!customDate) return;
    setSelectedDates((prev) => normalizeDateList([...prev, customDate]));
    setCustomDate('');
  };

  const handleStatusChange = (next: TaskStatus) => {
    setStatus(next);
    if (next === 'not_started') setProgress(0);
    if (next === 'done') setProgress(100);
    if (next === 'in_progress' && (progress === 0 || progress === 100)) setProgress(50);
  };

  const toggleSubteam = (subteamName: string) => {
    setSelectedSubteams((prev) =>
      prev.includes(subteamName)
        ? prev.filter((s) => s !== subteamName)
        : [...prev, subteamName],
    );
  };

  const mergedSubteamChoices = useMemo(
    () => normalizeSubteamList([...subteamOptions, ...selectedSubteams]),
    [subteamOptions, selectedSubteams],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Task name is required.');
      return;
    }

    const sortedDates = normalizeDateList(selectedDates);
    const firstDate = sortedDates[0] || null;
    const lastDate = sortedDates[sortedDates.length - 1] || null;
    const combinedAssignees: ParticipantRef[] = [
      ...(assignFullTeam ? [makeFullTeamParticipant()] : []),
      ...selectedSubteams.map(makeSubteamParticipant),
      ...assignees,
    ];

    setSaving(true);
    try {
      await onSave({
        group_id: groupId,
        parent_task_id: mode === 'edit' ? initialTask?.parent_task_id || null : defaultParentTaskId,
        wbs_number: encodeScheduledDates(sortedDates),
        name: name.trim(),
        notes: notes.trim(),
        managers,
        assignees: combinedAssignees,
        start_date: firstDate,
        end_date: lastDate,
        status,
        progress_percent:
          status === 'done' ? 100 : status === 'not_started' ? 0 : Math.min(99, Math.max(1, progress)),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save task.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="text-lg font-bold">
              {mode === 'edit'
                ? `Edit Task ${initialTask?.computed_wbs || ''}`
                : defaultParentTaskId
                ? 'Create Sub-Task'
                : 'Create New Task'}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              WBS number is generated automatically from group order and sub-task hierarchy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 pt-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Task Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. CAD Swerve Module Mounts"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Task Group
              </label>
              <CustomSelect
                value={groupId}
                disabled={Boolean(defaultParentTaskId)}
                ariaLabel="Task Group"
                tone="elevated"
                size="sm"
                className="w-full"
                onChange={(nextGroupId) => {
                  setGroupId(nextGroupId);
                  if (mode === 'create' && !managersDirty) {
                    const nextDefault = groupDefaultManagers[nextGroupId];
                    setManagers(nextDefault ? [nextDefault] : []);
                  }
                }}
                options={groups.map((g) => ({
                  value: g.id,
                  label: g.name,
                }))}
              />
            </div>
          </div>

          {/* Individual Day Selection */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-red-500" />
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  Assigned Days
                </span>
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  · {selectedDates.length} {selectedDates.length === 1 ? 'day' : 'days'} selected
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleShowDayWorkload}
                  aria-pressed={showDayWorkload}
                  className={`btn-alive px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    showDayWorkload
                      ? 'bg-red-600/15 border-red-500 text-red-500'
                      : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                  }`}
                  title="Toggle existing scheduled task count on each day"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>{showDayWorkload ? 'Hide Day Workload' : 'Show Day Workload'}</span>
                </button>
                {selectedDates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedDates([])}
                    className="text-xs font-semibold text-red-500 hover:underline"
                  >
                    Clear all
                  </button>
                )}
              </div>
            </div>

            {showDayWorkload && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[11px]">
                <span className="text-[var(--text-muted)] font-medium">
                  Existing workload per day{mode === 'edit' ? ' (other tasks)' : ''}:
                </span>
                <div className="flex flex-wrap items-center gap-2.5 font-mono-tabular text-[10px]">
                  <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                    <span className="w-2 h-2 rounded-full bg-[var(--border-hairline)]" />
                    0 Open
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    1–2 Light
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    3–4 Moderate
                  </span>
                  <span className="inline-flex items-center gap-1 text-red-500 font-semibold">
                    <span className="w-2 h-2 rounded-full bg-red-500" />
                    5+ Heavy
                  </span>
                </div>
              </div>
            )}

            {weekRows.length > 0 && (
              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                {weekRows.map(({ week, days }) => {
                  const allSelected = days.every((d) => selectedSet.has(d.dateStr));
                  return (
                    <div
                      key={week.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                    >
                      <div className="min-w-0 sm:w-40 shrink-0">
                        <div className="text-xs font-semibold truncate">{week.label}</div>
                        <div className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                          {formatShortDate(week.start_date)} – {formatShortDate(week.end_date)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 flex-wrap flex-1">
                        {days.map((d) => {
                          const active = selectedSet.has(d.dateStr);
                          const load = workloadByDate.get(d.dateStr);
                          const count = load?.total || 0;
                          const loadBarClass =
                            count >= 5
                              ? 'bg-red-500'
                              : count >= 3
                              ? 'bg-amber-500'
                              : count >= 1
                              ? 'bg-emerald-500'
                              : 'bg-[var(--border-hairline)]';
                          const loadTextClass =
                            count >= 5
                              ? 'text-red-500'
                              : count >= 3
                              ? 'text-amber-500'
                              : count >= 1
                              ? 'text-emerald-500'
                              : 'text-[var(--text-muted)]';
                          const unselectedWorkloadBorder =
                            showDayWorkload && !active
                              ? count >= 5
                                ? 'border-red-500/45 bg-red-500/5 hover:border-red-500'
                                : count >= 3
                                ? 'border-amber-500/45 bg-amber-500/5 hover:border-amber-500'
                                : count >= 1
                                ? 'border-emerald-500/35 bg-emerald-500/5 hover:border-emerald-500'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:border-red-500'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:border-red-500';

                          return (
                            <button
                              key={d.dateStr}
                              type="button"
                              onClick={() => toggleDate(d.dateStr)}
                              onMouseEnter={() => {
                                if (showDayWorkload) setHoveredWorkloadDate(d.dateStr);
                              }}
                              onFocus={() => {
                                if (showDayWorkload) setHoveredWorkloadDate(d.dateStr);
                              }}
                              title={
                                showDayWorkload
                                  ? `${d.letter} · ${formatShortDate(d.dateStr)} — ${count} ${
                                      count === 1 ? 'task' : 'tasks'
                                    } scheduled${
                                      load ? ` (${load.active} active, ${load.done} done)` : ''
                                    }`
                                  : `${d.letter} · ${formatShortDate(d.dateStr)} (${d.dateStr})`
                              }
                              className={`btn-alive relative rounded-lg border flex flex-col items-center justify-center leading-none transition-colors overflow-hidden ${
                                showDayWorkload ? 'w-9 h-12 pb-1' : 'w-8 h-9'
                              } ${
                                active
                                  ? 'bg-red-600 text-white border-red-600 shadow-sm'
                                  : `text-[var(--text-secondary)] ${unselectedWorkloadBorder}`
                              }`}
                            >
                              <span className="text-[10px] font-bold">{d.letter}</span>
                              <span className="text-[9px] font-mono-tabular opacity-80 mt-0.5">
                                {d.dayNum}
                              </span>
                              {showDayWorkload && (
                                <>
                                  <span
                                    className={`text-[9px] font-mono-tabular font-bold mt-0.5 ${
                                      active ? 'text-white/95' : loadTextClass
                                    }`}
                                  >
                                    {count}t
                                  </span>
                                  <span
                                    className={`absolute bottom-0 inset-x-0 h-1 ${
                                      active ? 'bg-white/80' : loadBarClass
                                    }`}
                                  />
                                </>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleWholeWeek(days)}
                        className={`btn-alive px-2 py-1 rounded-lg border text-[10px] font-semibold shrink-0 self-start sm:self-center ${
                          allSelected
                            ? 'bg-red-600/15 border-red-500 text-red-500'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {allSelected ? 'None' : 'All'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {showDayWorkload && hoveredWorkloadDate && (
              <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[11px] flex flex-wrap items-center justify-between gap-2">
                {(() => {
                  const load = workloadByDate.get(hoveredWorkloadDate);
                  const dateLabel = `${getWeekdayLetter(hoveredWorkloadDate)} ${formatShortDate(hoveredWorkloadDate)}`;
                  if (!load || load.total === 0) {
                    return (
                      <span className="text-[var(--text-muted)]">
                        <strong className="text-[var(--text-primary)] font-mono-tabular">
                          {dateLabel}
                        </strong>{' '}
                        · Open day (0 other tasks scheduled)
                      </span>
                    );
                  }
                  const previewNames = load.tasks
                    .slice(0, 3)
                    .map((t) => `${t.computed_wbs} ${t.name}`)
                    .join(' · ');
                  const extra = load.total > 3 ? ` +${load.total - 3} more` : '';
                  return (
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold font-mono-tabular text-[var(--text-primary)]">
                        {dateLabel}:
                      </span>{' '}
                      <span className="font-semibold text-red-500 font-mono-tabular">
                        {load.total} {load.total === 1 ? 'task' : 'tasks'}
                      </span>{' '}
                      <span className="text-[var(--text-muted)] truncate">
                        ({load.active} active, {load.done} done) — {previewNames}
                        {extra}
                      </span>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Extra / Custom Date Input */}
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-hairline)]">
              <span className="text-[11px] text-[var(--text-muted)]">Custom date:</span>
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                onClick={addCustomDate}
                disabled={!customDate}
                className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-45"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Day
              </button>
              {showDayWorkload && customDate && (
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  {(() => {
                    const c = workloadByDate.get(customDate)?.total || 0;
                    return `${c} ${c === 1 ? 'task' : 'tasks'} already scheduled`;
                  })()}
                </span>
              )}
            </div>

            {extraCustomDates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] text-[var(--text-muted)]">Extra dates:</span>
                {extraCustomDates.map((d) => {
                  const extraLoad = workloadByDate.get(d)?.total || 0;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDate(d)}
                      className="btn-alive px-2 py-0.5 rounded-lg bg-red-600 text-white text-[11px] font-mono-tabular inline-flex items-center gap-1"
                      title="Click to remove"
                    >
                      <span>
                        {getWeekdayLetter(d)} {formatShortDate(d)}
                        {showDayWorkload ? ` (${extraLoad}t)` : ''}
                      </span>
                      <X className="w-3 h-3" />
                    </button>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
              {selectedDates.length > 0
                ? formatTaskDaysVerbose(selectedDates)
                : 'Select any individual days (e.g. M, T, R, S) above.'}
            </p>
          </div>

          {/* Status & Percent */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">Status</span>
              <div className="flex gap-1.5">
                {(
                  [
                    { id: 'not_started', label: 'Not Started' },
                    { id: 'in_progress', label: 'In Progress' },
                    { id: 'done', label: 'Done' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleStatusChange(s.id)}
                    className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      status === s.id
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {status === 'in_progress' && (
              <div className="flex items-center gap-3 pt-1">
                <span className="text-xs text-[var(--text-muted)] shrink-0">Completion %</span>
                <input
                  type="range"
                  min={1}
                  max={99}
                  value={progress}
                  onChange={(e) => setProgress(Number(e.target.value))}
                  className="flex-1 accent-red-600"
                />
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={progress}
                  onChange={(e) => setProgress(Math.min(99, Math.max(1, Number(e.target.value) || 1)))}
                  className="w-16 px-2 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-center"
                />
              </div>
            )}
          </div>

          {/* Full Team & Sub-Team Assignment */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-hairline)]">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-red-500" />
                  Full Team (Everyone in Season)
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Includes every active member in this season regardless of sub-team.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignFullTeam((v) => !v)}
                className={`btn-alive px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shrink-0 ${
                  assignFullTeam
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-red-500'
                }`}
              >
                {assignFullTeam ? 'Assigned to Full Team' : 'Assign to Full Team'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-red-500" />
                  Assign to Sub-Teams
                </span>
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  {selectedSubteams.length} selected
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {mergedSubteamChoices.map((st) => {
                  const active = selectedSubteams.includes(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => toggleSubteam(st)}
                      className={`btn-alive px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                        active
                          ? 'bg-red-600 text-white border-red-600'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-red-500'
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Managers & Assignees */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ParticipantPicker
              label="Task Manager(s)"
              selected={managers}
              currentUser={currentUser}
              roster={seasonRoster}
              subteamOptions={subteamOptions}
              onChange={(next) => {
                setManagersDirty(true);
                setManagers(next);
              }}
            />
            <ParticipantPicker
              label="Assigned To"
              selected={assignees}
              currentUser={currentUser}
              roster={seasonRoster}
              subteamOptions={subteamOptions}
              onChange={setAssignees}
            />
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Task Notes
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Part numbers, material specs, CAD links, or mentor review notes..."
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 resize-none"
            />
          </div>

          {error && (
            <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-alive px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
