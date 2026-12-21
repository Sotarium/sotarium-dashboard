import { NextResponse } from 'next/server';
import { checkIpReputation } from '@/lib/vpn-detector';
import { getAuthenticatedSession } from '@/lib/session';

const VPN_EXEMPT_USER_IDS = new Set(['1304842321375924275']);

function isVpnExempt(userId?: string | null, username?: string | null): boolean {
  if (userId && VPN_EXEMPT_USER_IDS.has(userId)) return true;
  const normalized = (username || '').trim().toLowerCase();
  return normalized.includes('azreal');
}

export async function POST(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (session && isVpnExempt(session.userId, session.username)) {
      return NextResponse.json({ isVpnOrProxy: false, exempt: true });
    }

    const forwardedHeader = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
    const clientIp = forwardedHeader ? forwardedHeader.split(',')[0].trim() : '';

    if (!clientIp) {
      return NextResponse.json({ isVpnOrProxy: false });
    }

    const result = await checkIpReputation(clientIp);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Error checking IP reputation:', err);
    return NextResponse.json({ isVpnOrProxy: false });
  }
}
