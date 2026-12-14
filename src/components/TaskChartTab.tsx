import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  GripVertical,
  History,
  MessageSquare,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  getTaskMemberAssignees,
  getTaskSubteams,
  isTaskAssignedToFullTeam,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import {
  formatTaskDaysSummary,
  formatTaskDaysVerbose,
  getTaskScheduledDates,
  getVisibleTasksInGroup,
} from '../lib/wbs';
import type {
  ActivityLog,
  ColumnKey,
  ComputedTask,
  GanttWeek,
  ParticipantRef,
  Profile,
  Season,
  TaskGroup,
} from '../types/taskcat';
import { AvatarStack } from './AvatarChip';
import { TaskFormModal, type TaskFormPayload } from './TaskFormModal';
import {
  MemberProfilePopup,
  TaskActivityPopup,
  TaskChatPopup,
  TaskNotesPopup,
} from './TaskPopups';

interface TaskChartTabProps {
  season: Season;
  groups: TaskGroup[];
  weeks: GanttWeek[];
  subteamOptions: string[];
  computedByGroup: Map<string, ComputedTask[]>;
  allComputedTasks: ComputedTask[];
  profiles: Profile[];
  profileMap: Map<string, Profile>;
  currentUser: Profile;
  activityLogs: ActivityLog[];
  chatCountByTaskId?: Map<string, number>;
  onRefreshData: () => Promise<void>;
}

const COLOR_PRESETS = ['#DC2626', '#EA580C', '#D97706', '#16A34A', '#2563EB', '#7C3AED', '#DB2777'];

