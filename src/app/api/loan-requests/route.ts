import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getLiveDiscordAvatar } from '@/lib/discord-avatar';
import { verifyUserSecurity } from '@/lib/anti-alt';
import { checkIpReputation } from '@/lib/vpn-detector';
import { getAuthenticatedSession } from '@/lib/session';
import { getInterest } from '@/lib/interest';

export async function GET(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requestedUserId = searchParams.get('userId');

    let query = supabase.from('loan_requests').select('*').order('created_at', { ascending: false });
    if (!session.isAdmin) {
      query = query.eq('user_id', session.userId);
    } else if (requestedUserId) {
      query = query.eq('user_id', requestedUserId);
    }

    const { data, error } = await query;
    if (error) throw error;

    const userIds = [...new Set((data || []).map((r) => r.user_id))];
    const { data: dbUsers } = await supabase.from('users').select('id, avatar').in('id', userIds);
    const dbAvatarMap: Record<string, string> = {};
    (dbUsers || []).forEach((u) => {
      if (u.avatar) dbAvatarMap[u.id] = u.avatar;
    });

    const avatarEntries = await Promise.all(
      userIds.map((uid) => getLiveDiscordAvatar(uid, dbAvatarMap[uid]).then((url) => [uid, url] as [string, string]))
    );
    const avatarMap = Object.fromEntries(avatarEntries);

    const repaymentMap: Record<string, { country: string | null; at: string | null }> = {};
    if (session.isAdmin && userIds.length > 0) {
      const { data: credits } = await supabase
        .from('support_messages')
        .select('message, created_at')
        .eq('ticket_id', 'c4e47994-0742-42f1-9dc7-8a16daeae8c6')
        // Include legacy repayment-address records. Older paybacks may have
        // captured a country before the payment-credit row was created.
        .in('sender_role', ['payment_credit', 'system', 'manual_payment'])
        .order('created_at', { ascending: false });

      for (const credit of credits || []) {
        try {
          const parsed = JSON.parse(credit.message);
          const country = parsed.repaymentCountry || parsed.ipCountry;
          if (parsed.loanId && country && !repaymentMap[parsed.loanId]) {
            repaymentMap[parsed.loanId] = {
              country,
              at: parsed.updatedAt || parsed.createdAt || credit.created_at,
            };
          }
          if (parsed.loanId && parsed.repaymentCountry && repaymentMap[parsed.loanId]) {
            repaymentMap[parsed.loanId].country = parsed.repaymentCountry;
          }
        } catch {}
      }
    }

    const enriched = (data || []).map((r) => ({
      ...r,
      notes: session.isAdmin ? r.notes : null,
      user_avatar: avatarMap[r.user_id] || 'https://cdn.discordapp.com/embed/avatars/0.png',
      repayment_country: repaymentMap[r.id]?.country || null,
      repayment_at: repaymentMap[r.id]?.at || null,
    }));

    return NextResponse.json(enriched);
  } catch (err) {
    console.error('Failed to fetch loan requests:', err);
    return NextResponse.json({ error: 'Failed to fetch loan requests' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const body = await req.json();
    const { amount, reason, cryptoCurrency, walletAddress, fingerprint } = body;
    const userId = session.userId;
    const userName = session.username;

    if (!amount) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // 0. VPN & Proxy Firewall Check (Detects Opera VPN, Mullvad, Nord, Datacenters)
    const forwardedHeader = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
    const clientIp = forwardedHeader ? forwardedHeader.split(',')[0].trim() : '';

    if (clientIp) {
      const vpnCheck = await checkIpReputation(clientIp);
      if (vpnCheck.isVpnOrProxy) {
        return NextResponse.json(
          {
            error: 'Access Denied: VPN or Proxy detected. Please turn off your VPN/Proxy to continue.',
            securityAlert: true,
            violation: 'VPN',
            detectionType: 'VPN_PROXY',
          },
          { status: 403 }
        );
      }
    }

    // Anti-Alt & Scammer Security Verification
    const securityCheck = await verifyUserSecurity({
      userId,
      userName,
      walletAddress,
      fingerprint,
    });

    if (securityCheck.isBlocked) {
      return NextResponse.json(
        {
          error: `[SECURITY SHIELD] Access Denied: ${securityCheck.reason}`,
          securityAlert: true,
          violation: securityCheck.violation, // 'SCAMMER' | 'ALT'
          matchedAccountName: securityCheck.matchedAccountName,
          detectionType: securityCheck.detectionType,
        },
        { status: 403 }
      );
    }

    const requestedAmount = parseFloat(amount);
    if (isNaN(requestedAmount) || requestedAmount <= 0) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 });
    }

    // Check if user already has an active or pending loan request (one request at a time until accepted/refused/repaid)
    const { data: existingPending, error: pendingErr } = await supabase
      .from('loan_requests')
      .select('id, status')
      .eq('user_id', userId)
      .in('status', ['pending', 'approved', 'active'])
      .limit(1);

    if (existingPending && existingPending.length > 0) {
      const activeStatus = existingPending[0].status;
      const msg = activeStatus === 'pending'
        ? 'You already have a pending loan request awaiting review. Please wait until it is approved or rejected.'
        : 'You already have an active loan. You must repay your existing loan before requesting another one.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    // Enforce tier progression & limit
    if (requestedAmount > 1) {
      // 1. Check if user has explicit tier limit in database (e.g. member:limit:50) from Bypass page
      const { data: dbUser } = await supabase
        .from('users')
        .select('role')
        .eq('id', userId)
        .single();

      let explicitLimit = 0;
      if (dbUser?.role && dbUser.role.includes(':limit:')) {
        const match = dbUser.role.match(/:limit:(\d+)/);
        if (match) {
          const checkmarkedTier = parseInt(match[1], 10);
          const TIERS_LIST = [1, 5, 10, 25, 50, 75, 100, 125, 150, 175, 200, 225, 250];
          let nextTier = 1;
          for (let i = 0; i < TIERS_LIST.length; i++) {
            if (checkmarkedTier >= TIERS_LIST[i]) {
              nextTier = TIERS_LIST[Math.min(i + 1, TIERS_LIST.length - 1)];
            }
          }
          explicitLimit = nextTier;
        }
      } else if (dbUser?.role?.includes('bypass')) {
        explicitLimit = 250;
      }

      // 2. Calculate tier limit earned from repaid loan milestones:
      // [1 -> 5, 5 -> 10, 10 -> 25, 25 -> 50, 50 -> 75, 75 -> 100, 100 -> 125, 125 -> 150, 150 -> 175, 175 -> 200, 200 -> 225, 225 -> 250]
      const { data: userLoans, error: userLoansError } = await supabase
        .from('loan_requests')
        .select('id, amount, status')
        .eq('user_id', userId)
        .in('status', ['completed', 'repaid']);

      if (userLoansError) {
        console.error('Error checking user loan history:', userLoansError);
      }

      const repaidLoans = userLoans || [];
      let earnedMaxLimit = 1;

      // Find highest repaid principal milestone
      const highestRepaid = repaidLoans.reduce((max, loan) => {
        const amt = parseFloat(loan.amount) || 0;
        return amt > max ? amt : max;
      }, 0);

      const TIERS = [1, 5, 10, 25, 50, 75, 100, 125, 150, 175, 200, 225, 250];

      if (highestRepaid >= 1) {
        // If highest repaid is at or above a tier, unlock the NEXT tier
        for (let i = 0; i < TIERS.length; i++) {
          if (highestRepaid >= TIERS[i]) {
            earnedMaxLimit = TIERS[Math.min(i + 1, TIERS.length - 1)];
          }
        }
      }

      // The active allowed limit is the higher of earned milestone limit or explicit manual bypass limit
      const allowedMax = Math.max(earnedMaxLimit, explicitLimit);

      if (requestedAmount > allowedMax) {
        const limitMsg = allowedMax === 1
          ? 'First-time borrowers can only request up to $1. You gotta make your proofs with a $1 loan first!'
          : `Your current unlocked limit is $${allowedMax}.00. You gotta pay back your current tier to unlock larger amounts!`;
        return NextResponse.json(
          { error: limitMsg },
          { status: 400 }
        );
      }
    }

      // Format reason to include wallet address clearly if provided
      let finalReason = reason || '';
      if (walletAddress) {
        finalReason = finalReason ? `${finalReason} | Addy: ${walletAddress}` : `Addy: ${walletAddress}`;
      }

      // Tag hardware footprint into notes for audit trail (strictly sanitized)
      let securityNotes = '';
      if (typeof fingerprint === 'string' && fingerprint !== 'server_env') {
        const cleanFp = fingerprint.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
        if (cleanFp) {
          securityNotes = `[HWID:${cleanFp}]`;
        }
      }

      const insertPayload: Record<string, any> = {
        user_id: userId,
        user_name: userName || 'Borrower',
        amount: requestedAmount,
        reason: finalReason,
        notes: securityNotes || null,
        crypto_currency: cryptoCurrency || 'SOL',
        status: 'pending',
      };

      const { data, error } = await supabase.from('loan_requests').insert(insertPayload).select().single();

    if (error) throw error;

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    console.error('Failed to create loan request:', err);
    return NextResponse.json({ error: 'Failed to create loan request' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session?.isAdmin) {
      return NextResponse.json({ error: 'Unauthorized: Admin privileges required' }, { status: 403 });
    }

    const body = await req.json();
    const { id, status, due_date, notes, amount, reason, repayment_country } = body;

    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    // Build the update object — only include defined fields
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updatePayload: Record<string, any> = {};

    if (status !== undefined) {
      if (!['approved', 'rejected', 'pending', 'completed', 'active', 'repaid'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      }
      updatePayload.status = status;
      if (status === 'approved' && due_date === undefined) {
        updatePayload.due_date = new Date(Date.now() + 7 * 24 * 3600000).toISOString();
      }
    }
    if (due_date !== undefined) updatePayload.due_date = due_date;
    if (notes !== undefined) updatePayload.notes = notes;
    if (amount !== undefined) {
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 });
      }
      updatePayload.amount = parsedAmount;
    }
    if (reason !== undefined) updatePayload.reason = reason;

    const { data, error } = await supabase
      .from('loan_requests')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    if (status === 'completed' || status === 'repaid') {
      const systemTicketId = 'c4e47994-0742-42f1-9dc7-8a16daeae8c6';
      let borrowerCountry = typeof repayment_country === 'string' ? repayment_country.trim() : '';
      if (!borrowerCountry && data.user_id) {
        const { data: locationRow } = await supabase
          .from('support_messages')
          .select('message')
          .eq('ticket_id', systemTicketId)
          .eq('sender_id', data.user_id)
          .eq('sender_role', 'borrower_location')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        try {
          borrowerCountry = locationRow ? JSON.parse(locationRow.message).country || '' : '';
        } catch {}
      }

      if (borrowerCountry) {
        const manualPayment = {
          loanId: data.id,
          repaymentCountry: borrowerCountry,
          source: 'owner_marked_paid',
          createdAt: new Date().toISOString(),
        };
        const { data: existingManualPayment } = await supabase
          .from('support_messages')
          .select('id')
          .eq('ticket_id', systemTicketId)
          .eq('sender_role', 'manual_payment')
          .eq('sender_name', data.id)
          .maybeSingle();

        if (existingManualPayment) {
          await supabase.from('support_messages').update({ message: JSON.stringify(manualPayment) }).eq('id', existingManualPayment.id);
        } else {
          await supabase.from('support_messages').insert({
            ticket_id: systemTicketId,
            sender_id: data.user_id,
            sender_name: data.id,
            sender_role: 'manual_payment',
            message: JSON.stringify(manualPayment),
          });
        }
      }
    }

    // Credit 10% referral reward if admin/staff marked loan as paid (idempotent)
    if ((status === 'completed' || status === 'repaid') && data?.user_id) {
      const SYSTEM_TICKET_ID = 'c4e47994-0742-42f1-9dc7-8a16daeae8c6';
      const { data: refLink } = await supabase
        .from('support_messages')
        .select('sender_id')
        .eq('ticket_id', SYSTEM_TICKET_ID)
        .eq('sender_role', 'referral_link')
        .eq('sender_name', data.user_id)
        .maybeSingle();

      if (refLink?.sender_id) {
        const { data: existingReward } = await supabase
          .from('support_messages')
          .select('id')
          .eq('ticket_id', SYSTEM_TICKET_ID)
          .eq('sender_role', 'referral_reward')
          .eq('sender_name', data.id)
          .maybeSingle();

        if (!existingReward) {
          const principal = parseFloat(data.amount) || 0;
          const feeAmount = getInterest(principal);
          const rewardUsd = Math.round(feeAmount * 0.10 * 10000) / 10000;
          if (rewardUsd > 0) {
            await supabase.from('support_messages').insert({
              ticket_id: SYSTEM_TICKET_ID,
              sender_id: refLink.sender_id,
              sender_name: data.id,
              sender_role: 'referral_reward',
              message: JSON.stringify({
                loanId: data.id,
                fromUserId: data.user_id,
                fromUserName: data.user_name || 'Borrower',
                loanPrincipal: principal,
                feeAmount,
                rewardUsd,
                createdAt: new Date().toISOString(),
              }),
            });
          }
        }
      }
    }

    return NextResponse.json({ success: true, request: data });
  } catch (err) {
    console.error('Failed to update loan request:', err);
    return NextResponse.json({ error: 'Failed to update loan request' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session?.isAdmin) {
      return NextResponse.json({ error: 'Unauthorized: Admin privileges required' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    const { error } = await supabase.from('loan_requests').delete().eq('id', id);
    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Failed to delete loan request:', err);
    return NextResponse.json({ error: 'Failed to delete loan request' }, { status: 500 });
  }
}
