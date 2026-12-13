import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  Globe,
  ShieldCheck,
} from 'lucide-react';
import {
  clearSupabaseConfig,
  getSavedSupabaseConfig,
  isValidSupabaseConfig,
  saveSupabaseConfig,
} from '../lib/supabase';

interface SetupAndExportPageProps {
  onConfigUpdated: () => void;
  onBack: () => void;
}

export const SetupAndExportPage: React.FC<SetupAndExportPageProps> = ({
  onConfigUpdated,
  onBack,
}) => {
  const initial = getSavedSupabaseConfig();
  const [url, setUrl] = useState(initial.url);
  const [anonKey, setAnonKey] = useState(initial.anonKey);
  const [sqlText, setSqlText] = useState('');
  const [copiedSql, setCopiedSql] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/supabase_setup.sql')
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => setSqlText(t))
      .catch(() => setSqlText(''));
  }, []);

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice('');
    if (!isValidSupabaseConfig({ url: url.trim(), anonKey: anonKey.trim() })) {
      setError(
        'Please enter a valid Supabase Project URL (https://...supabase.co) and Anon Public Key.',
      );
      return;
    }
    saveSupabaseConfig(url, anonKey);
    setSavedNotice('Supabase connection saved! You can now unlock TaskCat with your team passkey.');
    onConfigUpdated();
  };

  const handleDisconnect = () => {
    clearSupabaseConfig();
    setUrl('');
    setAnonKey('');
    setSavedNotice('Cleared saved Supabase settings.');
    onConfigUpdated();
  };

  const handleCopySql = async () => {
    if (!sqlText) return;
    await navigator.clipboard.writeText(sqlText);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2000);
  };

  const handleDownloadSql = () => {
    const blob = new Blob([sqlText], { type: 'text/sql;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'supabase_setup.sql';
    a.click();
    URL.revokeObjectURL(href);
  };

  const handleDownloadGitHubPagesHtml = async () => {
    const res = await fetch('/github-pages/index.html');
    if (!res.ok) return;
    let html = await res.text();
    const cfg = getSavedSupabaseConfig();
    if (isValidSupabaseConfig(cfg)) {
      html = html
        .replace('__TASKCAT_SUPABASE_URL__', cfg.url)
        .replace('__TASKCAT_SUPABASE_ANON_KEY__', cfg.anonKey);
    } else {
      html = html
        .replace('__TASKCAT_SUPABASE_URL__', '')
        .replace('__TASKCAT_SUPABASE_ANON_KEY__', '');
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'index.html';
    a.click();
    URL.revokeObjectURL(href);
  };

  const redirectUrl = window.location.origin + window.location.pathname;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="btn-alive p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-red-500 text-[var(--text-secondary)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Supabase & GitHub Pages Setup
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              Connect your Supabase project and download your zero-build GitHub Pages files.
            </p>
          </div>
        </div>
      </div>

      {/* Step 1: Connect Supabase */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Database className="w-5 h-5 text-red-500" />
          <h2 className="text-base font-bold">1. Connect Your Supabase Project</h2>
        </div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          In your Supabase dashboard, open <strong>Project Settings → API</strong> and copy your{' '}
          <strong>Project URL</strong> and <strong>anon public</strong> key. (This key is safe for
          browsers because Row Level Security protects your data.)
        </p>

        <form onSubmit={handleSaveConfig} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Supabase Project URL
              </label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://your-project-id.supabase.co"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Supabase Anon Public Key
              </label>
              <input
                type="text"
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
          {savedNotice && (
            <div className="text-xs text-emerald-500 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2">
              {savedNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              Save Connection
            </button>
            {initial.url && (
              <button
                type="button"
                onClick={handleDisconnect}
                className="btn-alive px-4 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-secondary)]"
              >
                Clear Connection
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Step 2: SQL Script */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-red-500" />
            <div>
              <h2 className="text-base font-bold">2. Run the PostgreSQL Setup Script</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Creates all tables, RLS policies, user signup trigger, Realtime, and secure passkey RPCs.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopySql}
              className="btn-alive px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-red-500 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copiedSql ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedSql ? 'Copied SQL!' : 'Copy SQL'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSql}
              className="btn-alive px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Download supabase_setup.sql
            </button>
          </div>
        </div>

        <pre className="max-h-56 overflow-auto p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-mono-tabular text-[var(--text-secondary)]">
          {sqlText || 'Loading supabase_setup.sql...'}
        </pre>
      </div>

      {/* Step 3: Discord & GitHub Auth + GitHub Pages Export */}
      <div className="surface-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-red-500" />
            <div>
              <h2 className="text-base font-bold">3. Enable OAuth & Host on GitHub Pages</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Download a single, zero-build HTML file you can upload straight to GitHub Pages.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadGitHubPagesHtml}
            className="btn-alive px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download GitHub Pages index.html
          </button>
        </div>

        <ol className="space-y-2 text-xs text-[var(--text-secondary)] list-decimal list-inside leading-relaxed">
          <li>
            In Supabase, go to <strong>Authentication → Providers</strong> and turn on{' '}
            <strong>Email</strong>, <strong>Discord</strong>, and <strong>GitHub</strong>.
          </li>
          <li>
            In <strong>Authentication → URL Configuration</strong>, add your GitHub Pages URL (and{' '}
            <code className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono-tabular">
              {redirectUrl}
            </code>{' '}
            if testing here) under <strong>Redirect URLs</strong>.
          </li>
          <li>
            Click <strong>Download GitHub Pages index.html</strong> above (it automatically embeds
            your saved Supabase URL & Anon Key if you saved them in Step 1).
          </li>
          <li>
            Create a GitHub repository, upload that single{' '}
            <code className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono-tabular">
              index.html
            </code>{' '}
            file, and turn on <strong>Settings → Pages → Deploy from branch (main)</strong>.
          </li>
        </ol>

        <div className="pt-2">
          <a
            href="/github-pages/index.html"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-500 hover:text-red-400"
          >
            <span>Preview standalone GitHub Pages index.html</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};
