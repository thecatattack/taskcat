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
import { Calendar, ChevronLeft, ChevronRight, Users, X } from 'lucide-react';
import {
  getTaskMemberAssignees,
  getTaskSubteams,
  isFullTeamRef,
  isSubteamParticipant,
  isTaskAssignedToFullTeam,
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
  ParticipantRef,
  Profile,
  TaskGroup,
} from '../types/taskcat';
import { AvatarCircle, AvatarStack } from './AvatarChip';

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
  profiles: Profile[];
  colorMode: ColorMode;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  groups,
  tasks,
  profiles,
  colorMode,
}) => {
  const [selectedPersonKey, setSelectedPersonKey] = useState<string>('__all__');

  const todayDate = useMemo(() => new Date(), []);
  const todayStr = formatISODate(todayDate);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => ({
    year: todayDate.getFullYear(),
    month: todayDate.getMonth(),
  }));
  const [hasManuallyNavigatedCalendar, setHasManuallyNavigatedCalendar] = useState(false);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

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

  // Build unique participants list across profiles + manually typed names
  const allParticipants = useMemo(() => {
    const map = new Map<string, ParticipantRef>();
    for (const p of profiles) {
      map.set(p.id, {
        id: p.id,
        name: p.display_name,
        avatar_url: p.avatar_url,
        is_manual: false,
      });
    }
    for (const t of tasks) {
      for (const m of [...(t.managers || []), ...(t.assignees || [])]) {
        if (isSubteamParticipant(m) || isFullTeamRef(m)) continue;
        if (!map.has(m.id)) {
          map.set(m.id, m);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [profiles, tasks]);

  const personStats = useMemo(() => {
    if (selectedPersonKey === '__all__') {
      return null;
    }
    const person = allParticipants.find((p) => p.id === selectedPersonKey);
    const managed = tasks.filter((t) => (t.managers || []).some((m) => m.id === selectedPersonKey));
    const assigned = tasks.filter((t) => (t.assignees || []).some((a) => a.id === selectedPersonKey));
    const combinedMap = new Map<string, ComputedTask>();
    for (const t of [...managed, ...assigned]) combinedMap.set(t.id, t);
    const combined = Array.from(combinedMap.values());

    return {
      person,
      managedCount: managed.length,
      assignedCount: assigned.length,
      totalUnique: combined.length,
      done: combined.filter((t) => t.status === 'done').length,
      inProgress: combined.filter((t) => t.status === 'in_progress').length,
      notStarted: combined.filter((t) => t.status === 'not_started').length,
      tasks: combined,
    };
  }, [selectedPersonKey, allParticipants, tasks]);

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
      const topMembers = allParticipants
        .map((p) => {
          const managing = tasks.filter((t) => (t.managers || []).some((m) => m.id === p.id)).length;
          const assigned = tasks.filter((t) => (t.assignees || []).some((a) => a.id === p.id)).length;
          return { name: p.name, managing, assigned, total: managing + assigned };
        })
        .filter((x) => x.total > 0)
        .sort((a, b) => b.total - a.total)
        .slice(0, 8);

      charts.push(
        new Chart(workloadCanvasRef.current, {
          type: 'bar',
          data: {
            labels: topMembers.map((m) => m.name),
            datasets: [
              { label: 'Managing', data: topMembers.map((m) => m.managing), backgroundColor: '#DC2626', borderRadius: 4 },
              { label: 'Assigned', data: topMembers.map((m) => m.assigned), backgroundColor: '#2563EB', borderRadius: 4 },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              x: { ticks: { color: textColor }, grid: { display: false } },
              y: {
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

    return () => {
      charts.forEach((c) => c.destroy());
    };
  }, [stats, groups, tasks, allParticipants, colorMode]);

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
          <h3 className="text-sm font-bold mb-4">Team Workload (Managing vs. Assigned)</h3>
          <div className="relative h-64">
            {tasks.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Assign tasks to team members to view workload distribution.
              </div>
            ) : (
              <canvas ref={workloadCanvasRef} />
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Account / Member Stats Filter */}
      <div className="surface-card rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-red-500" />
            <div>
              <h3 className="text-base font-bold">Member Activity & Task Stats</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Filter any season account or typed teammate to inspect managed and assigned tasks.
              </p>
            </div>
          </div>

          <select
            value={selectedPersonKey}
            onChange={(e) => setSelectedPersonKey(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm font-medium focus:outline-none focus:border-red-500 min-w-[220px]"
          >
            <option value="__all__">Select a team member...</option>
            {allParticipants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.is_manual ? '(Typed Name)' : ''}
              </option>
            ))}
          </select>
        </div>

        {!personStats ? (
          <div className="py-8 text-center text-sm text-[var(--text-muted)]">
            Choose a member from the dropdown above to see how many tasks they manage or are
            assigned to, along with their status breakdown.
          </div>
        ) : (
          <div className="pt-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {personStats.person && (
                  <AvatarCircle participant={personStats.person} size="md" />
                )}
                <div>
                  <div className="text-base font-bold">{personStats.person?.name}</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {personStats.person?.is_manual ? 'Manually Added Teammate' : 'Registered Team Account'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Managing</div>
                  <div className="text-lg font-bold font-mono-tabular">{personStats.managedCount}</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Assigned</div>
                  <div className="text-lg font-bold font-mono-tabular">{personStats.assignedCount}</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-emerald-500">Done</div>
                  <div className="text-lg font-bold font-mono-tabular">{personStats.done}</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-amber-500">In Progress</div>
                  <div className="text-lg font-bold font-mono-tabular">{personStats.inProgress}</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-red-500">Not Started</div>
                  <div className="text-lg font-bold font-mono-tabular">{personStats.notStarted}</div>
                </div>
              </div>
            </div>

            {personStats.tasks.length > 0 && (
              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-xl overflow-hidden">
                {personStats.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-4 bg-[var(--bg-elevated)]/40 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                        {t.computed_wbs}
                      </span>
                      <span className="font-medium truncate">{t.name}</span>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-[var(--text-secondary)]">
                      {t.status === 'done'
                        ? 'Done (100%)'
                        : t.status === 'in_progress'
                        ? `In Progress (${t.progress_percent}%)`
                        : 'Not Started'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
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
                            <AvatarStack participants={t.managers || []} profileMap={profileMap} />
                          </div>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-semibold mr-1.5">
                            Assigned:
                          </span>
                          <div className="mt-1 space-y-1">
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
                              <AvatarStack participants={members} profileMap={profileMap} />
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
    </div>
  );
};
