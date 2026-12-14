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
import { ArrowDown, ArrowUp, LayoutGrid, Users } from 'lucide-react';
import { isFullTeamRef, isSubteamParticipant } from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import type {
  ColorMode,
  ComputedTask,
  OverviewPreset,
  OverviewWidgetKey,
  ParticipantRef,
  Profile,
  Season,
  TaskGroup,
} from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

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
  season: Season;
  groups: TaskGroup[];
  tasks: ComputedTask[];
  profiles: Profile[];
  colorMode: ColorMode;
  onSeasonUpdated: (season: Season) => void;
}

const PRESETS: { id: OverviewPreset; label: string; widgets: OverviewWidgetKey[] }[] = [
  {
    id: 'executive',
    label: 'Executive Summary',
    widgets: ['progress', 'status_pie', 'group_bar', 'workload_bar'],
  },
  {
    id: 'progress-focus',
    label: 'Build Progress Focus',
    widgets: ['progress', 'group_bar', 'status_pie'],
  },
  {
    id: 'workload-risk',
    label: 'Workload & Risk',
    widgets: ['progress', 'workload_bar', 'status_pie', 'group_bar'],
  },
  {
    id: 'custom',
    label: 'Custom Layout',
    widgets: ['progress', 'status_pie', 'group_bar', 'workload_bar'],
  },
];

const WIDGET_LABELS: Record<OverviewWidgetKey, string> = {
  progress: 'Overall Season Progress Bar',
  status_pie: 'Task Status Distribution (Pie)',
  group_bar: 'Task Group Completion (Bar)',
  workload_bar: 'Top Member Workload (Bar)',
};

export const OverviewTab: React.FC<OverviewTabProps> = ({
  season,
  groups,
  tasks,
  profiles,
  colorMode,
  onSeasonUpdated,
}) => {
  const [preset, setPreset] = useState<OverviewPreset>(season.overview_preset || 'executive');
  const [widgets, setWidgets] = useState<OverviewWidgetKey[]>(
    season.overview_widgets?.length
      ? season.overview_widgets
      : ['progress', 'status_pie', 'group_bar', 'workload_bar'],
  );
  const [selectedPersonKey, setSelectedPersonKey] = useState<string>('__all__');

  const statusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const groupCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workloadCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setPreset(season.overview_preset || 'executive');
    if (season.overview_widgets?.length) {
      setWidgets(season.overview_widgets);
    }
  }, [season.id, season.overview_preset, season.overview_widgets]);

  const persistLayout = async (nextPreset: OverviewPreset, nextWidgets: OverviewWidgetKey[]) => {
    setPreset(nextPreset);
    setWidgets(nextWidgets);
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data } = await supabase
      .from('seasons')
      .update({
        overview_preset: nextPreset,
        overview_widgets: nextWidgets,
        updated_at: new Date().toISOString(),
      })
      .eq('id', season.id)
      .select('*')
      .single();
    if (data) onSeasonUpdated(data as Season);
  };

  const stats = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === 'done').length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const notStarted = tasks.filter((t) => t.status === 'not_started').length;
    const avgPercent =
      total === 0
        ? 0
        : Math.round(
            tasks.reduce(
              (acc, t) =>
                acc + (t.status === 'done' ? 100 : t.status === 'not_started' ? 0 : t.progress_percent),
              0,
            ) / total,
          );
    return { total, done, inProgress, notStarted, avgPercent };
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

    if (widgets.includes('status_pie') && statusCanvasRef.current) {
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

    if (widgets.includes('group_bar') && groupCanvasRef.current) {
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
              y: { stacked: true, beginAtZero: true, ticks: { color: textColor, precision: 0 }, grid: { color: gridColor } },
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

    if (widgets.includes('workload_bar') && workloadCanvasRef.current) {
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
              y: { beginAtZero: true, ticks: { color: textColor, precision: 0 }, grid: { color: gridColor } },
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
  }, [widgets, stats, groups, tasks, allParticipants, colorMode]);

  const toggleWidget = (w: OverviewWidgetKey) => {
    const next = widgets.includes(w) ? widgets.filter((x) => x !== w) : [...widgets, w];
    persistLayout('custom', next);
  };

  const moveWidget = (w: OverviewWidgetKey, dir: -1 | 1) => {
    const idx = widgets.indexOf(w);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= widgets.length) return;
    const copy = [...widgets];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    persistLayout('custom', copy);
  };

  return (
    <div className="space-y-6">
      {/* Layout Presets Toolbar */}
      <div className="surface-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
          <LayoutGrid className="w-4 h-4 text-red-500" />
          <span>Overview Layout Template</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                persistLayout(p.id, p.id === 'custom' ? widgets : p.widgets)
              }
              className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                preset === p.id
                  ? 'bg-red-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Custom Widget Order & Visibility Controls */}
      {preset === 'custom' && (
        <div className="surface-card rounded-2xl p-4">
          <p className="text-xs font-semibold text-[var(--text-secondary)] mb-3">
            Customize Visible Charts & Order
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {(Object.keys(WIDGET_LABELS) as OverviewWidgetKey[]).map((key) => {
              const enabled = widgets.includes(key);
              const idx = widgets.indexOf(key);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
                >
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => toggleWidget(key)}
                      className="accent-red-600 rounded"
                    />
                    <span>{WIDGET_LABELS[key]}</span>
                  </label>
                  {enabled && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => moveWidget(key, -1)}
                        disabled={idx === 0}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        title="Move earlier"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveWidget(key, 1)}
                        disabled={idx === widgets.length - 1}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        title="Move later"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Dynamic Overview Widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {widgets.map((w) => {
          if (w === 'progress') {
            return (
              <div key={w} className="lg:col-span-2 surface-card rounded-2xl p-6">
                <div className="flex flex-wrap items-end justify-between gap-4 mb-3">
                  <div>
                    <h3 className="text-base font-bold">Season Build Progress</h3>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono-tabular">
                      {stats.done} Done · {stats.inProgress} In Progress · {stats.notStarted} Not Started · {stats.total} Total Tasks
                    </p>
                  </div>
                  <div className="text-3xl font-extrabold font-mono-tabular text-red-500">
                    {stats.avgPercent}%
                  </div>
                </div>
                <div className="w-full h-4 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-red-700 via-red-500 to-emerald-500 transition-all duration-500"
                    style={{ width: `${stats.avgPercent}%` }}
                  />
                </div>
              </div>
            );
          }

          if (w === 'status_pie') {
            return (
              <div key={w} className="surface-card rounded-2xl p-6 flex flex-col">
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
            );
          }

          if (w === 'group_bar') {
            return (
              <div key={w} className="surface-card rounded-2xl p-6 flex flex-col">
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
            );
          }

          if (w === 'workload_bar') {
            return (
              <div key={w} className="lg:col-span-2 surface-card rounded-2xl p-6 flex flex-col">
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
            );
          }

          return null;
        })}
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
    </div>
  );
};
