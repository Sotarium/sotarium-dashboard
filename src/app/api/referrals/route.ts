import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getAuthenticatedSession } from '@/lib/session';
import { getLiveDiscordAvatar } from '@/lib/discord-avatar';

const SYSTEM_TICKET_ID = 'c4e47994-0742-42f1-9dc7-8a16daeae8c6';

export async function GET() {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const userId = session.userId;

    // 1. Fetch users referred by this user
    const { data: linkRows } = await supabase
      .from('support_messages')
      .select('id, sender_name, message, created_at')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_link')
      .eq('sender_id', userId)
      .order('created_at', { ascending: false });

    // 2. Fetch all 5% payback fee rewards earned by this user
    const { data: rewardRows } = await supabase
      .from('support_messages')
      .select('id, sender_name, message, created_at')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_reward')
      .eq('sender_id', userId)
      .order('created_at', { ascending: false });

    // 3. Fetch any claimed/cashed-out amounts
    const { data: claimRows } = await supabase
      .from('support_messages')
      .select('id, message, created_at')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_claim')
      .eq('sender_id', userId);

    const rewardByReferredUser: Record<string, number> = {};
    let totalEarnedUsd = 0;
    const rewards: Array<{
      id: string;
      loanId: string;
      fromUserId: string;
      fromUserName: string;
      loanPrincipal: number;
      feeAmount: number;
      rewardUsd: number;
      createdAt: string;
    }> = [];

    (rewardRows || []).forEach((r) => {
      try {
        const parsed = JSON.parse(r.message);
        const usd = parseFloat(parsed.rewardUsd) || 0;
        totalEarnedUsd += usd;
        if (parsed.fromUserId) {
          rewardByReferredUser[parsed.fromUserId] = (rewardByReferredUser[parsed.fromUserId] || 0) + usd;
        }
        rewards.push({
          id: r.id,
          loanId: parsed.loanId || r.sender_name,
          fromUserId: parsed.fromUserId || '',
          fromUserName: parsed.fromUserName || 'Borrower',
          loanPrincipal: parseFloat(parsed.loanPrincipal) || 0,
          feeAmount: parseFloat(parsed.feeAmount) || 0,
          rewardUsd: usd,
          createdAt: r.created_at,
        });
      } catch {}
    });

    let totalClaimedUsd = 0;
    (claimRows || []).forEach((c) => {
      try {
        const parsed = JSON.parse(c.message);
        totalClaimedUsd += parseFloat(parsed.amountUsd) || 0;
      } catch {}
    });

    const availableBalanceUsd = Math.max(0, totalEarnedUsd - totalClaimedUsd);

    const referrals = await Promise.all(
      (linkRows || []).map(async (row) => {
        let info: { referredUserId?: string; referredUsername?: string; referredAvatar?: string } = {};
        try {
          info = JSON.parse(row.message);
        } catch {}
        const uid = info.referredUserId || row.sender_name;
        const avatar = await getLiveDiscordAvatar(uid, info.referredAvatar);
        return {
          userId: uid,
          username: info.referredUsername || 'Member',
          avatar,
          earnedUsd: Number((rewardByReferredUser[uid] || 0).toFixed(2)),
          joinedAt: row.created_at,
        };
      })
    );

    // 4. Fetch custom referral code if set
    const { data: codeRow } = await supabase
      .from('support_messages')
      .select('sender_name')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_code')
      .eq('sender_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const referralCode = codeRow?.sender_name || userId;

    return NextResponse.json({
      referralCode,
      referralLink: `https://sotarium.vercel.app/login?${referralCode}`,
      totalEarnedUsd: Number(totalEarnedUsd.toFixed(2)),
      availableBalanceUsd: Number(availableBalanceUsd.toFixed(2)),
      totalReferrals: referrals.length,
      referrals,
      rewards,
    });
  } catch (err) {
    console.error('Failed to fetch referrals:', err);
    return NextResponse.json({ error: 'Failed to fetch referrals' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const { coin, address } = await req.json();
    const coinUpper = String(coin || '').toUpperCase();
    if (!['SOL', 'ETH', 'LTC', 'BTC'].includes(coinUpper)) {
      return NextResponse.json({ error: 'Invalid coin' }, { status: 400 });
    }
    if (!address || String(address).trim().length < 10) {
      return NextResponse.json({ error: 'Valid payout address is required' }, { status: 400 });
    }

    const userId = session.userId;

    // Block payout if player has an active/overdue loan
    const { data: activeLoans } = await supabase
      .from('loan_requests')
      .select('id')
      .eq('user_id', userId)
      .in('status', ['approved', 'active'])
      .limit(1);

    if (activeLoans && activeLoans.length > 0) {
      return NextResponse.json(
        { error: 'You must repay your active loan before claiming affiliate earnings.' },
        { status: 400 }
      );
    }

    // Recompute available balance server-side
    const { data: rewardRows } = await supabase
      .from('support_messages')
      .select('message')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_reward')
      .eq('sender_id', userId);

    const { data: claimRows } = await supabase
      .from('support_messages')
      .select('message')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_claim')
      .eq('sender_id', userId);

    let earned = 0;
    (rewardRows || []).forEach((r) => {
      try {
        earned += parseFloat(JSON.parse(r.message).rewardUsd) || 0;
      } catch {}
    });

    let claimed = 0;
    (claimRows || []).forEach((c) => {
      try {
        claimed += parseFloat(JSON.parse(c.message).amountUsd) || 0;
      } catch {}
    });

    const available = Math.max(0, earned - claimed);
    if (available < 1) {
      return NextResponse.json({ error: 'Minimum payout is $1.00' }, { status: 400 });
    }

    const payoutUsd = Number(available.toFixed(2));
    const cleanAddress = String(address).trim();

    // Record claim FIRST to prevent concurrent double-spend
    await supabase.from('support_messages').insert({
      ticket_id: SYSTEM_TICKET_ID,
      sender_id: userId,
      sender_name: coinUpper,
      sender_role: 'referral_claim',
      message: JSON.stringify({
        amountUsd: payoutUsd,
        coin: coinUpper,
        address: cleanAddress,
        createdAt: new Date().toISOString(),
      }),
    });

    // Attempt automatic NOWPayments payout if credentials are configured
    let autoPayoutId: string | null = null;
    const npApiKey = process.env.NOWPAYMENTS_API_KEY;
    const npEmail = process.env.NOWPAYMENTS_EMAIL;
    const npPassword = process.env.NOWPAYMENTS_PASSWORD;

    if (npApiKey && npEmail && npPassword) {
      try {
        const authRes = await fetch('https://api.nowpayments.io/v1/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: npEmail, password: npPassword }),
        });
        const authData = await authRes.json();

        if (authRes.ok && authData.token) {
          const estRes = await fetch(
            `https://api.nowpayments.io/v1/estimate?amount=${payoutUsd}&currency_from=usd&currency_to=${coinUpper.toLowerCase()}`,
            { headers: { 'x-api-key': npApiKey } }
          );
          const estData = await estRes.json();
          const cryptoAmount = estData?.estimated_amount;

          if (estRes.ok && cryptoAmount) {
            const payoutRes = await fetch('https://api.nowpayments.io/v1/payout', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': npApiKey,
                Authorization: `Bearer ${authData.token}`,
              },
              body: JSON.stringify({
                withdrawals: [
                  {
                    address: cleanAddress,
                    currency: coinUpper.toLowerCase(),
                    amount: cryptoAmount,
                    extra_id: null,
                  },
                ],
              }),
            });
            const payoutData = await payoutRes.json();
            if (payoutRes.ok && payoutData?.id) {
              autoPayoutId = String(payoutData.id);
            }
          }
        }
      } catch (npErr) {
        console.error('NOWPayments auto-payout failed, falling back to ticket:', npErr);
      }
    }

    // Open a support ticket (as receipt if auto-paid, or for manual payout if not)
    const { data: ticket } = await supabase
      .from('support_tickets')
      .insert({
        user_id: userId,
        user_name: session.username,
        user_avatar: session.avatar,
        subject: autoPayoutId
          ? `Affiliate Payout Sent ($${payoutUsd.toFixed(2)} ${coinUpper})`
          : `Affiliate Payout ($${payoutUsd.toFixed(2)} ${coinUpper})`,
        status: autoPayoutId ? 'closed' : 'open',
      })
      .select()
      .single();

    if (ticket) {
      await supabase.from('support_messages').insert({
        ticket_id: ticket.id,
        sender_id: userId,
        sender_name: session.username,
        sender_role: 'user',
        sender_avatar: session.avatar,
        message: autoPayoutId
          ? `Auto-paid $${payoutUsd.toFixed(2)} in ${coinUpper} to ${cleanAddress} (NOWPayments Payout ID: ${autoPayoutId})`
          : `Affiliate payout request: $${payoutUsd.toFixed(2)} in ${coinUpper} to ${cleanAddress}`,
      });
    }

    return NextResponse.json({ success: true, claimedUsd: payoutUsd, autoPaid: !!autoPayoutId });
  } catch (err) {
    console.error('Failed to claim referral payout:', err);
    return NextResponse.json({ error: 'Failed to submit payout request' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const { code } = await request.json();
    const clean = String(code || '').trim().toLowerCase();

    if (!/^[a-z0-9_-]{3,20}$/.test(clean)) {
      return NextResponse.json(
        { error: 'Code must be 3–20 characters (letters, numbers, - or _)' },
        { status: 400 }
      );
    }

    const { data: existing } = await supabase
      .from('support_messages')
      .select('sender_id')
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_code')
      .eq('sender_name', clean)
      .maybeSingle();

    if (existing && existing.sender_id !== session.userId) {
      return NextResponse.json({ error: 'That referral code is already taken' }, { status: 409 });
    }

    // Remove previous code for this user if any, then insert new one
    await supabase
      .from('support_messages')
      .delete()
      .eq('ticket_id', SYSTEM_TICKET_ID)
      .eq('sender_role', 'referral_code')
      .eq('sender_id', session.userId);

    await supabase.from('support_messages').insert({
      ticket_id: SYSTEM_TICKET_ID,
      sender_id: session.userId,
      sender_name: clean,
      sender_role: 'referral_code',
      message: JSON.stringify({ code: clean, updatedAt: new Date().toISOString() }),
    });

    return NextResponse.json({
      success: true,
      referralCode: clean,
      referralLink: `https://sotarium.vercel.app/login?${clean}`,
    });
  } catch (err) {
    console.error('Failed to set custom referral code:', err);
    return NextResponse.json({ error: 'Failed to save referral code' }, { status: 500 });
  }
}
