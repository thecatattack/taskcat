import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Crown,
  Eye,
  Globe,
  Link2,
  Lock,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  encodeSeasonMetadata,
  parseGroupDefaultManagers,
  parseSeasonPermissions,
  parseSeasonRoster,
} from '../lib/roster';
import { getSupabaseClient } from '../lib/supabase';
import type {
  Profile,
  Season,
  SeasonAccessMode,
  SeasonPermissions,
} from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { CustomSelect } from './CustomSelect';

interface SeasonPermissionsEditorProps {
  season: Season;
  accounts: Profile[];
  allowOwnerTransfer?: boolean;
  adminPasskey?: string;
  onSaved: (updated: Season, nextPerms: SeasonPermissions) => void | Promise<void>;
  onCancel?: () => void;
  saveLabel?: string;
}

export const SeasonPermissionsEditor: React.FC<SeasonPermissionsEditorProps> = ({
  season,
  accounts,
  allowOwnerTransfer = false,
  adminPasskey,
  onSaved,
  onCancel,
  saveLabel = 'Save Permissions',
}) => {
  const initialPerms = useMemo(() => parseSeasonPermissions(season), [season]);
  const [ownerId, setOwnerId] = useState<string>(initialPerms.owner_id || '');
  const [editorIds, setEditorIds] = useState<string[]>(initialPerms.editor_ids);
  const [viewerIds, setViewerIds] = useState<string[]>(initialPerms.viewer_ids);
  const [generalAccess, setGeneralAccess] = useState<SeasonAccessMode>(
    initialPerms.general_access,
  );
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setOwnerId(initialPerms.owner_id || '');
    setEditorIds(initialPerms.editor_ids);
    setViewerIds(initialPerms.viewer_ids);
    setGeneralAccess(initialPerms.general_access);
    setSearch('');
    setError('');
  }, [season.id, initialPerms]);

  const effectiveOwnerId = ownerId || null;
  const ownerProfile = accounts.find((a) => a.id === effectiveOwnerId) || null;
  const editorSet = useMemo(() => new Set(editorIds), [editorIds]);
  const viewerSet = useMemo(() => new Set(viewerIds), [viewerIds]);
  const ownerChanged =
    Boolean(initialPerms.owner_id) && effectiveOwnerId !== initialPerms.owner_id;

  const sortedOtherAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts
      .filter((a) => a.id !== effectiveOwnerId)
      .filter((a) => {
        if (!q) return true;
        return (
          a.display_name.toLowerCase().includes(q) ||
          (a.email || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rank = (id: string) =>
          editorSet.has(id) ? 0 : viewerSet.has(id) ? 1 : 2;
        const diff = rank(a.id) - rank(b.id);
        if (diff !== 0) return diff;
        return a.display_name.localeCompare(b.display_name);
      });
  }, [accounts, effectiveOwnerId, search, editorSet, viewerSet]);

  const handleSetAccountRole = (
    accountId: string,
    role: 'editor' | 'viewer' | 'none',
  ) => {
    setError('');
    setEditorIds((prev) => {
      const next = prev.filter((id) => id !== accountId);
      if (role === 'editor' && accountId !== effectiveOwnerId) {
        next.push(accountId);
      }
      return next;
    });
    setViewerIds((prev) => {
      const next = prev.filter((id) => id !== accountId);
      if (role === 'viewer' && accountId !== effectiveOwnerId) {
        next.push(accountId);
      }
      return next;
    });
  };

  const handleChangeOwner = (nextOwnerId: string) => {
    setError('');
    const prevOwner = effectiveOwnerId;
    setOwnerId(nextOwnerId);
    setEditorIds((prev) => {
      const filtered = prev.filter((id) => id !== nextOwnerId);
      if (prevOwner && prevOwner !== nextOwnerId && !filtered.includes(prevOwner)) {
        filtered.push(prevOwner);
      }
      return filtered;
    });
    setViewerIds((prev) => prev.filter((id) => id !== nextOwnerId));
  };

  const handleSave = async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSaving(true);
    setError('');
    try {
      const roster = parseSeasonRoster(season);
      const groupManagers = parseGroupDefaultManagers(season);
      const cleanEditors = editorIds.filter((id) => id !== effectiveOwnerId);
      const editorLookup = new Set(cleanEditors);
      const cleanViewers = viewerIds.filter(
        (id) => id !== effectiveOwnerId && !editorLookup.has(id),
      );
      const nextPerms: SeasonPermissions = {
        owner_id: effectiveOwnerId,
        editor_ids: cleanEditors,
        viewer_ids: cleanViewers,
        general_access: generalAccess,
      };
      const encoded = encodeSeasonMetadata(roster, groupManagers, nextPerms);

      if (adminPasskey) {
        const { data, error: rpcErr } = await supabase.rpc(
          'admin_update_season_permissions',
          {
            admin_passkey: adminPasskey,
            target_season_id: season.id,
            next_visible_columns: encoded,
          },
        );
        if (rpcErr) {
          setError(rpcErr.message || 'Could not update season permissions.');
          return;
        }
        if (data) {
          await onSaved(data as Season, nextPerms);
        }
        return;
      }

      const { data, error: updateErr } = await supabase
        .from('seasons')
        .update({
          visible_columns: encoded,
          updated_at: new Date().toISOString(),
        })
        .eq('id', season.id)
        .select('*')
        .single();

      if (updateErr) {
        setError(updateErr.message || 'Could not update season permissions.');
        return;
      }

      if (data) {
        await onSaved(data as Season, nextPerms);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save permissions.');
    } finally {
      setSaving(false);
    }
  };

  const explicitEditorCount = editorIds.filter((id) => id !== effectiveOwnerId).length;
  const explicitViewerCount = viewerIds.filter(
    (id) => id !== effectiveOwnerId && !editorSet.has(id),
  ).length;

  return (
    <div className="space-y-4">
      {/* Owner Section */}
      <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Season Owner
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-500 text-[10px] font-semibold">
            <Crown className="w-3 h-3" />
            Full Edit & Share Control
          </span>
        </div>

        {allowOwnerTransfer ? (
          <>
            <CustomSelect
              value={ownerId}
              onChange={handleChangeOwner}
              ariaLabel="Season owner"
              tone="surface"
              size="sm"
              className="w-full"
              options={[
                ...(!ownerId ? [{ value: '', label: 'Unassigned owner' }] : []),
                ...accounts.map((a) => ({
                  value: a.id,
                  label: a.display_name,
                  description: a.email || undefined,
                })),
              ]}
            />
            {ownerChanged && (
              <p className="text-[11px] text-amber-500">
                Saving will transfer ownership to{' '}
                <strong>{ownerProfile?.display_name || 'the selected account'}</strong> and move the previous owner to Editor.
              </p>
            )}
          </>
        ) : ownerProfile ? (
          <div className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <AvatarCircle
                participant={{
                  id: ownerProfile.id,
                  name: ownerProfile.display_name,
                  avatar_url: ownerProfile.avatar_url,
                  is_manual: false,
                }}
                size="sm"
              />
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">{ownerProfile.display_name}</div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {ownerProfile.email || 'Team account'}
                </div>
              </div>
            </div>
            <span className="text-xs font-semibold text-amber-500 shrink-0">Owner</span>
          </div>
        ) : (
          <div className="text-xs text-[var(--text-muted)]">
            Owner account not found in directory.
          </div>
        )}
      </div>

      {/* People with Access */}
      <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-red-500" />
            <span className="text-xs font-bold text-[var(--text-primary)]">
              People with Access
            </span>
            <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
              ({explicitEditorCount} {explicitEditorCount === 1 ? 'editor' : 'editors'}
              {generalAccess === 'private'
                ? `, ${explicitViewerCount} ${
                    explicitViewerCount === 1 ? 'viewer' : 'viewers'
                  }`
                : ''}
              )
            </span>
          </div>

          {generalAccess !== 'everyone_edit' && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setEditorIds(
                    accounts.filter((a) => a.id !== effectiveOwnerId).map((a) => a.id),
                  );
                  setViewerIds([]);
                }}
                className="text-[var(--text-secondary)] hover:text-red-500 font-semibold"
              >
                Allow all Edit
              </button>
              {generalAccess === 'private' && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditorIds([]);
                      setViewerIds(
                        accounts
                          .filter((a) => a.id !== effectiveOwnerId)
                          .map((a) => a.id),
                      );
                    }}
                    className="text-[var(--text-secondary)] hover:text-red-500 font-semibold"
                  >
                    Share View Only
                  </button>
                </>
              )}
              <span className="text-[var(--text-muted)]">·</span>
              <button
                type="button"
                onClick={() => {
                  setEditorIds([]);
                  setViewerIds([]);
                }}
                className="text-[var(--text-secondary)] hover:text-red-500 font-semibold"
              >
                {generalAccess === 'private' ? 'Remove all' : 'Reset all to View Only'}
              </button>
            </div>
          )}
        </div>

        {generalAccess === 'everyone_edit' && (
          <div className="text-[11px] text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2.5 py-1.5">
            All Team #451 accounts can edit while General Access is set to Team-Wide Edit. Switch General Access below to customize individual accounts.
          </div>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search accounts by name or email..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
          />
        </div>

        <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
          {sortedOtherAccounts.length === 0 ? (
            <div className="py-5 text-center text-xs text-[var(--text-muted)]">
              {accounts.length <= 1
                ? 'No other user accounts exist yet.'
                : 'No matching accounts.'}
            </div>
          ) : (
            sortedOtherAccounts.map((acc) => {
              const isEditor = editorSet.has(acc.id);
              const isViewer = viewerSet.has(acc.id);
              const effectiveRole =
                generalAccess === 'everyone_edit'
                  ? 'editor'
                  : isEditor
                  ? 'editor'
                  : generalAccess === 'view_only'
                  ? 'viewer'
                  : isViewer
                  ? 'viewer'
                  : 'none';

              const roleOptions =
                generalAccess === 'private'
                  ? [
                      { value: 'none', label: 'No Access' },
                      { value: 'viewer', label: 'View Only' },
                      { value: 'editor', label: 'Editor' },
                    ]
                  : [
                      { value: 'viewer', label: 'View Only' },
                      { value: 'editor', label: 'Editor' },
                    ];

              return (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AvatarCircle
                      participant={{
                        id: acc.id,
                        name: acc.display_name,
                        avatar_url: acc.avatar_url,
                        is_manual: false,
                      }}
                      size="xs"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {acc.display_name}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {acc.email || 'Team account'}
                      </div>
                    </div>
                  </div>

                  <CustomSelect
                    value={effectiveRole}
                    disabled={generalAccess === 'everyone_edit'}
                    onChange={(val) =>
                      handleSetAccountRole(
                        acc.id,
                        val === 'editor'
                          ? 'editor'
                          : val === 'none'
                          ? 'none'
                          : 'viewer',
                      )
                    }
                    ariaLabel={`Permission for ${acc.display_name}`}
                    tone="elevated"
                    className="w-[132px] shrink-0"
                    options={roleOptions}
                  />
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* General Access (Google Docs style) */}
      <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
        <div className="flex items-center gap-2">
          {generalAccess === 'everyone_edit' ? (
            <Globe className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : generalAccess === 'private' ? (
            <Lock className="w-4 h-4 text-red-500 shrink-0" />
          ) : (
            <Eye className="w-4 h-4 text-amber-500 shrink-0" />
          )}
          <span className="text-xs font-bold text-[var(--text-primary)]">
            General Access
          </span>
        </div>

        <CustomSelect
          value={generalAccess}
          onChange={(val) =>
            setGeneralAccess(
              val === 'everyone_edit'
                ? 'everyone_edit'
                : val === 'private'
                ? 'private'
                : 'view_only',
            )
          }
          ariaLabel="General access level"
          tone="surface"
          size="sm"
          className="w-full"
          options={[
            {
              value: 'private',
              label: 'Restricted — Only people with access can open',
              description: 'Hidden from accounts not explicitly added as Viewer or Editor',
            },
            {
              value: 'view_only',
              label: 'Team #451 — Anyone signed in is View Only',
              description: 'Everyone on the team can view; only owner & editors can edit',
            },
            {
              value: 'everyone_edit',
              label: 'Team-Wide — Any signed-in account can edit',
              description: 'Every team account can edit tasks, weeks, and roster',
            },
          ]}
        />
      </div>

      {error && (
        <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
        >
          {saving ? 'Saving...' : saveLabel}
        </button>
      </div>
    </div>
  );
};

interface SeasonPermissionsModalProps {
  season: Season;
  accounts: Profile[];
  currentUser: Profile;
  onUpdated: (updated: Season) => void;
  onClose: () => void;
}

export const SeasonPermissionsModal: React.FC<SeasonPermissionsModalProps> = ({
  season,
  accounts,
  currentUser,
  onUpdated,
  onClose,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCopySeasonLink = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#/season/${season.id}/overview`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked in embedded preview
    }
  };

  const handleSaved = async (updated: Season, nextPerms: SeasonPermissions) => {
    const supabase = getSupabaseClient();
    if (supabase) {
      const accessLabel =
        nextPerms.general_access === 'everyone_edit'
          ? 'Team-wide edit'
          : nextPerms.general_access === 'private'
          ? `Restricted (${nextPerms.editor_ids.length} editors, ${nextPerms.viewer_ids.length} viewers)`
          : `${nextPerms.editor_ids.length} ${
              nextPerms.editor_ids.length === 1 ? 'editor' : 'editors'
            }, everyone else view-only`;
      await supabase.from('activity_logs').insert({
        season_id: season.id,
        user_id: currentUser.id,
        actor_name: currentUser.display_name,
        action_type: 'season_permissions_updated',
        summary: `Updated sharing permissions for "${season.name}" (${accessLabel})`,
        details: {
          owner_id: nextPerms.owner_id,
          general_access: nextPerms.general_access,
          editor_count: nextPerms.editor_ids.length,
          viewer_count: nextPerms.viewer_ids.length,
        },
      });
    }
    onUpdated(updated);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-600/15 border border-red-600/30 text-red-500 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">
                Share & Permissions · {season.name}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Control who can view, edit, or own this season.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopySeasonLink}
              className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[11px] font-semibold inline-flex items-center gap-1"
              title="Copy link to this season"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5 text-red-500" />
                  Copy Link
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="pt-4 overflow-y-auto pr-1">
          <SeasonPermissionsEditor
            season={season}
            accounts={accounts}
            allowOwnerTransfer={true}
            onSaved={handleSaved}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );
};
