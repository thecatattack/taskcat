import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Ban, Inbox, Moon, Shield, Sun } from 'lucide-react';
import { AdminConsole } from './components/AdminConsole';
import { AuthScreen } from './components/AuthScreen';
import { AvatarCircle } from './components/AvatarChip';
import { HomeSeasons } from './components/HomeSeasons';
import { InboxView } from './components/InboxView';
import { PasskeyGate } from './components/PasskeyGate';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { SeasonWorkspace, type SeasonTabId } from './components/SeasonWorkspace';
import { TaskCatLogo } from './components/TaskCatLogo';
import {
  CHAT_READ_EVENT,
  doesMessageMentionUser,
  getChatReadState,
  getTaskReadCutoff,
  isMessageAfterCutoff,
  type ChatReadState,
} from './lib/mentions';
import {
  DEFAULT_SUBTEAMS,
  cacheProfileSubteams,
  doesTaskMatchUserSubteams,
  getProfileSubteams,
  isTaskAssignedToFullTeam,
  normalizeSubteamList,
} from './lib/subteams';
import { getSupabaseClient } from './lib/supabase';
import type {
  ColorMode,
  Profile,
  Season,
  Task,
  TaskChatMessage,
  ThemePreset,
} from './types/taskcat';

type RouteState =
  | { view: 'passkey' }
  | { view: 'auth' }
  | { view: 'home' }
  | { view: 'inbox'; taskId?: string }
  | { view: 'season'; seasonId: string; tab: SeasonTabId }
  | { view: 'admin' };

function parseHashRoute(passkeyVerified: boolean, hasSession: boolean): RouteState {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const parts = raw.split('/').filter(Boolean);

  if (!passkeyVerified) return { view: 'passkey' };
  if (!hasSession) return { view: 'auth' };
  if (parts[0] === 'admin') return { view: 'admin' };
  if (parts[0] === 'inbox') return { view: 'inbox', taskId: parts[1] };
  if (parts[0] === 'season' && parts[1]) {
    const tabCandidate = parts[2] as SeasonTabId | undefined;
    const validTabs: SeasonTabId[] = ['overview', 'tasks', 'gantt', 'activity'];
    return {
      view: 'season',
      seasonId: parts[1],
      tab: tabCandidate && validTabs.includes(tabCandidate) ? tabCandidate : 'overview',
    };
  }
  return { view: 'home' };
}

function navigateHash(path: string) {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}

