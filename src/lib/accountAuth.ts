import type { User } from '@prisma/client';
import prisma from '@/lib/prisma';
import { UUID_RE, hashIdentifier } from '@/lib/exportIdentity';

/**
 * Account identity for the native app.
 *
 * The website signs customers in with an emailed magic link; the mobile app uses
 * Supabase. They never shared a session, so billing used to be tracked per
 * browser session and per install, and a purchase on one platform was invisible
 * to the other.
 *
 * Both identities are bridged onto one Prisma `User` row by the verified email
 * address. That row is what a Stripe subscription and a Play purchase are both
 * written to, so a subscription follows the customer between platforms and only
 * has to be bought once.
 *
 * The token is verified by asking Supabase who it belongs to, rather than by
 * sharing the project's JWT secret with this server: no secret ships here, and
 * signing-key rotation cannot quietly break verification.
 *
 * Requires (server-side only, both are publishable values):
 *   SUPABASE_URL=https://<project>.supabase.co
 *   SUPABASE_ANON_KEY=<anon key>
 *
 * Without them the app keeps working exactly as before: native requests are
 * counted per install instead of per account.
 */

type SupabaseUser = {
  id?: string;
  email?: string | null;
  email_confirmed_at?: string | null;
};

const VERIFY_TTL_MS = 60_000;
/**
 * Token -> account id, never the account row itself.
 *
 * Caching the row would serve a stale `isPro` for a whole minute after a
 * purchase, which is exactly the window where the customer is watching for it.
 */
const verified = new Map<string, { userId: string; expiresAt: number }>();
let warnedMissingConfig = false;

/** Reads an Authorization header from either a Node request or a Fetch request. */
export function bearerTokenFrom(header: string | string[] | null | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());
  return match ? match[1] : null;
}

/**
 * Find, or create, the account a verified Supabase user belongs to.
 *
 * Email is the join key because it is the only thing both sign-in systems know
 * for certain. An account created here is reachable from the website straight
 * away: verifying a magic link looks the row up by the same email.
 */
async function linkAccount(supabaseUserId: string, email: string): Promise<User | null> {
  const linked = await prisma.user.findUnique({ where: { supabaseUserId } });
  if (linked) return linked;

  const byEmail = await prisma.user.findUnique({ where: { email } });
  if (byEmail) {
    // The account was created on the web (or by a Stripe event) before the app
    // was ever opened. Attaching the Supabase id is what routes future store
    // webhooks onto this same row instead of a second one.
    if (byEmail.supabaseUserId && byEmail.supabaseUserId !== supabaseUserId) {
      // Two Supabase identities claiming one email: the address was reassigned
      // or the account was deleted and recreated. Never merge them silently.
      console.error(
        `Account link refused: ${email} is already linked to another Supabase user.`
      );
      return null;
    }
    if (byEmail.supabaseUserId === supabaseUserId) return byEmail;
    return prisma.user.update({
      where: { id: byEmail.id },
      data: { supabaseUserId },
    });
  }

  try {
    return await prisma.user.create({
      data: {
        // Shaped exactly like an install identity so every existing lookup that
        // hashes an id keeps working for this row.
        clerkId: hashIdentifier(supabaseUserId),
        supabaseUserId,
        email,
      },
    });
  } catch (error) {
    // Two cold-start requests for the same new account raced on the unique
    // email. The loser re-reads whatever the winner wrote.
    const existing = await prisma.user.findFirst({
      where: { OR: [{ supabaseUserId }, { email }] },
    });
    if (existing) return existing;
    console.error('Account link failed:', error);
    return null;
  }
}

/**
 * The account behind a native client's bearer token, or null when the caller is
 * anonymous, the token is invalid, or the email was never confirmed.
 *
 * A short cache keeps a screen that reads the allowance a few times from
 * verifying the same token over and over; it is keyed by token, never persisted.
 */
export async function resolveAccountUser(header: string | string[] | null | undefined): Promise<User | null> {
  const token = bearerTokenFrom(header);
  if (!token) return null;

  const cached = verified.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return prisma.user.findUnique({ where: { id: cached.userId } });
  }

  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    if (!warnedMissingConfig) {
      console.warn(
        'SUPABASE_URL / SUPABASE_ANON_KEY are not set, so mobile requests are counted per install ' +
          'instead of per account and purchases cannot be shared between the app and the website.'
      );
      warnedMissingConfig = true;
    }
    return null;
  }

  let data: SupabaseUser;
  try {
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    data = (await response.json()) as SupabaseUser;
  } catch (error) {
    console.warn('Supabase token verification failed:', error);
    return null;
  }

  if (!data.id || !UUID_RE.test(data.id) || !data.email) return null;
  // An unconfirmed address cannot be trusted to identify an account: anyone
  // could sign up with someone else's email and receive their entitlements.
  if (!data.email_confirmed_at) return null;

  const user = await linkAccount(data.id, data.email);
  if (!user) return null;

  verified.set(token, { userId: user.id, expiresAt: Date.now() + VERIFY_TTL_MS });
  return user;
}
