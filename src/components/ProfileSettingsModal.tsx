import React, { useState } from 'react';
import { KeyRound, Layers, LogOut, MailCheck, Moon, Palette, Sun, X } from 'lucide-react';
import { DEFAULT_SUBTEAMS } from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';
import type { ColorMode, Profile, ThemePreset } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

interface ProfileSettingsModalProps {
  profile: Profile;
  subteamOptions?: string[];
  userSubteams?: string[];
  themePreset: ThemePreset;
  colorMode: ColorMode;
  onChangeTheme: (preset: ThemePreset, mode: ColorMode) => Promise<void>;
  onUpdateProfileName: (newName: string) => Promise<void>;
  onUpdateProfileSubteams: (subteams: string[]) => Promise<void>;
  onSignOut: () => Promise<void>;
  onResetPasskey: () => void;
  onClose: () => void;
}

const THEME_OPTIONS: { id: ThemePreset; label: string; desc: string; swatch: string }[] = [
  {
    id: 'carbon-diamond',
    label: 'Carbon Diamond Grid',
    desc: 'Carbon black, crimson accents, subtle red diamond lattice',
    swatch: '#0B0B0D',
  },
  {
    id: 'high-contrast-matte',
    label: 'High-Contrast Matte',
    desc: 'Matte black, bright red highlights, solid clean canvas',
    swatch: '#060607',
  },
  {
    id: 'slate-circuit',
    label: 'Slate Circuit',
    desc: 'Metallic dark slate, glowing red controls, geometric grid',
    swatch: '#0B1120',
  },
];

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  profile,
  subteamOptions = DEFAULT_SUBTEAMS,
  userSubteams = [],
  themePreset,
  colorMode,
  onChangeTheme,
  onUpdateProfileName,
  onUpdateProfileSubteams,
  onSignOut,
  onResetPasskey,
  onClose,
}) => {
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [savingName, setSavingName] = useState(false);
  const [selectedSubteams, setSelectedSubteams] = useState<string[]>(userSubteams);
  const [savingSubteams, setSavingSubteams] = useState(false);
  const [subteamSavedMsg, setSubteamSavedMsg] = useState('');
  const [resetStatus, setResetStatus] = useState('');
  const [statusError, setStatusError] = useState('');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSavingName(true);
    setStatusError('');
    try {
      await onUpdateProfileName(displayName.trim());
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to save name.');
    } finally {
      setSavingName(false);
    }
  };

  const toggleSubteam = (name: string) => {
    setSubteamSavedMsg('');
    setSelectedSubteams((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name],
    );
  };

  const handleSaveSubteams = async () => {
    setStatusError('');
    setSubteamSavedMsg('');
    if (selectedSubteams.length === 0) {
      setStatusError('Select at least one sub-team so you stay connected in Inbox.');
      return;
    }
    setSavingSubteams(true);
    try {
      await onUpdateProfileSubteams(selectedSubteams);
      setSubteamSavedMsg('Sub-teams updated.');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to save sub-teams.');
    } finally {
      setSavingSubteams(false);
    }
  };

  const handleSendPasswordReset = async () => {
    setResetStatus('');
    setStatusError('');
    const supabase = getSupabaseClient();
    if (!supabase || !profile.email) {
      setStatusError('No email address is linked to this account.');
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(profile.email, {
      redirectTo: window.location.origin + window.location.pathname,
    });
    if (error) {
      setStatusError(error.message);
    } else {
      setResetStatus(`Password reset link sent to ${profile.email}.`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg surface-card rounded-2xl p-6 animate-modal-pop max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3">
            <AvatarCircle
              participant={{
                id: profile.id,
                name: profile.display_name,
                avatar_url: profile.avatar_url,
                is_manual: false,
              }}
              size="md"
            />
            <div>
              <h2 className="text-base font-bold">{profile.display_name}</h2>
              <p className="text-xs text-[var(--text-muted)]">
                {profile.email || 'OAuth Member'} · Account & Display Settings
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-alive p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-6 pt-5">
          {/* Display Name */}
          <form onSubmit={handleSaveName} className="space-y-2">
            <label className="block text-xs font-semibold text-[var(--text-secondary)]">
              Display Name (First Name & Last Initial)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
              />
              <button
                type="submit"
                disabled={savingName}
                className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                {savingName ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>

          {/* My Sub-Teams */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-red-500" />
                My Sub-Teams
              </span>
              <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                {selectedSubteams.length} selected
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              You receive Inbox notifications for tasks assigned to your sub-teams.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {subteamOptions.map((st) => {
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
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs text-emerald-500 font-medium">{subteamSavedMsg}</span>
              <button
                type="button"
                onClick={handleSaveSubteams}
                disabled={savingSubteams}
                className="btn-alive px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                {savingSubteams ? 'Saving...' : 'Save Sub-Teams'}
              </button>
            </div>
          </div>

          {/* Light / Dark Mode */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Appearance Mode
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onChangeTheme(themePreset, 'dark')}
                className={`btn-alive flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold ${
                  colorMode === 'dark'
                    ? 'bg-red-600/15 border-red-500 text-red-500'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                <Moon className="w-4 h-4" />
                Dark Mode
              </button>
              <button
                type="button"
                onClick={() => onChangeTheme(themePreset, 'light')}
                className={`btn-alive flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold ${
                  colorMode === 'light'
                    ? 'bg-red-600/15 border-red-500 text-red-600'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                <Sun className="w-4 h-4" />
                Light Mode
              </button>
            </div>
          </div>

          {/* 3 Red & Black Theme Styles */}
          <div>
            <div className="flex items-center gap-1.5 mb-2">
              <Palette className="w-3.5 h-3.5 text-red-500" />
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Team 451 Visual Style
              </span>
            </div>
            <div className="space-y-2">
              {THEME_OPTIONS.map((opt) => {
                const active = themePreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeTheme(opt.id, colorMode)}
                    className={`btn-alive w-full text-left p-3 rounded-xl border flex items-center gap-3 ${
                      active
                        ? 'border-red-500 bg-red-600/10'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:border-red-500/40'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: opt.swatch }}
                      className="w-8 h-8 rounded-lg border border-red-600/50 shrink-0 flex items-center justify-center"
                    >
                      <span className="w-2.5 h-2.5 rotate-45 bg-red-600 block" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {opt.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Password Reset & Session Controls */}
          <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
            {profile.email && (
              <button
                type="button"
                onClick={handleSendPasswordReset}
                className="btn-alive w-full py-2.5 px-3.5 rounded-xl bg-[var(--bg-elevated)] hover:border-red-500/50 border border-[var(--border-hairline)] text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                <MailCheck className="w-4 h-4 text-red-500" />
                Send Password Reset Email
              </button>
            )}

            {resetStatus && (
              <p className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2">
                {resetStatus}
              </p>
            )}
            {statusError && (
              <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                {statusError}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={onResetPasskey}
                className="btn-alive py-2 px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-xs font-medium inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)]"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Clear Passkey
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="btn-alive py-2 px-3 rounded-xl bg-red-600/15 hover:bg-red-600 hover:text-white border border-red-600/30 text-red-500 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
