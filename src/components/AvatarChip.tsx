import React, { useState } from 'react';
import { isFullTeamRef, isSubteamParticipant } from '../lib/subteams';
import { getAvatarColor, getInitials } from '../lib/wbs';
import type { ParticipantRef, Profile } from '../types/taskcat';

interface AvatarCircleProps {
  participant: ParticipantRef;
  profileMap?: Map<string, Profile>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  onClick?: (participant: ParticipantRef) => void;
}

export const AvatarCircle: React.FC<AvatarCircleProps> = ({
  participant,
  profileMap,
  size = 'sm',
  onClick,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const liveProfile = !participant.is_manual ? profileMap?.get(participant.id) : undefined;
  const displayName = liveProfile?.display_name || participant.name;
  const avatarUrl = liveProfile?.avatar_url || participant.avatar_url;

  const sizeClass =
    size === 'xs'
      ? 'w-6 h-6 text-[10px]'
      : size === 'sm'
      ? 'w-7 h-7 text-xs'
      : size === 'md'
      ? 'w-9 h-9 text-sm'
      : 'w-14 h-14 text-lg';

  const bg = getAvatarColor(participant.id || displayName);

  const inner =
    avatarUrl && !imgFailed ? (
      <img
        src={avatarUrl}
        alt={displayName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-white/20 dark:border-black/40`}
      />
    ) : (
      <span
        style={{ backgroundColor: bg }}
        className={`${sizeClass} rounded-full inline-flex items-center justify-center font-semibold text-white border border-white/20 dark:border-black/40 select-none`}
      >
        {getInitials(displayName)}
      </span>
    );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick({ ...participant, name: displayName, avatar_url: avatarUrl });
        }}
        title={displayName}
        className="btn-alive rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 shrink-0"
      >
        {inner}
      </button>
    );
  }

  return (
    <span title={displayName} className="inline-flex shrink-0">
      {inner}
    </span>
  );
};

interface AvatarStackProps {
  participants: ParticipantRef[];
  profileMap?: Map<string, Profile>;
  maxVisible?: number;
  onSelectParticipant?: (p: ParticipantRef) => void;
}

export const AvatarStack: React.FC<AvatarStackProps> = ({
  participants,
  profileMap,
  maxVisible = 4,
  onSelectParticipant,
}) => {
  const memberParticipants = (participants || []).filter(
    (p) => !isSubteamParticipant(p) && !isFullTeamRef(p),
  );
  if (memberParticipants.length === 0) {
    return <span className="text-xs text-[var(--text-muted)]">Unassigned</span>;
  }

  const shown = memberParticipants.slice(0, maxVisible);
  const extra = memberParticipants.length - shown.length;

  return (
    <div className="flex items-center -space-x-1.5">
      {shown.map((p) => (
        <AvatarCircle
          key={p.id + p.name}
          participant={p}
          profileMap={profileMap}
          size="sm"
          onClick={onSelectParticipant}
        />
      ))}
      {extra > 0 && (
        <span className="w-7 h-7 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] inline-flex items-center justify-center text-[11px] font-mono-tabular text-[var(--text-secondary)]">
          +{extra}
        </span>
      )}
    </div>
  );
};
