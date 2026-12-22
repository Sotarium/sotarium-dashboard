import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getTotalDue } from '@/lib/interest';
import { getLiveDiscordAvatar } from '@/lib/discord-avatar';
import { getAuthenticatedSession } from '@/lib/session';

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || '';
const HANDLE_CACHE = new Map<string, { handle: string; expiresAt: number }>();
const HANDLE_TTL_MS = 10 * 60 * 1000;

export async function GET() {
  try {
    const now = Date.now();

    const { data: dbLoans, error } = await supabase
      .from('loan_requests')
      .select('*')
      .in('status', ['overdue', 'active', 'approved', 'scammer']);

    if (error) console.error('Hall of shame fetch error:', error);

    const rows = dbLoans || [];

    // Resolve all avatars in parallel
    const userIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
    const { data: dbUsers } = await supabase.from('users').select('id, username, avatar').in('id', userIds);
    const dbAvatarMap: Record<string, string> = {};
    const dbUsernameMap: Record<string, string> = {};
    (dbUsers || []).forEach((u) => {
      if (u.avatar) dbAvatarMap[u.id] = u.avatar;
      if (u.username) dbUsernameMap[u.id] = u.username;
    });

    const avatarEntries = await Promise.all(
      userIds.map((uid) => getLiveDiscordAvatar(uid, dbAvatarMap[uid]).then((url) => [uid, url] as [string, string]))
    );
    const avatarMap = Object.fromEntries(avatarEntries);

    // Resolve the Discord handle with in-memory TTL cache + DB fallback to avoid rate-limit flicker
    const handleEntries = await Promise.all(
      userIds.map(async (uid): Promise<[string, string | undefined]> => {
        if (!/^\d{17,20}$/.test(uid)) return [uid, undefined];
        const cached = HANDLE_CACHE.get(uid);
        if (cached && cached.expiresAt > now) {
          return [uid, cached.handle];
        }
        if (DISCORD_BOT_TOKEN) {
          try {
            const res = await fetch(`https://discord.com/api/v10/users/${uid}`, {
              headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
              cache: 'no-store',
            });
            if (res.ok) {
              const discordUser = await res.json();
              if (typeof discordUser.username === 'string' && discordUser.username) {
                HANDLE_CACHE.set(uid, { handle: discordUser.username, expiresAt: now + HANDLE_TTL_MS });
                return [uid, discordUser.username];
              }
            }
          } catch {}
        }
        return [uid, cached?.handle || dbUsernameMap[uid]];
      })
    );
    const handleMap = Object.fromEntries(handleEntries);

    // Find overdue ones, auto-promote in one batch update
    const toPromote = rows
      .filter((item) => {
        if (item.status === 'scammer') return false;
        if (item.status === 'completed' || item.status === 'repaid') return false;
        const dueTs = item.due_date
          ? new Date(item.due_date).getTime()
          : new Date(item.created_at).getTime() + 7 * 24 * 3600000;
        return dueTs > 0 && dueTs < now;
      })
      .map((item) => item.id);

    if (toPromote.length > 0) {
      await supabase.from('loan_requests').update({ status: 'scammer' }).in('id', toPromote);
    }

    // Build scammer list (already scammer OR just promoted), keeping overdueDays frozen
    const promoteSet = new Set(toPromote);
    const freezeUpdates: Array<{ id: string; notes: string }> = [];
    const scammers = rows
      .filter((item) => item.status === 'scammer' || promoteSet.has(item.id))
      .map((item) => {
        const createdTs = item.created_at ? new Date(item.created_at).getTime() : now;
        const dueTs = item.due_date
          ? new Date(item.due_date).getTime()
          : createdTs + 7 * 24 * 3600000;
        const frozenNoteMatch = (item.notes || '').match(/\[FROZEN_DAYS:(\d+)\]/);
        const reasonDaysMatch = (item.reason || '').match(/\((\d+)\s+days\s+overdue\)/i);

        let overdueDays: number;
        if (frozenNoteMatch) {
          overdueDays = Math.max(1, parseInt(frozenNoteMatch[1], 10));
        } else if (reasonDaysMatch) {
          overdueDays = Math.max(1, parseInt(reasonDaysMatch[1], 10));
        } else if (createdTs > dueTs) {
          // Manually added scammer with backdated due_date: freeze at (created_at - due_date)
          overdueDays = Math.max(1, Math.floor((createdTs - dueTs) / 86400000));
        } else {
          overdueDays = Math.max(1, Math.floor((now - dueTs) / 86400000));
          const updatedNotes = item.notes
            ? `${item.notes} [FROZEN_DAYS:${overdueDays}]`
            : `[FROZEN_DAYS:${overdueDays}]`;
          freezeUpdates.push({ id: item.id, notes: updatedNotes });
        }
        const amt = parseFloat(item.amount) || 0;
        return {
          id: item.id,
          userId: item.user_id,
          userName: item.user_name || 'Defaulter',
          userHandle: handleMap[item.user_id],
          userAvatar: avatarMap[item.user_id] || 'https://cdn.discordapp.com/embed/avatars/0.png',
          principal: amt,
          totalDue: Math.round(getTotalDue(amt) * 100) / 100,
          cryptoCurrency: item.crypto_currency || 'SOL',
          dueDate: new Date(dueTs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
          overdueDays,
          reason: item.reason || 'Unpaid loan defaulted past due date',
          status: 'scammer' as const,
        };
      });

    if (freezeUpdates.length > 0) {
      await Promise.all(
        freezeUpdates.map((u) => supabase.from('loan_requests').update({ notes: u.notes }).eq('id', u.id))
      );
    }

    return NextResponse.json(
      {
        scammers,
        stats: { totalScammers: scammers.length, totalDefaulted: scammers.reduce((a, s) => a + s.totalDue, 0) },
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Error fetching hall of shame:', err);
    return NextResponse.json({ error: 'Failed to fetch hall of shame' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session?.isAdmin) {
      return NextResponse.json({ error: 'Unauthorized: Admin privileges required' }, { status: 403 });
    }

    const { username, amount, overdueDays = 14, reason } = await req.json();
    const cleanName = String(username || '').trim();
    const parsedAmt = parseFloat(amount);
    const parsedDays = Math.max(1, parseInt(String(overdueDays), 10) || 14);

    if (!cleanName || isNaN(parsedAmt) || parsedAmt <= 0) {
      return NextResponse.json({ error: 'Valid username and amount are required' }, { status: 400 });
    }

    const { data: matchedUsers } = await supabase
      .from('users')
      .select('id, username')
      .ilike('username', cleanName)
      .limit(1);

    const matched = matchedUsers?.[0];
    const targetUserId = matched?.id || cleanName;
    const targetUserName = matched?.username || cleanName;
    const dueDate = new Date(Date.now() - parsedDays * 86400000).toISOString();

    const { data: existingLoans } = await supabase
      .from('loan_requests')
      .select('id')
      .eq('user_id', targetUserId)
      .in('status', ['approved', 'active', 'overdue', 'pending'])
      .order('created_at', { ascending: false })
      .limit(1);

    if (existingLoans && existingLoans.length > 0) {
      const { error } = await supabase
        .from('loan_requests')
        .update({
          status: 'scammer',
          amount: parsedAmt,
          due_date: dueDate,
          reason: reason || `Defaulted $${parsedAmt.toFixed(2)} loan (${parsedDays} days overdue)`,
        })
        .eq('id', existingLoans[0].id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    } else {
      const { error } = await supabase.from('loan_requests').insert({
        user_id: targetUserId,
        user_name: targetUserName,
        amount: parsedAmt,
        status: 'scammer',
        due_date: dueDate,
        crypto_currency: 'SOL',
        reason: reason || `Defaulted $${parsedAmt.toFixed(2)} loan (${parsedDays} days overdue)`,
      });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (matched?.id) {
      await supabase.from('users').update({ role: 'scammer' }).eq('id', matched.id);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Add scammer error:', err);
    return NextResponse.json({ error: 'Failed to add scammer' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await getAuthenticatedSession();
    if (!session?.isAdmin) {
      return NextResponse.json({ error: 'Unauthorized: Admin privileges required' }, { status: 403 });
    }

    const { id } = await req.json();
    if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

    const { error } = await supabase.from('loan_requests').delete().eq('id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Delete scammer error:', err);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}
