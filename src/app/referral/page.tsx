'use client';

import { useState, useEffect, useCallback } from 'react';
import { Copy, Check, Loader2, X } from 'lucide-react';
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
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const [selectedCoin, setSelectedCoin] = useState(COINS[0]);
  const [payoutAddress, setPayoutAddress] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimMsg, setClaimMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [customCode, setCustomCode] = useState('');
  const [savingCode, setSavingCode] = useState(false);
  const [codeMsg, setCodeMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
    (user?.id ? `https://sotarium.vercel.app/login?${user.id}` : 'https://sotarium.vercel.app');

  const copyLink = () => {
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customCode.trim()) return;
    setSavingCode(true);
    setCodeMsg(null);
    try {
      const res = await fetch('/api/referrals', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: customCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setCodeMsg({ type: 'err', text: json.error || 'Failed to save code' });
      } else {
        setData((prev) => (prev ? { ...prev, referralCode: json.referralCode, referralLink: json.referralLink } : prev));
        setCustomCode('');
        setCodeMsg({ type: 'ok', text: 'Custom link saved!' });
      }
    } catch {
      setCodeMsg({ type: 'err', text: 'Network error' });
    } finally {
      setSavingCode(false);
    }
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

  // Build 7-point SVG chart (computed in state/effect to avoid prerender new Date() error)
  const [chartPoints, setChartPoints] = useState<{
    line: string;
    area: string;
    points: { x: number; y: number; label: string; value: number }[];
  }>({
    line: 'M 0 330 L 744 330',
    area: 'M 0 330 L 744 330 L 744 330 L 0 330 Z',
    points: [],
  });

  useEffect(() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const dayKey = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const value =
        statTab === 'volume'
          ? (data?.rewards || [])
              .filter((r) => r.createdAt?.slice(0, 10) === dayKey)
              .reduce((acc, r) => acc + r.rewardUsd, 0)
          : (data?.referrals || []).filter((r) => r.joinedAt?.slice(0, 10) === dayKey).length;
      return { label, value };
    });
    const maxVal = Math.max(...days.map((d) => d.value), 1);
    const points = days.map((d, i) => ({
      x: (i / 6) * 744,
      y: 330 - (d.value / maxVal) * 280,
      label: d.label,
      value: d.value,
    }));
    const line = points.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    const area = `${line} L 744 330 L 0 330 Z`;
    setChartPoints({ line, area, points });
  }, [data, statTab]);

  return (
    <div className="flex w-full justify-center pb-[40px] pt-[35px] animate-in fade-in duration-300">
      <div className="flex w-full max-w-[1201px] flex-col items-start gap-[32px] px-[16px] xl:gap-[52px] xl:px-0">

        {/* Header */}
        <div className="flex w-full flex-col items-start gap-[28px]">
          <div className="flex w-full flex-col items-center justify-center">
            <div className="flex w-full items-center">
              <div className="flex w-full shrink-0 flex-col items-start gap-[20px] xl:w-[420px]">
                <div className="flex w-full shrink-0 flex-wrap items-center gap-[12px] xl:flex-nowrap xl:gap-[20px]">
                  <div className="flex shrink-0 items-center gap-[10px]">
                    <h1 className="whitespace-nowrap text-[25px] tracking-[0.5px] text-white font-bold italic">affiliates</h1>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex w-full shrink-0 flex-col items-start xl:w-[1201px]">
          <div className="flex w-full shrink-0 flex-col items-start xl:w-[1200px]">
            <div className="flex w-full flex-col items-start gap-[24px] xl:flex-row xl:gap-[32px]">

              {/* Left Sidebar */}
              <div className="flex w-full shrink-0 flex-col items-start gap-[16px] xl:w-[320px]">

                {/* Rate Card */}
                <div className="relative flex w-full flex-col items-center gap-[24px] overflow-clip rounded-[12px] soteria-card p-[24px]">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[12px]"
                    style={{
                      backgroundImage:
                        "radial-gradient(ellipse at 50% 0%, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0) 70%)",
                    }}
                  />
                  <div className="relative flex shrink-0 flex-col items-center gap-[2px] text-center">
                    <p className="whitespace-nowrap text-[44px] leading-[52px] tracking-[0.88px] text-[#acff46] font-bold italic">10%</p>
                    <p className="whitespace-nowrap text-[14px] font-medium leading-[20px] text-[#aac0e1]">Payback fee share</p>
                  </div>
                  {/* Divider */}
                  <span className="relative h-px w-full shrink-0 bg-white/[0.08]" />
                  <div className="relative flex w-full shrink-0 flex-col items-start gap-[12px]">
                    <p className="w-full text-center text-[14px] font-semibold leading-[20px] text-white">
                      <span className="text-[#9aa3a8]">Earn 10% of payback fees when your referees repay a loan.</span>
                    </p>
                  </div>
                </div>

                {/* Referral Code Card */}
                <div className="relative flex w-full flex-col items-start gap-[16px] overflow-clip rounded-[12px] soteria-card p-[24px]">
                  <p className="whitespace-nowrap text-[16px] font-bold leading-[24px] text-white">Your Referral link</p>
                  <div className="flex w-full shrink-0 flex-col items-start gap-[16px]">
                    {loading ? (
                      <p className="text-[13px] leading-[20px] text-[#9aa3a8]">Reading your referral state…</p>
                    ) : (
                      <>
                        <div className="flex w-full items-center justify-between gap-2 rounded-[10px] bg-[#181818] border border-white/[0.06] px-3 py-2">
                          <span className="text-[11px] text-[#9aa3a8] whitespace-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden select-all">{referralLink}</span>
                          <button
                            type="button"
                            onClick={copyLink}
                            className="shrink-0 rounded-[7px] bg-[#acff46] px-3 py-1.5 text-xs font-bold text-[#1c1f2e] hover:opacity-90 transition-opacity flex items-center gap-1 cursor-pointer"
                          >
                            {copied ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}
                          </button>
                        </div>
                        <form onSubmit={handleSaveCode} className="flex w-full items-center gap-2">
                          <input
                            type="text"
                            placeholder="Custom code"
                            value={customCode}
                            onChange={(e) => setCustomCode(e.target.value)}
                            maxLength={20}
                            className="flex-1 min-w-0 px-3 py-2 rounded-[8px] bg-[#181818] border border-white/[0.06] text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/25"
                          />
                          <button
                            type="submit"
                            disabled={savingCode || !customCode.trim()}
                            className="shrink-0 rounded-[8px] bg-white/[0.08] hover:bg-white/[0.14] px-3 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-40 cursor-pointer"
                          >
                            {savingCode ? '...' : 'Set'}
                          </button>
                        </form>
                        {codeMsg && (
                          <p className={`text-[11px] ${codeMsg.type === 'ok' ? 'text-[#acff46]' : 'text-red-400'}`}>
                            {codeMsg.text}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Claim Payout Form — preserved exactly */}
                <form onSubmit={handleClaim} className="w-full soteria-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Claim Payout</h3>
                    <span className="text-[11px] text-neutral-500">Min $1.00</span>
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
                    disabled={claiming || available < 1 || !payoutAddress.trim()}
                    className="w-full py-2.5 rounded-xl bg-white text-black font-semibold text-xs hover:bg-neutral-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {claiming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{claiming ? 'Submitting...' : `Claim $${available.toFixed(2)} in ${selectedCoin.symbol}`}</span>
                  </button>
                </form>
              </div>

              {/* Right Column */}
              <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-[24px]">

                {/* Overview */}
                <div className="flex w-full shrink-0 flex-col items-start justify-center gap-[16px]">
                  <div className="flex shrink-0 items-center gap-[10px]">
                    <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">Overview</p>
                  </div>
                  <div className="flex w-full shrink-0 flex-wrap content-start items-start gap-[16px]">

                    {/* Referrals */}
                    <div className="relative flex min-w-full flex-[1_0_0] xl:min-w-[300px] flex-col items-start gap-[6px] overflow-clip rounded-[12px] soteria-card px-[20px] py-[16px]">
                      <p className="relative w-full text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Referrals</p>
                      <p className="relative whitespace-nowrap text-[20px] font-bold leading-[30px] text-white">
                        {loading ? '…' : totalReferrals}
                      </p>
                    </div>

                    {/* Referee Volume */}
                    <div className="relative flex min-w-full flex-[1_0_0] xl:min-w-[300px] flex-col items-start gap-[6px] overflow-clip rounded-[12px] soteria-card px-[20px] py-[16px]">
                      <p className="relative w-full text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Referee volume</p>
                      <p className="relative whitespace-nowrap text-[20px] font-bold leading-[30px] text-white">
                        {loading ? '…' : `$${refereeVolume.toFixed(2)}`}
                      </p>
                      <p className="relative w-full text-[11px] leading-[16px] text-[#6d7680]">Total Repaid By Your Affiliates</p>
                    </div>

                    {/* Total Earnings */}
                    <div className="relative flex min-w-full flex-[1_0_0] xl:min-w-[300px] flex-col items-start gap-[6px] overflow-clip rounded-[12px] soteria-card px-[20px] py-[16px]">
                      <p className="relative w-full text-[14px] font-medium leading-[20px] text-[#9aa3a8]">Total Earnings</p>
                      <p className="relative whitespace-nowrap text-[20px] font-bold leading-[30px] text-white">
                        {loading ? '…' : `$${totalEarned.toFixed(2)}`}
                      </p>
                    </div>

                    {/* Claimable */}
                    <div className="relative flex min-w-full flex-[1_0_0] xl:min-w-[300px] items-center justify-between gap-[12px] overflow-clip rounded-[12px] soteria-card px-[20px] py-[16px]">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-[12px]"
                        style={{ backgroundImage: 'linear-gradient(90deg, rgba(172, 255, 70, 0.14) 0%, rgba(172, 255, 70, 0) 100%)' }}
                      />
                      <div className="relative flex min-w-0 shrink flex-col items-start gap-[6px]">
                        <p className="whitespace-nowrap text-[14px] font-medium leading-[20px] text-[#acff46]">Claimable</p>
                        <p className="whitespace-nowrap text-[20px] font-bold leading-[30px] text-white">
                          {loading ? '…' : `$${available.toFixed(2)}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={available < 1}
                        onClick={() => setShowClaimModal(true)}
                        className="relative flex h-[44px] shrink-0 items-center justify-center overflow-clip rounded-[7px] px-[16px] py-[10px] disabled:opacity-40 cursor-pointer"
                      >
                        <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[7px]">
                          <span className="absolute inset-0 rounded-[7px] bg-[#acff46]" />
                          <span className="absolute inset-0 rounded-[7px]" style={{ mixBlendMode: 'plus-lighter', backgroundImage: 'linear-gradient(to left, rgba(255,255,255,0), rgba(255,255,255,0.15) 50%, rgba(255,255,255,0))' }} />
                        </span>
                        <span className="relative whitespace-nowrap text-center text-[14px] font-bold leading-[20px] text-[#1c1f2e]">Claim</span>
                        <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 7, boxShadow: 'inset 0px 2px 0px 0px rgba(255,255,255,0.3)' }} />
                      </button>
                      <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                    </div>
                  </div>
                </div>

                {/* Statistics */}
                <div className="flex w-full shrink-0 flex-col items-start gap-[16px]">
                  <div className="flex w-full shrink-0 items-center justify-between">
                    <p className="whitespace-nowrap text-[20px] font-bold italic leading-[30px] text-white">Statistics</p>
                    <div className="relative flex shrink-0 items-center gap-[2px] rounded-[8px] soteria-card p-[2px]">
                      <button
                        type="button"
                        onClick={() => setStatTab('volume')}
                        className={`relative flex h-[32px] shrink-0 items-center justify-center overflow-clip rounded-[7px] px-[12px] py-[8px] cursor-pointer ${statTab === 'volume' ? 'bg-[#222226]' : ''}`}
                      >
                        <span className={`relative whitespace-nowrap text-[14px] font-semibold leading-[20px] ${statTab === 'volume' ? 'text-white' : 'text-[#9aa3a8]'}`}>Volume</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatTab('referees')}
                        className={`relative flex h-[32px] shrink-0 items-center justify-center overflow-clip rounded-[7px] px-[12px] py-[8px] cursor-pointer ${statTab === 'referees' ? 'bg-[#222226]' : ''}`}
                      >
                        <span className={`relative whitespace-nowrap text-[14px] font-semibold leading-[20px] ${statTab === 'referees' ? 'text-white' : 'text-[#9aa3a8]'}`}>Referees</span>
                      </button>
                    </div>
                  </div>

                  <div className="relative flex w-full shrink-0 flex-col items-start justify-center overflow-clip rounded-[12px] soteria-card p-[24px]">
                    <div className="relative h-[348px] w-full shrink-0 overflow-x-auto overflow-y-clip xl:overflow-clip">
                      <div className="relative h-full w-[800px] xl:w-full">
                        {/* Y-axis labels */}
                        <div className="absolute left-0 top-0 flex flex-col items-start gap-[37px] whitespace-nowrap text-[12px] font-bold text-white">
                          {[...Array(6)].map((_, i) => <p key={i} className="leading-[18px]">&nbsp;</p>)}
                          <p className="leading-[18px]">0</p>
                        </div>
                        {/* Grid lines */}
                        {[9, 64, 119, 174, 229, 284, 339].map((top) => (
                          <span key={top} className="absolute left-[56px] h-px w-[744px] bg-white/[0.05]" style={{ top }} />
                        ))}
                        {/* Chart */}
                        <svg
                          className="absolute"
                          style={{ left: 56, top: 9, width: 744, height: 330 }}
                          viewBox="0 0 744 330"
                          preserveAspectRatio="none"
                          onMouseLeave={() => setHoveredIdx(null)}
                        >
                          <defs>
                            <linearGradient id="sp-af-area" x1="0" y1="0" x2="0" y2="1">
                              <stop stopColor="#7974FF" />
                              <stop offset="1" stopColor="#7974FF" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          <path d={chartPoints.area} fill="url(#sp-af-area)" opacity="0.3" />
                          <path d={chartPoints.line} fill="none" stroke="#7974FF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                          {hoveredIdx !== null && chartPoints.points[hoveredIdx] && (
                            <>
                              <line
                                x1={chartPoints.points[hoveredIdx].x}
                                y1={0}
                                x2={chartPoints.points[hoveredIdx].x}
                                y2={330}
                                stroke="rgba(255,255,255,0.18)"
                                strokeWidth="1"
                                strokeDasharray="4 4"
                              />
                              <circle
                                cx={chartPoints.points[hoveredIdx].x}
                                cy={chartPoints.points[hoveredIdx].y}
                                r={6}
                                fill="#acff46"
                                stroke="#141416"
                                strokeWidth="2"
                              />
                            </>
                          )}
                          {chartPoints.points.map((pt, i) => (
                            <rect
                              key={pt.label}
                              x={Math.max(0, pt.x - 62)}
                              y={0}
                              width={124}
                              height={330}
                              fill="transparent"
                              className="cursor-crosshair"
                              onMouseEnter={() => setHoveredIdx(i)}
                            />
                          ))}
                        </svg>
                        {hoveredIdx !== null && chartPoints.points[hoveredIdx] && (
                          <div
                            className={`pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-[#1e1e22] border border-white/[0.1] px-2.5 py-1.5 text-xs shadow-lg ${
                              hoveredIdx >= 5
                                ? '-translate-x-full'
                                : hoveredIdx === 0
                                  ? 'translate-x-0'
                                  : '-translate-x-1/2'
                            }`}
                            style={{
                              left: `${56 + chartPoints.points[hoveredIdx].x}px`,
                              top: `${Math.max(8, chartPoints.points[hoveredIdx].y - 44)}px`,
                            }}
                          >
                            <div className="text-[10px] text-[#9aa3a8]">{chartPoints.points[hoveredIdx].label}</div>
                            <div className="font-bold text-white">
                              {statTab === 'volume'
                                ? `$${chartPoints.points[hoveredIdx].value.toFixed(2)}`
                                : `${chartPoints.points[hoveredIdx].value} ${chartPoints.points[hoveredIdx].value === 1 ? 'referee' : 'referees'}`}
                            </div>
                          </div>
                        )}
                        {loading && (
                          <p className="pointer-events-none absolute text-[12px] leading-[18px] text-[#6d7680]" style={{ left: 64, top: 17 }}>
                            Reading your referees…
                          </p>
                        )}
                      </div>
                    </div>
                    <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 4px 0px 0px rgba(114, 144, 231, 0.04)' }} />
                  </div>
                </div>

                {/* How the commission works */}
                <div className="flex w-full shrink-0 flex-col items-start gap-[16px]">
                  <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">How it works</p>
                  <div className="relative flex w-full shrink-0 flex-col items-start overflow-clip rounded-[12px] soteria-card p-[24px]">
                    <p className="relative text-[14px] leading-[22px] text-[#9aa3a8]">
                      Earn <span className="text-white font-semibold">10%</span> of payback fees when your referees repay. Claim at <span className="text-white font-semibold">$1.00+</span> in SOL, ETH, LTC, or BTC.
                    </p>
                  </div>
                </div>

                {/* Referees Table */}
                <div className="flex w-full shrink-0 flex-col items-start gap-[16px]">
                  <div className="flex w-full shrink-0 items-center justify-between">
                    <p className="whitespace-nowrap text-[20px] leading-[30px] text-white font-bold italic">Referees</p>
                  </div>
                  <div className="flex w-full flex-col items-center gap-[12px]">
                    <div className="w-full max-w-full overflow-x-auto overflow-y-hidden xl:overflow-visible">
                      <div className="relative w-[848px] shrink-0 rounded-[12px] soteria-card xl:w-full" style={{ minHeight: 164 }}>
                        {/* Table header */}
                        <div className="absolute left-[32px] top-[12px] h-[20px] w-[816px] whitespace-nowrap text-[14px] font-semibold tracking-[0.28px] text-[#9aa3a8]">
                          <p className="absolute top-[10px] -translate-y-1/2 leading-[20px]" style={{ left: -4 }}>User</p>
                          <p className="absolute top-[10px] -translate-y-1/2 leading-[20px]" style={{ left: 330 }}>Joined</p>
                          <p className="absolute top-[10px] -translate-y-1/2 leading-[20px]" style={{ left: 600 }}>Earned (10%)</p>
                        </div>
                        {/* Rows */}
                        <div className="absolute left-px top-[44px] flex w-[846px] flex-col items-start">
                          {!loading && data?.referrals && data.referrals.length > 0 ? (
                            data.referrals.map((ref) => (
                              <div key={ref.userId} className="flex w-full items-center border-t border-white/[0.04] px-[32px] py-[14px] hover:bg-white/[0.02] transition-colors">
                                <div className="flex items-center gap-3 min-w-0" style={{ width: 334 }}>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={ref.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png'}
                                    alt={ref.username}
                                    className="w-7 h-7 rounded-full object-cover bg-neutral-800 shrink-0"
                                    onError={(e) => { (e.target as HTMLImageElement).src = 'https://cdn.discordapp.com/embed/avatars/0.png'; }}
                                  />
                                  <span className="text-sm font-semibold text-white truncate">{ref.username}</span>
                                </div>
                                <p className="text-xs text-[#9aa3a8]" style={{ width: 270 }}>
                                  {new Date(ref.joinedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                </p>
                                <p className="text-sm font-bold text-[#acff46]">+${ref.earnedUsd.toFixed(2)}</p>
                              </div>
                            ))
                          ) : null}
                        </div>
                        {/* Empty / loading state */}
                        {(loading || !data?.referrals || data.referrals.length === 0) && (
                          <div className="absolute left-0 right-0 top-[44px] flex h-[120px] items-center justify-center px-[32px] text-center">
                            <p className="text-[13px] leading-[20px] text-[#9aa3a8]">
                              {loading ? 'Scanning for referees…' : 'No referees yet — share your link to start earning.'}
                            </p>
                          </div>
                        )}
                        <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ borderRadius: 12, boxShadow: 'inset 0px 2px 0px 0px #424242', mixBlendMode: 'color-dodge' }} />
                      </div>
                    </div>
                  </div>
                </div>

              </div>
            </div>
          </div>
        </div>

      </div>

      {/* Claim Payout Modal Overlay */}
      {showClaimModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={() => setShowClaimModal(false)}
        >
          <form
            onSubmit={handleClaim}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md soteria-card p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Claim Payout</h3>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-neutral-500">Min $1.00</span>
                <button
                  type="button"
                  onClick={() => setShowClaimModal(false)}
                  className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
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
              autoFocus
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
              disabled={claiming || available < 1 || !payoutAddress.trim()}
              className="w-full py-2.5 rounded-xl bg-white text-black font-semibold text-xs hover:bg-neutral-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {claiming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{claiming ? 'Submitting...' : `Claim $${available.toFixed(2)} in ${selectedCoin.symbol}`}</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
