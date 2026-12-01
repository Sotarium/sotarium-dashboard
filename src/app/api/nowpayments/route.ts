import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getAuthenticatedSession } from '@/lib/session';
import { checkIpReputation } from '@/lib/vpn-detector';

const NP_API = 'https://api.nowpayments.io/v1';
const NP_KEY = process.env.NOWPAYMENTS_API_KEY || '';
const SYSTEM_TICKET_ID = 'c4e47994-0742-42f1-9dc7-8a16daeae8c6';

async function captureRepaymentCountry(req: Request): Promise<string | null> {
  // Prefer trusted edge geo headers when available. These are present on the
  // deployed request before the app's own proxy/IP lookup runs.
  const edgeCountry = req.headers.get('x-vercel-ip-country')
    || req.headers.get('cf-ipcountry')
    || req.headers.get('x-country');
  if (edgeCountry && edgeCountry.toUpperCase() !== 'XX') return edgeCountry.trim();

  const forwardedHeader = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
  const clientIp = forwardedHeader ? forwardedHeader.split(',')[0].trim() : '';
  if (!clientIp) return null;

  const location = await checkIpReputation(clientIp);
  return location.country || null;
}

// Map our coin symbols to NowPayments currency codes
const COIN_MAP: Record<string, string> = {
  SOL: 'sol',
  ETH: 'eth',
  LTC: 'ltc',
  BTC: 'btc',
};

export async function POST(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const { coin, loanId } = await req.json();
    const userId = session.userId;
    const userName = session.username;
    const repaymentCountry = await captureRepaymentCountry(req);

    if (!coin) {
      return NextResponse.json({ error: 'coin is required' }, { status: 400 });
    }

    const coinUpper = String(coin).toUpperCase();
    const currency = COIN_MAP[coinUpper];
    if (!currency) {
      return NextResponse.json({ error: `Unsupported coin: ${coin}` }, { status: 400 });
    }

    if (loanId) {
      const { data: loan } = await supabase
        .from('loan_requests')
        .select('user_id')
        .eq('id', loanId)
        .maybeSingle();
      if (!loan || (loan.user_id !== userId && !session.isAdmin)) {
        return NextResponse.json({ error: 'Forbidden loan access' }, { status: 403 });
      }
    }

    // Check if user already has a valid, non-expired deposit address for this coin
    const { data: existingMsgs } = await supabase
      .from('support_messages')
      .select('id, message, created_at')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_id', userId)
      .eq('sender_name', coinUpper)
      .order('created_at', { ascending: false })
      .limit(1);

    if (existingMsgs && existingMsgs.length > 0) {
      try {
        const saved = JSON.parse(existingMsgs[0].message);
        const validUntilMs = saved.validUntil ? new Date(saved.validUntil).getTime() : 0;
        const sameLoan = !loanId || !saved.loanId || saved.loanId === loanId;
        if (saved.address && sameLoan && validUntilMs > Date.now() + 3600_000) {
          // A borrower may reopen an existing address from a new session. Keep
          // the latest country snapshot so the eventual webhook can always
          // attach a location to this repayment.
          if (repaymentCountry && saved.ipCountry !== repaymentCountry) {
            await supabase.from('support_messages').update({
              message: JSON.stringify({ ...saved, ipCountry: repaymentCountry }),
            }).eq('id', existingMsgs[0].id);
          }
          return NextResponse.json({
            paymentId: saved.paymentId,
            address: saved.address,
            coin: currency,
            status: 'waiting',
            validUntil: saved.validUntil,
          });
        }
      } catch {}
    }

    const orderId = loanId
      ? `${loanId}:${userId}:${Date.now()}`
      : `${userId}:${Date.now()}`;

    const body = {
      price_amount: 100,
      price_currency: 'usd',
      pay_currency: currency,
      ipn_callback_url: 'https://sotarium.vercel.app/api/nowpayments/webhook',
      order_id: orderId,
      order_description: `Loan payback from ${userName || userId}`,
      is_fixed_rate: false,
      is_fee_paid_by_user: false,
    };

    const res = await fetch(`${NP_API}/payment`, {
      method: 'POST',
      headers: {
        'x-api-key': NP_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await res.json();

    if (!res.ok) {
      console.error('NOWPayments error:', data);
      return NextResponse.json({ error: data?.message || 'NOWPayments API error' }, { status: res.status });
    }

    await supabase.from('support_messages').insert({
      ticket_id: SYSTEM_TICKET_ID,
      sender_id: userId,
      sender_name: coinUpper,
      sender_role: 'system',
      message: JSON.stringify({
        address: data.pay_address,
        paymentId: data.payment_id,
        loanId: loanId || null,
        validUntil: data.valid_until || data.expiration_estimate_date,
        creditedUsd: 0,
        // Keep only a coarse country snapshot; never persist the player's IP address.
        ipCountry: repaymentCountry,
      }),
    });

    return NextResponse.json({
      paymentId: data.payment_id,
      address: data.pay_address,
      coin: data.pay_currency,
      status: data.payment_status,
      validUntil: data.valid_until || data.expiration_estimate_date,
    });
  } catch (err) {
    console.error('NOWPayments route error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
