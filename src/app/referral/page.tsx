'use client';

import { useState, useEffect, useCallback } from 'react';
import { Copy, Check, Loader2, ArrowUpRight } from 'lucide-react';
import { useAuth } from '@/lib/auth';

const COINS = [
  { symbol: 'SOL', name: 'Solana', icon: '/assets/sol.svg', text: 'text-purple-300', border: 'border-purple-500/30', ring: 'ring-purple-500/30', bg: 'from-purple-500/20 to-purple-600/5' },
  { symbol: 'ETH', name: 'Ethereum', icon: '/assets/eth.svg', text: 'text-blue-300', border: 'border-blue-500/30', ring: 'ring-blue-500/30', bg: 'from-blue-500/20 to-blue-600/5' },
  { symbol: 'LTC', name: 'Litecoin', icon: '/assets/ltc.svg', text: 'text-neutral-300', border: 'border-neutral-500/30', ring: 'ring-neutral-500/30', bg: 'from-neutral-500/20 to-neutral-600/5' },
  { symbol: 'BTC', name: 'Bitcoin', icon: '/assets/btc.svg', text: 'text-amber-300', border: 'border-amber-500/30', ring: 'ring-amber-500/30', bg: 'from-amber-500/20 to-amber-600/5' },
];

interface ReferralEntry {
  userId: string;
  username: string;
  avatar: string;
  earnedUsd: number;
  joinedAt: string;
}

interface ReferralData {
  referralCode: string;
  referralLink: string;
  totalEarnedUsd: number;
  availableBalanceUsd: number;
  totalReferrals: number;
  referrals: ReferralEntry[];
}

