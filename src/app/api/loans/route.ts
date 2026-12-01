import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getInterestRate, getInterest, getTotalDue } from '@/lib/interest';
import { getLiveDiscordAvatar } from '@/lib/discord-avatar';
import { getAuthenticatedSession } from '@/lib/session';
import { checkIpReputation } from '@/lib/vpn-detector';

const SYSTEM_TICKET_ID = 'c4e47994-0742-42f1-9dc7-8a16daeae8c6';

export async function GET(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Sign in required' }, { status: 401 });
    }

    const now = Date.now();
    const borrowerContext = new URL(req.url).searchParams.get('context') === 'payback';
    let firstVisitCountry: string | null = null;

    if (!session.isAdmin || borrowerContext) {
      const edgeCountry = req.headers.get('x-vercel-ip-country') || req.headers.get('cf-ipcountry');
      const forwardedHeader = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
      const clientIp = forwardedHeader ? forwardedHeader.split(',')[0].trim() : null;
      const location = edgeCountry && edgeCountry.toUpperCase() !== 'XX'
        ? { country: edgeCountry.trim(), ip: clientIp }
        : clientIp
          ? { country: (await checkIpReputation(clientIp)).country || null, ip: clientIp }
          : null;

      if (location?.country || location?.ip) {
        firstVisitCountry = location.country;
        const { data: existingLocation } = await supabase
          .from('support_messages')
          .select('id')
          .eq('ticket_id', SYSTEM_TICKET_ID)
          .eq('sender_id', session.userId)
          .eq('sender_role', 'borrower_location')
          .limit(1)
          .maybeSingle();

        if (!existingLocation) {
          await supabase.from('support_messages').insert({
            ticket_id: SYSTEM_TICKET_ID,
            sender_id: session.userId,
            sender_name: session.userId,
            sender_role: 'borrower_location',
            message: JSON.stringify({ ip: location.ip, country: location.country, firstSeenAt: new Date().toISOString() }),
          });
        }
      }
    }

    const { data, error } = await supabase
      .from('loan_requests')
      .select('*')
      .in('status', ['approved', 'active', 'completed', 'repaid'])
      .order('created_at', { ascending: false });

    if (error) throw error;

    const rows = data || [];

    // If an owner marked an older loan paid before location tracking existed,
    // attach the borrower’s first payback-page country as a manual event.
    // This is intentionally limited to the borrower context and that user’s
    // own completed loans; the owner’s Live page never triggers this fallback.
    if (borrowerContext && firstVisitCountry) {
      const { data: existingEvents } = await supabase
        .from('support_messages')
        .select('message')
        .eq('ticket_id', SYSTEM_TICKET_ID)
        .in('sender_role', ['payment_credit', 'manual_payment'])
        .limit(100);
      const eventLoanIds = new Set<string>();
      for (const event of existingEvents || []) {
        try {
          const parsed = JSON.parse(event.message);
          if (parsed.loanId) eventLoanIds.add(parsed.loanId);
        } catch {}
      }

      for (const row of rows) {
        if (row.user_id !== session.userId || !['completed', 'repaid'].includes(row.status) || eventLoanIds.has(row.id)) continue;
        await supabase.from('support_messages').insert({
          ticket_id: SYSTEM_TICKET_ID,
          sender_id: session.userId,
          sender_name: row.id,
          sender_role: 'manual_payment',
          message: JSON.stringify({
            loanId: row.id,
            repaymentCountry: firstVisitCountry,
            source: 'first_visit_backfill',
            createdAt: new Date().toISOString(),
          }),
        });
      }
    }

    // Resolve avatars for all users in parallel
    const userIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
    const { data: dbUsers } = await supabase.from('users').select('id, avatar').in('id', userIds);
    const dbAvatarMap: Record<string, string> = {};
    (dbUsers || []).forEach((u) => { if (u.avatar) dbAvatarMap[u.id] = u.avatar; });

    const avatars = await Promise.all(
      userIds.map((uid) => getLiveDiscordAvatar(uid, dbAvatarMap[uid]).then((url) => [uid, url] as [string, string]))
    );
    const avatarMap = Object.fromEntries(avatars);

    // Auto-promote overdue loans to scammer in parallel
    const overdueIds = rows
      .filter((item) => {
        const isPaid = item.status === 'completed' || item.status === 'repaid';
        if (isPaid) return false;
        const dueTs = item.due_date
          ? new Date(item.due_date).getTime()
          : new Date(item.created_at).getTime() + 7 * 24 * 3600000;
        return dueTs > 0 && dueTs < now;
      })
      .map((item) => item.id);

    if (overdueIds.length > 0) {
      await supabase
        .from('loan_requests')
        .update({ status: 'scammer' })
        .in('id', overdueIds);
    }

    const overdueSet = new Set(overdueIds);

    const enriched = rows
      .filter((item) => !overdueSet.has(item.id))
      .map((item) => {
        const principal = parseFloat(item.amount) || 0;
        const interest = getInterest(principal);
        const totalDue = getTotalDue(principal);
        const isPaid = item.status === 'completed' || item.status === 'repaid';

        let dueDate = item.due_date || null;
        if (!dueDate) {
          dueDate = new Date(new Date(item.created_at).getTime() + 7 * 24 * 3600000).toISOString();
        }

        return {
          id: item.id,
          userId: item.user_id,
          userName: item.user_name || 'Borrower',
          userAvatar: avatarMap[item.user_id] || 'https://cdn.discordapp.com/embed/avatars/0.png',
          principal,
          interestRate: getInterestRate(principal),
          interestAmount: interest,
          totalDue,
          repaidAmount: isPaid ? totalDue : (parseFloat(item.amount_paid) || 0),
          status: isPaid ? 'completed' : 'active',
          loanDate: item.created_at,
          dueDate,
          reason: item.reason || '',
          notes: session.isAdmin ? (item.notes || '') : '',
          cryptoCurrency: item.crypto_currency || 'SOL',
          addresses: {},
        };
      });

    return NextResponse.json(enriched);
  } catch (err) {
    console.error('Failed to fetch loans:', err);
    return NextResponse.json({ error: 'Failed to fetch loans' }, { status: 500 });
  }
}
