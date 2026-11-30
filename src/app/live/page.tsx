'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import { ShieldAlert } from 'lucide-react';
import { getTotalDue, getInterest } from '@/lib/interest';

interface LoanItem {
  id: string;
  user_id: string;
  user_name?: string;
  amount: number | string;
  status: string;
  created_at: string;
  updated_at?: string;
}

export default function LivePage() {
  const { isOwner, isLoaded } = useAuth();
  const [loans, setLoans] = useState<LoanItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/loan-requests');
      if (res.ok) {
        const data = await res.json();
        setLoans(Array.isArray(data) ? data : data.requests || []);
      }
    } catch { /* silent */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOwner) {
      fetchData();
      const iv = setInterval(fetchData, 15000);
      return () => clearInterval(iv);
    }
  }, [isOwner, fetchData]);

  if (isLoaded && !isOwner) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 space-y-4">
        <ShieldAlert className="w-12 h-12 text-red-500" />
        <h2 className="text-xl font-bold text-white">Access Denied</h2>
        <p className="text-sm text-neutral-400">Owner only.</p>
      </div>
    );
  }

  const repaidLoans = loans.filter((l) => l.status === 'completed' || l.status === 'repaid');
  const activeLoans = loans.filter((l) => l.status === 'approved' || l.status === 'active');

  const totalRevenue = repaidLoans.reduce((sum, l) => sum + getTotalDue(Number(l.amount) || 0), 0);
  const totalInterest = repaidLoans.reduce((sum, l) => sum + getInterest(Number(l.amount) || 0), 0);
  const totalLent = loans
    .filter((l) => ['approved', 'active', 'completed', 'repaid'].includes(l.status))
    .reduce((sum, l) => sum + (Number(l.amount) || 0), 0);

  const timeAgo = (iso: string) => {
    const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] text-white flex flex-col xl:flex-row gap-6 animate-in fade-in duration-300">
      {/* Left + Center Globe */}
      <div className="flex-1 flex flex-col justify-between gap-6 relative overflow-hidden rounded-2xl soteria-card p-6">
        {/* Top Revenue */}
        <div className="relative z-10 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-widest text-neutral-400">
              Sotarium Live
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Live
            </span>
          </div>

          <div>
            <p className="text-xs text-neutral-400">Total Repaid Revenue</p>
            <p className="text-5xl sm:text-6xl font-bold tracking-tight text-white mt-1">
              ${totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
          </div>

          {/* Mini Stat Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-md">
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-3">
              <p className="text-[11px] text-neutral-400">Paybacks</p>
              <p className="text-xl font-bold text-white mt-0.5">{repaidLoans.length}</p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-3">
              <p className="text-[11px] text-neutral-400">Active Loans</p>
              <p className="text-xl font-bold text-white mt-0.5">{activeLoans.length}</p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-3 col-span-2 sm:col-span-1">
              <p className="text-[11px] text-neutral-400">Fees Earned</p>
              <p className="text-xl font-bold text-[#acff46] mt-0.5">${totalInterest.toFixed(2)}</p>
            </div>
          </div>

          <div className="rounded-xl bg-white/[0.03] border border-white/[0.05] p-3 max-w-md flex items-center justify-between">
            <span className="text-xs text-neutral-400">Total Lent Volume</span>
            <span className="text-sm font-bold text-white">${totalLent.toFixed(2)}</span>
          </div>
        </div>

        {/* Dotted Globe Visual */}
        <div className="relative flex items-center justify-center py-4 pointer-events-none select-none">
          <svg viewBox="0 0 360 360" className="w-[280px] h-[280px] sm:w-[340px] sm:h-[340px] opacity-85">
            <defs>
              <radialGradient id="globeGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(255,255,255,0.12)" />
                <stop offset="70%" stopColor="rgba(255,255,255,0.03)" />
                <stop offset="100%" stopColor="rgba(0,0,0,0)" />
              </radialGradient>
              <pattern id="dotGrid" width="8" height="8" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.2" fill="rgba(255,255,255,0.28)" />
              </pattern>
            </defs>
            <circle cx="180" cy="180" r="150" fill="url(#globeGlow)" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <circle cx="180" cy="180" r="146" fill="url(#dotGrid)" />
            {/* Latitude / Longitude arcs */}
            <ellipse cx="180" cy="180" rx="146" ry="52" fill="none" stroke="rgba(255,255,255,0.07)" />
            <ellipse cx="180" cy="180" rx="65" ry="146" fill="none" stroke="rgba(255,255,255,0.07)" />
            {/* Live ping arcs */}
            <path d="M 110 150 Q 170 70 245 135" fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="1.5" />
            <path d="M 210 220 Q 150 120 125 110" fill="none" stroke="rgba(172,255,70,0.65)" strokeWidth="1.5" />
            <circle cx="110" cy="150" r="4" fill="#fff" />
            <circle cx="245" cy="135" r="4" fill="#acff46" />
            <circle cx="210" cy="220" r="3.5" fill="#fff" />
          </svg>
        </div>
      </div>

      {/* Right Column: Paybacks Live Feed */}
      <div className="w-full xl:w-[380px] shrink-0 rounded-2xl soteria-card p-5 flex flex-col gap-3 max-h-[680px]">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <h2 className="text-sm font-bold text-white">Paybacks</h2>
          <span className="text-[11px] text-neutral-500">{repaidLoans.length} total</span>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {loading ? (
            <p className="text-xs text-neutral-500 py-8 text-center">Loading paybacks…</p>
          ) : repaidLoans.length === 0 ? (
            <p className="text-xs text-neutral-500 py-8 text-center">No paybacks yet.</p>
          ) : (
            repaidLoans.slice(0, 20).map((loan) => {
              const paid = getTotalDue(Number(loan.amount) || 0);
              return (
                <div
                  key={loan.id}
                  className="flex items-center justify-between rounded-xl bg-white/[0.03] border border-white/[0.05] px-3.5 py-2.5 hover:bg-white/[0.06] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#acff46] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {loan.user_name || 'Borrower'}
                      </p>
                      <p className="text-[10px] text-neutral-500">
                        {timeAgo(loan.updated_at || loan.created_at)}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-[#acff46] shrink-0">
                    +${paid.toFixed(2)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
