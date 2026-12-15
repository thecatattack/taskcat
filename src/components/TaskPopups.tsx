import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Crown,
  History,
  Layers,
  Plus,
  StickyNote,
  Type,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { seasonMemberToParticipant } from '../lib/roster';
import {
  DEFAULT_SUBTEAMS,
  FULL_TEAM_LABEL,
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
  formatISODate,
  formatShortDate,
  formatTaskDaysSummary,
  formatTaskDaysVerbose,
  formatTimestamp,
  getTaskScheduledDates,
  getWeekdayLetter,
  normalizeDateList,
  parseISODate,
} from '../lib/wbs';
import type {
  ActivityLog,
  ComputedTask,
  GanttWeek,
  ParticipantRef,
  Profile,
  SeasonMember,
  TaskStatus,
} from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { ParticipantPicker } from './ParticipantPicker';

/* 1. Quick Name Editor Popup */
export const TaskNamePopup: React.FC<{
  task: ComputedTask;
  onSaveName: (name: string) => Promise<void>;
  onClose: () => void;
}> = ({ task, onSaveName, onClose }) => {
  const [name, setName] = useState(task.name || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setSaving(true);
    try {
      await onSaveName(clean);
      onClose();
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
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <Type className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">Edit Task Name · {task.computed_wbs}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="pt-4 space-y-4">
          <input
            type="text"
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter task name"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Name'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* 2. Quick Managers Editor Popup */
export const TaskManagersPopup: React.FC<{
  task: ComputedTask;
  subteamOptions?: string[];
  currentUser: Profile;
  seasonRoster: SeasonMember[];
  onSaveManagers: (managers: ParticipantRef[]) => Promise<void>;
  onClose: () => void;
}> = ({ task, subteamOptions = DEFAULT_SUBTEAMS, currentUser, seasonRoster, onSaveManagers, onClose }) => {
  const [managers, setManagers] = useState<ParticipantRef[]>(task.managers || []);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveManagers(managers);
      onClose();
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
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <UserCheck className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Managers · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-4">
          <ParticipantPicker
            label="Task Manager(s)"
            selected={managers}
            currentUser={currentUser}
            roster={seasonRoster}
            subteamOptions={subteamOptions}
            onChange={setManagers}
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Managers'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* 3. Quick Assigned To Editor Popup */
export const TaskAssigneesPopup: React.FC<{
  task: ComputedTask;
  subteamOptions?: string[];
  currentUser: Profile;
  seasonRoster: SeasonMember[];
  onSaveAssignees: (assignees: ParticipantRef[]) => Promise<void>;
  onClose: () => void;
}> = ({
  task,
  subteamOptions = DEFAULT_SUBTEAMS,
  currentUser,
  seasonRoster,
  onSaveAssignees,
  onClose,
}) => {
  const [assignFullTeam, setAssignFullTeam] = useState<boolean>(() =>
    isTaskAssignedToFullTeam(task),
  );
  const [selectedSubteams, setSelectedSubteams] = useState<string[]>(() =>
    getTaskSubteams(task),
  );
  const [members, setMembers] = useState<ParticipantRef[]>(() =>
    getTaskMemberAssignees(task),
  );
  const [saving, setSaving] = useState(false);

  const mergedSubteamChoices = useMemo(
    () => normalizeSubteamList([...subteamOptions, ...selectedSubteams]),
    [subteamOptions, selectedSubteams],
  );

  const toggleSubteam = (subteamName: string) => {
    setSelectedSubteams((prev) =>
      prev.includes(subteamName)
        ? prev.filter((s) => s !== subteamName)
        : [...prev, subteamName],
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const combined: ParticipantRef[] = [
        ...(assignFullTeam ? [makeFullTeamParticipant()] : []),
        ...selectedSubteams.map(makeSubteamParticipant),
        ...members,
      ];
      await onSaveAssignees(combined);
      onClose();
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
        className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Assigned To · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-4">
          <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-hairline)]">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-red-500" />
                  Full Team (Everyone in Season)
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Includes every active member in this season.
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

          <ParticipantPicker
            label="Assigned Members"
            selected={members}
            currentUser={currentUser}
            roster={seasonRoster}
            subteamOptions={subteamOptions}
            onChange={setMembers}
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Assignees'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* 4. Quick Assigned Days Editor Popup */
export const TaskDaysPopup: React.FC<{
  task: ComputedTask;
  weeks: GanttWeek[];
  onSaveDays: (dates: string[]) => Promise<void>;
  onClose: () => void;
}> = ({ task, weeks, onSaveDays, onClose }) => {
  const [selectedDates, setSelectedDates] = useState<string[]>(() =>
    getTaskScheduledDates(task),
  );
  const [customDate, setCustomDate] = useState('');
  const [saving, setSaving] = useState(false);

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

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveDays(normalizeDateList(selectedDates));
      onClose();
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
        className="w-full max-w-2xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <Calendar className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Assigned Days · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
              {selectedDates.length} {selectedDates.length === 1 ? 'day' : 'days'} selected
            </span>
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

          {weekRows.length > 0 && (
            <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
              {weekRows.map(({ week, days }) => {
                const allSelected = days.every((d) => selectedSet.has(d.dateStr));
                return (
                  <div
                    key={week.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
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
                        return (
                          <button
                            key={d.dateStr}
                            type="button"
                            onClick={() => toggleDate(d.dateStr)}
                            title={`${d.letter} · ${formatShortDate(d.dateStr)} (${d.dateStr})`}
                            className={`btn-alive w-8 h-9 rounded-lg border flex flex-col items-center justify-center leading-none transition-colors ${
                              active
                                ? 'bg-red-600 text-white border-red-600 shadow-sm'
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

                    <button
                      type="button"
                      onClick={() => toggleWholeWeek(days)}
                      className={`btn-alive px-2 py-1 rounded-lg border text-[10px] font-semibold shrink-0 self-start sm:self-center ${
                        allSelected
                          ? 'bg-red-600/15 border-red-500 text-red-500'
                          : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {allSelected ? 'None' : 'All'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <span className="text-[11px] text-[var(--text-muted)]">Custom date:</span>
            <input
              type="date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
            />
            <button
              type="button"
              onClick={addCustomDate}
              disabled={!customDate}
              className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-45"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Day
            </button>
          </div>

          {extraCustomDates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[11px] text-[var(--text-muted)]">Extra dates:</span>
              {extraCustomDates.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDate(d)}
                  className="btn-alive px-2 py-0.5 rounded-lg bg-red-600 text-white text-[11px] font-mono-tabular inline-flex items-center gap-1"
                  title="Click to remove"
                >
                  <span>
                    {getWeekdayLetter(d)} {formatShortDate(d)}
                  </span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          )}

          <p className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
            {selectedDates.length > 0
              ? formatTaskDaysVerbose(selectedDates)
              : 'Select any individual days above.'}
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Days'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* 5. Task Notes Popup */
export const TaskNotesPopup: React.FC<{
  task: ComputedTask;
  readOnly?: boolean;
  onSaveNotes: (notes: string) => Promise<void>;
  onClose: () => void;
}> = ({ task, readOnly = false, onSaveNotes, onClose }) => {
  const [notes, setNotes] = useState(task.notes || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (readOnly) return;
    setSaving(true);
    try {
      await onSaveNotes(notes);
      onClose();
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
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <StickyNote className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Notes · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          rows={6}
          value={notes}
          readOnly={readOnly}
          onChange={(e) => {
            if (!readOnly) setNotes(e.target.value);
          }}
          placeholder={
            readOnly
              ? 'No notes written for this task.'
              : 'Write build notes, part links, or inspection checklists...'
          }
          className={`w-full mt-4 px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none resize-none ${
            readOnly ? 'cursor-default text-[var(--text-secondary)]' : 'focus:border-red-500'
          }`}
        />

        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
          >
            Close
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              {saving ? 'Saving...' : 'Save Notes'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/* 6. Quick Status Editor Popup */
export const TaskStatusPopup: React.FC<{
  task: ComputedTask;
  onSaveStatus: (status: TaskStatus, progressPercent: number) => Promise<void>;
  onClose: () => void;
}> = ({ task, onSaveStatus, onClose }) => {
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [progress, setProgress] = useState<number>(
    task.status === 'done'
      ? 100
      : task.status === 'in_progress'
      ? Math.min(99, Math.max(1, task.progress_percent || 50))
      : 0,
  );
  const [saving, setSaving] = useState(false);

  const handleSelectStatus = (next: TaskStatus) => {
    setStatus(next);
    if (next === 'not_started') setProgress(0);
    if (next === 'done') setProgress(100);
    if (next === 'in_progress' && (progress <= 0 || progress >= 100)) setProgress(50);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const normalizedProgress =
        status === 'done' ? 100 : status === 'not_started' ? 0 : Math.min(99, Math.max(1, progress));
      await onSaveStatus(status, normalizedProgress);
      onClose();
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
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Status · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="pt-4 space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => handleSelectStatus('not_started')}
              className={`btn-alive py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                status === 'not_started'
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
              }`}
            >
              Not Started
            </button>
            <button
              type="button"
              onClick={() => handleSelectStatus('in_progress')}
              className={`btn-alive py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                status === 'in_progress'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-amber-500'
              }`}
            >
              In Progress
            </button>
            <button
              type="button"
              onClick={() => handleSelectStatus('done')}
              className={`btn-alive py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                status === 'done'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-emerald-500'
              }`}
            >
              Done
            </button>
          </div>

          {status === 'in_progress' && (
            <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  Completion %
                </span>
                <div className="flex items-center gap-1.5">
                  {[25, 50, 75].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setProgress(preset)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono-tabular font-semibold border transition-colors ${
                        progress === preset
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-amber-500'
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={1}
                  max={99}
                  value={progress}
                  onChange={(e) => setProgress(Number(e.target.value))}
                  className="flex-1 accent-amber-600"
                />
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={progress}
                  onChange={(e) =>
                    setProgress(Math.min(99, Math.max(1, Number(e.target.value) || 1)))
                  }
                  className="w-16 px-2 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-center"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="btn-alive px-3.5 py-1.5 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Status'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* 7. Per-Task Activity Log Popup */
export const TaskActivityPopup: React.FC<{
  task: ComputedTask;
  logs: ActivityLog[];
  onClose: () => void;
}> = ({ task, logs, onClose }) => {
  const filtered = logs.filter((l) => l.task_id === task.id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-red-500 shrink-0" />
            <h3 className="text-sm font-bold truncate">
              Activity · {task.computed_wbs} {task.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 overflow-y-auto space-y-2.5 pr-1">
          {filtered.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">
              No recorded activity for this task yet.
            </p>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold">{item.actor_name}</span>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {formatTimestamp(item.created_at)}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{item.summary}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* 8. Full Member Profile Popup (triggered by clicking avatar circles) */
export const MemberProfilePopup: React.FC<{
  participant: ParticipantRef;
  profileMap: Map<string, Profile>;
  seasonTasks: ComputedTask[];
  seasonRoster?: SeasonMember[];
  onClose: () => void;
}> = ({ participant, profileMap, seasonTasks, seasonRoster = [], onClose }) => {
  const fullProfile = !participant.is_manual ? profileMap.get(participant.id) : undefined;
  const rosterEntry = seasonRoster.find(
    (m) =>
      m.id === participant.id ||
      m.profile_id === participant.id ||
      m.name.toLowerCase() === participant.name.toLowerCase(),
  );
  const displayName = rosterEntry?.name || fullProfile?.display_name || participant.name;
  const memberSubteams = rosterEntry?.subteams || [];
  const memberLeadFor = rosterEntry?.lead_for || [];
  const managed = seasonTasks.filter((t) =>
    (t.managers || []).some((m) => m.id === participant.id),
  );
  const assigned = seasonTasks.filter((t) =>
    (t.assignees || []).some((a) => a.id === participant.id),
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3.5">
            <AvatarCircle participant={participant} profileMap={profileMap} size="lg" />
            <div>
              <h3 className="text-base font-bold">{displayName}</h3>
              {memberLeadFor.length > 0 && (
                <p className="text-[11px] font-semibold text-amber-500 mt-0.5">
                  Lead: {memberLeadFor.join(', ')}
                </p>
              )}
              {memberSubteams.length > 0 ? (
                <p className="text-xs font-semibold text-[var(--text-primary)] dark:text-white mt-0.5">
                  {memberSubteams.join(' · ')}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  Season Team Member
                </p>
              )}
              <p className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono-tabular">
                Managing {managed.length} · Assigned {assigned.length}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-3 max-h-64 overflow-y-auto">
          <div>
            <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              Season Involvement
            </h4>
            {managed.length === 0 && assigned.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No tasks in this season.</p>
            ) : (
              <div className="space-y-1.5">
                {[...managed, ...assigned.filter((a) => !managed.some((m) => m.id === a.id))].map(
                  (t) => {
                    const isMgr = managed.some((m) => m.id === t.id);
                    const isAss = assigned.some((a) => a.id === t.id);
                    return (
                      <div
                        key={t.id}
                        className="px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                              {t.computed_wbs}
                            </span>
                            <span className="font-medium break-words min-w-0">{t.name}</span>
                          </div>
                          <span className="text-[11px] font-semibold text-[var(--text-secondary)] shrink-0">
                            {isMgr && isAss ? 'Mgr & Assignee' : isMgr ? 'Manager' : 'Assignee'}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono-tabular break-words">
                          {formatTaskDaysSummary(t)}
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* 9. Clickable Sub-Team / Full Team Name List */
export const ClickableSubteamNames: React.FC<{
  subteams: string[];
  fullTeam?: boolean;
  fullTeamLabel?: string;
  onSelectSubteam: (subteamName: string) => void;
}> = ({
  subteams,
  fullTeam = false,
  fullTeamLabel = FULL_TEAM_LABEL,
  onSelectSubteam,
}) => {
  if (!fullTeam && subteams.length === 0) return null;

  return (
    <div className="space-y-0.5">
      {fullTeam && (
        <div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectSubteam(FULL_TEAM_LABEL);
            }}
            title="Click to view all students in Full Team"
            className="text-[11px] font-bold text-[var(--text-primary)] hover:text-red-500 hover:underline transition-colors text-left cursor-pointer"
          >
            {fullTeamLabel}
          </button>
        </div>
      )}
      {subteams.length > 0 && (
        <div className="flex flex-wrap items-center gap-y-0.5 text-[11px] font-semibold text-[var(--text-primary)] dark:text-white">
          {subteams.map((st, idx) => (
            <React.Fragment key={st}>
              {idx > 0 && (
                <span className="text-[var(--text-muted)] mx-1 select-none">·</span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSubteam(st);
                }}
                title={`Click to view students in ${st}`}
                className="hover:text-red-500 dark:hover:text-red-400 hover:underline transition-colors cursor-pointer text-left"
              >
                {st}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

/* 10. Sub-Team Students Popup (triggered by clicking an assigned sub-team name) */
export const SubteamMembersPopup: React.FC<{
  subteamName: string;
  seasonRoster?: SeasonMember[];
  profileMap: Map<string, Profile>;
  onSelectMember?: (participant: ParticipantRef) => void;
  onClose: () => void;
}> = ({
  subteamName,
  seasonRoster = [],
  profileMap,
  onSelectMember,
  onClose,
}) => {
  const isFullTeam = subteamName.toLowerCase() === FULL_TEAM_LABEL.toLowerCase();
  const isLeadsSubteam = subteamName.toLowerCase() === 'leads';

  const matchingMembers = useMemo(() => {
    const key = subteamName.toLowerCase();
    const list = isFullTeam
      ? [...seasonRoster]
      : seasonRoster.filter(
          (m) =>
            (m.subteams || []).some((st) => st.toLowerCase() === key) ||
            (m.lead_for || []).some((lf) => lf.toLowerCase() === key) ||
            (isLeadsSubteam && (m.lead_for?.length || 0) > 0),
        );

    return list.sort((a, b) => {
      const aLead = (a.lead_for || []).some((lf) =>
        isFullTeam || isLeadsSubteam ? true : lf.toLowerCase() === key,
      );
      const bLead = (b.lead_for || []).some((lf) =>
        isFullTeam || isLeadsSubteam ? true : lf.toLowerCase() === key,
      );
      if (aLead !== bLead) return aLead ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [seasonRoster, subteamName, isFullTeam, isLeadsSubteam]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-600/15 border border-red-600/30 text-red-500 flex items-center justify-center shrink-0">
              {isFullTeam ? (
                <Users className="w-5 h-5" />
              ) : (
                <Layers className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-base font-bold">{subteamName}</h3>
              <p className="text-xs font-mono-tabular text-[var(--text-muted)]">
                {matchingMembers.length}{' '}
                {matchingMembers.length === 1 ? 'student' : 'students'} in this{' '}
                {isFullTeam ? 'season' : 'sub-team'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 overflow-y-auto space-y-2 pr-1">
          {matchingMembers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No students are assigned to <strong>{subteamName}</strong> in this season’s roster yet.
            </div>
          ) : (
            matchingMembers.map((m) => {
              const leadRoles = m.lead_for || [];
              const isLeadForThis = leadRoles.some(
                (lf) =>
                  isFullTeam ||
                  isLeadsSubteam ||
                  lf.toLowerCase() === subteamName.toLowerCase(),
              );
              const participant = seasonMemberToParticipant(m);
              const content = (
                <>
                  <AvatarCircle
                    participant={participant}
                    profileMap={profileMap}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                        {m.name}
                      </span>
                      {isLeadForThis && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-500 text-[10px] font-semibold shrink-0">
                          <Crown className="w-2.5 h-2.5" />
                          {leadRoles.join(', ')}
                        </span>
                      )}
                    </div>
                    {m.subteams.length > 0 && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {m.subteams.join(' · ')}
                      </div>
                    )}
                  </div>
                </>
              );

              if (onSelectMember) {
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectMember(participant)}
                    title={`Click to view ${m.name}'s profile`}
                    className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500/60 flex items-center gap-3 transition-colors"
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div
                  key={m.id}
                  className="px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex items-center gap-3"
                >
                  {content}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

