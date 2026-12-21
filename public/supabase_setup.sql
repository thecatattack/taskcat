-- ============================================================================
-- TaskCat (FRC #451 Cat Attack) - Complete Supabase PostgreSQL Setup Script
-- Copy and paste this entire script into your Supabase SQL Editor and click RUN.
-- Safe to run on both fresh databases and existing TaskCat databases.
-- ============================================================================

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Private Passkey Storage (never exposed to browser JavaScript/HTML)
CREATE TABLE IF NOT EXISTS public.internal_secrets (
  key TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.internal_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_secrets FROM anon, authenticated;

DROP POLICY IF EXISTS "internal_secrets_deny_all" ON public.internal_secrets;
CREATE POLICY "internal_secrets_deny_all" ON public.internal_secrets
  FOR ALL TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

-- Store hashed passkeys (replace placeholders with your chosen passkeys before running)
INSERT INTO public.internal_secrets (key, secret_hash)
VALUES
  ('team_passkey', crypt('REPLACE_WITH_YOUR_TEAM_PASSKEY', gen_salt('bf'))),
  ('admin_passkey', crypt('REPLACE_WITH_YOUR_ADMIN_PASSKEY', gen_salt('bf')))
ON CONFLICT (key) DO NOTHING;

-- 3. Core Application Tables
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  display_name TEXT NOT NULL DEFAULT 'Team Member',
  avatar_url TEXT,
  subteams JSONB NOT NULL DEFAULT '[]'::jsonb,
  theme_preset TEXT NOT NULL DEFAULT 'carbon-diamond'
    CHECK (theme_preset IN ('carbon-diamond', 'high-contrast-matte', 'slate-circuit')),
  color_mode TEXT NOT NULL DEFAULT 'dark'
    CHECK (color_mode IN ('dark', 'light')),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS subteams JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.team_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.team_settings (key, value)
VALUES (
  'subteams',
  '["Leads","CAD","Fabrication","Mechanisms","Wiring","Controls","Business","Media","Outreach"]'::jsonb
)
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

CREATE TABLE IF NOT EXISTS public.seasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visible_columns JSONB NOT NULL DEFAULT '["wbs","name","managers","assignees","start_date","status"]'::jsonb,
  overview_preset TEXT NOT NULL DEFAULT 'executive',
  overview_widgets JSONB NOT NULL DEFAULT '["progress","status_pie","group_bar","workload_bar"]'::jsonb,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.task_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#DC2626',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.task_groups(id) ON DELETE CASCADE,
  parent_task_id UUID REFERENCES public.tasks(id) ON DELETE CASCADE,
  wbs_number TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  managers JSONB NOT NULL DEFAULT '[]'::jsonb,
  assignees JSONB NOT NULL DEFAULT '[]'::jsonb,
  start_date DATE,
  end_date DATE,
  status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started', 'in_progress', 'done')),
  progress_percent INTEGER NOT NULL DEFAULT 0
    CHECK (progress_percent >= 0 AND progress_percent <= 100),
  dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.task_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  sender_avatar TEXT,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID REFERENCES public.seasons(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gantt_weeks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helpful Indexes
CREATE INDEX IF NOT EXISTS idx_task_groups_season ON public.task_groups(season_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_season ON public.tasks(season_id, group_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON public.tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_chat_task ON public.task_chat_messages(task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activity_season ON public.activity_logs(season_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gantt_weeks_season ON public.gantt_weeks(season_id, sort_order);

-- 4. Automatic Profile Creation Trigger on Sign Up (Email, Discord, GitHub OAuth)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display_name TEXT;
  v_avatar TEXT;
  v_subteams JSONB;
BEGIN
  v_display_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'display_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'user_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'preferred_username'), ''),
    SPLIT_PART(COALESCE(NEW.email, 'Cat Attack Member'), '@', 1)
  );

  v_avatar := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'picture'), '')
  );

  v_subteams := CASE
    WHEN jsonb_typeof(NEW.raw_user_meta_data->'subteams') = 'array'
      THEN NEW.raw_user_meta_data->'subteams'
    ELSE '[]'::jsonb
  END;

  INSERT INTO public.profiles (id, email, display_name, avatar_url, subteams)
  VALUES (NEW.id, NEW.email, v_display_name, v_avatar, v_subteams)
  ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(EXCLUDED.email, public.profiles.email),
      avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
      subteams = CASE
        WHEN jsonb_array_length(public.profiles.subteams) = 0 THEN EXCLUDED.subteams
        ELSE public.profiles.subteams
      END,
      updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Prevent standard users from modifying immutable fields or their own is_banned flag
CREATE OR REPLACE FUNCTION public.protect_profile_ban_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.is_banned IS DISTINCT FROM OLD.is_banned THEN
    IF current_setting('app.allow_ban_update', TRUE) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Only an authenticated admin passkey action can change ban status.';
    END IF;
  END IF;
  NEW.id := OLD.id;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_ban_flag ON public.profiles;
CREATE TRIGGER trg_protect_profile_ban_flag
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_ban_flag();

-- 5. Active Member & Server-Side Season Permission Helpers
CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_banned = TRUE
    );
