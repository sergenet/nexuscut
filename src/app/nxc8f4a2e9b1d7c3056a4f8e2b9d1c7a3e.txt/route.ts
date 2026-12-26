import { NextResponse } from 'next/server';

const INDEXNOW_KEY = 'nxc8f4a2e9b1d7c3056a4f8e2b9d1c7a3e';

export function GET() {
  return new NextResponse(INDEXNOW_KEY, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
