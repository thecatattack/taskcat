import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  StickyNote,
} from 'lucide-react';
import {
  getTaskMemberAssignees,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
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
  TaskGroup,
  TaskStatus,
} from '../types/taskcat';
import { AvatarStack } from './AvatarChip';
import { MemberProfilePopup, TaskNotesPopup, TaskStatusPopup } from './TaskPopups';

interface TodoListTabProps {
  season: Season;
  groups: TaskGroup[];
  weeks: GanttWeek[];
  allComputedTasks: ComputedTask[];
  profileMap: Map<string, Profile>;
  currentUser: Profile;
  onRefreshData: () => Promise<void>;
}

export const TodoListTab: React.FC<TodoListTabProps> = ({
  season,
  groups,
  weeks,
  allComputedTasks,
  profileMap,
  currentUser,
  onRefreshData,
}) => {
  const todayStr = formatISODate(new Date());
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [pickerExpanded, setPickerExpanded] = useState<boolean>(true);
  const [statusTask, setStatusTask] = useState<ComputedTask | null>(null);
  const [notesTask, setNotesTask] = useState<ComputedTask | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);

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

  const tasksForDay = useMemo(() => {
    if (!selectedDate) return [];
    return allComputedTasks.filter((t) => getTaskScheduledDates(t).includes(selectedDate));
  }, [allComputedTasks, selectedDate]);

  const dayCounts = useMemo(() => {
    let done = 0;
    let inProgress = 0;
    let notStarted = 0;
    for (const t of tasksForDay) {
      if (t.status === 'done') done += 1;
      else if (t.status === 'in_progress') inProgress += 1;
      else notStarted += 1;
    }
    return { done, inProgress, notStarted };
  }, [tasksForDay]);

  const formattedSelectedHeading = useMemo(() => {
    if (!selectedDate) return 'Select a date';
    const d = parseISODate(selectedDate);
    return d.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  }, [selectedDate]);

  const handleSaveQuickStatus = async (status: TaskStatus, progressPercent: number) => {
    if (!statusTask) return;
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
    if (!notesTask) return;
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
      {/* Date Selector Bar (matches Build & Comp Week + Day Selector UI) */}
      <div className="surface-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Calendar className="w-4 h-4 text-red-500 shrink-0" />
            <div>
              <h2 className="text-base font-bold">Daily To-Do List Generator</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Pick a day from the season schedule or custom date to view tasks for that day.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              className={`btn-alive px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                selectedDate === todayStr
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
              }`}
            >
              Today
            </button>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              aria-label="Custom To-Do List Date"
              className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
            />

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

        {pickerExpanded && weekRows.length > 0 && (
          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 pt-2 border-t border-[var(--border-hairline)]">
            {weekRows.map(({ week, days }) => (
              <div
                key={week.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
              >
                <div className="min-w-0 sm:w-44 shrink-0">
                  <div className="text-xs font-semibold truncate">{week.label}</div>
                  <div className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                    {formatShortDate(week.start_date)} – {formatShortDate(week.end_date)}
                  </div>
                </div>

                <div className="flex items-center gap-1 flex-wrap flex-1">
                  {days.map((d) => {
                    const active = selectedDate === d.dateStr;
                    const isToday = d.dateStr === todayStr;
                    return (
                      <button
                        key={d.dateStr}
                        type="button"
                        onClick={() => setSelectedDate(d.dateStr)}
                        title={`${d.letter} · ${formatShortDate(d.dateStr)} (${d.dateStr})`}
                        className={`btn-alive w-8 h-9 rounded-lg border flex flex-col items-center justify-center leading-none transition-colors ${
                          active
                            ? 'bg-red-600 text-white border-red-600 shadow-sm'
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
            ))}
          </div>
        )}
      </div>

      {/* Selected Day Header & Summary */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">{formattedSelectedHeading}</h3>
          <p className="text-xs text-[var(--text-muted)] font-mono-tabular mt-0.5">
            {tasksForDay.length} {tasksForDay.length === 1 ? 'task' : 'tasks'} scheduled
            {tasksForDay.length > 0 && (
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
      </div>

      {/* Card Grid */}
      {tasksForDay.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center space-y-2">
          <ClipboardList className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-70" />
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            No tasks scheduled for {formatShortDate(selectedDate)}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Pick another day above or assign days to tasks in the Task Chart tab.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {tasksForDay.map((task) => {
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
                          {fullTeam && (
                            <div className="text-[11px] font-bold text-[var(--text-primary)]">
                              Full Team
                            </div>
                          )}
                          {subteams.length > 0 && (
                            <div className="text-[11px] font-semibold text-[var(--text-primary)] dark:text-white">
                              {subteams.join(' · ')}
                            </div>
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

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]/70">
                    <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] truncate">
                      {formatTaskDaysSummary(task)}
                    </span>

                    <button
                      type="button"
                      onClick={() => setNotesTask(task)}
                      className={`btn-alive px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 ${
                        hasNotes ? 'text-amber-500' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <StickyNote className="w-3.5 h-3.5" />
                      <span>{hasNotes ? 'View Notes' : 'Add Notes'}</span>
                    </button>
                  </div>
                </div>
              </article>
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
          onSaveNotes={handleSaveNotes}
          onClose={() => setNotesTask(null)}
        />
      )}

      {selectedParticipant && (
        <MemberProfilePopup
          participant={selectedParticipant}
          profileMap={profileMap}
          seasonTasks={allComputedTasks}
          onClose={() => setSelectedParticipant(null)}
        />
      )}
    </div>
  );
};