$$;

CREATE OR REPLACE FUNCTION public.extract_season_permissions(
  p_visible_columns JSONB,
  p_created_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_elem TEXT;
  v_raw JSONB;
  v_owner TEXT;
  v_access TEXT;
BEGIN
  IF jsonb_typeof(p_visible_columns) = 'array' THEN
    FOR v_elem IN
      SELECT elem FROM jsonb_array_elements_text(p_visible_columns) AS elem
    LOOP
      IF v_elem LIKE '__perms_v1__:%' THEN
        BEGIN
          v_raw := SUBSTRING(v_elem FROM LENGTH('__perms_v1__:') + 1)::jsonb;
          IF jsonb_typeof(v_raw) = 'object' THEN
            v_owner := COALESCE(NULLIF(TRIM(v_raw->>'owner_id'), ''), p_created_by::text);
            v_access := CASE
              WHEN v_raw->>'general_access' IN ('private', 'view_only', 'everyone_edit')
                THEN v_raw->>'general_access'
              ELSE 'view_only'
            END;
            RETURN jsonb_build_object(
              'owner_id', v_owner,
              'editor_ids', CASE
                WHEN jsonb_typeof(v_raw->'editor_ids') = 'array' THEN v_raw->'editor_ids'
                ELSE '[]'::jsonb
              END,
              'viewer_ids', CASE
                WHEN jsonb_typeof(v_raw->'viewer_ids') = 'array' THEN v_raw->'viewer_ids'
                ELSE '[]'::jsonb
              END,
              'general_access', v_access
            );
          END IF;
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'owner_id', p_created_by::text,
    'editor_ids', '[]'::jsonb,
    'viewer_ids', '[]'::jsonb,
    'general_access', 'view_only'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_season_row_owner(
  p_visible_columns JSONB,
  p_created_by UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_active_member()
    AND (public.extract_season_permissions(p_visible_columns, p_created_by)->>'owner_id') = auth.uid()::text;
$$;

CREATE OR REPLACE FUNCTION public.can_view_season_row(
  p_visible_columns JSONB,
  p_created_by UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH perms AS (
    SELECT public.extract_season_permissions(p_visible_columns, p_created_by) AS p
  )
  SELECT
    public.is_active_member()
    AND EXISTS (
      SELECT 1 FROM perms
      WHERE (p->>'owner_id') = auth.uid()::text
         OR (p->>'general_access') IN ('view_only', 'everyone_edit')
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(p->'editor_ids') AS eid
           WHERE eid = auth.uid()::text
         )
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(p->'viewer_ids') AS vid
           WHERE vid = auth.uid()::text
         )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_season_row(
  p_visible_columns JSONB,
  p_created_by UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH perms AS (
    SELECT public.extract_season_permissions(p_visible_columns, p_created_by) AS p
  )
  SELECT
    public.is_active_member()
    AND EXISTS (
      SELECT 1 FROM perms
      WHERE (p->>'owner_id') = auth.uid()::text
         OR (p->>'general_access') = 'everyone_edit'
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(p->'editor_ids') AS eid
           WHERE eid = auth.uid()::text
         )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_season_owner(p_season_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.seasons s
    WHERE s.id = p_season_id
      AND public.is_season_row_owner(s.visible_columns, s.created_by)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_season(p_season_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.seasons s
    WHERE s.id = p_season_id
      AND public.can_view_season_row(s.visible_columns, s.created_by)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_season(p_season_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.seasons s
    WHERE s.id = p_season_id
      AND public.can_edit_season_row(s.visible_columns, s.created_by)
  );
$$;

-- Protect season sharing permissions & ownership from non-owner editors
CREATE OR REPLACE FUNCTION public.protect_season_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_old_perms JSONB;
  v_new_perms JSONB;
BEGIN
  NEW.id := OLD.id;
  NEW.created_at := OLD.created_at;
  NEW.created_by := OLD.created_by;
  NEW.updated_at := NOW();

  IF current_setting('app.allow_admin_season_perm_update', TRUE) = 'on' THEN
    RETURN NEW;
  END IF;

  v_old_perms := public.extract_season_permissions(OLD.visible_columns, OLD.created_by);
  v_new_perms := public.extract_season_permissions(NEW.visible_columns, OLD.created_by);

  IF v_new_perms IS DISTINCT FROM v_old_perms THEN
    IF NOT public.is_season_row_owner(OLD.visible_columns, OLD.created_by) THEN
      RAISE EXCEPTION 'Only the season owner or Admin Console can modify season sharing permissions.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_season_permissions ON public.seasons;
CREATE TRIGGER trg_protect_season_permissions
  BEFORE UPDATE ON public.seasons
  FOR EACH ROW EXECUTE FUNCTION public.protect_season_permissions();

-- 6. Strict Row Level Security (RLS) Across Every Table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gantt_weeks ENABLE ROW LEVEL SECURITY;

-- Team Settings (read-only for clients; writes exclusively via admin_set_subteams RPC)
DROP POLICY IF EXISTS "team_settings_select_all" ON public.team_settings;
CREATE POLICY "team_settings_select_all" ON public.team_settings
  FOR SELECT TO anon, authenticated
  USING (TRUE);

-- Profiles policies
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_active_member());

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() AND public.is_active_member())
  WITH CHECK (id = auth.uid() AND public.is_active_member());

-- Seasons policies (drop legacy permissive policy first)
DROP POLICY IF EXISTS "seasons_all_active_members" ON public.seasons;
DROP POLICY IF EXISTS "seasons_select_permitted" ON public.seasons;
DROP POLICY IF EXISTS "seasons_insert_owner" ON public.seasons;
DROP POLICY IF EXISTS "seasons_update_editors" ON public.seasons;
DROP POLICY IF EXISTS "seasons_delete_owner" ON public.seasons;

CREATE POLICY "seasons_select_permitted" ON public.seasons
  FOR SELECT TO authenticated
  USING (public.can_view_season_row(visible_columns, created_by));

CREATE POLICY "seasons_insert_owner" ON public.seasons
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_member()
    AND created_by = auth.uid()
    AND public.is_season_row_owner(visible_columns, created_by)
  );

CREATE POLICY "seasons_update_editors" ON public.seasons
  FOR UPDATE TO authenticated
  USING (public.can_edit_season_row(visible_columns, created_by))
  WITH CHECK (public.is_active_member());

CREATE POLICY "seasons_delete_owner" ON public.seasons
  FOR DELETE TO authenticated
  USING (public.is_season_row_owner(visible_columns, created_by));

-- Task Groups policies
DROP POLICY IF EXISTS "task_groups_all_active_members" ON public.task_groups;
DROP POLICY IF EXISTS "task_groups_select_permitted" ON public.task_groups;
DROP POLICY IF EXISTS "task_groups_insert_editors" ON public.task_groups;
DROP POLICY IF EXISTS "task_groups_update_editors" ON public.task_groups;
DROP POLICY IF EXISTS "task_groups_delete_editors" ON public.task_groups;

CREATE POLICY "task_groups_select_permitted" ON public.task_groups
  FOR SELECT TO authenticated
  USING (public.can_view_season(season_id));

CREATE POLICY "task_groups_insert_editors" ON public.task_groups
  FOR INSERT TO authenticated
  WITH CHECK (public.can_edit_season(season_id));

CREATE POLICY "task_groups_update_editors" ON public.task_groups
  FOR UPDATE TO authenticated
  USING (public.can_edit_season(season_id))
  WITH CHECK (public.can_edit_season(season_id));

CREATE POLICY "task_groups_delete_editors" ON public.task_groups
  FOR DELETE TO authenticated
  USING (public.can_edit_season(season_id));

-- Tasks policies
DROP POLICY IF EXISTS "tasks_all_active_members" ON public.tasks;
DROP POLICY IF EXISTS "tasks_select_permitted" ON public.tasks;
DROP POLICY IF EXISTS "tasks_insert_editors" ON public.tasks;
DROP POLICY IF EXISTS "tasks_update_editors" ON public.tasks;
DROP POLICY IF EXISTS "tasks_delete_editors" ON public.tasks;

CREATE POLICY "tasks_select_permitted" ON public.tasks
  FOR SELECT TO authenticated
  USING (public.can_view_season(season_id));

CREATE POLICY "tasks_insert_editors" ON public.tasks
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_edit_season(season_id)
    AND (created_by IS NULL OR created_by = auth.uid())
  );

CREATE POLICY "tasks_update_editors" ON public.tasks
  FOR UPDATE TO authenticated
  USING (public.can_edit_season(season_id))
  WITH CHECK (public.can_edit_season(season_id));

CREATE POLICY "tasks_delete_editors" ON public.tasks
  FOR DELETE TO authenticated
  USING (public.can_edit_season(season_id));

-- Task Chat policies
DROP POLICY IF EXISTS "task_chat_all_active_members" ON public.task_chat_messages;
DROP POLICY IF EXISTS "task_chat_select_permitted" ON public.task_chat_messages;
DROP POLICY IF EXISTS "task_chat_insert_editors" ON public.task_chat_messages;
DROP POLICY IF EXISTS "task_chat_update_own" ON public.task_chat_messages;
DROP POLICY IF EXISTS "task_chat_delete_permitted" ON public.task_chat_messages;

CREATE POLICY "task_chat_select_permitted" ON public.task_chat_messages
  FOR SELECT TO authenticated
  USING (public.can_view_season(season_id));

CREATE POLICY "task_chat_insert_editors" ON public.task_chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_edit_season(season_id)
    AND user_id = auth.uid()
  );