export default function App() {
  const [passkeyVerified, setPasskeyVerified] = useState(
    () => localStorage.getItem('taskcat_team_passkey_ok') === 'true',
  );
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loadingSeasons, setLoadingSeasons] = useState(false);

  const [recentMessages, setRecentMessages] = useState<TaskChatMessage[]>([]);
  const [allTasksMeta, setAllTasksMeta] = useState<Pick<Task, 'id' | 'managers' | 'assignees'>[]>([]);
  const [chatReadState, setChatReadState] = useState<ChatReadState>({ tasks: {} });

  const [themePreset, setThemePreset] = useState<ThemePreset>(
    () => (localStorage.getItem('taskcat_theme_preset') as ThemePreset) || 'carbon-diamond',
  );
  const [colorMode, setColorMode] = useState<ColorMode>(
    () => (localStorage.getItem('taskcat_color_mode') as ColorMode) || 'dark',
  );

  const [hashTick, setHashTick] = useState(0);
  const [subteamOptions, setSubteamOptions] = useState<string[]>(DEFAULT_SUBTEAMS);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [confirmOAuthName, setConfirmOAuthName] = useState<string | null>(null);
  const [onboardingSubteams, setOnboardingSubteams] = useState<string[]>([]);
  const [onboardingError, setOnboardingError] = useState('');
  const [savingOnboarding, setSavingOnboarding] = useState(false);

  // Apply themePreset + colorMode to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (colorMode === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    root.setAttribute('data-theme', themePreset);
    localStorage.setItem('taskcat_theme_preset', themePreset);
    localStorage.setItem('taskcat_color_mode', colorMode);
  }, [themePreset, colorMode]);

  const loadSubteams = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    try {
      const { data, error } = await supabase
        .from('team_settings')
        .select('value')
        .eq('key', 'subteams')
        .maybeSingle();
      if (!error && data && Array.isArray(data.value)) {
        const clean = normalizeSubteamList(data.value);
        if (clean.length > 0) setSubteamOptions(clean);
      }
    } catch {
      // Fallback gracefully to DEFAULT_SUBTEAMS if table hasn't been migrated yet
    }
  }, []);

  // Load team sub-teams on mount & listen for Realtime changes
  useEffect(() => {
    loadSubteams();
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel('team-subteams-settings')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'team_settings', filter: 'key=eq.subteams' },
        (payload) => {
          const next = (payload.new as { value?: unknown } | null)?.value;
          const clean = normalizeSubteamList(next);
          if (clean.length > 0) setSubteamOptions(clean);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadSubteams]);

  // Listen to hash changes
  useEffect(() => {
    const onHash = () => setHashTick((n) => n + 1);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadDirectoryAndSeasons = useCallback(async (userId: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setLoadingSeasons(true);
    try {
      const [meRes, profRes, seasRes, msgRes, taskRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).single(),
        supabase.from('profiles').select('*').order('display_name'),
        supabase.from('seasons').select('*').order('created_at', { ascending: false }),
        supabase
          .from('task_chat_messages')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(300),
        supabase.from('tasks').select('id, managers, assignees'),
      ]);

      if (meRes.data) {
        const me = meRes.data as Profile;
        setCurrentUser(me);
        setChatReadState(getChatReadState(me.id));
        if (me.theme_preset) setThemePreset(me.theme_preset);
        if (me.color_mode) setColorMode(me.color_mode);

        // Prompt OAuth users once to confirm their display name
        const provider = session?.user?.app_metadata?.provider;
        const confirmedKey = `taskcat_name_confirmed_${me.id}`;
        if (
          provider &&
          provider !== 'email' &&
          !localStorage.getItem(confirmedKey)
        ) {
          setConfirmOAuthName(me.display_name);
        }
      }
      if (profRes.data) setProfiles(profRes.data as Profile[]);
      if (seasRes.data) setSeasons(seasRes.data as Season[]);
      if (msgRes.data) setRecentMessages(msgRes.data as TaskChatMessage[]);
      if (taskRes.data) {
        setAllTasksMeta(taskRes.data as Pick<Task, 'id' | 'managers' | 'assignees'>[]);
      }
      await loadSubteams();
    } finally {
      setLoadingSeasons(false);
    }
  }, [session?.user?.app_metadata?.provider, loadSubteams]);

  // Auth listener
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setSession(null);
      setCurrentUser(null);
      setAuthReady(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
      if (data.session?.user) {
        loadDirectoryAndSeasons(data.session.user.id);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
      if (nextSession?.user) {
        loadDirectoryAndSeasons(nextSession.user.id);
      } else {
        setCurrentUser(null);
        setRecentMessages([]);
        setAllTasksMeta([]);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [loadDirectoryAndSeasons]);

  // Global realtime listener for Inbox unread count & live @mention badges
  useEffect(() => {
    if (!currentUser || currentUser.is_banned) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const syncRead = () => setChatReadState(getChatReadState(currentUser.id));
    syncRead();
    window.addEventListener(CHAT_READ_EVENT, syncRead);

    const channel = supabase
      .channel(`global-inbox-badge-${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'task_chat_messages' },
        (payload) => {
          const incoming = payload.new as TaskChatMessage;
          setRecentMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [incoming, ...prev],
          );
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks' },
        async () => {
          const { data } = await supabase.from('tasks').select('id, managers, assignees');
          if (data) setAllTasksMeta(data as Pick<Task, 'id' | 'managers' | 'assignees'>[]);
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles' },
        (payload) => {
          const updated = payload.new as Profile;
          setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          if (updated.id === currentUser.id) {
            setCurrentUser(updated);
            if (Array.isArray(updated.subteams)) {
              cacheProfileSubteams(updated.id, updated.subteams);
            }
          }
        },
      )
      .subscribe();

    return () => {
      window.removeEventListener(CHAT_READ_EVENT, syncRead);
      supabase.removeChannel(channel);
    };
  }, [currentUser]);

  const userSubteams = useMemo(
    () =>
      getProfileSubteams(
        currentUser,
        (session?.user?.user_metadata as Record<string, unknown> | undefined) || null,
      ),
    [currentUser, session?.user?.user_metadata],
  );

  const unreadInboxCount = useMemo(() => {
    if (!currentUser) return 0;

    const myTaskIds = new Set<string>();
    for (const t of allTasksMeta) {
      const assigned =
        (t.managers || []).some((m) => m.id === currentUser.id) ||
        (t.assignees || []).some((a) => a.id === currentUser.id) ||
        isTaskAssignedToFullTeam(t) ||
        doesTaskMatchUserSubteams(t, userSubteams);
      if (assigned) myTaskIds.add(t.id);
    }
    for (const m of recentMessages) {
      if (m.user_id === currentUser.id) myTaskIds.add(m.task_id);
    }

    let count = 0;
    for (const m of recentMessages) {
      if (m.user_id === currentUser.id) continue;
      const cutoff = getTaskReadCutoff(chatReadState, m.task_id);
      if (!isMessageAfterCutoff(m, cutoff)) continue;
      if (doesMessageMentionUser(m.message, currentUser) || myTaskIds.has(m.task_id)) {
        count += 1;
      }
    }
    return count;
  }, [currentUser, userSubteams, allTasksMeta, recentMessages, chatReadState]);

  const route = parseHashRoute(passkeyVerified, Boolean(session));
  void hashTick;

  const handleChangeTheme = async (nextPreset: ThemePreset, nextMode: ColorMode) => {
    setThemePreset(nextPreset);
    setColorMode(nextMode);
    const supabase = getSupabaseClient();
    if (supabase && currentUser) {
      await supabase
        .from('profiles')
        .update({ theme_preset: nextPreset, color_mode: nextMode })
        .eq('id', currentUser.id);
    }
  };

  const handleUpdateName = async (newName: string) => {
    const supabase = getSupabaseClient();
    if (!supabase || !currentUser) return;
    const { data, error } = await supabase
      .from('profiles')
      .update({ display_name: newName })
      .eq('id', currentUser.id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    if (data) {
      setCurrentUser(data as Profile);
      localStorage.setItem(`taskcat_name_confirmed_${currentUser.id}`, 'true');
    }
  };

  const handleUpdateSubteams = async (nextSubteams: string[]) => {
    const supabase = getSupabaseClient();
    if (!supabase || !currentUser) return;

    const clean = normalizeSubteamList(nextSubteams);
    if (clean.length === 0) {
      throw new Error('Select at least one sub-team for your account.');
    }

    cacheProfileSubteams(currentUser.id, clean);

    const { error: authErr } = await supabase.auth.updateUser({
      data: { subteams: clean },
    });
    if (authErr) throw new Error(authErr.message);

    // Sync to profiles.subteams when column exists; fail gracefully if SQL migration wasn't run yet
    const { data: profData, error: profErr } = await supabase
      .from('profiles')
      .update({ subteams: clean })
      .eq('id', currentUser.id)
      .select('*')
      .single();

    if (!profErr && profData) {
      setCurrentUser(profData as Profile);
      setProfiles((prev) =>
        prev.map((p) => (p.id === currentUser.id ? (profData as Profile) : p)),
      );
    } else {
      setCurrentUser((prev) => (prev ? { ...prev, subteams: clean } : prev));
      setProfiles((prev) =>
        prev.map((p) => (p.id === currentUser.id ? { ...p, subteams: clean } : p)),
      );
    }
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    if (supabase) await supabase.auth.signOut();
    setShowProfileModal(false);
    navigateHash('/auth');
  };

  const handleResetPasskey = () => {
    localStorage.removeItem('taskcat_team_passkey_ok');
    setPasskeyVerified(false);
    setShowProfileModal(false);
    navigateHash('/passkey');
  };

  const bgPatternClass =
    themePreset === 'carbon-diamond'
      ? 'bg-pattern-carbon-diamond'
      : themePreset === 'slate-circuit'
      ? 'bg-pattern-slate-circuit'
      : '';

  return (
    <div className={`min-h-screen flex flex-col ${bgPatternClass}`}>
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 h-16 px-4 sm:px-6 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/90 backdrop-blur-md flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#/home"
          className="text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0 flex items-center gap-2.5"
        >
          <TaskCatLogo className="w-7 h-7 shrink-0" />
          <span>TaskCat</span>
        </a>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--text-secondary)]">
          {passkeyVerified && session && (
            <>
              <a
                href="#/home"
                className={`hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 ${
                  route.view === 'home' ? 'text-[var(--text-primary)] font-semibold' : ''
                }`}
              >
                Seasons
              </a>
              <a
                href="#/inbox"
                className={`hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  route.view === 'inbox' ? 'text-[var(--text-primary)] font-semibold' : ''
                }`}
              >
                <span>Inbox</span>
                {unreadInboxCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-none">
                    {unreadInboxCount > 99 ? '99+' : unreadInboxCount}
                  </span>
                )}
              </a>
              <a
                href="#/admin"
                className={`hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 ${
                  route.view === 'admin' ? 'text-[var(--text-primary)] font-semibold' : ''
                }`}
              >
                Admin Console
              </a>
            </>
          )}
        </nav>

        {/* Zone 3: Right Controls (Light/Dark + Profile) */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              handleChangeTheme(themePreset, colorMode === 'dark' ? 'light' : 'dark')
            }
            className="btn-alive p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)]"
            title={colorMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle Light/Dark Mode"
          >
            {colorMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="btn-alive flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 whitespace-nowrap shrink-0"
            >
              <AvatarCircle
                participant={{
                  id: currentUser.id,
                  name: currentUser.display_name,
                  avatar_url: currentUser.avatar_url,
                  is_manual: false,
                }}
                size="xs"
              />
              <span className="text-xs font-semibold max-w-[120px] truncate">
                {currentUser.display_name}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1">
        {!authReady ? (
          <div className="flex items-center justify-center py-24 text-xs text-[var(--text-muted)]">
            Connecting to TaskCat...
          </div>
        ) : currentUser?.is_banned ? (
          <div className="max-w-md mx-auto px-4 py-16">
            <div className="surface-card rounded-2xl p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-600/30 text-red-500 mx-auto flex items-center justify-center">
                <Ban className="w-6 h-6" />
              </div>
              <h1 className="text-lg font-bold">Account Suspended</h1>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                This account has been banned by a Team #451 Admin. Contact a team lead if you
                believe this was a mistake.
              </p>
              <button
                type="button"
                onClick={handleSignOut}
                className="btn-alive px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : route.view === 'passkey' ? (
          <PasskeyGate
            onVerified={() => {
              setPasskeyVerified(true);
              navigateHash(session ? '/home' : '/auth');
            }}
          />
        ) : route.view === 'auth' ? (
          <AuthScreen
            subteamOptions={subteamOptions}
            onSuccess={() => navigateHash('/home')}
            onResetPasskey={handleResetPasskey}
          />
        ) : route.view === 'admin' && currentUser ? (
          <AdminConsole
            currentUser={currentUser}
            subteamOptions={subteamOptions}
            onRefreshProfiles={() => loadDirectoryAndSeasons(currentUser.id)}
            onRefreshSubteams={loadSubteams}
          />
        ) : route.view === 'inbox' && currentUser ? (
          <InboxView
            currentUser={currentUser}
            userSubteams={userSubteams}
            profiles={profiles}
            seasons={seasons}
            initialTaskId={route.taskId || null}
            onOpenSeasonTasks={(seasonId) => navigateHash(`/season/${seasonId}/tasks`)}
            onBackSeasons={() => navigateHash('/home')}
          />
        ) : route.view === 'season' && currentUser ? (
          <SeasonWorkspace
            seasonId={route.seasonId}
            activeTab={route.tab}
            profiles={profiles}
            currentUser={currentUser}
            subteamOptions={subteamOptions}
            colorMode={colorMode}
            onChangeTab={(tab) => navigateHash(`/season/${route.seasonId}/${tab}`)}
            onBackHome={() => navigateHash('/home')}
            onSeasonDeleted={() => {
              loadDirectoryAndSeasons(currentUser.id);
              navigateHash('/home');
            }}
          />
        ) : currentUser ? (
          <HomeSeasons
            seasons={seasons}
            loading={loadingSeasons}
            profile={currentUser}
            onOpenSeason={(id) => navigateHash(`/season/${id}/overview`)}
            onSeasonCreated={(created) => {
              setSeasons((prev) => [created, ...prev]);
              navigateHash(`/season/${created.id}/tasks`);
            }}
          />
        ) : (
          <div className="flex items-center justify-center py-24 text-xs text-[var(--text-muted)]">
            Loading your Team #451 profile...
          </div>
        )}

        {/* Mobile Quick Nav Bar (only when signed in, compact <= 15% height) */}
        {passkeyVerified && session && currentUser && !currentUser.is_banned && (
          <div className="md:hidden fixed bottom-3 inset-x-4 z-40 surface-card rounded-2xl px-4 py-2 flex items-center justify-around shadow-lg">
            <a href="#/home" className="text-xs font-semibold py-1">
              Seasons
            </a>
            <a href="#/inbox" className="text-xs font-semibold py-1 inline-flex items-center gap-1">
              <Inbox className="w-3.5 h-3.5 text-red-500" />
              <span>Inbox</span>
              {unreadInboxCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-none">
                  {unreadInboxCount > 99 ? '99+' : unreadInboxCount}
                </span>
              )}
            </a>
            <a href="#/admin" className="text-xs font-semibold py-1 inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-red-500" />
              Admin
            </a>
          </div>
        )}
      </main>

      {/* Profile Settings Modal */}
      {showProfileModal && currentUser && (
        <ProfileSettingsModal
          profile={currentUser}
          subteamOptions={subteamOptions}
          userSubteams={userSubteams}
          themePreset={themePreset}
          colorMode={colorMode}
          onChangeTheme={handleChangeTheme}
          onUpdateProfileName={handleUpdateName}
          onUpdateProfileSubteams={handleUpdateSubteams}
          onSignOut={handleSignOut}
          onResetPasskey={handleResetPasskey}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {/* OAuth Display Name & Required Sub-Teams Onboarding Modal */}
      {currentUser &&
        !currentUser.is_banned &&
        (confirmOAuthName !== null || userSubteams.length === 0) && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
            <div className="w-full max-w-md surface-card rounded-2xl p-6 animate-modal-pop space-y-4">
              <div>
                <h2 className="text-base font-bold">
                  {confirmOAuthName !== null
                    ? 'Complete Your Team #451 Profile'
                    : 'Select Your Sub-Teams'}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  {userSubteams.length === 0
                    ? 'Pick the sub-teams you belong to so tasks assigned to your sub-team send notifications to your Inbox. You can edit these anytime in Profile Settings.'
                    : 'Confirm or update your display name (First Name + Last Initial is recommended):'}
                </p>
              </div>

              {confirmOAuthName !== null && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={confirmOAuthName}
                    onChange={(e) => setConfirmOAuthName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                  />
                </div>
              )}

              {userSubteams.length === 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                    Your Sub-Teams *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {subteamOptions.map((st) => {
                      const active = onboardingSubteams.includes(st);
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            setOnboardingError('');
                            setOnboardingSubteams((prev) =>
                              prev.includes(st)
                                ? prev.filter((item) => item !== st)
                                : [...prev, st],
                            );
                          }}
                          className={`btn-alive px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                            active
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-red-500'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {onboardingError && (
                <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                  {onboardingError}
                </div>
              )}

              <button
                type="button"
                disabled={savingOnboarding}
                onClick={async () => {
                  setOnboardingError('');
                  if (userSubteams.length === 0 && onboardingSubteams.length === 0) {
                    setOnboardingError('Please select at least one sub-team to continue.');
                    return;
                  }
                  setSavingOnboarding(true);
                  try {
                    if (confirmOAuthName !== null && confirmOAuthName.trim()) {
                      await handleUpdateName(confirmOAuthName.trim());
                    }
                    if (userSubteams.length === 0) {
                      await handleUpdateSubteams(onboardingSubteams);
                      setOnboardingSubteams([]);
                    }
                    localStorage.setItem(`taskcat_name_confirmed_${currentUser.id}`, 'true');
                    setConfirmOAuthName(null);
                  } catch (err) {
                    setOnboardingError(
                      err instanceof Error ? err.message : 'Failed to save your settings.',
                    );
                  } finally {
                    setSavingOnboarding(false);
                  }
                }}
                className="btn-alive w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingOnboarding ? 'Saving...' : 'Confirm & Continue'}
              </button>
            </div>
          </div>
        )}
    </div>
  );
}
