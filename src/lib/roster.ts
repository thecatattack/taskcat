import { normalizeSubteamList } from './subteams';
import type {
  ParticipantRef,
  Season,
  SeasonAccessMode,
  SeasonMember,
  SeasonPermissions,
  SeasonRole,
} from '../types/taskcat';

export const ROSTER_ENTRY_PREFIX = '__roster_v1__:';
export const GROUP_DEFAULT_MGR_PREFIX = '__group_mgr_v1__:';
export const SEASON_PERMS_PREFIX = '__perms_v1__:';

const FIRST_LAST_INITIAL_REGEX = /^[A-Z][a-zA-Z'-]*\s[A-Z]\.$/;

export const TEAM_LEAD_ROLES = ['Team Lead', 'Assistant Team Lead'] as const;

export function isLeadsSubteamName(name: string): boolean {
  return name.trim().toLowerCase() === 'leads';
}

export function isTeamLeadershipRole(name: string): boolean {
  const norm = name.trim().toLowerCase();
  return norm === 'team lead' || norm === 'assistant team lead';
}

export function isValidFirstLastInitial(raw: string): boolean {
  return FIRST_LAST_INITIAL_REGEX.test(raw.trim().replace(/\s+/g, ' '));
}

function capitalizeNamePart(part: string): string {
  return part
    .split(/([-'])/)
    .map((seg) => {
      if (seg === '-' || seg === "'") return seg;
      if (!seg) return '';
      return seg.charAt(0).toUpperCase() + seg.slice(1);
    })
    .join('');
}

/**
 * Normalizes a name into exact "First L." format (e.g. "Evan M.").
 * Returns null if the input does not have both a valid first name and a last initial.
 * When `strictSingleInitial` is true, rejects multi-letter last names (e.g. "Evan Miller")
 * unless they are already an initial like "M" or "M.".
 */
export function formatFirstLastInitial(
  raw: string,
  options: { allowFullLastNameConversion?: boolean } = {},
): string | null {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return null;

  const tokens = collapsed.split(' ').filter(Boolean);
  if (tokens.length < 2) return null;

  const rawFirst = tokens[0].replace(/[^a-zA-Z'-]/g, '');
  if (!rawFirst || !/^[a-zA-Z][a-zA-Z'-]*$/.test(rawFirst)) return null;

  const rawLast = tokens[tokens.length - 1].trim();
  const cleanLastAlpha = rawLast.replace(/\.$/, '');
  if (!cleanLastAlpha || !/^[a-zA-Z]+$/.test(cleanLastAlpha)) return null;

  if (!options.allowFullLastNameConversion && cleanLastAlpha.length > 1) {
    return null;
  }

  const firstFormatted = capitalizeNamePart(rawFirst);
  const initial = cleanLastAlpha.charAt(0).toUpperCase();
  const formatted = `${firstFormatted} ${initial}.`;
  return isValidFirstLastInitial(formatted) ? formatted : null;
}

export function makeRosterMemberId(name: string, existingIds: Set<string>): string {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'member';
  let candidate = `manual:${slug}`;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `manual:${slug}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

export function normalizeSeasonMembers(members: SeasonMember[]): SeasonMember[] {
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const claimedLeadSubteams = new Set<string>();
  const result: SeasonMember[] = [];

  for (const m of members) {
    const formatted =
      formatFirstLastInitial(m.name || '', { allowFullLastNameConversion: true }) || '';
    if (!formatted) continue;

    const nameKey = formatted.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    let id = (m.id || '').trim();
    if (!id || seenIds.has(id)) {
      id = makeRosterMemberId(formatted, seenIds);
    }
    seenIds.add(id);

    // Deduplicate subteam leads across the entire roster and exclude "Leads" from lead_for
    const rawLeadFor = normalizeSubteamList(m.lead_for || []).filter(
      (st) => !isLeadsSubteamName(st),
    );
    const uniqueLeadFor: string[] = [];
    for (const st of rawLeadFor) {
      const key = st.toLowerCase();
      if (claimedLeadSubteams.has(key)) continue;
      claimedLeadSubteams.add(key);
      uniqueLeadFor.push(st);
    }

    // Any student who is a lead of at least one role/subgroup is automatically part of "Leads"
    const cleanExistingSubteams = (m.subteams || []).filter(
      (st) => !isTeamLeadershipRole(st),
    );
    const subteamsFromLead = uniqueLeadFor.filter(
      (st) => !isTeamLeadershipRole(st),
    );
    const nextSubteams = normalizeSubteamList([
      ...cleanExistingSubteams,
      ...subteamsFromLead,
      ...(uniqueLeadFor.length > 0 ? ['Leads'] : []),
    ]);

    result.push({
      id,
      name: formatted,
      subteams: nextSubteams,
      lead_for: uniqueLeadFor,
      avatar_url: null,
      profile_id: null,
    });
  }

  return result;
}

export function parseSeasonRoster(
  season: Pick<Season, 'visible_columns'> | null | undefined,
): SeasonMember[] {
  const rawList = season?.visible_columns;
  if (!Array.isArray(rawList)) return [];

  const parsed: SeasonMember[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'string' || !entry.startsWith(ROSTER_ENTRY_PREFIX)) continue;
    try {
      const json = JSON.parse(entry.slice(ROSTER_ENTRY_PREFIX.length)) as Partial<SeasonMember>;
      if (!json || typeof json.name !== 'string') continue;
      parsed.push({
        id: typeof json.id === 'string' ? json.id : '',
        name: json.name,
        subteams: Array.isArray(json.subteams) ? json.subteams : [],
        lead_for: Array.isArray(json.lead_for) ? json.lead_for : [],
        avatar_url: null,
        profile_id: null,
      });
    } catch {
      // Ignore malformed roster entries
    }
  }

  return normalizeSeasonMembers(parsed);
}

export function parseGroupDefaultManagers(
  season: Pick<Season, 'visible_columns'> | null | undefined,
): Record<string, ParticipantRef> {
  const rawList = season?.visible_columns;
  if (!Array.isArray(rawList)) return {};

  const out: Record<string, ParticipantRef> = {};
  for (const entry of rawList) {
    if (typeof entry !== 'string' || !entry.startsWith(GROUP_DEFAULT_MGR_PREFIX)) continue;
    try {
      const json = JSON.parse(entry.slice(GROUP_DEFAULT_MGR_PREFIX.length)) as {
        group_id?: unknown;
        manager?: Partial<ParticipantRef> | null;
      };
      if (
        json &&
        typeof json.group_id === 'string' &&
        json.group_id &&
        json.manager &&
        typeof json.manager.id === 'string' &&
        typeof json.manager.name === 'string'
      ) {
        out[json.group_id] = {
          id: json.manager.id,
          name: json.manager.name,
          avatar_url: null,
          is_manual: true,
          kind: 'manual',
        };
      }
    } catch {
      // Ignore malformed default manager entries
    }
  }

  return out;
}

export function parseSeasonPermissions(
  season: Pick<Season, 'visible_columns' | 'created_by'> | null | undefined,
): SeasonPermissions {
  const fallbackOwner = season?.created_by ?? null;
  const rawList = season?.visible_columns;
  if (!Array.isArray(rawList)) {
    return {
      owner_id: fallbackOwner,
      editor_ids: [],
      viewer_ids: [],
      general_access: 'view_only',
    };
  }

  for (const entry of rawList) {
    if (typeof entry !== 'string' || !entry.startsWith(SEASON_PERMS_PREFIX)) continue;
    try {
      const json = JSON.parse(entry.slice(SEASON_PERMS_PREFIX.length)) as {
        owner_id?: unknown;
        editor_ids?: unknown;
        viewer_ids?: unknown;
        general_access?: unknown;
      };
      const ownerId =
        typeof json.owner_id === 'string' && json.owner_id.trim()
          ? json.owner_id.trim()
          : fallbackOwner;
      const editorIds = Array.isArray(json.editor_ids)
        ? Array.from(
            new Set(
              json.editor_ids.filter(
                (id): id is string =>
                  typeof id === 'string' && id.trim().length > 0 && id.trim() !== ownerId,
              ),
            ),
          )
        : [];
      const editorSet = new Set(editorIds);
      const viewerIds = Array.isArray(json.viewer_ids)
        ? Array.from(
            new Set(
              json.viewer_ids.filter(
                (id): id is string =>
                  typeof id === 'string' &&
                  id.trim().length > 0 &&
                  id.trim() !== ownerId &&
                  !editorSet.has(id.trim()),
              ),
            ),
          )
        : [];
      const generalAccess: SeasonAccessMode =
        json.general_access === 'everyone_edit'
          ? 'everyone_edit'
          : json.general_access === 'private'
          ? 'private'
          : 'view_only';
      return {
        owner_id: ownerId,
        editor_ids: editorIds,
        viewer_ids: viewerIds,
        general_access: generalAccess,
      };
    } catch {
      // Ignore malformed permission entries
    }
  }

  return {
    owner_id: fallbackOwner,
    editor_ids: [],
    viewer_ids: [],
    general_access: 'view_only',
  };
}

export function getUserSeasonRole(
  season: Pick<Season, 'visible_columns' | 'created_by'> | null | undefined,
  userId: string | null | undefined,
): SeasonRole {
  if (!season || !userId) return 'none';
  const perms = parseSeasonPermissions(season);
  if (perms.owner_id && perms.owner_id === userId) return 'owner';
  if (perms.general_access === 'everyone_edit') return 'editor';
  if (perms.editor_ids.includes(userId)) return 'editor';
  if (perms.general_access === 'view_only') return 'viewer';
  if (perms.viewer_ids.includes(userId)) return 'viewer';
  return 'none';
}

export function canViewSeason(
  season: Pick<Season, 'visible_columns' | 'created_by'> | null | undefined,
  userId: string | null | undefined,
): boolean {
  return getUserSeasonRole(season, userId) !== 'none';
}

export function canEditSeason(
  season: Pick<Season, 'visible_columns' | 'created_by'> | null | undefined,
  userId: string | null | undefined,
): boolean {
  const role = getUserSeasonRole(season, userId);
  return role === 'owner' || role === 'editor';
}

export function canManageSeasonPermissions(
  season: Pick<Season, 'visible_columns' | 'created_by'> | null | undefined,
  userId: string | null | undefined,
): boolean {
  return getUserSeasonRole(season, userId) === 'owner';
}

export function encodeSeasonRoster(members: SeasonMember[]): string[] {
  const clean = normalizeSeasonMembers(members);
  return clean.map(
    (m) =>
      ROSTER_ENTRY_PREFIX +
      JSON.stringify({
        id: m.id,
        name: m.name,
        subteams: m.subteams,
        lead_for: m.lead_for || [],
      }),
  );
}

export function encodeSeasonMetadata(
  members: SeasonMember[],
  groupDefaultManagers: Record<string, ParticipantRef> = {},
  permissions?: SeasonPermissions,
): string[] {
  const rosterEntries = encodeSeasonRoster(members);
  const groupEntries = Object.entries(groupDefaultManagers)
    .filter(([groupId, mgr]) => Boolean(groupId && mgr?.id && mgr?.name))
    .map(
      ([groupId, manager]) =>
        GROUP_DEFAULT_MGR_PREFIX +
        JSON.stringify({
          group_id: groupId,
          manager: {
            id: manager.id,
            name: manager.name,
            avatar_url: null,
            is_manual: true,
            kind: 'manual',
          },
        }),
    );

  const permEntries: string[] = [];
  if (permissions) {
    const cleanOwner = permissions.owner_id || null;
    const cleanEditors = Array.from(
      new Set(
        (permissions.editor_ids || []).filter(
          (id) => typeof id === 'string' && id.trim().length > 0 && id !== cleanOwner,
        ),
      ),
    );
    const editorSet = new Set(cleanEditors);
    const cleanViewers = Array.from(
      new Set(
        (permissions.viewer_ids || []).filter(
          (id) =>
            typeof id === 'string' &&
            id.trim().length > 0 &&
            id !== cleanOwner &&
            !editorSet.has(id),
        ),
      ),
    );
    const cleanAccess: SeasonAccessMode =
      permissions.general_access === 'everyone_edit'
        ? 'everyone_edit'
        : permissions.general_access === 'private'
        ? 'private'
        : 'view_only';
    permEntries.push(
      SEASON_PERMS_PREFIX +
        JSON.stringify({
          owner_id: cleanOwner,
          editor_ids: cleanEditors,
          viewer_ids: cleanViewers,
          general_access: cleanAccess,
        }),
    );
  }

  return [...rosterEntries, ...groupEntries, ...permEntries];
}

export function seasonMemberToParticipant(member: SeasonMember): ParticipantRef {
  return {
    id: member.id,
    name: member.name,
    avatar_url: null,
    is_manual: true,
    kind: 'manual',
  };
}

export function mergeSeasonMembers(
  existing: SeasonMember[],
  incoming: SeasonMember[],
): SeasonMember[] {
  const map = new Map<string, SeasonMember>();
  for (const m of normalizeSeasonMembers(existing)) {
    map.set(m.name.toLowerCase(), m);
  }
  for (const inc of normalizeSeasonMembers(incoming)) {
    const key = inc.name.toLowerCase();
    const prev = map.get(key);
    if (prev) {
      map.set(key, {
        ...prev,
        subteams: normalizeSubteamList([...prev.subteams, ...inc.subteams]),
        lead_for: normalizeSubteamList([...(prev.lead_for || []), ...(inc.lead_for || [])]),
        avatar_url: null,
        profile_id: null,
      });
    } else {
      map.set(key, inc);
    }
  }
  return normalizeSeasonMembers(Array.from(map.values()));
}

export function buildExportRosterPayload(seasonName: string, members: SeasonMember[]): string {
  const clean = normalizeSeasonMembers(members);
  return JSON.stringify(
    {
      app: 'TaskCat',
      version: 2,
      season: seasonName,
      exported_at: new Date().toISOString(),
      members: clean.map((m) => ({
        name: m.name,
        subteams: m.subteams,
        ...(m.lead_for && m.lead_for.length > 0 ? { lead_for: m.lead_for } : {}),
      })),
    },
    null,
    2,
  );
}

export function parseImportedRoster(rawText: string): {
  members: SeasonMember[];
  skippedCount: number;
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { members: [], skippedCount: 0 };

  const existingIds = new Set<string>();
  const parsed: SeasonMember[] = [];
  let skippedCount = 0;

  const pushEntry = (name: string, subteams: string[], leadFor: string[] = []) => {
    const formatted = formatFirstLastInitial(name, { allowFullLastNameConversion: true });
    if (!formatted) {
      if (name.trim()) skippedCount += 1;
      return;
    }
    const id = makeRosterMemberId(formatted, existingIds);
    existingIds.add(id);
    parsed.push({
      id,
      name: formatted,
      subteams: normalizeSubteamList(subteams),
      lead_for: normalizeSubteamList(leadFor),
      avatar_url: null,
      profile_id: null,
    });
  };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray((data as { members?: unknown[] }).members)
        ? (data as { members: unknown[] }).members
        : null;

      if (list) {
        for (const item of list) {
          if (typeof item === 'string') {
            pushEntry(item, [], []);
          } else if (item && typeof item === 'object') {
            const obj = item as { name?: unknown; subteams?: unknown; lead_for?: unknown };
            if (typeof obj.name === 'string') {
              pushEntry(
                obj.name,
                Array.isArray(obj.subteams)
                  ? obj.subteams.filter((s): s is string => typeof s === 'string')
                  : [],
                Array.isArray(obj.lead_for)
                  ? obj.lead_for.filter((s): s is string => typeof s === 'string')
                  : [],
              );
            }
          }
        }
        return { members: normalizeSeasonMembers(parsed), skippedCount };
      }
    } catch {
      // Fall through to text/CSV line parser
    }
  }

  // Plain text / CSV lines: "First L." or "First L., Subteam1, Subteam2" or "First L. | Subteam1, Subteam2"
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;

    if (cleanLine.includes('|')) {
      const [namePart, subPart] = cleanLine.split('|', 2);
      const subs = (subPart || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      pushEntry(namePart, subs);
    } else if (cleanLine.includes('\t')) {
      const [namePart, ...rest] = cleanLine.split('\t');
      const subs = rest
        .join(',')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      pushEntry(namePart, subs);
    } else if (cleanLine.includes(',')) {
      const [namePart, ...rest] = cleanLine.split(',');
      pushEntry(namePart, rest);
    } else {
      pushEntry(cleanLine, []);
    }
  }

  return { members: normalizeSeasonMembers(parsed), skippedCount };
}
