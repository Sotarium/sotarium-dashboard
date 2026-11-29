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

    return NextResponse.json({
      referralCode: userId,
      referralLink: `https://sotarium.vercel.app/login?ref=${userId}`,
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
    if (available < 0.5) {
      return NextResponse.json({ error: 'Minimum payout is $0.50' }, { status: 400 });
    }

    // Record claim
    await supabase.from('support_messages').insert({
      ticket_id: SYSTEM_TICKET_ID,
      sender_id: userId,
      sender_name: coinUpper,
      sender_role: 'referral_claim',
      message: JSON.stringify({
        amountUsd: Number(available.toFixed(2)),
        coin: coinUpper,
        address: String(address).trim(),
        createdAt: new Date().toISOString(),
      }),
    });

    // Open a support ticket so owner sees the payout request
    const { data: ticket } = await supabase
      .from('support_tickets')
      .insert({
        user_id: userId,
        user_name: session.username,
        user_avatar: session.avatar,
        subject: `Affiliate Payout ($${available.toFixed(2)} ${coinUpper})`,
        status: 'open',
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
        message: `Affiliate payout request: $${available.toFixed(2)} in ${coinUpper} to ${String(address).trim()}`,
      });
    }

    return NextResponse.json({ success: true, claimedUsd: Number(available.toFixed(2)) });
  } catch (err) {
    console.error('Failed to claim referral payout:', err);
    return NextResponse.json({ error: 'Failed to submit payout request' }, { status: 500 });
  }
}
