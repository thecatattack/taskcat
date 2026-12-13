import React, { useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';

interface PasskeyGateProps {
  onVerified: () => void;
}

export const PasskeyGate: React.FC<PasskeyGateProps> = ({ onVerified }) => {
  const [passkey, setPasskey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const supabase = getSupabaseClient();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!supabase) {
      setError('Supabase is not connected yet. Add your Supabase URL and Anon Key to connect.');
      return;
    }

    if (!passkey.trim()) {
      setError('Please enter your team passkey.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: rpcError } = await supabase.rpc('verify_team_passkey', {
        attempt: passkey.trim(),
      });
      if (rpcError) {
        setError(rpcError.message || 'Could not verify passkey against Supabase.');
      } else if (data === true) {
        localStorage.setItem('taskcat_team_passkey_ok', 'true');
        onVerified();
      } else {
        setError('Incorrect team passkey. Please check with a Cat Attack lead.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md surface-card rounded-2xl p-8 animate-modal-pop">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-red-600/15 border border-red-600/30 flex items-center justify-center text-red-500">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">FRC #451 Team Gate</h1>
            <p className="text-xs text-[var(--text-muted)]">
              Cat Attack Robotics · Protected Workspace
            </p>
          </div>
        </div>

        <p className="text-sm text-[var(--text-secondary)] mb-6 leading-relaxed">
          Enter the team passkey to unlock TaskCat. Once verified, this browser will remember your
          access so you can go straight to sign-in next time.
        </p>

        {!supabase && (
          <div className="mb-5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
            <p className="font-semibold">Waiting for Supabase Connection</p>
            <p className="opacity-90">
              Share your Supabase Project URL and Anon Public Key in chat to connect your team
              database.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="team-passkey" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Team Passkey
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="team-passkey"
                type="password"
                autoComplete="off"
                value={passkey}
                onChange={(e) => setPasskey(e.target.value)}
                placeholder="Enter team passkey"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-red-500 transition-colors"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn-alive w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <span>{loading ? 'Verifying with Supabase...' : 'Unlock TaskCat'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
