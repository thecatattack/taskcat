import type { ComputedTask, GanttWeek, ParticipantRef, Task, TaskGroup } from '../types/taskcat';

export function buildComputedTasksByGroup(
  groups: TaskGroup[],
  tasks: Task[],
): Map<string, ComputedTask[]> {
  const sortedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order);
  const result = new Map<string, ComputedTask[]>();

  sortedGroups.forEach((group, groupIdx) => {
    const groupPrefix = `${groupIdx + 1}`;
    const groupTasks = tasks.filter((t) => t.group_id === group.id);

    const childrenByParent = new Map<string, Task[]>();
    const groupTaskIds = new Set(groupTasks.map((t) => t.id));

    for (const task of groupTasks) {
      const parentKey =
        task.parent_task_id && groupTaskIds.has(task.parent_task_id)
          ? task.parent_task_id
          : '__root__';
      const arr = childrenByParent.get(parentKey) || [];
      arr.push(task);
      childrenByParent.set(parentKey, arr);
    }

    for (const arr of childrenByParent.values()) {
      arr.sort((a, b) => {
        if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
        return a.created_at.localeCompare(b.created_at);
      });
    }

    const flattened: ComputedTask[] = [];
    const visit = (parentId: string, prefix: string, depth: number) => {
      const list = childrenByParent.get(parentId) || [];
      list.forEach((task, idx) => {
        const wbs = `${prefix}.${idx + 1}`;
        const kids = childrenByParent.get(task.id) || [];
        flattened.push({
          ...task,
          computed_wbs: wbs,
          depth,
          has_children: kids.length > 0,
        });
        if (kids.length > 0) {
          visit(task.id, wbs, depth + 1);
        }
      });
    };

    visit('__root__', groupPrefix, 0);
    result.set(group.id, flattened);
  });

  return result;
}

export function getVisibleTasksInGroup(
  computedTasks: ComputedTask[],
  collapsedIds: Set<string>,
): ComputedTask[] {
  const visible: ComputedTask[] = [];
  const hiddenByAncestor = new Set<string>();

  for (const task of computedTasks) {
    if (task.parent_task_id && hiddenByAncestor.has(task.parent_task_id)) {
      hiddenByAncestor.add(task.id);
      continue;
    }
    visible.push(task);
    if (collapsedIds.has(task.id)) {
      hiddenByAncestor.add(task.id);
    }
  }
  return visible;
}

export function createDefaultGanttWeeks(seasonId: string, kickoffStartDate?: string): Omit<GanttWeek, 'id' | 'created_at'>[] {
  // Default to Kickoff Saturday, while allowing any chosen start day
  const baseDate = kickoffStartDate
    ? parseISODate(kickoffStartDate)
    : getDefaultKickoffSaturday();

  // Align weeks cleanly to calendar Sunday–Saturday (U, M, T, W, R, F, S).
  // If starting on Saturday (e.g. Kickoff), combine that Saturday with the full following
  // Sun–Sat week (S, U, M, T, W, R, F, S). Otherwise end Build Week 1 on its upcoming Saturday.
  const startDayOfWeek = baseDate.getDay();
  const daysUntilWeek1End = startDayOfWeek === 6 ? 7 : 6 - startDayOfWeek;
  const week1End = addDays(baseDate, daysUntilWeek1End);
  const week2Start = addDays(week1End, 1); // Always a Sunday (getDay() === 0)

  const labels = [
    'Build Week 1',
    'Build Week 2',
    'Build Week 3',
    'Build Week 4',
    'Build Week 5',
    'Build Week 6',
    'Build Week 7',
    'Comp Week 0',
    'Comp Week 1',
    'Comp Week 2',
    'Comp Week 3',
    'Comp Week 4',
    'Comp Week 5',
    'Comp Week 6',
    'Comp Week 7',
  ];

  return labels.map((label, index) => {
    const start = index === 0 ? baseDate : addDays(week2Start, (index - 1) * 7);
    const end = index === 0 ? week1End : addDays(start, 6);
    return {
      season_id: seasonId,
      label,
      start_date: formatISODate(start),
      end_date: formatISODate(end),
      sort_order: index,
    };
  });
}

function getDefaultKickoffSaturday(): Date {
  const now = new Date();
  const year = now.getFullYear();
  const jan3 = new Date(year, 0, 3);
  const offsetToSat = (6 - jan3.getDay() + 7) % 7;
  return addDays(jan3, offsetToSat);
}

export function parseISODate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function diffDays(startStr: string, endStr: string): number {
  const s = parseISODate(startStr);
  const e = parseISODate(endStr);
  return Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return 'Unset';
  const d = parseISODate(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const AVATAR_PALETTE = [
  '#DC2626',
  '#B91C1C',
  '#D97706',
  '#059669',
  '#2563EB',
  '#7C3AED',
  '#DB2777',
  '#0891B2',
];

export function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function makeManualParticipant(name: string): ParticipantRef {
  const clean = name.trim();
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id: `manual:${slug}`,
    name: clean,
    avatar_url: null,
    is_manual: true,
  };
}

export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const WEEKDAY_LETTERS = ['U', 'M', 'T', 'W', 'R', 'F', 'S'] as const;

export function getWeekdayLetter(dateStr: string): string {
  return WEEKDAY_LETTERS[parseISODate(dateStr).getDay()];
}

export function normalizeDateList(dates: string[]): string[] {
  const valid = dates
    .map((d) => d.trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return Array.from(new Set(valid)).sort();
}

export function encodeScheduledDates(dates: string[]): string {
  const normalized = normalizeDateList(dates);
  return normalized.length > 0 ? `days:${normalized.join(',')}` : '';
}

export function getTaskScheduledDates(
  task: Pick<Task, 'wbs_number' | 'start_date' | 'end_date'>,
): string[] {
  if (task.wbs_number && task.wbs_number.startsWith('days:')) {
    const raw = task.wbs_number.slice(5);
    return normalizeDateList(raw ? raw.split(',') : []);
  }

  // Backward compatibility for existing range-based tasks
  if (!task.start_date && !task.end_date) return [];
  const startStr = task.start_date || task.end_date!;
  const endStr = task.end_date || task.start_date!;
  if (endStr < startStr) return [startStr];

  const total = Math.min(120, Math.max(0, diffDays(startStr, endStr)));
  const startObj = parseISODate(startStr);
  const expanded: string[] = [];
  for (let i = 0; i <= total; i++) {
    expanded.push(formatISODate(addDays(startObj, i)));
  }
  return expanded;
}

export function formatTaskDaysSummary(
  task: Pick<Task, 'wbs_number' | 'start_date' | 'end_date'>,
): string {
  const days = getTaskScheduledDates(task);
  if (days.length === 0) return 'Unset';
  if (days.length === 1) {
    return `${getWeekdayLetter(days[0])} · ${formatShortDate(days[0])}`;
  }
  if (days.length <= 7) {
    const letters = days.map((d) => getWeekdayLetter(d)).join(', ');
    return `${letters} · ${formatShortDate(days[0])}–${formatShortDate(days[days.length - 1])}`;
  }
  return `${days.length} days · ${formatShortDate(days[0])}–${formatShortDate(days[days.length - 1])}`;
}

export function formatTaskDaysVerbose(days: string[]): string {
  if (days.length === 0) return 'No days scheduled';
  return days.map((d) => `${getWeekdayLetter(d)} ${formatShortDate(d)}`).join(', ');
}
