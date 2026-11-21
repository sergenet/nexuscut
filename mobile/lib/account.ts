import { supabase } from './supabase';
import { getExportIdentity } from './export-identity';

export type Account = { id: string; email: string | null };

/** The signed-in account, or null for a guest using the app. */
export async function getAccount(): Promise<Account | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    return { id: user.id, email: user.email ?? null };
  } catch (error) {
    console.warn('Could not read the signed-in account', error);
    return null;
  }
}

/**
 * Who is asking the render API.
 *
 * Signed in: the account token, so usage and Pro follow the person to any
 * device and match what they bought on the website. Signed out: the install id,
 * so the free monthly allowance still applies. Both are sent when signed in, so
 * the server can fall back to the install id if it cannot verify the token.
 */
export async function accountHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'x-nexuscut-identity': await getExportIdentity(),
  };

  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch (error) {
    console.warn('Could not read the account token', error);
  }

  return headers;
}
