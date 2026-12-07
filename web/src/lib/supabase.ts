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
        // No e-mail links exist (username sign-in): sessions never arrive in the URL.
        detectSessionInUrl: false,
        storageKey: 'zpc.auth',
      },
    });
  }
  return client;
}
