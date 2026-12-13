import React, { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Ban, Moon, Shield, Sun, Wrench } from 'lucide-react';
import { AdminConsole } from './components/AdminConsole';
import { AuthScreen } from './components/AuthScreen';
import { AvatarCircle } from './components/AvatarChip';
import { HomeSeasons } from './components/HomeSeasons';
import { PasskeyGate } from './components/PasskeyGate';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { SeasonWorkspace, type SeasonTabId } from './components/SeasonWorkspace';
import { SetupAndExportPage } from './components/SetupAndExportPage';
import { getSupabaseClient } from './lib/supabase';
import type { ColorMode, Profile, Season, ThemePreset } from './types/taskcat';

type RouteState =
  | { view: 'passkey' }
  | { view: 'auth' }
  | { view: 'home' }
  | { view: 'season'; seasonId: string; tab: SeasonTabId }
  | { view: 'admin' }
  | { view: 'setup' };

function parseHashRoute(passkeyVerified: boolean, hasSession: boolean): RouteState {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const parts = raw.split('/').filter(Boolean);

  if (parts[0] === 'setup') return { view: 'setup' };
  if (!passkeyVerified) return { view: 'passkey' };
  if (!hasSession) return { view: 'auth' };
  if (parts[0] === 'admin') return { view: 'admin' };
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
  const [configVersion, setConfigVersion] = useState(0);
  const [passkeyVerified, setPasskeyVerified] = useState(
    () => localStorage.getItem('taskcat_team_passkey_ok') === 'true',
  );
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loadingSeasons, setLoadingSeasons] = useState(false);

  const [themePreset, setThemePreset] = useState<ThemePreset>(
    () => (localStorage.getItem('taskcat_theme_preset') as ThemePreset) || 'carbon-diamond',
  );
  const [colorMode, setColorMode] = useState<ColorMode>(
    () => (localStorage.getItem('taskcat_color_mode') as ColorMode) || 'dark',
  );

  const [hashTick, setHashTick] = useState(0);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [confirmOAuthName, setConfirmOAuthName] = useState<string | null>(null);

  // Apply themePreset + colorMode to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (colorMode === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    root.setAttribute('data-theme', themePreset);
    localStorage.setItem('taskcat_theme_preset', themePreset);
    localStorage.setItem('taskcat_color_mode', colorMode);
  }, [themePreset, colorMode]);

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
      const [meRes, profRes, seasRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).single(),
        supabase.from('profiles').select('*').order('display_name'),
        supabase.from('seasons').select('*').order('created_at', { ascending: false }),
      ]);

      if (meRes.data) {
        const me = meRes.data as Profile;
        setCurrentUser(me);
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
    } finally {
      setLoadingSeasons(false);
    }
  }, [session?.user?.app_metadata?.provider]);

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
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [configVersion, loadDirectoryAndSeasons]);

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
          className="text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <span className="w-3 h-3 rotate-45 bg-red-600 inline-block" aria-hidden="true" />
          <span>TaskCat</span>
        </a>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--text-secondary)]">
          {passkeyVerified && session && (
            <>
              <a
                href="#/home"
                className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
              >
                Seasons
              </a>
              <a
                href="#/admin"
                className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
              >
                Admin Console
              </a>
            </>
          )}
          <a
            href="#/setup"
            className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
          >
            GitHub Setup
          </a>
        </nav>

        {/* Zone 3: Right Controls (Light/Dark + Profile or Setup) */}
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

          {currentUser ? (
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
          ) : (
            <button
              type="button"
              onClick={() => navigateHash('/setup')}
              className="btn-alive px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Wrench className="w-3.5 h-3.5" />
              Setup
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
        ) : route.view === 'setup' ? (
          <SetupAndExportPage
            onConfigUpdated={() => setConfigVersion((v) => v + 1)}
            onBack={() =>
              navigateHash(
                !passkeyVerified ? '/passkey' : !session ? '/auth' : '/home',
              )
            }
          />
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
            onOpenSetup={() => navigateHash('/setup')}
          />
        ) : route.view === 'auth' ? (
          <AuthScreen
            onSuccess={() => navigateHash('/home')}
            onResetPasskey={handleResetPasskey}
          />
        ) : route.view === 'admin' && currentUser ? (
          <AdminConsole
            currentUser={currentUser}
            onRefreshProfiles={() => loadDirectoryAndSeasons(currentUser.id)}
          />
        ) : route.view === 'season' && currentUser ? (
          <SeasonWorkspace
            seasonId={route.seasonId}
            activeTab={route.tab}
            profiles={profiles}
            currentUser={currentUser}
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
            <a href="#/admin" className="text-xs font-semibold py-1 inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-red-500" />
              Admin
            </a>
            <a href="#/setup" className="text-xs font-semibold py-1">
              Setup
            </a>
          </div>
        )}
      </main>

      {/* Profile Settings Modal */}
      {showProfileModal && currentUser && (
        <ProfileSettingsModal
          profile={currentUser}
          themePreset={themePreset}
          colorMode={colorMode}
          onChangeTheme={handleChangeTheme}
          onUpdateProfileName={handleUpdateName}
          onSignOut={handleSignOut}
          onResetPasskey={handleResetPasskey}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {/* OAuth Display Name Confirmation Modal */}
      {confirmOAuthName !== null && currentUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm surface-card rounded-2xl p-6 animate-modal-pop space-y-4">
            <h2 className="text-base font-bold">Confirm Your Display Name</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              We imported your name from your login provider. Confirm or update it (First Name + Last
              Initial is recommended):
            </p>
            <input
              type="text"
              value={confirmOAuthName}
              onChange={(e) => setConfirmOAuthName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
            />
            <button
              type="button"
              onClick={async () => {
                if (confirmOAuthName.trim()) {
                  await handleUpdateName(confirmOAuthName.trim());
                }
                localStorage.setItem(`taskcat_name_confirmed_${currentUser.id}`, 'true');
                setConfirmOAuthName(null);
              }}
              className="btn-alive w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              Confirm & Continue
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
