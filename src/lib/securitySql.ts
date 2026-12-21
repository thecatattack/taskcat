export const SECURITY_RLS_MIGRATION_SQL = `-- TaskCat Security & RLS Enforcement Migration
-- Safe to run on existing databases without overwriting passkeys.

ALTER TABLE public.internal_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_secrets FROM anon, authenticated;

DROP POLICY IF EXISTS "internal_secrets_deny_all" ON public.internal_secrets;
CREATE POLICY "internal_secrets_deny_all" ON public.internal_secrets
  FOR ALL TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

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

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gantt_weeks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_settings_select_all" ON public.team_settings;
CREATE POLICY "team_settings_select_all" ON public.team_settings
  FOR SELECT TO anon, authenticated
  USING (TRUE);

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

GRANT EXECUTE ON FUNCTION public.admin_list_seasons(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_season_permissions(TEXT, UUID, JSONB) TO authenticated;
`;
