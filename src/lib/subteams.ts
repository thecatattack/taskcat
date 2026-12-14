import type { ParticipantRef, Profile, Task } from '../types/taskcat';

export const FULL_TEAM_LABEL = 'Full Team';

export const DEFAULT_SUBTEAMS: string[] = [
  'Leads',
  'CAD',
  'Fabrication',
  'Mechanisms',
  'Wiring',
  'Controls',
  'Business',
  'Media',
  'Outreach',
];

export function isFullTeamName(name: string): boolean {
  return name.trim().replace(/\s+/g, ' ').toLowerCase() === 'full team';
}

export function normalizeSubteamList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().replace(/\s+/g, ' ');
    if (!clean || isFullTeamName(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function makeFullTeamParticipant(): ParticipantRef {
  return {
    id: 'full-team',
    name: FULL_TEAM_LABEL,
    avatar_url: null,
    is_manual: true,
    kind: 'full_team',
  };
}

export function isFullTeamRef(p: ParticipantRef): boolean {
  if (p.kind === 'full_team' || p.id === 'full-team' || p.id === 'subteam:full-team') {
    return true;
  }
  return Boolean(p.is_manual && isFullTeamName(p.name || ''));
}

export function isTaskAssignedToFullTeam(task: Pick<Task, 'assignees'>): boolean {
  return (task.assignees || []).some(isFullTeamRef);
}

export function makeSubteamParticipant(name: string): ParticipantRef {
  const clean = name.trim();
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return {
    id: `subteam:${slug || 'team'}`,
    name: clean,
    avatar_url: null,
    is_manual: true,
    kind: 'subteam',
  };
}

export function isSubteamParticipant(p: ParticipantRef): boolean {
  if (isFullTeamRef(p)) return false;
  return p.kind === 'subteam' || p.id.startsWith('subteam:');
}

export function getTaskSubteams(task: Pick<Task, 'assignees'>): string[] {
  return (task.assignees || [])
    .filter(isSubteamParticipant)
    .map((p) => p.name);
}

export function getTaskMemberAssignees(task: Pick<Task, 'assignees'>): ParticipantRef[] {
  return (task.assignees || []).filter(
    (p) => !isSubteamParticipant(p) && !isFullTeamRef(p),
  );
}

export function getProfileSubteams(
  profile: Profile | null,
  authMetadata?: Record<string, unknown> | null,
): string[] {
  if (profile && Array.isArray(profile.subteams) && profile.subteams.length > 0) {
    return normalizeSubteamList(profile.subteams);
  }
  const metaList = normalizeSubteamList(authMetadata?.subteams);
  if (metaList.length > 0) return metaList;
  if (profile) {
    try {
      const cached = localStorage.getItem(`taskcat_user_subteams_${profile.id}`);
      if (cached) {
        const parsed = normalizeSubteamList(JSON.parse(cached));
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // Ignore invalid JSON
    }
  }
  return [];
}

export function cacheProfileSubteams(userId: string, subteams: string[]) {
  try {
    localStorage.setItem(
      `taskcat_user_subteams_${userId}`,
      JSON.stringify(normalizeSubteamList(subteams)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getMatchingTaskSubteams(
  task: Pick<Task, 'assignees'>,
  userSubteams: string[],
): string[] {
  if (userSubteams.length === 0) return [];
  const userSet = new Set(userSubteams.map((s) => s.toLowerCase()));
  return getTaskSubteams(task).filter((st) => userSet.has(st.toLowerCase()));
}

export function doesTaskMatchUserSubteams(
  task: Pick<Task, 'assignees'>,
  userSubteams: string[],
): boolean {
  return getMatchingTaskSubteams(task, userSubteams).length > 0;
}

export const SUBTEAM_MIGRATION_SQL = `ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS subteams JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.team_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.team_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_settings_select_all" ON public.team_settings;
CREATE POLICY "team_settings_select_all" ON public.team_settings
  FOR SELECT TO anon, authenticated USING (TRUE);

INSERT INTO public.team_settings (key, value)
VALUES ('subteams', '["Leads","CAD","Fabrication","Mechanisms","Wiring","Controls","Business","Media","Outreach"]'::jsonb)
ON CONFLICT (key) DO NOTHING;

UPDATE public.team_settings
SET value = COALESCE(
  (
    SELECT jsonb_agg(elem)
    FROM jsonb_array_elements(value) AS elem
    WHERE LOWER(TRIM(elem #>> '{}')) <> 'full team'
  ),
  '[]'::jsonb
),
updated_at = NOW()
WHERE key = 'subteams';

CREATE OR REPLACE FUNCTION public.admin_set_subteams(admin_passkey TEXT, next_subteams JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;
  IF jsonb_typeof(next_subteams) <> 'array' THEN
    RAISE EXCEPTION 'Sub-teams must be an array.';
  END IF;
  INSERT INTO public.team_settings (key, value, updated_at)
  VALUES ('subteams', next_subteams, NOW())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
  RETURN next_subteams;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_subteams(admin_passkey TEXT, target_user_id UUID, next_subteams JSONB)
RETURNS public.profiles
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  v_updated public.profiles;
  v_clean JSONB;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;
  IF jsonb_typeof(next_subteams) <> 'array' THEN
    RAISE EXCEPTION 'Sub-teams must be an array.';
  END IF;
  SELECT COALESCE(jsonb_agg(val), '[]'::jsonb) INTO v_clean
  FROM (
    SELECT DISTINCT ON (LOWER(TRIM(elem))) TRIM(elem) AS val
    FROM jsonb_array_elements_text(next_subteams) AS elem
    WHERE LENGTH(TRIM(elem)) > 0
  ) sub;
  UPDATE public.profiles SET subteams = v_clean, updated_at = NOW()
  WHERE id = target_user_id RETURNING * INTO v_updated;
  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;
  BEGIN
    UPDATE auth.users
    SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('subteams', v_clean)
    WHERE id = target_user_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN v_updated;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_set_subteams(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_subteams(TEXT, UUID, JSONB) TO authenticated;`;
