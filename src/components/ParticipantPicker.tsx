import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crown, MoreHorizontal, Search, X } from 'lucide-react';
import { isTeamLeadershipRole, seasonMemberToParticipant } from '../lib/roster';
import { normalizeSubteamList } from '../lib/subteams';
import type { ParticipantRef, Profile, SeasonMember } from '../types/taskcat';
import { AvatarCircle } from './AvatarChip';
import { CustomSelect } from './CustomSelect';

interface ParticipantPickerProps {
  label: string;
  selected: ParticipantRef[];
  currentUser?: Profile;
  roster: SeasonMember[];
  subteamOptions?: string[];
  onChange: (next: ParticipantRef[]) => void;
}

export const ParticipantPicker: React.FC<ParticipantPickerProps> = ({
  label,
  selected,
  roster,
  subteamOptions = [],
  onChange,
}) => {
  const [search, setSearch] = useState('');
  const [subteamFilter, setSubteamFilter] = useState('__all__');
  const [rolePopoverMember, setRolePopoverMember] = useState<SeasonMember | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});

  const anchorBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const toggleMember = (member: SeasonMember) => {
    const exists = selected.some((p) => p.id === member.id);
    if (exists) {
      onChange(selected.filter((p) => p.id !== member.id));
    } else {
      onChange([...selected, seasonMemberToParticipant(member)]);
    }
  };

  const removeParticipant = (id: string) => {
    onChange(selected.filter((p) => p.id !== id));
  };

  const availableSubteams = useMemo(() => {
    const memberSubs = roster.flatMap((m) => m.subteams || []);
    return normalizeSubteamList([...subteamOptions, ...memberSubs]).filter(
      (st) => !isTeamLeadershipRole(st),
    );
  }, [roster, subteamOptions]);

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roster.filter((m) => {
      const matchesQuery =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.subteams.some((st) => st.toLowerCase().includes(q)) ||
        (m.lead_for || []).some((lf) => lf.toLowerCase().includes(q));
      const matchesSubteam =
        subteamFilter === '__all__'
          ? true
          : subteamFilter === '__none__'
          ? m.subteams.length === 0
          : m.subteams.some((st) => st.toLowerCase() === subteamFilter.toLowerCase());
      return matchesQuery && matchesSubteam;
    });
  }, [roster, search, subteamFilter]);

  const updatePopoverPosition = useCallback(() => {
    const btn = anchorBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const width = Math.min(240, viewportW - 16);
    const spaceBelow = viewportH - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUpward = spaceBelow < 150 && spaceAbove > spaceBelow;

    let left = rect.right - width;
    if (left < 8) left = 8;
    if (left + width > viewportW - 8) left = Math.max(8, viewportW - width - 8);

    setPopoverStyle({
      position: 'fixed',
      left,
      width,
      ...(openUpward
        ? { bottom: viewportH - rect.top + 4 }
        : { top: rect.bottom + 4 }),
      zIndex: 80,
    });
  }, []);

  useLayoutEffect(() => {
    if (!rolePopoverMember) return;
    updatePopoverPosition();
  }, [rolePopoverMember, updatePopoverPosition]);

  useEffect(() => {
    if (!rolePopoverMember) return;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorBtnRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setRolePopoverMember(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRolePopoverMember(null);
      }
    };

    const onScrollOrResize = () => updatePopoverPosition();

    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [rolePopoverMember, updatePopoverPosition]);

  return (
    <div className="space-y-2.5 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--text-secondary)]">{label}</span>
        {selected.length > 0 && (
          <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
            {selected.length} selected
          </span>
        )}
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

      {/* Search & Sub-Team Filter */}
      {roster.length === 0 ? (
        <div className="py-4 px-3 rounded-lg bg-[var(--bg-surface)] border border-dashed border-[var(--border-hairline)] text-center text-[11px] text-[var(--text-muted)] leading-relaxed">
          No team members in this season’s roster yet. Click <strong>Team Members</strong> at the top of the season to add names.
        </div>
      ) : (
        <>
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search season roster..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-red-500"
              />
            </div>
            <CustomSelect
              value={subteamFilter}
              onChange={setSubteamFilter}
              ariaLabel="Filter by subgroup"
              tone="surface"
              className="w-[140px] shrink-0"
              options={[
                { value: '__all__', label: 'All Subgroups' },
                { value: '__none__', label: 'No Subgroup' },
                ...availableSubteams.map((st) => ({ value: st, label: st })),
              ]}
            />
          </div>

          <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
            {filteredRoster.length === 0 ? (
              <div className="py-3 text-center text-[11px] text-[var(--text-muted)]">
                No matching season members.
              </div>
            ) : (
              filteredRoster.map((m) => {
                const checked = selected.some((s) => s.id === m.id);
                const isPopoverOpen = rolePopoverMember?.id === m.id;
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-surface)] text-xs"
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMember(m)}
                        className="accent-red-600 rounded shrink-0"
                      />
                      <AvatarCircle
                        participant={seasonMemberToParticipant(m)}
                        size="xs"
                      />
                      <span className="truncate font-medium">{m.name}</span>
                    </label>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (isPopoverOpen) {
                          setRolePopoverMember(null);
                        } else {
                          anchorBtnRef.current = e.currentTarget;
                          setRolePopoverMember(m);
                        }
                      }}
                      title={`View roles for ${m.name}`}
                      aria-label={`View roles for ${m.name}`}
                      aria-expanded={isPopoverOpen}
                      className={`p-1 rounded-md transition-colors shrink-0 ${
                        isPopoverOpen
                          ? 'bg-red-600/15 text-red-500'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {rolePopoverMember &&
        createPortal(
          <div
            ref={popoverRef}
            style={popoverStyle}
            className="surface-card rounded-xl p-3 shadow-2xl shadow-black/45 space-y-2 animate-modal-pop"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-2 min-w-0">
                <AvatarCircle
                  participant={seasonMemberToParticipant(rolePopoverMember)}
                  size="xs"
                />
                <span className="text-xs font-bold truncate">
                  {rolePopoverMember.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRolePopoverMember(null)}
                className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label="Close roles"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {rolePopoverMember.lead_for && rolePopoverMember.lead_for.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Lead Roles
                </span>
                <div className="flex flex-wrap gap-1">
                  {rolePopoverMember.lead_for.map((role) => (
                    <span
                      key={role}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-500 text-[10px] font-semibold"
                    >
                      <Crown className="w-2.5 h-2.5" />
                      {role}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Sub-Teams
              </span>
              {rolePopoverMember.subteams.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {rolePopoverMember.subteams.map((st) => (
                    <span
                      key={st}
                      className="px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[10px] font-semibold text-[var(--text-primary)] dark:text-white"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  No sub-team roles assigned.
                </p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
