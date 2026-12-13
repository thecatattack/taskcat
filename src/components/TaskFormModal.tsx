import React, { useRef, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import type { ComputedTask, ParticipantRef, Profile, TaskGroup, TaskStatus } from '../types/taskcat';
import { ParticipantPicker } from './ParticipantPicker';

export interface TaskFormPayload {
  group_id: string;
  parent_task_id: string | null;
  name: string;
  notes: string;
  managers: ParticipantRef[];
  assignees: ParticipantRef[];
  start_date: string | null;
  end_date: string | null;
  status: TaskStatus;
  progress_percent: number;
  dependencies: string[];
}

interface TaskFormModalProps {
  mode: 'create' | 'edit';
  initialTask?: ComputedTask | null;
  defaultGroupId: string;
  defaultParentTaskId?: string | null;
  groups: TaskGroup[];
  allSeasonTasks: ComputedTask[];
  currentUser: Profile;
  profiles: Profile[];
  onSave: (payload: TaskFormPayload) => Promise<void>;
  onClose: () => void;
}

export const TaskFormModal: React.FC<TaskFormModalProps> = ({
  mode,
  initialTask,
  defaultGroupId,
  defaultParentTaskId = null,
  groups,
  allSeasonTasks,
  currentUser,
  profiles,
  onSave,
  onClose,
}) => {
  const [groupId, setGroupId] = useState(initialTask?.group_id || defaultGroupId);
  const [name, setName] = useState(initialTask?.name || '');
  const [notes, setNotes] = useState(initialTask?.notes || '');
  const [managers, setManagers] = useState<ParticipantRef[]>(initialTask?.managers || []);
  const [assignees, setAssignees] = useState<ParticipantRef[]>(initialTask?.assignees || []);
  const [startDate, setStartDate] = useState(initialTask?.start_date || '');
  const [endDate, setEndDate] = useState(initialTask?.end_date || '');
  const [status, setStatus] = useState<TaskStatus>(initialTask?.status || 'not_started');
  const [progress, setProgress] = useState<number>(
    initialTask?.status === 'done'
      ? 100
      : initialTask?.status === 'in_progress'
      ? initialTask.progress_percent
      : 0,
  );
  const [dependencies, setDependencies] = useState<string[]>(initialTask?.dependencies || []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLInputElement | null>(null);

  const openPicker = (ref: React.RefObject<HTMLInputElement | null>) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if ('showPicker' in el && typeof el.showPicker === 'function') {
      try {
        el.showPicker();
      } catch {
        // Fallback already focused
      }
    }
  };

  const handleStatusChange = (next: TaskStatus) => {
    setStatus(next);
    if (next === 'not_started') setProgress(0);
    if (next === 'done') setProgress(100);
    if (next === 'in_progress' && (progress === 0 || progress === 100)) setProgress(50);
  };

  const toggleDependency = (taskId: string) => {
    setDependencies((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Task name is required.');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setError('End date cannot be earlier than start date.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        group_id: groupId,
        parent_task_id: mode === 'edit' ? initialTask?.parent_task_id || null : defaultParentTaskId,
        name: name.trim(),
        notes: notes.trim(),
        managers,
        assignees,
        start_date: startDate || null,
        end_date: endDate || null,
        status,
        progress_percent:
          status === 'done' ? 100 : status === 'not_started' ? 0 : Math.min(99, Math.max(1, progress)),
        dependencies,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save task.');
    } finally {
      setSaving(false);
    }
  };

  const availableDeps = allSeasonTasks.filter((t) => t.id !== initialTask?.id);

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
              <select
                value={groupId}
                disabled={Boolean(defaultParentTaskId)}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 disabled:opacity-60"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Dates with Calendar Icon Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Start Date
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={startRef}
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-red-500"
                />
                <button
                  type="button"
                  onClick={() => openPicker(startRef)}
                  className="btn-alive p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-red-500"
                  title="Pick start date"
                >
                  <Calendar className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                End Date
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={endRef}
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-red-500"
                />
                <button
                  type="button"
                  onClick={() => openPicker(endRef)}
                  className="btn-alive p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-red-500"
                  title="Pick end date"
                >
                  <Calendar className="w-4 h-4" />
                </button>
              </div>
            </div>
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

          {/* Managers & Assignees */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ParticipantPicker
              label="Task Manager(s)"
              selected={managers}
              currentUser={currentUser}
              profiles={profiles}
              onChange={setManagers}
            />
            <ParticipantPicker
              label="Assigned To"
              selected={assignees}
              currentUser={currentUser}
              profiles={profiles}
              onChange={setAssignees}
            />
          </div>

          {/* Dependencies */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              Dependencies (Tasks that must finish before this task)
            </label>
            {availableDeps.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No other tasks in this season yet.</p>
            ) : (
              <div className="max-h-32 overflow-y-auto p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {availableDeps.map((t) => (
                  <label
                    key={t.id}
                    className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-surface)] text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={dependencies.includes(t.id)}
                      onChange={() => toggleDependency(t.id)}
                      className="accent-red-600 rounded"
                    />
                    <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                      {t.computed_wbs}
                    </span>
                    <span className="truncate">{t.name}</span>
                  </label>
                ))}
              </div>
            )}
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
