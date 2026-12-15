import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  GripVertical,
  History,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  encodeSeasonMetadata,
  parseSeasonPermissions,
  seasonMemberToParticipant,
} from '../lib/roster';
import {
  getTaskMemberAssignees,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import {
  encodeScheduledDates,
  formatTaskDaysSummary,
  formatTaskDaysVerbose,
  getTaskScheduledDates,
  getVisibleTasksInGroup,
  normalizeDateList,
} from '../lib/wbs';
import type {
  ActivityLog,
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
import { TaskFormModal, type TaskFormPayload } from './TaskFormModal';
import {
  TaskActivityPopup,
  TaskAssigneesPopup,
  TaskDaysPopup,
  TaskManagersPopup,
  TaskNamePopup,
  TaskNotesPopup,
  TaskStatusPopup,
} from './TaskPopups';

interface TaskChartTabProps {
  season: Season;
  seasonRoster: SeasonMember[];
  groupDefaultManagers: Record<string, ParticipantRef>;
  groups: TaskGroup[];
  weeks: GanttWeek[];
  subteamOptions: string[];
  computedByGroup: Map<string, ComputedTask[]>;
  allComputedTasks: ComputedTask[];
  profiles: Profile[];
  profileMap: Map<string, Profile>;
  currentUser: Profile;
  activityLogs: ActivityLog[];
  canEdit?: boolean;
  onSeasonUpdated?: (season: Season) => void;
  onRefreshData: () => Promise<void>;
}

const COLOR_PRESETS = ['#DC2626', '#EA580C', '#D97706', '#16A34A', '#2563EB', '#7C3AED', '#DB2777'];

export const TaskChartTab: React.FC<TaskChartTabProps> = ({
  season,
  seasonRoster,
  groupDefaultManagers,
  groups,
  weeks,
  subteamOptions,
  computedByGroup,
  allComputedTasks,
  profileMap,
  currentUser,
  activityLogs,
  canEdit = true,
  onSeasonUpdated,
  onRefreshData,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [taskDropTarget, setTaskDropTarget] = useState<{
    taskId: string;
    position: 'above' | 'below';
  } | null>(null);
  const [duplicatingTaskId, setDuplicatingTaskId] = useState<string | null>(null);

  // Group Modal state
  const [groupModal, setGroupModal] = useState<{ mode: 'create' | 'edit'; group?: TaskGroup } | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupColor, setGroupColor] = useState('#DC2626');
  const [groupDefaultManagerId, setGroupDefaultManagerId] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);

  // Task Form Modal state
  const [taskModal, setTaskModal] = useState<{
    mode: 'create' | 'edit';
    groupId: string;
    parentId?: string | null;
    task?: ComputedTask;
  } | null>(null);

  // Popups
  const [nameTask, setNameTask] = useState<ComputedTask | null>(null);
  const [managersTask, setManagersTask] = useState<ComputedTask | null>(null);
  const [assigneesTask, setAssigneesTask] = useState<ComputedTask | null>(null);
  const [daysTask, setDaysTask] = useState<ComputedTask | null>(null);
  const [notesTask, setNotesTask] = useState<ComputedTask | null>(null);
  const [statusTask, setStatusTask] = useState<ComputedTask | null>(null);
  const [activityTask, setActivityTask] = useState<ComputedTask | null>(null);

  const draggedTask = draggedTaskId
    ? allComputedTasks.find((t) => t.id === draggedTaskId) || null
    : null;

  const sortedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order);

  const toggleCollapse = (taskId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const logAction = async (
    actionType: string,
    summary: string,
    taskId: string | null = null,
    details: Record<string, unknown> = {},
  ) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('activity_logs').insert({
      season_id: season.id,
      task_id: taskId,
      user_id: currentUser.id,
      actor_name: currentUser.display_name,
      action_type: actionType,
      summary,
      details,
    });
  };

  /* Group CRUD & Reorder */
  const openCreateGroup = () => {
    setGroupName('');
    setGroupColor('#DC2626');
    setGroupDefaultManagerId('');
    setGroupModal({ mode: 'create' });
  };

  const openEditGroup = (group: TaskGroup) => {
    setGroupName(group.name);
    setGroupColor(group.color);
    setGroupDefaultManagerId(groupDefaultManagers[group.id]?.id || '');
    setGroupModal({ mode: 'edit', group });
  };

  const persistGroupDefaultManagers = async (nextMap: Record<string, ParticipantRef>) => {
    if (!canEdit) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data } = await supabase
      .from('seasons')
      .update({
        visible_columns: encodeSeasonMetadata(
          seasonRoster,
          nextMap,
          parseSeasonPermissions(season),
        ),
        updated_at: new Date().toISOString(),
      })
      .eq('id', season.id)
      .select('*')
      .single();
    if (data) {
      onSeasonUpdated?.(data as Season);
    }
  };

  const saveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !groupName.trim() || !groupModal) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSavingGroup(true);
    try {
      let savedGroupId = groupModal.group?.id || '';

      if (groupModal.mode === 'create') {
        const nextOrder = sortedGroups.length;
        const { data: created } = await supabase
          .from('task_groups')
          .insert({
            season_id: season.id,
            name: groupName.trim(),
            color: groupColor,
            sort_order: nextOrder,
          })
          .select('*')
          .single();
        if (created?.id) savedGroupId = created.id;
        await logAction('group_created', `Created task group "${groupName.trim()}"`);
      } else if (groupModal.group) {
        await supabase
          .from('task_groups')
          .update({ name: groupName.trim(), color: groupColor })
          .eq('id', groupModal.group.id);
        await logAction('group_updated', `Updated task group "${groupName.trim()}"`);
      }

      if (savedGroupId) {
        const nextMap = { ...groupDefaultManagers };
        const chosenMember = seasonRoster.find((m) => m.id === groupDefaultManagerId);
        if (chosenMember) {
          nextMap[savedGroupId] = seasonMemberToParticipant(chosenMember);
        } else {
          delete nextMap[savedGroupId];
        }
        await persistGroupDefaultManagers(nextMap);
      }

      setGroupModal(null);
      await onRefreshData();
    } finally {
      setSavingGroup(false);
    }
  };

  const deleteGroup = async (group: TaskGroup) => {
    if (!canEdit) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('task_groups').delete().eq('id', group.id);
    if (groupDefaultManagers[group.id]) {
      const nextMap = { ...groupDefaultManagers };
      delete nextMap[group.id];
      await persistGroupDefaultManagers(nextMap);
    }
    await logAction('group_deleted', `Deleted task group "${group.name}"`);
    await onRefreshData();
  };

  const handleGroupDrop = async (targetGroupId: string) => {
    if (!canEdit || !draggedGroupId || draggedGroupId === targetGroupId) {
      setDraggedGroupId(null);
      return;
    }
    const order = [...sortedGroups];
    const fromIdx = order.findIndex((g) => g.id === draggedGroupId);
    const toIdx = order.findIndex((g) => g.id === targetGroupId);
    if (fromIdx < 0 || toIdx < 0) return;

    const [moved] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, moved);
    setDraggedGroupId(null);

    const supabase = getSupabaseClient();
    if (!supabase) return;

    await Promise.all(
      order.map((g, idx) => supabase.from('task_groups').update({ sort_order: idx }).eq('id', g.id)),
    );
    await logAction('groups_reordered', `Reordered task groups (moved "${moved.name}")`);
    await onRefreshData();
  };

  /* Task Drag-and-Drop Reorder (updates sort_order & recomputes WBS) */
  const collectDescendantIds = (rootId: string): string[] => {
    const kidsMap = new Map<string, ComputedTask[]>();
    for (const t of allComputedTasks) {
      if (t.parent_task_id) {
        const list = kidsMap.get(t.parent_task_id) || [];
        list.push(t);
        kidsMap.set(t.parent_task_id, list);
      }
    }
    const ids: string[] = [];
    const stack = [rootId];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      const children = kidsMap.get(curr) || [];
      for (const ch of children) {
        ids.push(ch.id);
        stack.push(ch.id);
      }
    }
    return ids;
  };

  const canDropTaskOn = (source: ComputedTask | null, target: ComputedTask): boolean => {
    if (!source || source.id === target.id) return false;
    const sourceParent = source.parent_task_id || null;
    const targetParent = target.parent_task_id || null;
    // Subtasks cannot be dragged out of their parent task
    if (sourceParent !== null) {
      return source.group_id === target.group_id && sourceParent === targetParent;
    }
    // Top-level tasks reorder only with other top-level tasks
    return targetParent === null;
  };

  const handleTaskDrop = async (targetTask: ComputedTask, position: 'above' | 'below') => {
    const sourceId = draggedTaskId;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    if (!canEdit || !sourceId || sourceId === targetTask.id) return;

    const sourceTask = allComputedTasks.find((t) => t.id === sourceId);
    if (!sourceTask || !canDropTaskOn(sourceTask, targetTask)) return;

    // Prevent dropping a parent task into one of its own descendants
    const descendantIds = collectDescendantIds(sourceTask.id);
    if (descendantIds.includes(targetTask.id)) return;

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const targetGroupId = targetTask.group_id;
    const targetParentId = targetTask.parent_task_id || null;
    const sourceGroupId = sourceTask.group_id;
    const sourceParentId = sourceTask.parent_task_id || null;

    // Destination sibling list sorted in current WBS order (excluding moved task)
    const destSiblings = (computedByGroup.get(targetGroupId) || []).filter(
      (t) => (t.parent_task_id || null) === targetParentId && t.id !== sourceTask.id,
    );
    const targetIdx = destSiblings.findIndex((t) => t.id === targetTask.id);
    if (targetIdx < 0) return;

    const insertIdx = position === 'above' ? targetIdx : targetIdx + 1;
    const reorderedDest = [...destSiblings];
    reorderedDest.splice(insertIdx, 0, sourceTask);

    const updates: PromiseLike<unknown>[] = [];

    reorderedDest.forEach((item, idx) => {
      if (item.id === sourceTask.id) {
        updates.push(
          supabase
            .from('tasks')
            .update({
              group_id: targetGroupId,
              parent_task_id: targetParentId,
              sort_order: idx,
              updated_at: new Date().toISOString(),
            })
            .eq('id', item.id),
        );
      } else if (item.sort_order !== idx) {
        updates.push(supabase.from('tasks').update({ sort_order: idx }).eq('id', item.id));
      }
    });

    // If moved across groups, also move all descendants into the new group
    if (sourceGroupId !== targetGroupId && descendantIds.length > 0) {
      updates.push(
        supabase
          .from('tasks')
          .update({ group_id: targetGroupId })
          .in('id', descendantIds),
      );
    }

    // Re-pack old sibling list if moved to a different parent or group
    if (sourceGroupId !== targetGroupId || sourceParentId !== targetParentId) {
      const oldSiblings = (computedByGroup.get(sourceGroupId) || []).filter(
        (t) => (t.parent_task_id || null) === sourceParentId && t.id !== sourceTask.id,
      );
      oldSiblings.forEach((item, idx) => {
        if (item.sort_order !== idx) {
          updates.push(supabase.from('tasks').update({ sort_order: idx }).eq('id', item.id));
        }
      });
    }

    await Promise.all(updates);
    await logAction(
      'tasks_reordered',
      `Moved "${sourceTask.name}" (was ${sourceTask.computed_wbs})`,
      sourceTask.id,
    );
    await onRefreshData();
  };

  const handleTaskDropIntoEmptyGroup = async (targetGroupId: string) => {
    const sourceId = draggedTaskId;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    if (!canEdit || !sourceId) return;

    const sourceTask = allComputedTasks.find((t) => t.id === sourceId);
    // Subtasks cannot be moved out of their parent task into another group
    if (!sourceTask || sourceTask.parent_task_id || sourceTask.group_id === targetGroupId) return;

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const descendantIds = collectDescendantIds(sourceTask.id);
    const updates: PromiseLike<unknown>[] = [
      supabase
        .from('tasks')
        .update({
          group_id: targetGroupId,
          parent_task_id: null,
          sort_order: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sourceTask.id),
    ];

    if (descendantIds.length > 0) {
      updates.push(
        supabase.from('tasks').update({ group_id: targetGroupId }).in('id', descendantIds),
      );
    }

    const oldSiblings = (computedByGroup.get(sourceTask.group_id) || []).filter(
      (t) =>
        (t.parent_task_id || null) === (sourceTask.parent_task_id || null) &&
        t.id !== sourceTask.id,
    );
    oldSiblings.forEach((item, idx) => {
      if (item.sort_order !== idx) {
        updates.push(supabase.from('tasks').update({ sort_order: idx }).eq('id', item.id));
      }
    });

    await Promise.all(updates);
    await logAction('tasks_reordered', `Moved "${sourceTask.name}" to another group`, sourceTask.id);
    await onRefreshData();
  };

  /* Task CRUD & Duplicate */
  const handleSaveTask = async (payload: TaskFormPayload) => {
    const supabase = getSupabaseClient();
    if (!canEdit || !supabase || !taskModal) return;

    if (taskModal.mode === 'create') {
      const siblingCount = allComputedTasks.filter(
        (t) =>
          t.group_id === payload.group_id &&
          (t.parent_task_id || null) === (payload.parent_task_id || null),
      ).length;

      const { data } = await supabase
        .from('tasks')
        .insert({
          season_id: season.id,
          group_id: payload.group_id,
          parent_task_id: payload.parent_task_id,
          wbs_number: payload.wbs_number,
          name: payload.name,
          notes: payload.notes,
          managers: payload.managers,
          assignees: payload.assignees,
          start_date: payload.start_date,
          end_date: payload.end_date,
          status: payload.status,
          progress_percent: payload.progress_percent,
          sort_order: siblingCount,
          created_by: currentUser.id,
        })
        .select('*')
        .single();

      await logAction(
        'task_created',
        `Created task "${payload.name}"`,
        data?.id || null,
      );
    } else if (taskModal.task) {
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
        .eq('id', taskModal.task.id);

      await logAction(
        'task_updated',
        `Updated ${taskModal.task.computed_wbs} "${payload.name}" (${
          payload.status === 'done'
            ? 'Done'
            : payload.status === 'in_progress'
            ? `${payload.progress_percent}%`
            : 'Not Started'
        })`,
        taskModal.task.id,
      );
    }

    await onRefreshData();
  };

  const handleDuplicateTask = async (task: ComputedTask) => {
    if (duplicatingTaskId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setDuplicatingTaskId(task.id);
    try {
      const groupTasks = computedByGroup.get(task.group_id) || [];
      const siblings = groupTasks.filter(
        (t) => (t.parent_task_id || null) === (task.parent_task_id || null),
      );
      const srcIndex = siblings.findIndex((s) => s.id === task.id);
      const insertOrder = srcIndex >= 0 ? srcIndex + 1 : siblings.length;

      // Shift siblings after the source task down by 1 so the copy sits immediately below
      const shiftUpdates = siblings
        .slice(insertOrder)
        .map((sib, offset) =>
          supabase
            .from('tasks')
            .update({ sort_order: insertOrder + 1 + offset })
            .eq('id', sib.id),
        );
      if (shiftUpdates.length > 0) {
        await Promise.all(shiftUpdates);
      }

      const cloneSubtree = async (
        src: ComputedTask,
        parentTaskId: string | null,
        sortOrder: number,
        isRootClone: boolean,
      ): Promise<string | null> => {
        const { data: created } = await supabase
          .from('tasks')
          .insert({
            season_id: season.id,
            group_id: src.group_id,
            parent_task_id: parentTaskId,
            wbs_number: src.wbs_number,
            name: isRootClone ? `${src.name} (Copy)` : src.name,
            notes: src.notes,
            managers: src.managers || [],
            assignees: src.assignees || [],
            start_date: src.start_date,
            end_date: src.end_date,
            status: src.status,
            progress_percent: src.progress_percent,
            sort_order: sortOrder,
            created_by: currentUser.id,
          })
          .select('id')
          .single();

        const newId = created?.id || null;
        if (newId) {
          const children = groupTasks.filter((t) => t.parent_task_id === src.id);
          for (let i = 0; i < children.length; i++) {
            await cloneSubtree(children[i], newId, i, false);
          }
        }
        return newId;
      };

      const newRootId = await cloneSubtree(task, task.parent_task_id || null, insertOrder, true);
      await logAction(
        'task_duplicated',
        `Duplicated ${task.computed_wbs} "${task.name}"`,
        newRootId,
      );
      await onRefreshData();
    } finally {
      setDuplicatingTaskId(null);
    }
  };

  const handleSaveName = async (nextName: string) => {
    if (!nameTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase
      .from('tasks')
      .update({ name: nextName, updated_at: new Date().toISOString() })
      .eq('id', nameTask.id);
    await logAction(
      'task_updated',
      `Renamed ${nameTask.computed_wbs} "${nameTask.name}" to "${nextName}"`,
      nameTask.id,
    );
    await onRefreshData();
  };

  const handleSaveManagers = async (nextManagers: ParticipantRef[]) => {
    if (!managersTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase
      .from('tasks')
      .update({ managers: nextManagers, updated_at: new Date().toISOString() })
      .eq('id', managersTask.id);
    await logAction(
      'task_updated',
      `Updated managers on ${managersTask.computed_wbs} "${managersTask.name}"`,
      managersTask.id,
    );
    await onRefreshData();
  };

  const handleSaveAssignees = async (nextAssignees: ParticipantRef[]) => {
    if (!assigneesTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase
      .from('tasks')
      .update({ assignees: nextAssignees, updated_at: new Date().toISOString() })
      .eq('id', assigneesTask.id);
    await logAction(
      'task_updated',
      `Updated assignees on ${assigneesTask.computed_wbs} "${assigneesTask.name}"`,
      assigneesTask.id,
    );
    await onRefreshData();
  };

  const handleSaveDays = async (dates: string[]) => {
    if (!daysTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const sortedDates = normalizeDateList(dates);
    await supabase
      .from('tasks')
      .update({
        wbs_number: encodeScheduledDates(sortedDates),
        start_date: sortedDates[0] || null,
        end_date: sortedDates[sortedDates.length - 1] || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', daysTask.id);
    await logAction(
      'task_updated',
      `Updated assigned days on ${daysTask.computed_wbs} "${daysTask.name}"`,
      daysTask.id,
    );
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
    await logAction(
      'task_notes_updated',
      `Updated notes on ${notesTask.computed_wbs} ${notesTask.name}`,
      notesTask.id,
    );
    await onRefreshData();
  };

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

    const statusLabel =
      status === 'done'
        ? 'Done (100%)'
        : status === 'in_progress'
        ? `In Progress (${progressPercent}%)`
        : 'Not Started';

    await logAction(
      'task_status_updated',
      `Updated status on ${statusTask.computed_wbs} "${statusTask.name}" to ${statusLabel}`,
      statusTask.id,
    );
    await onRefreshData();
  };

  const handleDeleteTask = async (task: ComputedTask) => {
    if (!canEdit) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('tasks').delete().eq('id', task.id);
    await logAction('task_deleted', `Deleted task ${task.computed_wbs} "${task.name}"`, null);
    await onRefreshData();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Task Breakdown & Groups</h2>
          <p className="text-xs text-[var(--text-muted)]">
            {canEdit
              ? 'Drag task groups or tasks to reorder WBS numbering · Click any task field to quick-edit.'
              : 'View-only access · You can inspect tasks, notes, and activity logs.'}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreateGroup}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Task Group
          </button>
        )}
      </div>

      {sortedGroups.length === 0 ? (
        <div className="surface-card rounded-2xl p-12 text-center">
          <h3 className="text-base font-bold mb-1">No task groups yet</h3>
          <p className="text-xs text-[var(--text-secondary)] mb-5">
            {canEdit
              ? 'Create your first subsystem group (e.g. Drivetrain, Intake, Controls, Business) to start adding tasks.'
              : 'No subsystem groups have been added to this season yet.'}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={openCreateGroup}
              className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Create First Task Group
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {sortedGroups.map((group, gIdx) => {
            const groupTasks = computedByGroup.get(group.id) || [];
            const visibleTasks = getVisibleTasksInGroup(groupTasks, collapsedIds);

            return (
              <div
                key={group.id}
                onDragOver={(e) => {
                  if (draggedGroupId) e.preventDefault();
                }}
                onDrop={() => {
                  if (draggedGroupId) handleGroupDrop(group.id);
                }}
                className={`surface-card rounded-2xl overflow-hidden transition-opacity ${
                  draggedGroupId === group.id ? 'opacity-60' : ''
                }`}
              >
                {/* Group Header (Draggable for group reorder) */}
                <div
                  draggable={canEdit}
                  onDragStart={(e) => {
                    if (!canEdit) return;
                    e.stopPropagation();
                    setDraggedGroupId(group.id);
                  }}
                  onDragEnd={() => setDraggedGroupId(null)}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-elevated)]/65 border-b border-[var(--border-hairline)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {canEdit && (
                      <span
                        className="cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        title="Drag group to reorder WBS"
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                    )}
                    <span
                      className="w-3.5 h-3.5 rounded-sm shrink-0"
                      style={{ backgroundColor: group.color }}
                    />
                    <span className="font-mono-tabular text-xs font-semibold text-[var(--text-muted)]">
                      {gIdx + 1}.0
                    </span>
                    <h3 className="text-sm font-bold truncate">{group.name}</h3>
                    <span className="text-xs text-[var(--text-muted)] font-mono-tabular">
                      · {groupTasks.length} tasks
                    </span>
                    {groupDefaultManagers[group.id] && (
                      <span className="text-xs text-[var(--text-secondary)]">
                        · Default Mgr:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {groupDefaultManagers[group.id].name}
                        </strong>
                      </span>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setTaskModal({ mode: 'create', groupId: group.id, parentId: null })
                        }
                        className="btn-alive px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Task
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditGroup(group)}
                        className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        title="Edit Group"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteGroup(group)}
                        className="btn-alive p-1.5 rounded-lg hover:bg-red-600/15 text-[var(--text-muted)] hover:text-red-500"
                        title="Delete Group"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Group Table */}
                {visibleTasks.length === 0 ? (
                  <div
                    onDragOver={(e) => {
                      if (draggedTask && !draggedTask.parent_task_id) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (!draggedTask || draggedTask.parent_task_id) return;
                      e.stopPropagation();
                      handleTaskDropIntoEmptyGroup(group.id);
                    }}
                    className={`px-4 py-6 text-center text-xs text-[var(--text-muted)] transition-colors ${
                      draggedTask && !draggedTask.parent_task_id
                        ? 'bg-red-500/5 border-t border-dashed border-red-500/40'
                        : ''
                    }`}
                  >
                    {draggedTask && !draggedTask.parent_task_id
                      ? `Drop task here to move it into ${group.name}.`
                      : `No tasks in ${group.name} yet. Click “Add Task” to create one.`}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[820px]">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-muted)]">
                          {canEdit && <th className="py-2.5 pl-3 pr-1 w-7" aria-label="Reorder" />}
                          <th className="py-2.5 px-3 w-20">WBS</th>
                          <th className="py-2.5 px-3">Task Name</th>
                          <th className="py-2.5 px-3">Managers</th>
                          <th className="py-2.5 px-3">Assigned To</th>
                          <th className="py-2.5 px-3">Assigned Days</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                        {visibleTasks.map((task) => {
                          const isCollapsed = collapsedIds.has(task.id);
                          const isDragging = draggedTaskId === task.id;
                          const isDropAbove =
                            taskDropTarget?.taskId === task.id &&
                            taskDropTarget.position === 'above';
                          const isDropBelow =
                            taskDropTarget?.taskId === task.id &&
                            taskDropTarget.position === 'below';

                          return (
                            <tr
                              key={task.id}
                              draggable={canEdit}
                              onDragStart={(e) => {
                                if (!canEdit) return;
                                e.stopPropagation();
                                setDraggedGroupId(null);
                                setDraggedTaskId(task.id);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', task.id);
                              }}
                              onDragOver={(e) => {
                                if (!canEdit || !canDropTaskOn(draggedTask, task)) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position =
                                  e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                                if (
                                  taskDropTarget?.taskId !== task.id ||
                                  taskDropTarget.position !== position
                                ) {
                                  setTaskDropTarget({ taskId: task.id, position });
                                }
                              }}
                              onDrop={(e) => {
                                if (!canEdit || !canDropTaskOn(draggedTask, task)) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position =
                                  e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                                handleTaskDrop(task, position);
                              }}
                              onDragEnd={() => {
                                setDraggedTaskId(null);
                                setTaskDropTarget(null);
                              }}
                              className={`group/row hover:bg-[var(--bg-elevated)]/45 transition-colors ${
                                isDragging ? 'opacity-45' : ''
                              } ${isDropAbove ? 'border-t-2 border-t-red-500' : ''} ${
                                isDropBelow ? 'border-b-2 border-b-red-500' : ''
                              }`}
                            >
                              {canEdit && (
                                <td className="py-2.5 pl-3 pr-1 w-7">
                                  <span
                                    className="cursor-grab active:cursor-grabbing text-[var(--text-muted)]/60 group-hover/row:text-[var(--text-primary)] inline-flex items-center"
                                    title={
                                      task.parent_task_id
                                        ? 'Drag sub-task to reorder within its parent task'
                                        : 'Drag task to reorder WBS'
                                    }
                                  >
                                    <GripVertical className="w-3.5 h-3.5" />
                                  </span>
                                </td>
                              )}

                              <td className="py-2.5 px-3 font-mono-tabular text-[var(--text-muted)]">
                                {task.computed_wbs}
                              </td>

                              <td className="py-2.5 px-3">
                                <div
                                  className="flex items-center gap-1.5"
                                  style={{ paddingLeft: `${task.depth * 18}px` }}
                                >
                                  {task.has_children ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleCollapse(task.id);
                                      }}
                                      className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                                      title={isCollapsed ? 'Expand sub-tasks' : 'Collapse sub-tasks'}
                                    >
                                      {isCollapsed ? (
                                        <ChevronRight className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  ) : (
                                    <span className="w-4 inline-block shrink-0" />
                                  )}
                                  {canEdit ? (
                                    <button
                                      type="button"
                                      onClick={() => setNameTask(task)}
                                      title="Click to edit task name"
                                      className="btn-alive px-2 py-1 -mx-2 -my-1 rounded-lg hover:bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)] text-left cursor-pointer transition-colors"
                                    >
                                      {task.name}
                                    </button>
                                  ) : (
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {task.name}
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="py-2.5 px-3">
                                {canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => setManagersTask(task)}
                                    title="Click to edit managers"
                                    className="btn-alive px-2 py-1 -mx-2 -my-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer transition-colors"
                                  >
                                    <AvatarStack
                                      participants={task.managers || []}
                                      profileMap={profileMap}
                                    />
                                  </button>
                                ) : (
                                  <AvatarStack
                                    participants={task.managers || []}
                                    profileMap={profileMap}
                                  />
                                )}
                              </td>

                              <td className="py-2.5 px-3">
                                {(() => {
                                  const fullTeam = isTaskAssignedToFullTeam(task);
                                  const subteams = getTaskSubteams(task);
                                  const members = getTaskMemberAssignees(task);
                                  const content =
                                    !fullTeam && subteams.length === 0 && members.length === 0 ? (
                                      <span className="text-xs text-[var(--text-muted)]">
                                        Unassigned
                                      </span>
                                    ) : (
                                      <div className="flex flex-col gap-1">
                                        {fullTeam && (
                                          <span className="text-[11px] font-bold text-[var(--text-primary)]">
                                            Full Team
                                          </span>
                                        )}
                                        {subteams.length > 0 && (
                                          <span className="text-[11px] font-semibold text-[var(--text-primary)] dark:text-white">
                                            {subteams.join(' · ')}
                                          </span>
                                        )}
                                        {members.length > 0 && (
                                          <AvatarStack
                                            participants={members}
                                            profileMap={profileMap}
                                          />
                                        )}
                                      </div>
                                    );
                                  return canEdit ? (
                                    <button
                                      type="button"
                                      onClick={() => setAssigneesTask(task)}
                                      title="Click to edit assigned team, sub-teams, or members"
                                      className="btn-alive px-2 py-1 -mx-2 -my-1 rounded-lg hover:bg-[var(--bg-elevated)] text-left cursor-pointer transition-colors"
                                    >
                                      {content}
                                    </button>
                                  ) : (
                                    content
                                  );
                                })()}
                              </td>

                              <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                                {canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => setDaysTask(task)}
                                    title={`${formatTaskDaysVerbose(getTaskScheduledDates(task))} · Click to edit days`}
                                    className="btn-alive px-2 py-1 -mx-2 -my-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer transition-colors"
                                  >
                                    {formatTaskDaysSummary(task)}
                                  </button>
                                ) : (
                                  <span
                                    title={formatTaskDaysVerbose(getTaskScheduledDates(task))}
                                    className="text-[var(--text-secondary)]"
                                  >
                                    {formatTaskDaysSummary(task)}
                                  </span>
                                )}
                              </td>

                              <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular">
                                {canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => setStatusTask(task)}
                                    title="Click to edit status"
                                    className={`btn-alive px-2 py-1 -mx-2 -my-1 rounded-lg hover:bg-[var(--bg-elevated)] font-semibold transition-colors cursor-pointer ${
                                      task.status === 'done'
                                        ? 'text-emerald-500'
                                        : task.status === 'in_progress'
                                        ? 'text-amber-500'
                                        : 'text-red-500'
                                    }`}
                                  >
                                    {task.status === 'done'
                                      ? 'Done (100%)'
                                      : task.status === 'in_progress'
                                      ? `In Progress (${task.progress_percent}%)`
                                      : 'Not Started'}
                                  </button>
                                ) : (
                                  <span
                                    className={`font-semibold ${
                                      task.status === 'done'
                                        ? 'text-emerald-500'
                                        : task.status === 'in_progress'
                                        ? 'text-amber-500'
                                        : 'text-red-500'
                                    }`}
                                  >
                                    {task.status === 'done'
                                      ? 'Done (100%)'
                                      : task.status === 'in_progress'
                                      ? `In Progress (${task.progress_percent}%)`
                                      : 'Not Started'}
                                  </span>
                                )}
                              </td>

                              <td className="py-2.5 px-3">
                                <div className="flex items-center justify-end gap-1">
                                  {canEdit && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setTaskModal({
                                            mode: 'create',
                                            groupId: group.id,
                                            parentId: task.id,
                                          })
                                        }
                                        className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                        title="Add Sub-task"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDuplicateTask(task)}
                                        disabled={duplicatingTaskId === task.id}
                                        className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
                                        title="Duplicate Task"
                                      >
                                        <Copy className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                  {(canEdit || Boolean(task.notes?.trim())) && (
                                    <button
                                      type="button"
                                      onClick={() => setNotesTask(task)}
                                      className={`btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] ${
                                        task.notes ? 'text-amber-500' : 'text-[var(--text-muted)]'
                                      }`}
                                      title={canEdit ? 'View / Edit Notes' : 'View Notes'}
                                    >
                                      <StickyNote className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setActivityTask(task)}
                                    className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    title="Task Activity Log"
                                  >
                                    <History className="w-3.5 h-3.5" />
                                  </button>
                                  {canEdit && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setTaskModal({ mode: 'edit', groupId: group.id, task })
                                        }
                                        className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                        title="Edit Task"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteTask(task)}
                                        className="btn-alive p-1.5 rounded-lg hover:bg-red-600/15 text-[var(--text-muted)] hover:text-red-500"
                                        title="Delete Task"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Group Modal */}
      {groupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setGroupModal(null)}
        >
          <div
            className="w-full max-w-sm surface-card rounded-2xl p-6 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <h3 className="text-base font-bold">
                {groupModal.mode === 'create' ? 'New Task Group' : 'Edit Task Group'}
              </h3>
              <button
                type="button"
                onClick={() => setGroupModal(null)}
                className="p-1 text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={saveGroup} className="space-y-4 pt-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Drivetrain, Elevator, Programming"
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  Group Color
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setGroupColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-7 h-7 rounded-lg transition-transform ${
                        groupColor === c ? 'ring-2 ring-white scale-110' : ''
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    value={groupColor}
                    onChange={(e) => setGroupColor(e.target.value)}
                    className="w-9 h-8 rounded-lg cursor-pointer bg-transparent border-0"
                    title="Pick any custom color"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Default Task Manager
                </label>
                <CustomSelect
                  value={groupDefaultManagerId}
                  onChange={setGroupDefaultManagerId}
                  ariaLabel="Default Task Manager"
                  tone="elevated"
                  size="sm"
                  className="w-full"
                  options={[
                    { value: '', label: 'No default manager' },
                    ...seasonRoster.map((m) => ({
                      value: m.id,
                      label: m.name,
                      description:
                        m.lead_for && m.lead_for.length > 0
                          ? `Lead: ${m.lead_for.join(', ')}`
                          : m.subteams.length > 0
                          ? m.subteams.join(' · ')
                          : undefined,
                    })),
                  ]}
                />
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  {seasonRoster.length === 0
                    ? 'Add students to the season Team Members list to pick a default manager.'
                    : 'New tasks created in this group will automatically default to this manager.'}
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setGroupModal(null)}
                  className="btn-alive px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingGroup}
                  className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                >
                  {savingGroup ? 'Saving...' : 'Save Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Create/Edit Modal */}
      {taskModal && (
        <TaskFormModal
          mode={taskModal.mode}
          initialTask={taskModal.task || null}
          defaultGroupId={taskModal.groupId}
          defaultParentTaskId={taskModal.parentId || null}
          groups={sortedGroups}
          groupDefaultManagers={groupDefaultManagers}
          weeks={weeks}
          allTasks={allComputedTasks}
          subteamOptions={subteamOptions}
          seasonRoster={seasonRoster}
          currentUser={currentUser}
          onSave={handleSaveTask}
          onClose={() => setTaskModal(null)}
        />
      )}

      {/* Task Popups */}
      {nameTask && (
        <TaskNamePopup
          task={nameTask}
          onSaveName={handleSaveName}
          onClose={() => setNameTask(null)}
        />
      )}
      {managersTask && (
        <TaskManagersPopup
          task={managersTask}
          subteamOptions={subteamOptions}
          currentUser={currentUser}
          seasonRoster={seasonRoster}
          onSaveManagers={handleSaveManagers}
          onClose={() => setManagersTask(null)}
        />
      )}
      {assigneesTask && (
        <TaskAssigneesPopup
          task={assigneesTask}
          subteamOptions={subteamOptions}
          currentUser={currentUser}
          seasonRoster={seasonRoster}
          onSaveAssignees={handleSaveAssignees}
          onClose={() => setAssigneesTask(null)}
        />
      )}
      {daysTask && (
        <TaskDaysPopup
          task={daysTask}
          weeks={weeks}
          onSaveDays={handleSaveDays}
          onClose={() => setDaysTask(null)}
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
      {statusTask && (
        <TaskStatusPopup
          task={statusTask}
          onSaveStatus={handleSaveQuickStatus}
          onClose={() => setStatusTask(null)}
        />
      )}
      {activityTask && (
        <TaskActivityPopup
          task={activityTask}
          logs={activityLogs}
          onClose={() => setActivityTask(null)}
        />
      )}
    </div>
  );
};
