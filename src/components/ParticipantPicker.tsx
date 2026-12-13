import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { makeManualParticipant } from '../lib/wbs';
import type { ParticipantRef, Profile } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';

interface ParticipantPickerProps {
  label: string;
  selected: ParticipantRef[];
  currentUser: Profile;
  profiles: Profile[];
  onChange: (next: ParticipantRef[]) => void;
}

export const ParticipantPicker: React.FC<ParticipantPickerProps> = ({
  label,
  selected,
  currentUser,
  profiles,
  onChange,
}) => {
  const [search, setSearch] = useState('');
  const [manualName, setManualName] = useState('');

  const isSelfSelected = selected.some((p) => p.id === currentUser.id);

  const toggleSelf = () => {
    if (isSelfSelected) {
      onChange(selected.filter((p) => p.id !== currentUser.id));
    } else {
      onChange([
        ...selected,
        {
          id: currentUser.id,
          name: currentUser.display_name,
          avatar_url: currentUser.avatar_url,
          is_manual: false,
        },
      ]);
    }
  };

  const toggleProfile = (profile: Profile) => {
    const exists = selected.some((p) => p.id === profile.id);
    if (exists) {
      onChange(selected.filter((p) => p.id !== profile.id));
    } else {
      onChange([
        ...selected,
        {
          id: profile.id,
          name: profile.display_name,
          avatar_url: profile.avatar_url,
          is_manual: false,
        },
      ]);
    }
  };

  const addManual = () => {
    const clean = manualName.trim();
    if (!clean) return;
    const item = makeManualParticipant(clean);
    if (!selected.some((p) => p.id === item.id || p.name.toLowerCase() === clean.toLowerCase())) {
      onChange([...selected, item]);
    }
    setManualName('');
  };

  const removeParticipant = (id: string) => {
    onChange(selected.filter((p) => p.id !== id));
  };

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles
      .filter((p) => !p.is_banned)
      .filter((p) => !q || p.display_name.toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q));
  }, [profiles, search]);

  return (
    <div className="space-y-2.5 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--text-secondary)]">{label}</span>
        <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isSelfSelected}
            onChange={toggleSelf}
            className="accent-red-600 rounded"
          />
          <span>Assign Myself ({currentUser.display_name})</span>
        </label>
      </div>

      {/* Selected Chips */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
            >
              <AvatarCircle participant={p} size="xs" />
              <span className="font-medium truncate max-w-[140px]">{p.name}</span>
              <button
                type="button"
                onClick={() => removeParticipant(p.id)}
                className="text-[var(--text-muted)] hover:text-red-500"
                aria-label={`Remove ${p.name}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Search Registered Accounts */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search project members..."
          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
        />
      </div>

      <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
        {filteredProfiles.map((p) => {
          const checked = selected.some((s) => s.id === p.id);
          return (
            <label
              key={p.id}
              className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleProfile(p)}
                  className="accent-red-600 rounded"
                />
                <AvatarCircle
                  participant={{
                    id: p.id,
                    name: p.display_name,
                    avatar_url: p.avatar_url,
                    is_manual: false,
                  }}
                  size="xs"
                />
                <span className="truncate font-medium">{p.display_name}</span>
              </div>
              {p.id === currentUser.id && (
                <span className="text-[10px] text-[var(--text-muted)]">You</span>
              )}
            </label>
          );
        })}
      </div>

      {/* Add Manual Name */}
      <div className="flex gap-2 pt-1 border-t border-[var(--border-hairline)]">
        <input
          type="text"
          value={manualName}
          onChange={(e) => setManualName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addManual();
            }
          }}
          placeholder="Or type a teammate's name (no account needed)"
          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
        />
        <button
          type="button"
          onClick={addManual}
          className="btn-alive px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" />
          Add
        </button>
      </div>
    </div>
  );
};
