import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Chart,
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Legend,
  LinearScale,
  PieController,
  Tooltip,
} from 'chart.js';
import { Calendar, CalendarRange, ChevronLeft, ChevronRight, Layers, X } from 'lucide-react';
import {
  DEFAULT_SUBTEAMS,
  FULL_TEAM_LABEL,
  getTaskMemberAssignees,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
  normalizeSubteamList,
} from '../lib/subteams';
import {
  addDays,
  formatISODate,
  formatTaskDaysSummary,
  getTaskScheduledDates,
  parseISODate,
} from '../lib/wbs';
import type {
  ColorMode,
  ComputedTask,
  GanttWeek,
  ParticipantRef,
  Profile,
  SeasonMember,
  TaskGroup,
} from '../types/taskcat';
import { AvatarStack } from './AvatarChip';
import {
  ClickableSubteamNames,
  MemberProfilePopup,
  SubteamMembersPopup,
} from './TaskPopups';

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Legend,
  LinearScale,
  PieController,
  Tooltip,
);

interface OverviewTabProps {
  groups: TaskGroup[];
  tasks: ComputedTask[];
  weeks?: GanttWeek[];
  subteamOptions?: string[];
  profiles: Profile[];
  seasonRoster?: SeasonMember[];
  colorMode: ColorMode;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  groups,
  tasks,
  weeks = [],
  subteamOptions = DEFAULT_SUBTEAMS,
  profiles,
  seasonRoster = [],
  colorMode,
}) => {
  const todayDate = useMemo(() => new Date(), []);
  const todayStr = formatISODate(todayDate);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => ({
    year: todayDate.getFullYear(),
    month: todayDate.getMonth(),
  }));
  const [hasManuallyNavigatedCalendar, setHasManuallyNavigatedCalendar] = useState(false);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);
  const [selectedSubteam, setSelectedSubteam] = useState<string | null>(null);
  const [workloadView, setWorkloadView] = useState<'subteam' | 'week'>('subteam');

  const statusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const groupCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workloadCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const groupMap = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups],
  );

  const profileMap = useMemo(
    () => new Map(profiles.map((p) => [p.id, p])),
    [profiles],
  );

  const tasksByDate = useMemo(() => {
    const map = new Map<string, ComputedTask[]>();
    for (const t of tasks) {
      for (const dateStr of getTaskScheduledDates(t)) {
        const list = map.get(dateStr) || [];
        list.push(t);
        map.set(dateStr, list);
      }
    }
    return map;
  }, [tasks]);

  useEffect(() => {
    if (hasManuallyNavigatedCalendar || tasksByDate.size === 0) return;
    const currentPrefix = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}`;
    const hasTasksThisMonth = Array.from(tasksByDate.keys()).some((d) =>
      d.startsWith(currentPrefix),
    );
    if (!hasTasksThisMonth) {
      const sortedDates = Array.from(tasksByDate.keys()).sort();
      if (sortedDates[0]) {
        const first = parseISODate(sortedDates[0]);
        setCalendarMonth({ year: first.getFullYear(), month: first.getMonth() });
      }
    }
  }, [tasksByDate, hasManuallyNavigatedCalendar, todayDate]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(calendarMonth.year, calendarMonth.month, 1);
    const lastOfMonth = new Date(calendarMonth.year, calendarMonth.month + 1, 0);
    const startOffset = firstOfMonth.getDay();
    const gridStart = addDays(firstOfMonth, -startOffset);
    const totalDaysNeeded = startOffset + lastOfMonth.getDate();
    const cellCount = Math.ceil(totalDaysNeeded / 7) * 7;

    const cells: {
      dateStr: string;
      dayNum: number;
      inCurrentMonth: boolean;
      isToday: boolean;
      dayTasks: ComputedTask[];
    }[] = [];

    for (let i = 0; i < cellCount; i++) {
      const d = addDays(gridStart, i);
      const dateStr = formatISODate(d);
      cells.push({
        dateStr,
        dayNum: d.getDate(),
        inCurrentMonth:
          d.getFullYear() === calendarMonth.year && d.getMonth() === calendarMonth.month,
        isToday: dateStr === todayStr,
        dayTasks: tasksByDate.get(dateStr) || [],
      });
    }
    return cells;
  }, [calendarMonth, tasksByDate, todayStr]);

  const calendarMonthLabel = useMemo(() => {
    return new Date(calendarMonth.year, calendarMonth.month, 1).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [calendarMonth]);

  const shiftMonth = (delta: number) => {
    setHasManuallyNavigatedCalendar(true);
    setCalendarMonth((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const jumpToToday = () => {
    setHasManuallyNavigatedCalendar(true);
    setCalendarMonth({ year: todayDate.getFullYear(), month: todayDate.getMonth() });
  };

  const stats = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === 'done').length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const notStarted = tasks.filter((t) => t.status === 'not_started').length;

    const doneSharePct = total === 0 ? 0 : (done * 100) / total;
    const inProgressWeighted = tasks.reduce(
      (acc, t) => (t.status === 'in_progress' ? acc + t.progress_percent : acc),
      0,
    );
    const inProgressSharePct = total === 0 ? 0 : inProgressWeighted / total;
    const avgPercent = total === 0 ? 0 : Math.round(doneSharePct + inProgressSharePct);

    return {
      total,
      done,
      inProgress,
      notStarted,
      avgPercent,
      doneSharePct,
      inProgressSharePct,
    };
  }, [tasks]);

  // Anonymous aggregated workload by Sub-Team (no individual member names or stats)
  const subteamWorkload = useMemo(() => {
    const taskSubteams = tasks.flatMap((t) => getTaskSubteams(t));
    const allSubs = normalizeSubteamList([...subteamOptions, ...taskSubteams]);
    const rows: {
      label: string;
      done: number;
      inProgress: number;
      notStarted: number;
      total: number;
    }[] = [];

    for (const st of allSubs) {
      const subLower = st.toLowerCase();
      const matching = tasks.filter((t) =>
        getTaskSubteams(t).some((s) => s.toLowerCase() === subLower),
      );
      if (matching.length === 0) continue;
      rows.push({
        label: st,
        done: matching.filter((t) => t.status === 'done').length,
        inProgress: matching.filter((t) => t.status === 'in_progress').length,
        notStarted: matching.filter((t) => t.status === 'not_started').length,
        total: matching.length,
      });
    }

    const fullTeamTasks = tasks.filter((t) => isTaskAssignedToFullTeam(t));
    if (fullTeamTasks.length > 0) {
      rows.push({
        label: FULL_TEAM_LABEL,
        done: fullTeamTasks.filter((t) => t.status === 'done').length,
        inProgress: fullTeamTasks.filter((t) => t.status === 'in_progress').length,
        notStarted: fullTeamTasks.filter((t) => t.status === 'not_started').length,
        total: fullTeamTasks.length,
      });
    }

    const generalTasks = tasks.filter(
      (t) => !isTaskAssignedToFullTeam(t) && getTaskSubteams(t).length === 0,
    );
    if (generalTasks.length > 0) {
      rows.push({
        label: 'General / No Sub-Team',
        done: generalTasks.filter((t) => t.status === 'done').length,
        inProgress: generalTasks.filter((t) => t.status === 'in_progress').length,
        notStarted: generalTasks.filter((t) => t.status === 'not_started').length,
        total: generalTasks.length,
      });
    }

    return rows.sort((a, b) => b.total - a.total);
  }, [tasks, subteamOptions]);

  // Anonymous aggregated workload across Build & Comp Weeks
  const weeklyWorkload = useMemo(() => {
    const sorted = [...weeks].sort((a, b) => a.sort_order - b.sort_order);
    return sorted.map((w) => {
      const end = w.end_date < w.start_date ? w.start_date : w.end_date;
      const matching = tasks.filter((t) =>
        getTaskScheduledDates(t).some((d) => d >= w.start_date && d <= end),
      );
      return {
        label: w.label,
        done: matching.filter((t) => t.status === 'done').length,
        inProgress: matching.filter((t) => t.status === 'in_progress').length,
        notStarted: matching.filter((t) => t.status === 'not_started').length,
        total: matching.length,
      };
    });
  }, [weeks, tasks]);

  // Render Chart.js visualizations
  useEffect(() => {
    const textColor = colorMode === 'dark' ? '#cbd5e1' : '#334155';
    const gridColor = colorMode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
    const charts: Chart[] = [];

    if (statusCanvasRef.current) {
      charts.push(
        new Chart(statusCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: ['Done', 'In Progress', 'Not Started'],
            datasets: [
              {
                data: [stats.done, stats.inProgress, stats.notStarted],
                backgroundColor: ['#16A34A', '#D97706', '#DC2626'],
                borderColor: colorMode === 'dark' ? '#141418' : '#ffffff',
                borderWidth: 2,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                position: 'bottom',
                labels: { color: textColor, boxWidth: 12, padding: 14 },
              },
            },
          },
        }),
      );
    }

    if (groupCanvasRef.current) {
      const sortedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order);
      const labels = sortedGroups.map((g) => g.name);
      const doneCounts = sortedGroups.map(
        (g) => tasks.filter((t) => t.group_id === g.id && t.status === 'done').length,
      );
      const activeCounts = sortedGroups.map(
        (g) => tasks.filter((t) => t.group_id === g.id && t.status === 'in_progress').length,
      );
      const todoCounts = sortedGroups.map(
        (g) => tasks.filter((t) => t.group_id === g.id && t.status === 'not_started').length,
      );

      charts.push(
        new Chart(groupCanvasRef.current, {
          type: 'bar',
          data: {
            labels,
            datasets: [
              { label: 'Done', data: doneCounts, backgroundColor: '#16A34A', borderRadius: 4 },
              { label: 'In Progress', data: activeCounts, backgroundColor: '#D97706', borderRadius: 4 },
              { label: 'Not Started', data: todoCounts, backgroundColor: '#DC2626', borderRadius: 4 },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              x: { stacked: true, ticks: { color: textColor }, grid: { display: false } },
              y: {
                stacked: true,
                beginAtZero: true,
                ticks: { color: textColor, precision: 0 },
                grid: { color: gridColor },
              },
            },
            plugins: {
              legend: {
                position: 'bottom',
                labels: { color: textColor, boxWidth: 12 },
              },
            },
          },
        }),
      );
    }

    if (workloadCanvasRef.current) {
      const activeSeries = workloadView === 'subteam' ? subteamWorkload : weeklyWorkload;
      if (activeSeries.length > 0) {
        charts.push(
          new Chart(workloadCanvasRef.current, {
            type: 'bar',
            data: {
              labels: activeSeries.map((item) => item.label),
              datasets: [
                {
                  label: 'Done',
                  data: activeSeries.map((item) => item.done),
                  backgroundColor: '#16A34A',
                  borderRadius: 4,
                },
                {
                  label: 'In Progress',
                  data: activeSeries.map((item) => item.inProgress),
                  backgroundColor: '#D97706',
                  borderRadius: 4,
                },
                {
                  label: 'Not Started',
                  data: activeSeries.map((item) => item.notStarted),
                  backgroundColor: '#DC2626',
                  borderRadius: 4,
                },
              ],
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: {
                x: { stacked: true, ticks: { color: textColor }, grid: { display: false } },
                y: {
                  stacked: true,
                  beginAtZero: true,
                  ticks: { color: textColor, precision: 0 },
                  grid: { color: gridColor },
                },
              },
              plugins: {
                legend: {
                  position: 'bottom',
                  labels: { color: textColor, boxWidth: 12 },
                },
              },
            },
          }),
        );
      }
    }

    return () => {
      charts.forEach((c) => c.destroy());
    };
  }, [stats, groups, tasks, subteamWorkload, weeklyWorkload, workloadView, colorMode]);

  return (
    <div className="space-y-6">
      {/* Season Build Progress */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-3">
          <div>
            <h3 className="text-base font-bold">Season Build Progress</h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono-tabular">
              <span className="text-emerald-500 font-semibold">{stats.done} Done</span>
              {' · '}
              <span className="text-amber-500 font-semibold">{stats.inProgress} In Progress</span>
              {' · '}
              <span className="text-red-500 font-semibold">{stats.notStarted} Not Started</span>
              {' · '}
              {stats.total} Total Tasks
            </p>
          </div>
          <div className="text-3xl font-extrabold font-mono-tabular text-[var(--text-primary)]">
            {stats.avgPercent}%
          </div>
        </div>
        <div className="w-full h-4 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] overflow-hidden flex">
          {stats.doneSharePct > 0 && (
            <div
              className="h-full bg-[#16A34A] transition-all duration-500"
              style={{ width: `${stats.doneSharePct}%` }}
              title={`Done: ${stats.done} of ${stats.total} tasks`}
            />
          )}
          {stats.inProgressSharePct > 0 && (
            <div
              className="h-full bg-[#D97706] transition-all duration-500"
              style={{ width: `${stats.inProgressSharePct}%` }}
              title={`In Progress: ${stats.inProgress} of ${stats.total} tasks`}
            />
          )}
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="surface-card rounded-2xl p-6 flex flex-col">
          <h3 className="text-sm font-bold mb-4">Task Status Breakdown</h3>
          <div className="relative h-64">
            {stats.total === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Add tasks in the Task Chart tab to view status charts.
              </div>
            ) : (
              <canvas ref={statusCanvasRef} />
            )}
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 flex flex-col">
          <h3 className="text-sm font-bold mb-4">Tasks by Subsystem Group</h3>
          <div className="relative h-64">
            {groups.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Create task groups to compare subsystem progress.
              </div>
            ) : (
              <canvas ref={groupCanvasRef} />
            )}
          </div>
        </div>

        <div className="lg:col-span-2 surface-card rounded-2xl p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold">
                Team Workload ({workloadView === 'subteam' ? 'By Sub-Team' : 'By Build Week'})
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Aggregated task volume across {workloadView === 'subteam' ? 'sub-teams' : 'scheduled weeks'} without individual member breakdowns.
              </p>
            </div>
            <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => setWorkloadView('subteam')}
                className={`btn-alive px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  workloadView === 'subteam'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Layers className="w-3 h-3" />
                By Sub-Team
              </button>
              <button
                type="button"
                onClick={() => setWorkloadView('week')}
                className={`btn-alive px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  workloadView === 'week'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CalendarRange className="w-3 h-3" />
                By Week
              </button>
            </div>
          </div>

          <div className="relative h-64">
            {tasks.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Add tasks to view aggregated team workload distribution.
              </div>
            ) : workloadView === 'week' && weeklyWorkload.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Configure build weeks in the Gantt Chart tab to view weekly workload.
              </div>
            ) : (
              <canvas ref={workloadCanvasRef} />
            )}
          </div>
        </div>
      </div>

      {/* Season Calendar UI */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-red-500 shrink-0" />
            <div>
              <h3 className="text-base font-bold">Season Calendar</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Monthly view of scheduled tasks. Click any day to inspect task assignments.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="btn-alive p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)]"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="min-w-[140px] text-center text-sm font-bold">
              {calendarMonthLabel}
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="btn-alive p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)]"
              aria-label="Next month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={jumpToToday}
              className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold text-[var(--text-secondary)]"
            >
              Today
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[680px] border border-[var(--border-hairline)] rounded-xl overflow-hidden">
            <div className="grid grid-cols-7 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)]">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <div
                  key={day}
                  className="py-2 px-2.5 text-center text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] border-r border-[var(--border-hairline)] last:border-r-0"
                >
                  {day}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {calendarCells.map((cell, idx) => {
                const visibleTasks = cell.dayTasks.slice(0, 3);
                const overflowCount = cell.dayTasks.length - visibleTasks.length;
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedCalendarDate(cell.dateStr)}
                    className={`min-h-[108px] p-2 text-left flex flex-col gap-1.5 border-r border-b border-[var(--border-hairline)] transition-colors hover:bg-[var(--bg-elevated)]/60 ${
                      (idx + 1) % 7 === 0 ? 'border-r-0' : ''
                    } ${idx >= calendarCells.length - 7 ? 'border-b-0' : ''} ${
                      cell.inCurrentMonth
                        ? 'bg-[var(--bg-surface)]'
                        : 'bg-[var(--bg-elevated)]/30 opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-mono-tabular font-bold ${
                          cell.isToday
                            ? 'bg-red-600 text-white'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {cell.dayNum}
                      </span>
                      {cell.dayTasks.length > 0 && (
                        <span className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                          {cell.dayTasks.length}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 w-full">
                      {visibleTasks.map((t) => {
                        const grp = groupMap.get(t.group_id);
                        const statusDotClass =
                          t.status === 'done'
                            ? 'bg-emerald-500'
                            : t.status === 'in_progress'
                            ? 'bg-amber-500'
                            : 'bg-red-500';
                        return (
                          <div
                            key={t.id}
                            className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex items-center gap-1.5 min-w-0"
                            style={{ borderLeftWidth: '3px', borderLeftColor: grp?.color || '#DC2626' }}
                            title={`${t.computed_wbs} ${t.name}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`} />
                            <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                              {t.computed_wbs}
                            </span>
                            <span className="text-[11px] font-medium truncate text-[var(--text-primary)]">
                              {t.name}
                            </span>
                          </div>
                        );
                      })}
                      {overflowCount > 0 && (
                        <div className="text-[10px] font-mono-tabular font-semibold text-[var(--text-muted)] pl-1">
                          +{overflowCount} more
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Calendar Day Details Modal */}
      {selectedCalendarDate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setSelectedCalendarDate(null)}
        >
          <div
            className="w-full max-w-xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
              <div>
                <h3 className="text-base font-bold">
                  {parseISODate(selectedCalendarDate).toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </h3>
                <p className="text-xs font-mono-tabular text-[var(--text-muted)]">
                  {(tasksByDate.get(selectedCalendarDate) || []).length}{' '}
                  {(tasksByDate.get(selectedCalendarDate) || []).length === 1 ? 'task' : 'tasks'}{' '}
                  scheduled
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCalendarDate(null)}
                className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="pt-4 overflow-y-auto space-y-3 pr-1">
              {(tasksByDate.get(selectedCalendarDate) || []).length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No tasks scheduled on this date.
                </div>
              ) : (
                (tasksByDate.get(selectedCalendarDate) || []).map((t) => {
                  const grp = groupMap.get(t.group_id);
                  const fullTeam = isTaskAssignedToFullTeam(t);
                  const subteams = getTaskSubteams(t);
                  const members = getTaskMemberAssignees(t);
                  return (
                    <div
                      key={t.id}
                      className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5 border-l-4"
                      style={{ borderLeftColor: grp?.color || '#DC2626' }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                            {grp?.name || 'Subsystem'} · {t.computed_wbs}
                          </div>
                          <div className="text-sm font-bold text-[var(--text-primary)]">
                            {t.name}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-mono-tabular font-semibold shrink-0 ${
                            t.status === 'done'
                              ? 'text-emerald-500'
                              : t.status === 'in_progress'
                              ? 'text-amber-500'
                              : 'text-red-500'
                          }`}
                        >
                          {t.status === 'done'
                            ? 'Done (100%)'
                            : t.status === 'in_progress'
                            ? `In Progress (${t.progress_percent}%)`
                            : 'Not Started'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1 border-t border-[var(--border-hairline)]">
                        <div>
                          <span className="text-[var(--text-muted)] font-semibold mr-1.5">
                            Managers:
                          </span>
                          <div className="mt-1">
                            <AvatarStack
                              participants={t.managers || []}
                              profileMap={profileMap}
                              maxVisible={8}
                              onSelectParticipant={setSelectedParticipant}
                            />
                          </div>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-semibold mr-1.5">
                            Assigned:
                          </span>
                          <div className="mt-1 space-y-1">
                            {(fullTeam || subteams.length > 0) && (
                              <ClickableSubteamNames
                                fullTeam={fullTeam}
                                subteams={subteams}
                                onSelectSubteam={setSelectedSubteam}
                              />
                            )}
                            {members.length > 0 && (
                              <AvatarStack
                                participants={members}
                                profileMap={profileMap}
                                maxVisible={8}
                                onSelectParticipant={setSelectedParticipant}
                              />
                            )}
                            {!fullTeam && subteams.length === 0 && members.length === 0 && (
                              <span className="text-[var(--text-muted)]">Unassigned</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] font-mono-tabular">
                        <span>{formatTaskDaysSummary(t)}</span>
                        {t.notes?.trim() && (
                          <span className="text-amber-500 font-sans truncate max-w-xs">
                            Note: {t.notes}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {selectedParticipant && (
        <MemberProfilePopup
          participant={selectedParticipant}
          profileMap={profileMap}
          seasonTasks={tasks}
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
