import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  KeyRound,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_SUBTEAMS,
  SUBTEAM_MIGRATION_SQL,
  isFullTeamName,
  isFullTeamRef,
  isSubteamParticipant,
  normalizeSubteamList,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import { formatTimestamp } from '../lib/wbs';
import type { ActivityLog, ParticipantRef, Profile, Task } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

interface WriteInSummary {
  id: string;
  name: string;
  taskCount: number;
  seasons: string[];
}

interface AdminConsoleProps {
  currentUser: Profile;
  subteamOptions: string[];
  onRefreshProfiles: () => Promise<void>;
  onRefreshSubteams: () => Promise<void>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  currentUser,
  subteamOptions,
  onRefreshProfiles,
  onRefreshSubteams,
}) => {
  const [adminPasskey, setAdminPasskey] = useState('');
  const [unlockedKey, setUnlockedKey] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Profile[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [adminTasks, setAdminTasks] = useState<
    Array<Pick<Task, 'id' | 'season_id' | 'name' | 'managers' | 'assignees'>>
  >([]);
  const [seasonNameMap, setSeasonNameMap] = useState<Map<string, string>>(() => new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeView, setActiveView] = useState<'accounts' | 'writeins' | 'subteams' | 'logs'>(
    'accounts',
  );

  // Sub-team editor state
  const [draftSubteams, setDraftSubteams] = useState<string[]>(subteamOptions);
  const [newSubteamName, setNewSubteamName] = useState('');
  const [savingSubteams, setSavingSubteams] = useState(false);
  const [subteamStatusMsg, setSubteamStatusMsg] = useState('');
  const [needsSubteamMigration, setNeedsSubteamMigration] = useState(false);
  const [copiedMigrationSql, setCopiedMigrationSql] = useState(false);

  // Per-user sub-team editor modal state
  const [editingMember, setEditingMember] = useState<Profile | null>(null);
  const [memberSubteamsDraft, setMemberSubteamsDraft] = useState<string[]>([]);
  const [savingMemberSubteams, setSavingMemberSubteams] = useState(false);
  const [accountStatusMsg, setAccountStatusMsg] = useState('');

  // Write-in names management state
  const [writeInSearch, setWriteInSearch] = useState('');
  const [deletingWriteIn, setDeletingWriteIn] = useState<WriteInSummary | null>(null);
  const [removingWriteIn, setRemovingWriteIn] = useState(false);
  const [writeInStatusMsg, setWriteInStatusMsg] = useState('');

  useEffect(() => {
    setDraftSubteams(subteamOptions);
  }, [subteamOptions]);

  const loadAdminData = async (key: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [accRes, logRes, taskRes, seasonRes] = await Promise.all([
      supabase.rpc('admin_list_accounts', { admin_passkey: key }),
      supabase.rpc('admin_get_all_activity_logs', { admin_passkey: key, limit_count: 250 }),
      supabase.from('tasks').select('id, season_id, name, managers, assignees'),
      supabase.from('seasons').select('id, name'),
    ]);

    if (accRes.error) throw new Error(accRes.error.message);
    if (logRes.error) throw new Error(logRes.error.message);

    setAccounts((accRes.data || []) as Profile[]);
    setLogs((logRes.data || []) as ActivityLog[]);
    if (taskRes.data) {
      setAdminTasks(
        taskRes.data as Array<Pick<Task, 'id' | 'season_id' | 'name' | 'managers' | 'assignees'>>,
      );
    }
    if (seasonRes.data) {
      const sMap = new Map<string, string>();
      for (const s of seasonRes.data as Array<{ id: string; name: string }>) {
        sMap.set(s.id, s.name);
      }
      setSeasonNameMap(sMap);
    }
  };

  const writeInEntries: WriteInSummary[] = useMemo(() => {
    const byId = new Map<
      string,
      { id: string; name: string; taskIds: Set<string>; seasons: Set<string> }
    >();

    for (const t of adminTasks) {
      const sName = seasonNameMap.get(t.season_id) || 'Season';
      for (const part of [...(t.managers || []), ...(t.assignees || [])]) {
        if (!part.is_manual || isSubteamParticipant(part) || isFullTeamRef(part)) continue;
        const existing = byId.get(part.id);
        if (existing) {
          existing.taskIds.add(t.id);
          existing.seasons.add(sName);
        } else {
          byId.set(part.id, {
            id: part.id,
            name: part.name,
            taskIds: new Set([t.id]),
            seasons: new Set([sName]),
          });
        }
      }
    }

    return Array.from(byId.values())
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        taskCount: entry.taskIds.size,
        seasons: Array.from(entry.seasons).sort((a, b) => a.localeCompare(b)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [adminTasks, seasonNameMap]);

  const filteredWriteIns = useMemo(() => {
    const q = writeInSearch.trim().toLowerCase();
    if (!q) return writeInEntries;
    return writeInEntries.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.seasons.some((s) => s.toLowerCase().includes(q)),
    );
  }, [writeInEntries, writeInSearch]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const supabase = getSupabaseClient();
    if (!supabase || !adminPasskey.trim()) return;

    setLoading(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('verify_admin_passkey', {
        attempt: adminPasskey.trim(),
      });
      if (rpcErr) {
        setError(rpcErr.message);
      } else if (data === true) {
        const verified = adminPasskey.trim();
        await loadAdminData(verified);
        setUnlockedKey(verified);
        setAdminPasskey('');
      } else {
        setError('Invalid admin console passkey.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify admin passkey.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleBan = async (target: Profile) => {
    if (!unlockedKey) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setError('');
    try {
      const { error: banErr } = await supabase.rpc('admin_set_user_ban', {
        admin_passkey: unlockedKey,
        target_user_id: target.id,
        banned: !target.is_banned,
      });
      if (banErr) {
        setError(banErr.message);
        return;
      }
      await loadAdminData(unlockedKey);
      await onRefreshProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update ban status.');
    }
  };

  const handleAddDraftSubteam = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newSubteamName.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    if (isFullTeamName(clean)) {
      setError('"Full Team" already applies to everyone in the season and is not a separate sub-team.');
      return;
    }
    setError('');
    const merged = normalizeSubteamList([...draftSubteams, clean]);
    setDraftSubteams(merged);
    setNewSubteamName('');
    setSubteamStatusMsg('');
  };

  const handleRenameDraftSubteam = (idx: number, nextValue: string) => {
    setDraftSubteams((prev) => prev.map((item, i) => (i === idx ? nextValue : item)));
    setSubteamStatusMsg('');
  };

  const handleMoveDraftSubteam = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= draftSubteams.length) return;
    setDraftSubteams((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
    setSubteamStatusMsg('');
  };

  const handleRemoveDraftSubteam = (idx: number) => {
    setDraftSubteams((prev) => prev.filter((_, i) => i !== idx));
    setSubteamStatusMsg('');
  };

  const handleSaveSubteams = async () => {
    if (!unlockedKey) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const clean = normalizeSubteamList(draftSubteams);
    if (clean.length === 0) {
      setError('Keep at least one sub-team in the list.');
      return;
    }

    setError('');
    setSubteamStatusMsg('');
    setNeedsSubteamMigration(false);
    setSavingSubteams(true);
    try {
      const { error: rpcErr } = await supabase.rpc('admin_set_subteams', {
        admin_passkey: unlockedKey,
        next_subteams: clean,
      });
      if (rpcErr) {
        const msg = rpcErr.message || '';
        if (
          msg.toLowerCase().includes('admin_set_subteams') ||
          msg.toLowerCase().includes('team_settings') ||
          msg.toLowerCase().includes('schema cache')
        ) {
          setNeedsSubteamMigration(true);
        }
        setError(msg || 'Could not update sub-teams.');
        return;
      }
      setDraftSubteams(clean);
      await onRefreshSubteams();
      setSubteamStatusMsg('Sub-team list updated for all Team #451 accounts.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sub-teams.');
    } finally {
      setSavingSubteams(false);
    }
  };

  const handleOpenMemberSubteams = (target: Profile) => {
    setError('');
    setAccountStatusMsg('');
    setEditingMember(target);
    setMemberSubteamsDraft(normalizeSubteamList(target.subteams));
  };

  const handleToggleMemberSubteam = (name: string) => {
    setMemberSubteamsDraft((prev) => {
      const exists = prev.some((item) => item.toLowerCase() === name.toLowerCase());
      return exists
        ? prev.filter((item) => item.toLowerCase() !== name.toLowerCase())
        : [...prev, name];
    });
  };

  const handleSaveMemberSubteams = async () => {
    if (!unlockedKey || !editingMember) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const clean = normalizeSubteamList(memberSubteamsDraft);
    setError('');
    setAccountStatusMsg('');
    setNeedsSubteamMigration(false);
    setSavingMemberSubteams(true);
    try {
      const { error: rpcErr } = await supabase.rpc('admin_set_user_subteams', {
        admin_passkey: unlockedKey,
        target_user_id: editingMember.id,
        next_subteams: clean,
      });
      if (rpcErr) {
        const msg = rpcErr.message || '';
        if (
          msg.toLowerCase().includes('admin_set_user_subteams') ||
          msg.toLowerCase().includes('subteams') ||
          msg.toLowerCase().includes('schema cache')
        ) {
          setNeedsSubteamMigration(true);
        }
        setError(msg || 'Could not update member sub-teams.');
        return;
      }

      if (editingMember.id === currentUser.id) {
        await supabase.auth.updateUser({ data: { subteams: clean } });
      }

      const targetName = editingMember.display_name;
      setEditingMember(null);
      await loadAdminData(unlockedKey);
      await onRefreshProfiles();
      setAccountStatusMsg(`Updated sub-teams for ${targetName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update member sub-teams.');
    } finally {
      setSavingMemberSubteams(false);
    }
  };

  const handleConfirmDeleteWriteIn = async () => {
    if (!unlockedKey || !deletingWriteIn) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setError('');
    setWriteInStatusMsg('');
    setRemovingWriteIn(true);
    try {
      const { error: rpcErr } = await supabase.rpc('admin_delete_write_in_name', {
        admin_passkey: unlockedKey,
        target_id: deletingWriteIn.id,
        target_name: deletingWriteIn.name,
      });

      if (rpcErr) {
        const msg = rpcErr.message || '';
        const isMissingFn =
          msg.toLowerCase().includes('admin_delete_write_in_name') ||
          msg.toLowerCase().includes('schema cache');

        if (!isMissingFn) {
          setError(msg || 'Could not remove write-in name.');
          return;
        }

        // Safe fallback if admin_delete_write_in_name RPC hasn't been run in SQL Editor yet
        const keepFilter = (p: ParticipantRef) =>
          !(p.id === deletingWriteIn.id && p.is_manual && !isSubteamParticipant(p));

        const tasksToUpdate = adminTasks.filter(
          (t) =>
            (t.managers || []).some((p) => !keepFilter(p)) ||
            (t.assignees || []).some((p) => !keepFilter(p)),
        );

        await Promise.all(
          tasksToUpdate.map((t) =>
            supabase
              .from('tasks')
              .update({
                managers: (t.managers || []).filter(keepFilter),
                assignees: (t.assignees || []).filter(keepFilter),
                updated_at: new Date().toISOString(),
              })
              .eq('id', t.id),
          ),
        );

        await supabase.from('activity_logs').insert({
          user_id: currentUser.id,
          actor_name: currentUser.display_name,
          action_type: 'admin_delete_write_in',
          summary: `Deleted write-in name "${deletingWriteIn.name}" from ${tasksToUpdate.length} tasks`,
          details: {
            target_id: deletingWriteIn.id,
            target_name: deletingWriteIn.name,
            tasks_updated: tasksToUpdate.length,
          },
        });
      }

      const deletedName = deletingWriteIn.name;
      setDeletingWriteIn(null);
      await loadAdminData(unlockedKey);
      await onRefreshProfiles();
      setWriteInStatusMsg(`Removed write-in name "${deletedName}" from all tasks.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete write-in name.');
    } finally {
      setRemovingWriteIn(false);
    }
  };

  const handleCopyMigrationSql = async () => {
    try {
      await navigator.clipboard.writeText(SUBTEAM_MIGRATION_SQL);
      setCopiedMigrationSql(true);
      setTimeout(() => setCopiedMigrationSql(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (!unlockedKey) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="surface-card rounded-2xl p-8 animate-modal-pop">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-red-600/15 border border-red-600/30 text-red-500 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold">Admin Console</h1>
              <p className="text-xs text-[var(--text-muted)]">
                Verified server-side via Supabase RPC
              </p>
            </div>
          </div>

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Admin Passkey
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={adminPasskey}
                  onChange={(e) => setAdminPasskey(e.target.value)}
                  placeholder="Enter admin console code"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                />
              </div>
            </div>

            {error && (
              <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-alive w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              {loading ? 'Verifying...' : 'Unlock Admin Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin Console</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Manage Team #451 accounts, customize sub-teams, and inspect global activity logs.
          </p>
        </div>

        <div className="flex flex-wrap p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] gap-1">
          <button
            type="button"
            onClick={() => setActiveView('accounts')}
            className={`btn-alive px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              activeView === 'accounts'
                ? 'bg-red-600 text-white'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Accounts ({accounts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('writeins')}
            className={`btn-alive px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              activeView === 'writeins'
                ? 'bg-red-600 text-white'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <UserX className="w-3.5 h-3.5" />
            Write-In Names ({writeInEntries.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('subteams')}
            className={`btn-alive px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              activeView === 'subteams'
                ? 'bg-red-600 text-white'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Sub-Teams ({subteamOptions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('logs')}
            className={`btn-alive px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              activeView === 'logs' ? 'bg-red-600 text-white' : 'text-[var(--text-secondary)]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Full Activity Log ({logs.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {needsSubteamMigration && (
        <div className="surface-card rounded-2xl p-5 border border-amber-500/35 bg-amber-500/5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-500">
                Database Update Needed for Admin Sub-Team Editing
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Run this one-time SQL snippet in your Supabase SQL Editor so the Admin Console can
                save custom sub-teams globally.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyMigrationSql}
              className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-amber-500 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copiedMigrationSql ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  Copied SQL
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy SQL Migration
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {activeView === 'accounts' ? (
        <div className="space-y-3">
          {accountStatusMsg && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-2.5">
              {accountStatusMsg}
            </div>
          )}
          <div className="surface-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 text-[11px] font-semibold text-[var(--text-muted)]">
                    <th className="py-3 px-4">Member</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Sub-Teams</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                  {accounts.map((acc) => {
                    const isSelf = acc.id === currentUser.id;
                    const accSubteams = normalizeSubteamList(acc.subteams);
                    return (
                      <tr key={acc.id} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <AvatarCircle
                              participant={{
                                id: acc.id,
                                name: acc.display_name,
                                avatar_url: acc.avatar_url,
                                is_manual: false,
                              }}
                              size="sm"
                            />
                            <span className="font-semibold">
                              {acc.display_name} {isSelf ? '(You)' : ''}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[var(--text-secondary)]">
                          {acc.email || 'OAuth Login'}
                        </td>
                        <td className="py-3 px-4 text-[var(--text-secondary)] max-w-[240px]">
                          {accSubteams.length > 0 ? (
                            <span className="text-[11px] font-medium">
                              {accSubteams.join(', ')}
                            </span>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">Not set</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[var(--text-muted)]">
                          {formatTimestamp(acc.created_at)}
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          {acc.is_banned ? (
                            <span className="text-red-500">Banned</span>
                          ) : (
                            <span className="text-emerald-500">Active</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenMemberSubteams(acc)}
                              className="btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500 hover:text-[var(--text-primary)] whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-red-500" />
                              Edit Sub-Teams
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleToggleBan(acc)}
                                className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                                  acc.is_banned
                                    ? 'bg-emerald-600/15 text-emerald-500 border border-emerald-600/30 hover:bg-emerald-600 hover:text-white'
                                    : 'bg-red-600/15 text-red-500 border border-red-600/30 hover:bg-red-600 hover:text-white'
                                }`}
                              >
                                {acc.is_banned ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Unban
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" />
                                    Ban
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeView === 'subteams' ? (
        <div className="surface-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Manage Team Sub-Teams</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                These choices appear during signup, in Profile Settings, and when assigning tasks.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftSubteams(DEFAULT_SUBTEAMS);
                  setSubteamStatusMsg('');
                }}
                className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
              <button
                type="button"
                disabled={savingSubteams}
                onClick={handleSaveSubteams}
                className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSubteams ? 'Saving...' : 'Save Sub-Teams'}
              </button>
            </div>
          </div>

          <form onSubmit={handleAddDraftSubteam} className="flex gap-2">
            <input
              type="text"
              value={newSubteamName}
              onChange={(e) => setNewSubteamName(e.target.value)}
              placeholder="Add new sub-team (e.g. Drive Team, Scouting, Strategy)"
              className="flex-1 px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
            />
            <button
              type="submit"
              className="btn-alive px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-red-500" />
              Add Sub-Team
            </button>
          </form>

          {subteamStatusMsg && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-2.5">
              {subteamStatusMsg}
            </div>
          )}

          <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-xl overflow-hidden">
            {draftSubteams.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                No sub-teams in draft. Add at least one or reset to defaults.
              </div>
            ) : (
              draftSubteams.map((st, idx) => (
                <div
                  key={`${idx}-${st}`}
                  className="px-3.5 py-2.5 bg-[var(--bg-surface)] flex items-center gap-2.5"
                >
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] w-6 text-right shrink-0">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    value={st}
                    onChange={(e) => handleRenameDraftSubteam(idx, e.target.value)}
                    aria-label={`Sub-team ${idx + 1}`}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-medium focus:outline-none focus:border-red-500"
                  />
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveDraftSubteam(idx, -1)}
                      disabled={idx === 0}
                      className="btn-alive p-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500 disabled:opacity-35"
                      title="Move up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveDraftSubteam(idx, 1)}
                      disabled={idx === draftSubteams.length - 1}
                      className="btn-alive p-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500 disabled:opacity-35"
                      title="Move down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveDraftSubteam(idx)}
                      className="btn-alive p-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-red-500 hover:bg-red-600 hover:text-white hover:border-red-600"
                      title="Remove sub-team"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : activeView === 'writeins' ? (
        <div className="space-y-4">
          <div className="surface-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Write-In Names</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Names manually typed onto tasks without a registered account. Deleting one removes
                it from all assigned tasks and managers.
              </p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={writeInSearch}
                onChange={(e) => setWriteInSearch(e.target.value)}
                placeholder="Search write-in names..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500 w-56"
              />
            </div>
          </div>

          {writeInStatusMsg && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-2.5">
              {writeInStatusMsg}
            </div>
          )}

          <div className="surface-card rounded-2xl overflow-hidden">
            {filteredWriteIns.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                {writeInEntries.length === 0
                  ? 'No write-in names are currently assigned to any tasks.'
                  : 'No write-in names match your search.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[640px]">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 text-[11px] font-semibold text-[var(--text-muted)]">
                      <th className="py-3 px-4">Write-In Name</th>
                      <th className="py-3 px-4">Tasks</th>
                      <th className="py-3 px-4">Seasons</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {filteredWriteIns.map((entry) => (
                      <tr key={entry.id} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <AvatarCircle
                              participant={{
                                id: entry.id,
                                name: entry.name,
                                avatar_url: null,
                                is_manual: true,
                              }}
                              size="sm"
                            />
                            <span className="font-semibold">{entry.name}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[var(--text-secondary)]">
                          {entry.taskCount} {entry.taskCount === 1 ? 'task' : 'tasks'}
                        </td>
                        <td className="py-3 px-4 text-[var(--text-secondary)]">
                          {entry.seasons.join(', ')}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setDeletingWriteIn(entry)}
                            className="btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-red-600/15 text-red-500 border border-red-600/30 hover:bg-red-600 hover:text-white"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="surface-card rounded-2xl p-5 divide-y divide-[var(--border-hairline)]">
          {logs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No activity recorded yet.
            </div>
          ) : (
            logs.map((l) => (
              <div
                key={l.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-semibold">{l.actor_name}</span>
                  <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-secondary)]">{l.summary}</span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                  {formatTimestamp(l.created_at)}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {editingMember && (() => {
        const optionChoices = normalizeSubteamList([...subteamOptions, ...memberSubteamsDraft]);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
            <div className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <AvatarCircle
                    participant={{
                      id: editingMember.id,
                      name: editingMember.display_name,
                      avatar_url: editingMember.avatar_url,
                      is_manual: false,
                    }}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <h2 className="text-base font-bold truncate">
                      Edit Sub-Teams · {editingMember.display_name}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] truncate">
                      {editingMember.email || 'OAuth Login'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    Sub-Team Affiliations ({memberSubteamsDraft.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMemberSubteamsDraft(optionChoices)}
                      className="text-[11px] font-semibold text-red-500 hover:underline"
                    >
                      Select All
                    </button>
                    <span className="text-[var(--text-muted)]">·</span>
                    <button
                      type="button"
                      onClick={() => setMemberSubteamsDraft([])}
                      className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {optionChoices.map((st) => {
                    const active = memberSubteamsDraft.some(
                      (item) => item.toLowerCase() === st.toLowerCase(),
                    );
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleToggleMemberSubteam(st)}
                        className={`btn-alive px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>

                {memberSubteamsDraft.length === 0 && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Leaving all sub-teams unchecked removes all sub-team Inbox notifications for
                    this member until they or an admin assigns one.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="btn-alive px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingMemberSubteams}
                  onClick={handleSaveMemberSubteams}
                  className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingMemberSubteams ? 'Saving...' : 'Save Affiliation'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {deletingWriteIn && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => !removingWriteIn && setDeletingWriteIn(null)}
        >
          <div
            className="w-full max-w-sm surface-card rounded-2xl p-6 animate-modal-pop space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-red-500">Delete Write-In Name?</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              This will remove <strong>{deletingWriteIn.name}</strong> from{' '}
              <span className="font-mono-tabular">{deletingWriteIn.taskCount}</span>{' '}
              {deletingWriteIn.taskCount === 1 ? 'task' : 'tasks'} across{' '}
              {deletingWriteIn.seasons.join(', ')}. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={removingWriteIn}
                onClick={() => setDeletingWriteIn(null)}
                className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingWriteIn}
                onClick={handleConfirmDeleteWriteIn}
                className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {removingWriteIn ? 'Deleting...' : 'Delete Name'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
