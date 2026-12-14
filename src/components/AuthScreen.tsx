import React, { useState } from 'react';
import { LogIn, Mail, Lock, UserPlus, AlertCircle, ArrowRight, Layers } from 'lucide-react';
import { DEFAULT_SUBTEAMS } from '../lib/subteams';
import { getSupabaseClient } from '../lib/supabase';

interface AuthScreenProps {
  subteamOptions?: string[];
  onSuccess: () => void;
  onResetPasskey: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  subteamOptions = DEFAULT_SUBTEAMS,
  onSuccess,
  onResetPasskey,
}) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastInitial, setLastInitial] = useState('');
  const [selectedSubteams, setSelectedSubteams] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const supabase = getSupabaseClient();

  const toggleSubteam = (name: string) => {
    setSelectedSubteams((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name],
    );
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!supabase) {
      setError('Supabase is not connected.');
      return;
    }

    if (mode === 'signup') {
      const f = firstName.trim();
      const l = lastInitial.trim().replace(/\.$/, '').slice(0, 1).toUpperCase();
      if (!f || !l) {
        setError('Please enter both your first name and last initial (e.g. Evan M.).');
        return;
      }
      if (selectedSubteams.length === 0) {
        setError('Please select at least one sub-team for your account.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }

      const displayName = `${f} ${l}.`;
      setLoading(true);
      try {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin + window.location.pathname,
            data: {
              display_name: displayName,
              full_name: displayName,
              subteams: selectedSubteams,
            },
          },
        });
        if (signUpErr) {
          setError(signUpErr.message);
        } else if (data.session) {
          onSuccess();
        } else {
          setMessage('Account created! Check your email inbox to confirm your address, then sign in.');
          setMode('signin');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Sign up failed.');
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(true);
      try {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
        } else {
          onSuccess();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Sign in failed.');
      } finally {
        setLoading(false);
      }
    }
  };

  const handleOAuth = async (provider: 'discord' | 'github') => {
    setError('');
    if (!supabase) return;
    setLoading(true);
    try {
      const redirectTo = window.location.origin + window.location.pathname;
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo },
      });
      if (oauthErr) {
        setError(oauthErr.message);
        setLoading(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OAuth login failed.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md surface-card rounded-2xl p-8 animate-modal-pop">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold tracking-tight">
              {mode === 'signin' ? 'Sign in to TaskCat' : 'Create Cat Attack Account'}
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              FRC #451 Member Access · Email, Discord, or GitHub
            </p>
          </div>
          <div className="flex p-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError('');
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-red-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-red-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Sign Up
            </button>
          </div>
        </div>

        {/* OAuth Buttons */}
        <div className="grid grid-cols-2 gap-3 mb-5">
          <button
            type="button"
            disabled={loading}
            onClick={() => handleOAuth('discord')}
            className="btn-alive py-2.5 px-3 rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028z" />
            </svg>
            Discord
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => handleOAuth('github')}
            className="btn-alive py-2.5 px-3 rounded-xl bg-[#24292F] hover:bg-[#1b1f23] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 border border-white/10 disabled:opacity-60"
          >
            <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
            GitHub
          </button>
        </div>

        <div className="relative flex items-center my-5">
          <div className="flex-grow border-t border-[var(--border-hairline)]" />
          <span className="px-3 text-[11px] text-[var(--text-muted)]">or use email</span>
          <div className="flex-grow border-t border-[var(--border-hairline)]" />
        </div>

        <form onSubmit={handleEmailAuth} className="space-y-3.5">
          {mode === 'signup' && (
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  First Name
                </label>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Evan"
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Last Initial
                </label>
                <input
                  type="text"
                  required
                  maxLength={2}
                  value={lastInitial}
                  onChange={(e) => setLastInitial(e.target.value)}
                  placeholder="M"
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm uppercase focus:outline-none focus:border-red-500"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@team451.org"
                className="w-full pl-10 pr-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-10 pr-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          {mode === 'signup' && (
            <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-red-500" />
                  Your Sub-Teams (Required)
                </span>
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  {selectedSubteams.length} selected
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Select the sub-teams you belong to so you receive their task updates in your Inbox.
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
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
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {message && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2">
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn-alive w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {mode === 'signin' ? <LogIn className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
            <span>{mode === 'signin' ? 'Sign In' : 'Create Account'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Passkey verified for this browser</span>
          <button
            type="button"
            onClick={onResetPasskey}
            className="hover:text-[var(--text-primary)] underline underline-offset-4"
          >
            Re-enter Passkey
          </button>
        </div>
      </div>
    </div>
  );
};