CREATE POLICY "task_chat_update_own" ON public.task_chat_messages
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.can_edit_season(season_id))
  WITH CHECK (user_id = auth.uid() AND public.can_edit_season(season_id));

CREATE POLICY "task_chat_delete_permitted" ON public.task_chat_messages
  FOR DELETE TO authenticated
  USING (
    (user_id = auth.uid() AND public.can_edit_season(season_id))
    OR public.is_season_owner(season_id)
  );

-- Activity Logs policies (append-only from client; updates/deletes denied by default)
DROP POLICY IF EXISTS "activity_logs_all_active_members" ON public.activity_logs;
DROP POLICY IF EXISTS "activity_logs_select_permitted" ON public.activity_logs;
DROP POLICY IF EXISTS "activity_logs_insert_editors" ON public.activity_logs;

CREATE POLICY "activity_logs_select_permitted" ON public.activity_logs
  FOR SELECT TO authenticated
  USING (
    public.is_active_member()
    AND season_id IS NOT NULL
    AND public.can_view_season(season_id)
  );

CREATE POLICY "activity_logs_insert_editors" ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_member()
    AND user_id = auth.uid()
    AND season_id IS NOT NULL
    AND public.can_edit_season(season_id)
  );

-- Gantt Weeks policies
DROP POLICY IF EXISTS "gantt_weeks_all_active_members" ON public.gantt_weeks;
DROP POLICY IF EXISTS "gantt_weeks_select_permitted" ON public.gantt_weeks;
DROP POLICY IF EXISTS "gantt_weeks_insert_editors" ON public.gantt_weeks;
DROP POLICY IF EXISTS "gantt_weeks_update_editors" ON public.gantt_weeks;
DROP POLICY IF EXISTS "gantt_weeks_delete_editors" ON public.gantt_weeks;

