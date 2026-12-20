import React, { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Crown,
  Edit3,
  Eye,
  FolderKanban,
  Globe,
  Lock,
  Plus,
  Share2,
  X,
} from 'lucide-react';
import {
  canViewSeason,
  encodeSeasonMetadata,
  getUserSeasonRole,
  normalizeSeasonMembers,
  parseSeasonPermissions,
} from '../lib/roster';
import { createDefaultGanttWeeks, formatTimestamp } from '../lib/wbs';
import { getSupabaseClient } from '../lib/supabase';
import type {
  Profile,
  Season,
  SeasonAccessMode,
  SeasonMember,
} from '../types/taskcat';
import { CustomSelect } from './CustomSelect';
import { SeasonPermissionsModal } from './SeasonPermissionsModal';
import { SeasonRosterEditor } from './SeasonRosterEditor';

interface HomeSeasonsProps {
  seasons: Season[];
  loading: boolean;
  profile: Profile;
  accounts: Profile[];
  subteamOptions: string[];
  onOpenSeason: (seasonId: string) => void;
  onSeasonCreated: (season: Season) => void;
  onSeasonUpdated?: (season: Season) => void;
}

export const HomeSeasons: React.FC<HomeSeasonsProps> = ({
  seasons,
  loading,
  profile,
  accounts,
  subteamOptions,
  onOpenSeason,
  onSeasonCreated,
  onSeasonUpdated,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kickoffDate, setKickoffDate] = useState('');
  const [initialAccess, setInitialAccess] = useState<SeasonAccessMode>('view_only');
  const [rosterMembers, setRosterMembers] = useState<SeasonMember[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [sharingSeason, setSharingSeason] = useState<Season | null>(null);

  const visibleSeasons = seasons.filter((s) => canViewSeason(s, profile.id));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Season name is required.');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    setCreating(true);
    setError('');
    try {
      const cleanRoster = normalizeSeasonMembers(rosterMembers);
      const { data: season, error: insertErr } = await supabase
        .from('seasons')
        .insert({
          name: name.trim(),
          description: description.trim(),
          visible_columns: encodeSeasonMetadata(cleanRoster, {}, {
            owner_id: profile.id,
            editor_ids: [],
            viewer_ids: [],
            general_access: initialAccess,
          }),
          created_by: profile.id,
        })
        .select('*')
        .single();

      if (insertErr || !season) {
        setError(insertErr?.message || 'Could not create season.');
        setCreating(false);
        return;
      }

      // Seed Build Week 1..7 and Comp Week 0..7
      const weeks = createDefaultGanttWeeks(season.id, kickoffDate || undefined);
      await supabase.from('gantt_weeks').insert(weeks);

      await supabase.from('activity_logs').insert({
        season_id: season.id,
        user_id: profile.id,
        actor_name: profile.display_name,
        action_type: 'season_created',
        summary: `Created season "${season.name}" (${cleanRoster.length} team ${
          cleanRoster.length === 1 ? 'member' : 'members'
        })`,
        details: {
          season_name: season.name,
          member_count: cleanRoster.length,
          general_access: initialAccess,
        },
      });

      setName('');
      setDescription('');
      setKickoffDate('');
      setInitialAccess('view_only');
      setRosterMembers([]);
      setShowCreate(false);
      onSeasonCreated(season as Season);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create season.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Build Seasons</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Team #451 Cat Attack · Select a season to manage tasks, charts, and build weeks.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="btn-alive px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm inline-flex items-center gap-2 shrink-0 whitespace-nowrap shadow-sm"
        >
          <span>Create New Season</span>
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="surface-card rounded-2xl p-6 h-40 animate-pulse bg-[var(--bg-surface)]"
            />
          ))}
        </div>
      ) : visibleSeasons.length === 0 ? (
        <div className="surface-card rounded-2xl p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-600/30 text-red-500 mx-auto mb-4 flex items-center justify-center">
            <FolderKanban className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold mb-1">
            {seasons.length === 0 ? 'No seasons created yet' : 'No shared seasons visible'}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto mb-6">
            {seasons.length === 0
              ? 'Start your first FRC build season to organize subsystems, assign teammates, and map out Build Weeks 1–7 and Competition Weeks.'
              : 'Existing seasons are currently restricted by their owners. Ask a season owner to share access or start a new season below.'}
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="btn-alive px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm inline-flex items-center gap-2"
          >
            <span>Create New Season +</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleSeasons.map((season) => {
            const role = getUserSeasonRole(season, profile.id);
            const perms = parseSeasonPermissions(season);
            return (
              <div
                key={season.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenSeason(season.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenSeason(season.id);
                  }
                }}
                className="surface-interactive rounded-2xl p-6 text-left flex flex-col justify-between min-h-[172px] group cursor-pointer focus:outline-none focus:ring-2 focus:ring-red-500/60"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2">
                      <h2 className="text-lg font-bold tracking-tight group-hover:text-red-500 transition-colors truncate">
                        {season.name}
                      </h2>
                      {perms.general_access === 'private' && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/25 text-red-500 text-[10px] font-semibold shrink-0"
                          title="Restricted — only shared accounts can view"
                        >
                          <Lock className="w-2.5 h-2.5" />
                          Private
                        </span>
                      )}
                      {perms.general_access === 'everyone_edit' && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[10px] font-semibold shrink-0"
                          title="Team-wide edit access"
                        >
                          <Globe className="w-2.5 h-2.5" />
                          Team Edit
                        </span>
                      )}
                    </div>
                    <ArrowRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-red-500 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
                  </div>
                  <p className="text-sm text-[var(--text-secondary)] mt-2 line-clamp-2">
                    {season.description || 'No description added yet.'}
                  </p>
                </div>

                <div className="pt-4 mt-4 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] font-mono-tabular">
                  <div className="flex items-center gap-2 min-w-0">
                    <Calendar className="w-3.5 h-3.5 text-red-500 shrink-0" />
                    <span className="truncate">Created {formatTimestamp(season.created_at)}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {role === 'owner' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSharingSeason(season);
                        }}
                        className="btn-alive inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600/10 border border-red-600/30 hover:bg-red-600 hover:text-white text-red-500 text-[10px] font-sans font-semibold"
                        title="Manage sharing permissions"
                      >
                        <Share2 className="w-2.5 h-2.5" />
                        Share
                      </button>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-sans font-semibold shrink-0 ${
                        role === 'owner'
                          ? 'bg-amber-500/10 border-amber-500/35 text-amber-500'
                          : role === 'editor'
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-500'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-muted)]'
                      }`}
                    >
                      {role === 'owner' ? (
                        <>
                          <Crown className="w-2.5 h-2.5" />
                          Owner
                        </>
                      ) : role === 'editor' ? (
                        <>
                          <Edit3 className="w-2.5 h-2.5" />
                          Editor
                        </>
                      ) : (
                        <>
                          <Eye className="w-2.5 h-2.5" />
                          View Only
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Season Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="w-full max-w-2xl surface-card rounded-2xl p-6 animate-modal-pop max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-hairline)]">
              <h2 className="text-lg font-bold">Create New Season</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4 pt-5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  Season Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. 2026 REBUILT"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  Description (Optional)
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Subsystem goals, regional schedule, or robot strategy notes..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  Build Week 1 Start Date (Optional)
                </label>
                <input
                  type="date"
                  value={kickoffDate}
                  onChange={(e) => setKickoffDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-red-500"
                />
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  Defaults to Kickoff Saturday. Weeks stay in calendar order (U–S), and a Saturday start combines into Build Week 1 (S, U–S). Editable anytime.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  Initial Sharing Permissions
                </label>
                <CustomSelect
                  value={initialAccess}
                  onChange={(val) =>
                    setInitialAccess(
                      val === 'private'
                        ? 'private'
                        : val === 'everyone_edit'
                        ? 'everyone_edit'
                        : 'view_only',
                    )
                  }
                  ariaLabel="Initial sharing permissions"
                  tone="elevated"
                  size="sm"
                  className="w-full"
                  options={[
                    {
                      value: 'view_only',
                      label: 'Team #451 — View Only by default (Recommended)',
                      description: 'All signed-in accounts can view; you grant Editor access per account',
                    },
                    {
                      value: 'private',
                      label: 'Restricted — Only you until shared',
                      description: 'Hidden from other accounts until you add Viewers or Editors',
                    },
                    {
                      value: 'everyone_edit',
                      label: 'Team-Wide — Everyone can edit',
                      description: 'Any signed-in Team #451 account can edit immediately',
                    },
                  ]}
                />
              </div>

              <div className="pt-2 border-t border-[var(--border-hairline)]">
                <SeasonRosterEditor
                  members={rosterMembers}
                  onChange={setRosterMembers}
                  subteamOptions={subteamOptions}
                  existingSeasons={seasons}
                  seasonNameForExport={name.trim() || 'New Season'}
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
                  onClick={() => setShowCreate(false)}
                  className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="btn-alive px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create Season'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Owner Share & Permissions Modal */}
      {sharingSeason && (
        <SeasonPermissionsModal
          season={sharingSeason}
          accounts={accounts}
          currentUser={profile}
          onUpdated={(updated) => {
            onSeasonUpdated?.(updated);
            setSharingSeason(null);
          }}
          onClose={() => setSharingSeason(null)}
        />
      )}
    </div>
  );
};
