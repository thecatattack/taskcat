import React, { useState } from 'react';
import { Ban, CheckCircle2, History, KeyRound, ShieldAlert, Users } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import { formatTimestamp } from '../lib/wbs';
import type { ActivityLog, Profile } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

interface AdminConsoleProps {
  currentUser: Profile;
  onRefreshProfiles: () => Promise<void>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  currentUser,
  onRefreshProfiles,
}) => {
  const [adminPasskey, setAdminPasskey] = useState('');
  const [unlockedKey, setUnlockedKey] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Profile[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeView, setActiveView] = useState<'accounts' | 'logs'>('accounts');

  const loadAdminData = async (key: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [accRes, logRes] = await Promise.all([
      supabase.rpc('admin_list_accounts', { admin_passkey: key }),
      supabase.rpc('admin_get_all_activity_logs', { admin_passkey: key, limit_count: 250 }),
    ]);

    if (accRes.error) throw new Error(accRes.error.message);
    if (logRes.error) throw new Error(logRes.error.message);

    setAccounts((accRes.data || []) as Profile[]);
    setLogs((logRes.data || []) as ActivityLog[]);
  };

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
            Manage all registered Cat Attack accounts and inspect global activity logs.
          </p>
        </div>

        <div className="flex p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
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

      {activeView === 'accounts' ? (
        <div className="surface-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Joined</th>
                  <th className="py-3 px-4">Account Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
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
                      <td className="py-3 px-4 font-semibold">
                        {acc.is_banned ? (
                          <span className="text-red-500">Banned</span>
                        ) : (
                          <span className="text-emerald-500">Active</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleToggleBan(acc)}
                            className={`btn-alive px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
