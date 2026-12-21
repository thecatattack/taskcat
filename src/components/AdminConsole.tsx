import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Crown,
  Eye,
  FolderKanban,
  Globe,
  History,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { parseSeasonPermissions } from '../lib/roster';
import { SECURITY_RLS_MIGRATION_SQL } from '../lib/securitySql';
import {
  DEFAULT_SUBTEAMS,
  SUBTEAM_MIGRATION_SQL,
  isFullTeamName,
  normalizeSubteamList,
} from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import { formatTimestamp } from '../lib/wbs';
import type { ActivityLog, Profile, Season } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { SeasonPermissionsEditor } from './SeasonPermissionsModal';

interface AdminConsoleProps {
  currentUser: Profile;
  subteamOptions: string[];
  onRefreshProfiles: () => Promise<void>;
  onRefreshSubteams: () => Promise<void>;
  onRefreshSeasons?: () => Promise<void>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  currentUser,
  subteamOptions,
  onRefreshSubteams,
  onRefreshSeasons,
}) => {
  const [adminPasskey, setAdminPasskey] = useState('');
  const [unlockedKey, setUnlockedKey] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Profile[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [adminSeasons, setAdminSeasons] = useState<Season[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>('');
  const [seasonSearch, setSeasonSearch] = useState('');
  const [permStatusMsg, setPermStatusMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeView, setActiveView] = useState<
    'accounts' | 'permissions' | 'subteams' | 'logs'
  >('accounts');

  // Sub-team editor state
  const [draftSubteams, setDraftSubteams] = useState<string[]>(subteamOptions);
  const [newSubteamName, setNewSubteamName] = useState('');
  const [savingSubteams, setSavingSubteams] = useState(false);
  const [subteamStatusMsg, setSubteamStatusMsg] = useState('');
  const [needsSubteamMigration, setNeedsSubteamMigration] = useState(false);
  const [copiedMigrationSql, setCopiedMigrationSql] = useState(false);
  const [needsSecurityMigration, setNeedsSecurityMigration] = useState(false);
  const [copiedSecuritySql, setCopiedSecuritySql] = useState(false);

  useEffect(() => {
    setDraftSubteams(subteamOptions);
  }, [subteamOptions]);

  const loadAdminData = async (key: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [accRes, logRes, rpcSeasonRes] = await Promise.all([
      supabase.rpc('admin_list_accounts', { admin_passkey: key }),
      supabase.rpc('admin_get_all_activity_logs', { admin_passkey: key, limit_count: 250 }),
      supabase.rpc('admin_list_seasons', { admin_passkey: key }),
    ]);

    if (accRes.error) throw new Error(accRes.error.message);
    if (logRes.error) throw new Error(logRes.error.message);

    let seasonRows: Season[] | null = (rpcSeasonRes.data as Season[] | null) || null;
    if (rpcSeasonRes.error) {
      const msg = (rpcSeasonRes.error.message || '').toLowerCase();
      if (msg.includes('admin_list_seasons') || msg.includes('schema cache')) {
        setNeedsSecurityMigration(true);
        const fallbackRes = await supabase
          .from('seasons')
          .select('*')
          .order('created_at', { ascending: false });
        if (fallbackRes.data) {
          seasonRows = fallbackRes.data as Season[];
        }
      } else {
        throw new Error(rpcSeasonRes.error.message);
      }
    } else {
      setNeedsSecurityMigration(false);
    }

    setAccounts((accRes.data || []) as Profile[]);
    setLogs((logRes.data || []) as ActivityLog[]);
    if (seasonRows) {
      setAdminSeasons(seasonRows);
      setSelectedSeasonId((prev) =>
        prev && seasonRows.some((s) => s.id === prev)
          ? prev
          : seasonRows[0]?.id || '',
      );
    }
  };

  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  const filteredSeasons = useMemo(() => {
    const q = seasonSearch.trim().toLowerCase();
    if (!q) return adminSeasons;
    return adminSeasons.filter((s) => {
      const perms = parseSeasonPermissions(s);
      const ownerName = perms.owner_id
        ? accountMap.get(perms.owner_id)?.display_name || ''
        : '';
      return (
        s.name.toLowerCase().includes(q) ||
        ownerName.toLowerCase().includes(q)
      );
    });
  }, [adminSeasons, seasonSearch, accountMap]);

  const selectedSeason = useMemo(
    () =>
      adminSeasons.find((s) => s.id === selectedSeasonId) ||
      filteredSeasons[0] ||
      null,
    [adminSeasons, selectedSeasonId, filteredSeasons],
  );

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

  const handleAdminSeasonPermissionsSaved = async (updated: Season) => {
    setAdminSeasons((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setPermStatusMsg(`Updated edit permissions for "${updated.name}".`);
    if (unlockedKey) {
      await loadAdminData(unlockedKey);
    }
    await onRefreshSeasons?.();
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
      setSubteamStatusMsg('Sub-team options updated for TaskCat seasons.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sub-teams.');
    } finally {
      setSavingSubteams(false);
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

  const handleCopySecuritySql = async () => {
    try {
      await navigator.clipboard.writeText(SECURITY_RLS_MIGRATION_SQL);
      setCopiedSecuritySql(true);
      setTimeout(() => setCopiedSecuritySql(false), 2500);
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
            View Team #451 accounts, control edit permissions across all seasons, customize sub-teams, and inspect activity logs.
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
            onClick={() => {
              setPermStatusMsg('');
              setActiveView('permissions');
            }}
            className={`btn-alive px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              activeView === 'permissions'
                ? 'bg-red-600 text-white'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Season Permissions ({adminSeasons.length})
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

      {needsSecurityMigration && (
        <div className="surface-card rounded-2xl p-5 border border-amber-500/35 bg-amber-500/5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-500">
                Database Security Update Needed (Strict RLS)
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Run this one-time SQL script in your Supabase SQL Editor to activate strict per-season Row-Level Security and Admin Console permission controls.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopySecuritySql}
              className="btn-alive px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-amber-500 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copiedSecuritySql ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  Copied Security SQL
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Security SQL
                </>
              )}
            </button>
          </div>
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
          <div className="surface-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[560px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 text-[11px] font-semibold text-[var(--text-muted)]">
                    <th className="py-3 px-4">Member</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                  {accounts.map((acc) => {
                    const isSelf = acc.id === currentUser.id;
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
                        <td className="py-3 px-4 font-mono-tabular text-[var(--text-muted)]">
                          {formatTimestamp(acc.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeView === 'permissions' ? (
        <div className="space-y-4">
          {permStatusMsg && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-2.5">
              {permStatusMsg}
            </div>
          )}

          {adminSeasons.length === 0 ? (
            <div className="surface-card rounded-2xl p-12 text-center space-y-2">
              <FolderKanban className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-70" />
              <p className="text-sm font-semibold">No seasons created yet</p>
              <p className="text-xs text-[var(--text-muted)]">
                Once a season is created, you can manage its owner, editors, and view-only access here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: All Seasons Selector */}
              <div className="lg:col-span-4 surface-card rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">All Seasons</h2>
                  <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                    {adminSeasons.length} total
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={seasonSearch}
                    onChange={(e) => setSeasonSearch(e.target.value)}
                    placeholder="Filter seasons..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
                  />
                </div>

                <div className="max-h-[460px] overflow-y-auto space-y-1.5 pr-1">
                  {filteredSeasons.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                      No seasons match "{seasonSearch}".
                    </div>
                  ) : (
                    filteredSeasons.map((s) => {
                      const perms = parseSeasonPermissions(s);
                      const owner = perms.owner_id ? accountMap.get(perms.owner_id) : null;
                      const active = selectedSeason?.id === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSelectedSeasonId(s.id);
                            setPermStatusMsg('');
                          }}
                          className={`w-full text-left p-3 rounded-xl border transition-colors ${
                            active
                              ? 'bg-red-600/10 border-red-500'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:border-red-500/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold truncate">{s.name}</span>
                            {perms.general_access === 'everyone_edit' ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-semibold shrink-0">
                                <Globe className="w-2.5 h-2.5" />
                                Team Edit
                              </span>
                            ) : perms.general_access === 'private' ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 text-red-500 text-[10px] font-semibold shrink-0">
                                <Lock className="w-2.5 h-2.5" />
                                Private
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] text-[10px] font-semibold shrink-0">
                                <Eye className="w-2.5 h-2.5" />
                                View Only
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-1 truncate">
                              <Crown className="w-3 h-3 text-amber-500 shrink-0" />
                              {owner ? owner.display_name : 'Unassigned'}
                            </span>
                            <span className="font-mono-tabular shrink-0">
                              {perms.general_access === 'everyone_edit'
                                ? 'All edit'
                                : perms.general_access === 'private'
                                ? `${perms.editor_ids.length}E · ${perms.viewer_ids.length}V`
                                : `${perms.editor_ids.length} ${
                                    perms.editor_ids.length === 1 ? 'editor' : 'editors'
                                  }`}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right: Selected Season Permissions Editor */}
              <div className="lg:col-span-8 surface-card rounded-2xl p-5 space-y-4">
                {selectedSeason ? (
                  <>
                    <div className="pb-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-base font-bold truncate">
                          Edit Permissions · {selectedSeason.name}
                        </h2>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5">
                          Transfer season ownership, grant or revoke per-account editor access, or change team-wide access.
                        </p>
                      </div>
                    </div>

                    <SeasonPermissionsEditor
                      key={selectedSeason.id}
                      season={selectedSeason}
                      accounts={accounts}
                      allowOwnerTransfer={true}
                      adminPasskey={needsSecurityMigration ? undefined : unlockedKey}
                      onSaved={handleAdminSeasonPermissionsSaved}
                      saveLabel="Save Season Permissions"
                    />
                  </>
                ) : (
                  <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                    Select a season on the left to manage its edit permissions.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : activeView === 'subteams' ? (
        <div className="surface-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Manage Team Sub-Teams</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                These sub-team options appear in each Season’s Team Members roster and when assigning tasks.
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
    </div>
  );
};
