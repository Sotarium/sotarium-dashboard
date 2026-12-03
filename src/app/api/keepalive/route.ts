import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';

export async function GET(req: Request) {
  try {
    void req.headers.get('x-vercel-cron');
    const { error } = await supabase.from('users').select('id').limit(1);
    if (error) throw error;
    return NextResponse.json({ ok: true, ts: new Date().toISOString() });
  } catch (err) {
    console.error('Keepalive error:', err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
