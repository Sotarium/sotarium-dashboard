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

interface RewardEntry {
  id: string;
  loanId: string;
  fromUserId: string;
  fromUserName: string;
  loanPrincipal: number;
  feeAmount: number;
  rewardUsd: number;
  createdAt: string;
}

interface ReferralData {
  referralCode: string;
  referralLink: string;
  totalEarnedUsd: number;
  availableBalanceUsd: number;
  totalReferrals: number;
  referrals: ReferralEntry[];
  rewards: RewardEntry[];
}

export default function ReferralPage() {
  const { user } = useAuth();
  const [data, setData] = useState<ReferralData | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [statTab, setStatTab] = useState<'volume' | 'referees'>('volume');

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

  const referralLink =
    data?.referralLink ||
    (user?.id ? `https://sotarium.vercel.app/login?ref=${user.id}` : 'https://sotarium.vercel.app');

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
  const totalEarned = data?.totalEarnedUsd ?? 0;
  const totalReferrals = data?.totalReferrals ?? 0;
  const refereeVolume = (data?.rewards || []).reduce((acc, r) => acc + (r.loanPrincipal || 0), 0);

  // Build simple 7-point SVG path for Statistics chart
  const chartPoints = (() => {
    const pts = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const dayKey = d.toISOString().slice(0, 10);
      if (statTab === 'volume') {
        return (data?.rewards || [])
          .filter((r) => r.createdAt?.slice(0, 10) === dayKey)
          .reduce((acc, r) => acc + r.rewardUsd, 0);
      }
      return (data?.referrals || []).filter((r) => r.joinedAt?.slice(0, 10) === dayKey).length;
    });
    const maxVal = Math.max(...pts, 1);
    const coords = pts.map((val, i) => ({
      x: (i / 6) * 744,
      y: 330 - (val / maxVal) * 280,
    }));
    const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    const area = `${line} L 744 330 L 0 330 Z`;
    return { line, area, maxVal: Math.max(...pts, 0) };
  })();

  return (
    <div className="flex w-full justify-center pb-[40px] pt-[12px] animate-in fade-in duration-300">
      <div className="flex w-full max-w-[1201px] flex-col items-start gap-[28px]">
        {/* Header */}
        <div className="flex w-full items-center">
          <h1 className="whitespace-nowrap text-[25px] tracking-[0.5px] text-white font-bold italic">
            affiliates
          </h1>
        </div>

        {/* Main Two-Column Layout */}
        <div className="flex w-full flex-col items-start gap-[24px] xl:flex-row xl:gap-[32px]">
          {/* Left Column */}
          <div className="flex w-full shrink-0 flex-col items-start gap-[16px] xl:w-[320px]">
            {/* Tier / Rate Card */}
            <div className="relative flex w-full flex-col items-center gap-[20px] overflow-clip rounded-[12px] p-[24px]">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-[12px]"
                style={{
                  backgroundImage:
                    "radial-gradient(ellipse at 50% 0%, rgba(170,192,225,0.22) 0%, rgba(14,19,31,0) 70%), linear-gradient(90deg, rgb(14, 19, 31) 0%, rgb(14, 19, 31) 100%)",
                }}
              />
              <div className="relative flex flex-col items-center gap-[2px] text-center">
                <p className="whitespace-nowrap text-[44px] leading-[52px] tracking-[0.88px] text-[#acff46] font-bold italic">
                  5%
                </p>
                <p className="whitespace-nowrap text-[14px] font-medium leading-[20px] text-[#aac0e1]">
                  Payback fee share
                </p>
              </div>
              <div className="relative h-px w-full bg-white/[0.08]" />
              <p className="relative w-full text-center text-[13px] font-medium leading-[20px] text-[#9aa3a8]">
                Earn <span className="text-white font-semibold">5%</span> of payback fees when your referees repay.
              </p>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ borderRadius: 12, boxShadow: 'inset 0px 5px 0px 0px rgba(114, 144, 231, 0.04)' }}
              />
            </div>

            {/* Your Referral Link Card */}
            <div className="relative flex w-full flex-col items-start gap-[14px] overflow-clip rounded-[12px] bg-[#0e131f] p-[24px]">
              <p className="whitespace-nowrap text-[16px] font-bold leading-[24px] text-white">
                Your Referral link
              </p>
              <div className="flex w-full items-center justify-between gap-2 rounded-[10px] bg-[#131a29] border border-white/[0.06] px-3 py-2">
                <span className="text-xs text-[#9aa3a8] truncate select-all">{referralLink}</span>
                <button
                  type="button"
                  onClick={copyLink}
                  className="shrink-0 rounded-[7px] bg-[#acff46] px-3 py-1.5 text-xs font-bold text-[#1c1f2e] hover:opacity-90 transition-opacity flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}
                </button>
              </div>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }}
              />
            </div>

            {/* Preserved Claim Payout Form */}
            <form onSubmit={handleClaim} className="w-full soteria-card p-6 space-y-4">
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
                <div
                  className={`text-xs px-3 py-2 rounded-xl ${
                    claimMsg.type === 'ok' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                  }`}
                >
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

          {/* Right Column */}
          <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-[24px]">
            {/* Overview */}
            <div className="flex w-full flex-col items-start gap-[16px]">
              <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">
                Overview
              </p>
              <div className="grid w-full grid-cols-1 sm:grid-cols-2 gap-[16px]">
                {/* Referrals */}
                <div className="relative flex flex-col items-start gap-[6px] overflow-clip rounded-[12px] bg-[#0e131f] px-[20px] py-[16px]">
                  <p className="text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Referrals</p>
                  <p className="text-[20px] font-bold leading-[30px] text-white">{totalReferrals}</p>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                </div>

                {/* Referee Volume */}
                <div className="relative flex flex-col items-start gap-[6px] overflow-clip rounded-[12px] bg-[#0e131f] px-[20px] py-[16px]">
                  <p className="text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Referee volume</p>
                  <p className="text-[20px] font-bold leading-[30px] text-white">${refereeVolume.toFixed(2)}</p>
                  <p className="text-[11px] leading-[16px] text-[#6d7680]">Total repaid principal by your referees</p>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                </div>

                {/* Total Earnings */}
                <div className="relative flex flex-col items-start gap-[6px] overflow-clip rounded-[12px] bg-[#0e131f] px-[20px] py-[16px]">
                  <p className="text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Total Earnings</p>
                  <p className="text-[20px] font-bold leading-[30px] text-white">${totalEarned.toFixed(2)}</p>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                </div>

                {/* Claimable */}
                <div
                  className="relative flex items-center justify-between gap-[12px] overflow-clip rounded-[12px] px-[20px] py-[16px]"
                  style={{
                    backgroundImage:
                      'linear-gradient(90deg, rgba(172, 255, 70, 0.16) 0%, rgba(172, 255, 70, 0) 100%), linear-gradient(90deg, rgb(14, 19, 31) 0%, rgb(14, 19, 31) 100%)',
                  }}
                >
                  <div className="flex flex-col items-start gap-[6px]">
                    <p className="text-[14px] font-medium leading-[20px] text-[#acff46]">Claimable</p>
                    <p className="text-[20px] font-bold leading-[30px] text-white">${available.toFixed(2)}</p>
                  </div>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                </div>
              </div>
            </div>

            {/* Statistics */}
            <div className="flex w-full flex-col items-start gap-[16px]">
              <div className="flex w-full items-center justify-between">
                <p className="whitespace-nowrap text-[20px] font-bold italic leading-[30px] text-white">
                  Statistics
                </p>
                <div className="flex items-center gap-[2px] rounded-[8px] bg-[#0e131f] p-[2px]">
                  <button
                    type="button"
                    onClick={() => setStatTab('volume')}
                    className={`h-[32px] rounded-[7px] px-[12px] text-[14px] font-semibold transition-colors cursor-pointer ${
                      statTab === 'volume' ? 'bg-[#131a29] text-white' : 'text-[#9aa3a8] hover:text-white'
                    }`}
                  >
                    Volume
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatTab('referees')}
                    className={`h-[32px] rounded-[7px] px-[12px] text-[14px] font-semibold transition-colors cursor-pointer ${
                      statTab === 'referees' ? 'bg-[#131a29] text-white' : 'text-[#9aa3a8] hover:text-white'
                    }`}
                  >
                    Referees
                  </button>
                </div>
              </div>

              <div className="relative flex w-full flex-col items-start justify-center overflow-clip rounded-[12px] bg-[#0e131f] p-[24px]">
                <div className="relative h-[240px] w-full overflow-hidden">
                  <svg className="h-full w-full" viewBox="0 0 744 330" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="sp-af-area" x1="0" y1="0" x2="0" y2="1">
                        <stop stopColor="#7974FF" />
                        <stop offset="1" stopColor="#7974FF" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {[10, 90, 170, 250, 329].map((y) => (
                      <line key={y} x1="0" y1={y} x2="744" y2={y} stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
                    ))}
                    <path d={chartPoints.area} fill="url(#sp-af-area)" opacity="0.3" />
                    <path
                      d={chartPoints.line}
                      fill="none"
                      stroke="#7974FF"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                </div>
                <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
              </div>
            </div>

            {/* How the commission works */}
            <div className="flex w-full flex-col items-start gap-[16px]">
              <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">
                How the commission works
              </p>
              <div className="relative flex w-full flex-col items-start gap-[12px] overflow-clip rounded-[12px] bg-[#0e131f] p-[24px]">
                <p className="text-[14px] leading-[22px] text-[#9aa3a8]">
                  Share your invite link with borrowers. Whenever someone who signed up using your link repays a loan, you earn <span className="text-white font-semibold">5%</span> of the loan&apos;s payback fee automatically. Once your claimable balance reaches <span className="text-white font-semibold">$0.50</span>, claim it in SOL, ETH, LTC, or BTC.
                </p>
                <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
              </div>
            </div>

            {/* Referees Table */}
            <div className="flex w-full flex-col items-start gap-[16px]">
              <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">
                Referees
              </p>
              <div className="relative w-full overflow-hidden rounded-[12px] bg-[#0e131f]">
                <div className="grid grid-cols-[2fr_1fr_1fr] px-[24px] py-[12px] text-[14px] font-semibold tracking-[0.28px] text-[#9aa3a8] border-b border-white/[0.05]">
                  <div>User</div>
                  <div>Joined</div>
                  <div className="text-right">Earned (5%)</div>
                </div>

                {loading ? (
                  <div className="flex h-[120px] items-center justify-center text-[13px] text-[#9aa3a8]">
                    Loading referees...
                  </div>
                ) : !data?.referrals || data.referrals.length === 0 ? (
                  <div className="flex h-[120px] items-center justify-center px-[32px] text-center text-[13px] text-[#9aa3a8]">
                    No referees yet — share your referral link to start earning 5% of payback fees.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.04]">
                    {data.referrals.map((ref) => (
                      <div key={ref.userId} className="grid grid-cols-[2fr_1fr_1fr] items-center px-[24px] py-[14px] hover:bg-white/[0.02] transition-colors">
                        <div className="flex items-center gap-3 min-w-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={ref.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png'}
                            alt={ref.username}
                            className="w-7 h-7 rounded-full object-cover bg-neutral-800 shrink-0"
                            onError={(e) => { (e.target as HTMLImageElement).src = 'https://cdn.discordapp.com/embed/avatars/0.png'; }}
                          />
                          <span className="text-sm font-semibold text-white truncate">{ref.username}</span>
                        </div>
                        <div className="text-xs text-[#9aa3a8]">
                          {new Date(ref.joinedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </div>
                        <div className="text-right text-sm font-bold text-[#acff46]">
                          +${ref.earnedUsd.toFixed(2)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
