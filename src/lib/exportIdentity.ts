import { createHash, randomUUID } from 'crypto';
import type { NextApiRequest } from 'next';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Header mobile clients use because native fetch has no cookie jar. */
export const EXPORT_IDENTITY_HEADER = 'x-nexuscut-identity';

/** Identifiers are stored hashed so a database leak cannot be replayed as a session. */
export const hashIdentifier = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export type ResolvedIdentity = {
  identity: string;
  /** True when the caller had no usable identity and a throwaway guest was minted. */
  isAnonymous: boolean;
};

/**
 * Pick the identity for an export request.
 *
 * Precedence: the signed-in browser cookie, then the native client header, then
 * the guest cookie. Any client-supplied value must look like one of our UUIDs,
 * because the identifier is hashed into the User primary key.
 */
export function resolveExportIdentity(req: NextApiRequest): ResolvedIdentity {
  const cookies = req.cookies ?? {};
  const sessionCookie = cookies.nexus_session_id;
  const guestCookie = cookies.nexus_export_guest_id;
  const validSession = Boolean(sessionCookie && UUID_RE.test(sessionCookie));
  const validGuest = Boolean(
    guestCookie && guestCookie.startsWith('guest:') && UUID_RE.test(guestCookie.slice(6))
  );
  const headerIdentity: unknown = req.headers[EXPORT_IDENTITY_HEADER];
  const validHeader = typeof headerIdentity === 'string' && UUID_RE.test(headerIdentity);

  if (validSession && sessionCookie) return { identity: sessionCookie, isAnonymous: false };
  if (validHeader && typeof headerIdentity === 'string') {
    return { identity: headerIdentity, isAnonymous: false };
  }
  if (validGuest && guestCookie) return { identity: guestCookie, isAnonymous: false };
  return { identity: `guest:${randomUUID()}`, isAnonymous: true };
}