CREATE POLICY "gantt_weeks_select_permitted" ON public.gantt_weeks
  FOR SELECT TO authenticated
  USING (public.can_view_season(season_id));

CREATE POLICY "gantt_weeks_insert_editors" ON public.gantt_weeks
  FOR INSERT TO authenticated
  WITH CHECK (public.can_edit_season(season_id));

CREATE POLICY "gantt_weeks_update_editors" ON public.gantt_weeks
  FOR UPDATE TO authenticated
  USING (public.can_edit_season(season_id))
  WITH CHECK (public.can_edit_season(season_id));

CREATE POLICY "gantt_weeks_delete_editors" ON public.gantt_weeks
  FOR DELETE TO authenticated
  USING (public.can_edit_season(season_id));

-- 7. Secure RPC Passkey & Admin Functions
CREATE OR REPLACE FUNCTION public.verify_team_passkey(attempt TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_hash TEXT;
BEGIN
  IF attempt IS NULL OR LENGTH(TRIM(attempt)) = 0 THEN
    RETURN FALSE;
  END IF;

  SELECT secret_hash INTO v_hash
  FROM public.internal_secrets
  WHERE key = 'team_passkey';

  IF v_hash IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN crypt(TRIM(attempt), v_hash) = v_hash;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_admin_passkey(attempt TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_hash TEXT;
BEGIN
  IF NOT public.is_active_member() THEN
    RETURN FALSE;
  END IF;

  IF attempt IS NULL OR LENGTH(TRIM(attempt)) = 0 THEN
    RETURN FALSE;
  END IF;

  SELECT secret_hash INTO v_hash
  FROM public.internal_secrets
  WHERE key = 'admin_passkey';

  IF v_hash IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN crypt(TRIM(attempt), v_hash) = v_hash;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_accounts(admin_passkey TEXT)
RETURNS SETOF public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  RETURN QUERY
  SELECT * FROM public.profiles
  ORDER BY created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_seasons(admin_passkey TEXT)
RETURNS SETOF public.seasons
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  RETURN QUERY
  SELECT * FROM public.seasons
  ORDER BY created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_season_permissions(
  admin_passkey TEXT,
  target_season_id UUID,
  next_visible_columns JSONB
)
RETURNS public.seasons
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_updated public.seasons;
  v_actor TEXT;
  v_perms JSONB;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  IF jsonb_typeof(next_visible_columns) <> 'array' THEN
    RAISE EXCEPTION 'Season metadata must be provided as a JSON array.';
  END IF;

  PERFORM set_config('app.allow_admin_season_perm_update', 'on', TRUE);

  UPDATE public.seasons
  SET visible_columns = next_visible_columns,
      updated_at = NOW()
  WHERE id = target_season_id
  RETURNING * INTO v_updated;

  PERFORM set_config('app.allow_admin_season_perm_update', 'off', TRUE);

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'Season not found.';
  END IF;

  v_perms := public.extract_season_permissions(v_updated.visible_columns, v_updated.created_by);
  SELECT display_name INTO v_actor FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_logs (season_id, user_id, actor_name, action_type, summary, details)
  VALUES (
    v_updated.id,
    auth.uid(),
    COALESCE(v_actor, 'Admin'),
    'admin_season_permissions_updated',
    'Admin updated sharing permissions for "' || v_updated.name || '" (' || (v_perms->>'general_access') || ')',
    jsonb_build_object(
      'owner_id', v_perms->>'owner_id',
      'general_access', v_perms->>'general_access',
      'editor_count', jsonb_array_length(COALESCE(v_perms->'editor_ids', '[]'::jsonb)),
      'viewer_count', jsonb_array_length(COALESCE(v_perms->'viewer_ids', '[]'::jsonb))
    )
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_ban(
  admin_passkey TEXT,
  target_user_id UUID,
  banned BOOLEAN
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_updated public.profiles;
  v_actor TEXT;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot ban your own account.';
  END IF;

  PERFORM set_config('app.allow_ban_update', 'on', TRUE);

  UPDATE public.profiles
  SET is_banned = banned,
      updated_at = NOW()
  WHERE id = target_user_id
  RETURNING * INTO v_updated;

  PERFORM set_config('app.allow_ban_update', 'off', TRUE);

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;

  SELECT display_name INTO v_actor FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_logs (user_id, actor_name, action_type, summary, details)
  VALUES (
    auth.uid(),
    COALESCE(v_actor, 'Admin'),
    CASE WHEN banned THEN 'admin_ban_user' ELSE 'admin_unban_user' END,
    CASE WHEN banned THEN 'Banned account: ' || v_updated.display_name
         ELSE 'Unbanned account: ' || v_updated.display_name END,
    jsonb_build_object('target_user_id', target_user_id, 'banned', banned)
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_all_activity_logs(
  admin_passkey TEXT,
  limit_count INTEGER DEFAULT 250
)
RETURNS SETOF public.activity_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  RETURN QUERY
  SELECT * FROM public.activity_logs
  ORDER BY created_at DESC
  LIMIT GREATEST(1, LEAST(limit_count, 500));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_subteams(
  admin_passkey TEXT,
  next_subteams JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor TEXT;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  IF jsonb_typeof(next_subteams) <> 'array' THEN
    RAISE EXCEPTION 'Sub-teams must be provided as a JSON array.';
  END IF;

  INSERT INTO public.team_settings (key, value, updated_at)
  VALUES ('subteams', next_subteams, NOW())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_at = NOW();

  SELECT display_name INTO v_actor FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_logs (user_id, actor_name, action_type, summary, details)
  VALUES (
    auth.uid(),
    COALESCE(v_actor, 'Admin'),
    'admin_update_subteams',
    'Updated team sub-teams list',
    jsonb_build_object('subteams', next_subteams)
  );

  RETURN next_subteams;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_subteams(
  admin_passkey TEXT,
  target_user_id UUID,
  next_subteams JSONB
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_updated public.profiles;
  v_actor TEXT;
  v_clean JSONB;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  IF jsonb_typeof(next_subteams) <> 'array' THEN
    RAISE EXCEPTION 'Sub-teams must be provided as a JSON array.';
  END IF;

  SELECT COALESCE(jsonb_agg(val), '[]'::jsonb)
  INTO v_clean
  FROM (
    SELECT DISTINCT ON (LOWER(TRIM(elem))) TRIM(elem) AS val
    FROM jsonb_array_elements_text(next_subteams) AS elem
    WHERE LENGTH(TRIM(elem)) > 0
  ) sub;

  UPDATE public.profiles
  SET subteams = v_clean,
      updated_at = NOW()
  WHERE id = target_user_id
  RETURNING * INTO v_updated;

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

  SELECT display_name INTO v_actor FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_logs (user_id, actor_name, action_type, summary, details)
  VALUES (
    auth.uid(),
    COALESCE(v_actor, 'Admin'),
    'admin_update_user_subteams',
    'Updated sub-teams for ' || v_updated.display_name,
    jsonb_build_object('target_user_id', target_user_id, 'subteams', v_clean)
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_write_in_name(
  admin_passkey TEXT,
  target_id TEXT,
  target_name TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor TEXT;
  v_count INTEGER := 0;
BEGIN
  IF NOT public.verify_admin_passkey(admin_passkey) THEN
    RAISE EXCEPTION 'Invalid admin passkey or unauthorized session.';
  END IF;

  IF target_id IS NULL OR target_id NOT LIKE 'manual:%' THEN
    RAISE EXCEPTION 'Only write-in manual entries can be deleted.';
  END IF;

  UPDATE public.tasks
  SET managers = COALESCE(
        (
          SELECT jsonb_agg(elem)
          FROM jsonb_array_elements(COALESCE(managers, '[]'::jsonb)) AS elem
          WHERE NOT (
            (elem->>'id') = target_id
            AND COALESCE(elem->>'kind', '') <> 'subteam'
          )
        ),
        '[]'::jsonb
      ),
      assignees = COALESCE(
        (
          SELECT jsonb_agg(elem)
          FROM jsonb_array_elements(COALESCE(assignees, '[]'::jsonb)) AS elem
          WHERE NOT (
            (elem->>'id') = target_id
            AND COALESCE(elem->>'kind', '') <> 'subteam'
          )
        ),
        '[]'::jsonb
      ),
      updated_at = NOW()
  WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(managers, '[]'::jsonb) || COALESCE(assignees, '[]'::jsonb)) AS elem
    WHERE (elem->>'id') = target_id
      AND COALESCE(elem->>'kind', '') <> 'subteam'
  );

  GET DIAGNOSTICS v_count = ROW_COUNT;

  SELECT display_name INTO v_actor FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.activity_logs (user_id, actor_name, action_type, summary, details)
  VALUES (
    auth.uid(),
    COALESCE(v_actor, 'Admin'),
    'admin_delete_write_in',
    'Deleted write-in name "' || COALESCE(NULLIF(TRIM(target_name), ''), target_id) || '" from ' || v_count || ' tasks',
    jsonb_build_object('target_id', target_id, 'target_name', target_name, 'tasks_updated', v_count)
  );

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_team_passkey(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_admin_passkey(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_accounts(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_seasons(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_season_permissions(TEXT, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_ban(TEXT, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_all_activity_logs(TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_subteams(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_subteams(TEXT, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_write_in_name(TEXT, TEXT, TEXT) TO authenticated;

-- 8. Enable Supabase Realtime Safely
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles',
    'team_settings',
    'seasons',
    'task_groups',
    'tasks',
    'task_chat_messages',
    'activity_logs',
    'gantt_weeks'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END;
$$;
