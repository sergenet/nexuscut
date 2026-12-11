import { NextResponse } from 'next/server';

/**
 * Which commit the running build was compiled from.
 *
 * deploy_vps_update.py exports DEPLOYED_COMMIT before `npm run build`, and
 * next.config.mjs inlines that value at compile time, so this answer cannot
 * drift from the code that was actually built. After publishing, the script
 * polls it until it reports the commit it just shipped: a 200 from the
 * homepage only proves *a* build is answering, while this proves *this* one is.
 *
 * Empty in development and CI, where no commit is stamped.
 */
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json(
    { commit: process.env.DEPLOYED_COMMIT || null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