export const TaskChartTab: React.FC<TaskChartTabProps> = ({
  season,
  groups,
  weeks,
  subteamOptions,
  computedByGroup,
  allComputedTasks,
  profiles,
  profileMap,
  currentUser,
  activityLogs,
  chatCountByTaskId,
  onRefreshData,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null);

  // Group Modal state
  const [groupModal, setGroupModal] = useState<{ mode: 'create' | 'edit'; group?: TaskGroup } | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupColor, setGroupColor] = useState('#DC2626');
  const [savingGroup, setSavingGroup] = useState(false);

  // Task Form Modal state
  const [taskModal, setTaskModal] = useState<{
    mode: 'create' | 'edit';
    groupId: string;
    parentId?: string | null;
    task?: ComputedTask;
  } | null>(null);

  // Popups
  const [notesTask, setNotesTask] = useState<ComputedTask | null>(null);
  const [chatTask, setChatTask] = useState<ComputedTask | null>(null);
  const [activityTask, setActivityTask] = useState<ComputedTask | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRef | null>(null);

  const visibleCols = new Set<ColumnKey>(
    season.visible_columns?.length
      ? season.visible_columns
      : ['wbs', 'name', 'managers', 'assignees', 'start_date', 'end_date', 'status'],
  );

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
    setGroupModal({ mode: 'create' });
  };

  const openEditGroup = (group: TaskGroup) => {
    setGroupName(group.name);
    setGroupColor(group.color);
    setGroupModal({ mode: 'edit', group });
  };

  const saveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || !groupModal) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSavingGroup(true);
    try {
      if (groupModal.mode === 'create') {
        const nextOrder = sortedGroups.length;
        await supabase.from('task_groups').insert({
          season_id: season.id,
          name: groupName.trim(),
          color: groupColor,
          sort_order: nextOrder,
        });
        await logAction('group_created', `Created task group "${groupName.trim()}"`);
      } else if (groupModal.group) {
        await supabase
          .from('task_groups')
          .update({ name: groupName.trim(), color: groupColor })
          .eq('id', groupModal.group.id);
        await logAction('group_updated', `Updated task group "${groupName.trim()}"`);
      }
      setGroupModal(null);
      await onRefreshData();
    } finally {
      setSavingGroup(false);
    }
  };

  const deleteGroup = async (group: TaskGroup) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('task_groups').delete().eq('id', group.id);
    await logAction('group_deleted', `Deleted task group "${group.name}"`);
    await onRefreshData();
  };

  const handleGroupDrop = async (targetGroupId: string) => {
    if (!draggedGroupId || draggedGroupId === targetGroupId) {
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

  /* Task CRUD */
  const handleSaveTask = async (payload: TaskFormPayload) => {
    const supabase = getSupabaseClient();
    if (!supabase || !taskModal) return;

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

  const handleSaveNotes = async (notes: string) => {
    if (!notesTask) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase
      .from('tasks')
      .update({ notes, updated_at: new Date().toISOString() })
      .eq('id', notesTask.id);
    await logAction('task_notes_updated', `Updated notes on ${notesTask.computed_wbs} ${notesTask.name}`, notesTask.id);
    await onRefreshData();
  };

  const handleDeleteTask = async (task: ComputedTask) => {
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
            Drag task groups to reorder WBS numbering · Expand or collapse nested sub-tasks anytime.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateGroup}
          className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Task Group
        </button>
      </div>

      {sortedGroups.length === 0 ? (
        <div className="surface-card rounded-2xl p-12 text-center">
          <h3 className="text-base font-bold mb-1">No task groups yet</h3>
          <p className="text-xs text-[var(--text-secondary)] mb-5">
            Create your first subsystem group (e.g. Drivetrain, Intake, Controls, Business) to start
            adding tasks.
          </p>
          <button
            type="button"
            onClick={openCreateGroup}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Create First Task Group
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {sortedGroups.map((group, gIdx) => {
            const groupTasks = computedByGroup.get(group.id) || [];
            const visibleTasks = getVisibleTasksInGroup(groupTasks, collapsedIds);

            return (
              <div
                key={group.id}
                draggable
                onDragStart={() => setDraggedGroupId(group.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleGroupDrop(group.id)}
                className={`surface-card rounded-2xl overflow-hidden transition-opacity ${
                  draggedGroupId === group.id ? 'opacity-60' : ''
                }`}
              >
                {/* Group Header */}
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-elevated)]/65 border-b border-[var(--border-hairline)]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      title="Drag group to reorder WBS"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>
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
                  </div>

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
                </div>

                {/* Group Table */}
                {visibleTasks.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                    No tasks in {group.name} yet. Click “Add Task” to create one.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[820px]">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-muted)]">
                          {visibleCols.has('wbs') && <th className="py-2.5 px-3 w-20">WBS</th>}
                          {visibleCols.has('name') && <th className="py-2.5 px-3">Task Name</th>}
                          {visibleCols.has('managers') && <th className="py-2.5 px-3">Managers</th>}
                          {visibleCols.has('assignees') && <th className="py-2.5 px-3">Assigned To</th>}
                          {(visibleCols.has('start_date') || visibleCols.has('end_date')) && (
                            <th className="py-2.5 px-3">Assigned Days</th>
                          )}
                          {visibleCols.has('status') && <th className="py-2.5 px-3">Status</th>}
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                        {visibleTasks.map((task) => {
                          const isCollapsed = collapsedIds.has(task.id);
                          return (
                            <tr
                              key={task.id}
                              className="hover:bg-[var(--bg-elevated)]/45 transition-colors"
                            >
                              {visibleCols.has('wbs') && (
                                <td className="py-2.5 px-3 font-mono-tabular text-[var(--text-muted)]">
                                  {task.computed_wbs}
                                </td>
                              )}

                              {visibleCols.has('name') && (
                                <td className="py-2.5 px-3">
                                  <div
                                    className="flex items-center gap-1.5"
                                    style={{ paddingLeft: `${task.depth * 18}px` }}
                                  >
                                    {task.has_children ? (
                                      <button
                                        type="button"
                                        onClick={() => toggleCollapse(task.id)}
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
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {task.name}
                                    </span>
                                  </div>
                                </td>
                              )}

                              {visibleCols.has('managers') && (
                                <td className="py-2.5 px-3">
                                  <AvatarStack
                                    participants={task.managers || []}
                                    profileMap={profileMap}
                                    onSelectParticipant={setSelectedParticipant}
                                  />
                                </td>
                              )}

                              {visibleCols.has('assignees') && (
                                <td className="py-2.5 px-3">
                                  {(() => {
                                    const fullTeam = isTaskAssignedToFullTeam(task);
                                    const subteams = getTaskSubteams(task);
                                    const members = getTaskMemberAssignees(task);
                                    if (!fullTeam && subteams.length === 0 && members.length === 0) {
                                      return (
                                        <span className="text-xs text-[var(--text-muted)]">
                                          Unassigned
                                        </span>
                                      );
                                    }
                                    return (
                                      <div className="flex flex-col gap-1">
                                        {fullTeam && (
                                          <span className="text-[11px] font-bold text-[var(--text-primary)]">
                                            Full Team
                                          </span>
                                        )}
                                        {subteams.length > 0 && (
                                          <span className="text-[11px] font-semibold text-red-500">
                                            {subteams.join(' · ')}
                                          </span>
                                        )}
                                        {members.length > 0 && (
                                          <AvatarStack
                                            participants={members}
                                            profileMap={profileMap}
                                            onSelectParticipant={setSelectedParticipant}
                                          />
                                        )}
                                      </div>
                                    );
                                  })()}
                                </td>
                              )}

                              {(visibleCols.has('start_date') || visibleCols.has('end_date')) && (
                                <td
                                  className="py-2.5 px-3 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap"
                                  title={formatTaskDaysVerbose(getTaskScheduledDates(task))}
                                >
                                  {formatTaskDaysSummary(task)}
                                </td>
                              )}

                              {visibleCols.has('status') && (
                                <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular">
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
                                </td>
                              )}

                              <td className="py-2.5 px-3">
                                <div className="flex items-center justify-end gap-1">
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
                                    onClick={() => setNotesTask(task)}
                                    className={`btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] ${
                                      task.notes ? 'text-amber-500' : 'text-[var(--text-muted)]'
                                    }`}
                                    title="View / Edit Notes"
                                  >
                                    <StickyNote className="w-3.5 h-3.5" />
                                  </button>
                                  {(() => {
                                    const chatCount = chatCountByTaskId?.get(task.id) || 0;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => setChatTask(task)}
                                        className={`btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] ${
                                          chatCount > 0
                                            ? 'text-red-500'
                                            : 'text-[var(--text-muted)] hover:text-red-500'
                                        }`}
                                        title={
                                          chatCount > 0
                                            ? `Task Chat (${chatCount} ${chatCount === 1 ? 'message' : 'messages'})`
                                            : 'Task Chat'
                                        }
                                      >
                                        <MessageSquare className="w-3.5 h-3.5" />
                                      </button>
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    onClick={() => setActivityTask(task)}
                                    className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    title="Task Activity Log"
                                  >
                                    <History className="w-3.5 h-3.5" />
                                  </button>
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
          weeks={weeks}
          subteamOptions={subteamOptions}
          currentUser={currentUser}
          profiles={profiles}
          onSave={handleSaveTask}
          onClose={() => setTaskModal(null)}
        />
      )}

      {/* Task Popups */}
      {notesTask && (
        <TaskNotesPopup
          task={notesTask}
          onSaveNotes={handleSaveNotes}
          onClose={() => setNotesTask(null)}
        />
      )}
      {chatTask && (
        <TaskChatPopup
          task={chatTask}
          currentUser={currentUser}
          profiles={profiles}
          allSeasonTasks={allComputedTasks}
          onSelectParticipant={setSelectedParticipant}
          onMessageSent={() => {
            void onRefreshData();
          }}
          onClose={() => setChatTask(null)}
        />
      )}
      {activityTask && (
        <TaskActivityPopup
          task={activityTask}
          logs={activityLogs}
          onClose={() => setActivityTask(null)}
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
