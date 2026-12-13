import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const STORAGE_URL_KEY = 'taskcat_supabase_url';
const STORAGE_ANON_KEY = 'taskcat_supabase_anon_key';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

const DEFAULT_SUPABASE_URL = 'https://wesjylyxjfimpsmcakbx.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_MdTm8SMEBZ6Z6Zjphfegjg_OgoTo9k2';

export function getSavedSupabaseConfig(): SupabaseConfig {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const envAnon = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  const storedUrl = localStorage.getItem(STORAGE_URL_KEY)?.trim() || '';
  const storedAnon = localStorage.getItem(STORAGE_ANON_KEY)?.trim() || '';

  return {
    url: storedUrl || envUrl || DEFAULT_SUPABASE_URL,
    anonKey: storedAnon || envAnon || DEFAULT_SUPABASE_KEY,
  };
}

export function saveSupabaseConfig(url: string, anonKey: string): void {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanAnon = anonKey.trim();
  localStorage.setItem(STORAGE_URL_KEY, cleanUrl);
  localStorage.setItem(STORAGE_ANON_KEY, cleanAnon);
  cachedClient = null;
  cachedKey = '';
}

export function clearSupabaseConfig(): void {
  localStorage.removeItem(STORAGE_URL_KEY);
  localStorage.removeItem(STORAGE_ANON_KEY);
  cachedClient = null;
  cachedKey = '';
}

export function isValidSupabaseConfig(cfg: SupabaseConfig): boolean {
  return (
    cfg.url.startsWith('https://') &&
    cfg.url.includes('.supabase.') &&
    cfg.anonKey.length > 20
  );
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSavedSupabaseConfig();
  if (!isValidSupabaseConfig(cfg)) {
    return null;
  }
  const key = `${cfg.url}|${cfg.anonKey}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }
  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedKey = key;
  return cachedClient;
}
