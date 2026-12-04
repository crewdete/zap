import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readConfig } from './env';

let client: SupabaseClient | null = null;

/** Single browser Supabase client (publishable key + the user's session JWT). */
export function getSupabase(): SupabaseClient {
  if (!client) {
    const { supabaseUrl, supabaseKey } = readConfig();
    client = createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true, // session restored after refresh (localStorage)
        autoRefreshToken: true,
        // Password recovery uses token_hash + verifyOtp on /reset-password, so tokens
        // are never read from the URL automatically.
        detectSessionInUrl: false,
        storageKey: 'zpc.auth',
      },
    });
  }
  return client;
}
