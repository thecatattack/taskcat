export type ThemePreset = 'carbon-diamond' | 'high-contrast-matte' | 'slate-circuit';
export type ColorMode = 'dark' | 'light';
export type TaskStatus = 'not_started' | 'in_progress' | 'done';

export type ColumnKey =
  | 'wbs'
  | 'name'
  | 'managers'
  | 'assignees'
  | 'start_date'
  | 'end_date'
  | 'status'
  | 'dependencies';

export type OverviewPreset = 'executive' | 'progress-focus' | 'workload-risk' | 'custom';
export type OverviewWidgetKey = 'progress' | 'status_pie' | 'group_bar' | 'workload_bar';

export interface ParticipantRef {
  id: string; // user UUID, 'manual:<slug>', or 'subteam:<slug>'
  name: string;
  avatar_url?: string | null;
  is_manual: boolean;
  kind?: 'member' | 'manual' | 'subteam';
}

export interface Profile {
  id: string;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  subteams?: string[];
  theme_preset: ThemePreset;
  color_mode: ColorMode;
  is_banned: boolean;
  created_at: string;
  updated_at: string;
}

export interface Season {
  id: string;
  name: string;
  description: string;
  visible_columns: ColumnKey[];
  overview_preset: OverviewPreset;
  overview_widgets: OverviewWidgetKey[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskGroup {
  id: string;
  season_id: string;
  name: string;
  color: string;
  sort_order: number;
  created_at: string;
}

export interface Task {
  id: string;
  season_id: string;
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
  dependencies: string[];
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComputedTask extends Task {
  computed_wbs: string;
  depth: number;
  has_children: boolean;
}

export interface TaskChatMessage {
  id: string;
  season_id: string;
  task_id: string;
  user_id: string | null;
  sender_name: string;
  sender_avatar: string | null;
  message: string;
  created_at: string;
}

export interface ActivityLog {
  id: string;
  season_id: string | null;
  task_id: string | null;
  user_id: string | null;
  actor_name: string;
  action_type: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface GanttWeek {
  id: string;
  season_id: string;
  label: string;
  start_date: string;
  end_date: string;
  sort_order: number;
  created_at?: string;
}