export default function ReferralPage() {
  const { user } = useAuth();
  const [data, setData] = useState<ReferralData | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [selectedCoin, setSelectedCoin] = useState(COINS[0]);
  const [payoutAddress, setPayoutAddress] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimMsg, setClaimMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchReferrals = useCallback(async () => {
    try {
      const res = await fetch('/api/referrals');
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch { /* silent */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) {
      fetchReferrals();
    } else {
      setLoading(false);
    }
  }, [user?.id, fetchReferrals]);

  const referralLink = data?.referralLink || (user?.id ? `https://sotarium.vercel.app/login?ref=${user.id}` : 'https://sotarium.vercel.app');

  const copyLink = () => {
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutAddress.trim()) return;
    setClaiming(true);
    setClaimMsg(null);
    try {
      const res = await fetch('/api/referrals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coin: selectedCoin.symbol, address: payoutAddress.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setClaimMsg({ type: 'err', text: json.error || 'Failed to submit claim' });
      } else {
        setClaimMsg({ type: 'ok', text: `Payout of $${json.claimedUsd.toFixed(2)} in ${selectedCoin.symbol} submitted!` });
        setPayoutAddress('');
        fetchReferrals();
      }
    } catch {
      setClaimMsg({ type: 'err', text: 'Network error submitting payout' });
    } finally {
      setClaiming(false);
    }
  };

  const available = data?.availableBalanceUsd ?? 0;

  return (
    <div className="space-y-8 animate-in fade-in duration-300 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-3xl font-bold tracking-tight text-white font-sans">Affiliates</h1>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
              5% Fee Share
            </span>
          </div>
          <p className="text-sm text-neutral-400 mt-1">
            Invite borrowers and earn 5% of their payback fees every time they repay a loan.
          </p>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="soteria-card p-5">
          <div className="text-xs text-neutral-400 font-medium">Available to Claim</div>
          <div className="text-2xl font-bold text-white mt-1">${available.toFixed(2)}</div>
        </div>
        <div className="soteria-card p-5">
          <div className="text-xs text-neutral-400 font-medium">Total Earned</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">${(data?.totalEarnedUsd ?? 0).toFixed(2)}</div>
        </div>
        <div className="soteria-card p-5">
          <div className="text-xs text-neutral-400 font-medium">Referred Players</div>
          <div className="text-2xl font-bold text-white mt-1">{data?.totalReferrals ?? 0}</div>
        </div>
      </div>

      {/* Main Grid: Referral Link + Crypto Payout */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Left 3 cols: Link + How it works */}
        <div className="lg:col-span-3 soteria-card p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-white">Your Invite Link</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Share your link below. When a player signs up through your link and pays back a loan, you automatically receive <strong className="text-white">5% of the payback fee</strong> directly in your affiliate balance.
            </p>
          </div>

          <div className="p-2.5 pl-4 rounded-2xl bg-[#181818] border border-white/[0.06] flex items-center justify-between gap-3">
            <span className="text-xs text-neutral-300 truncate select-all">{referralLink}</span>
            <button
              onClick={copyLink}
              className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-neutral-200 transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}
            </button>
          </div>
        </div>

        {/* Right 2 cols: Crypto Coin Selector & Claim */}
        <form onSubmit={handleClaim} className="lg:col-span-2 soteria-card p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Claim Payout</h3>
            <span className="text-[11px] text-neutral-500">Min $0.50</span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {COINS.map((coin) => {
              const active = selectedCoin.symbol === coin.symbol;
              return (
                <button
                  type="button"
                  key={coin.symbol}
                  onClick={() => setSelectedCoin(coin)}
                  className={`flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl border transition-all cursor-pointer bg-gradient-to-b ${coin.bg} ${
                    active ? `${coin.border} ring-1 ring-inset ${coin.ring}` : 'border-white/[0.06] hover:border-white/20'
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={coin.icon} alt={coin.name} className="w-6 h-6 rounded-full" />
                  <span className={`text-[11px] font-bold ${active ? coin.text : 'text-white'}`}>{coin.symbol}</span>
                </button>
              );
            })}
          </div>

          <input
            type="text"
            placeholder={`Your ${selectedCoin.symbol} address...`}
            value={payoutAddress}
            onChange={(e) => setPayoutAddress(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#181818] border border-white/[0.06] text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/25"
          />

          {claimMsg && (
            <div className={`text-xs px-3 py-2 rounded-xl ${
              claimMsg.type === 'ok' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
            }`}>
              {claimMsg.text}
            </div>
          )}

          <button
            type="submit"
            disabled={claiming || available < 0.5 || !payoutAddress.trim()}
            className="w-full py-2.5 rounded-xl bg-white text-black font-semibold text-xs hover:bg-neutral-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {claiming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
            <span>{claiming ? 'Submitting...' : `Claim $${available.toFixed(2)} in ${selectedCoin.symbol}`}</span>
          </button>
        </form>
      </div>

      {/* Referred Players List */}
      <div className="soteria-card overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.05] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Referred Players</h3>
          <span className="text-xs text-neutral-500">{data?.totalReferrals ?? 0} total</span>
        </div>

        {loading ? (
          <div className="py-12 text-center text-neutral-500 text-xs">Loading referrals...</div>
        ) : !data?.referrals || data.referrals.length === 0 ? (
          <div className="py-12 text-center space-y-1.5">
            <div className="text-sm font-medium text-white">No referrals yet</div>
            <p className="text-xs text-neutral-500">Share your invite link above to earn 5% of payback fees.</p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {data.referrals.map((ref) => (
              <div key={ref.userId} className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={ref.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png'}
                    alt={ref.username}
                    className="w-8 h-8 rounded-full object-cover bg-neutral-800 shrink-0"
                    onError={(e) => { (e.target as HTMLImageElement).src = 'https://cdn.discordapp.com/embed/avatars/0.png'; }}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{ref.username}</div>
                    <div className="text-[11px] text-neutral-500">
                      Joined {new Date(ref.joinedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-emerald-400">+${ref.earnedUsd.toFixed(2)}</div>
                  <div className="text-[10px] text-neutral-500">5% fee earned</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
