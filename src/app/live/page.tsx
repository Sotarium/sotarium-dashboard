'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { ShieldAlert, ShoppingBag, MapPin, Globe2, Radio } from 'lucide-react';
import { getTotalDue, getInterest } from '@/lib/interest';

interface LoanItem {
  id: string;
  user_id: string;
  user_name?: string;
  amount: number | string;
  status: string;
  created_at: string;
  updated_at?: string;
  repayment_country?: string | null;
  repayment_at?: string | null;
}

// Simplified continent polygons [lon, lat][] for realistic dotted 3D globe landmasses
const CONTINENTS: [number, number][][] = [
  // North America
  [[-168,65],[-162,70],[-140,70],[-125,72],[-95,74],[-80,70],[-64,62],[-55,52],[-66,44],[-75,35],[-81,30],[-82,25],[-90,29],[-97,26],[-96,19],[-87,21],[-84,10],[-78,8],[-83,9],[-92,15],[-105,20],[-110,24],[-117,32],[-124,42],[-125,49],[-136,58],[-152,60],[-165,61]],
  // Greenland
  [[-55,60],[-42,60],[-20,70],[-18,81],[-45,83],[-68,76]],
  // South America
  [[-78,10],[-71,12],[-60,8],[-50,1],[-35,-6],[-38,-14],[-40,-22],[-48,-28],[-54,-34],[-64,-41],[-68,-54],[-74,-52],[-73,-40],[-71,-30],[-70,-18],[-77,-12],[-81,-5]],
  // Europe
  [[-9,37],[-9,43],[-2,43],[-5,48],[2,51],[8,54],[5,61],[16,69],[28,71],[42,68],[60,68],[60,55],[46,45],[36,45],[29,41],[23,37],[16,38],[12,44],[5,43],[0,38],[-5,36]],
  // UK & Ireland
  [[-6,50],[-5,58],[-1,58],[1,52],[-2,50]],
  // Africa
  [[-17,15],[-13,28],[-6,36],[10,37],[25,32],[33,31],[43,12],[51,12],[45,2],[40,-10],[35,-24],[28,-33],[18,-35],[14,-22],[12,-6],[9,4],[2,6],[-8,5],[-16,11]],
  // Madagascar
  [[44,-25],[47,-25],[50,-15],[48,-12],[44,-18]],
  // Asia
  [[27,41],[36,37],[35,31],[44,13],[59,22],[56,26],[62,25],[72,21],[77,8],[81,16],[89,22],[98,16],[104,2],[104,10],[109,15],[108,21],[121,24],[122,31],[120,38],[126,38],[129,35],[132,42],[141,53],[142,60],[162,60],[178,66],[168,70],[135,71],[105,76],[75,73],[60,69],[58,50],[45,43],[36,41]],
  // Japan
  [[130,31],[136,34],[141,38],[145,44],[141,45],[138,37],[131,34]],
  // Indonesia / SE Asia islands
  [[95,5],[105,-6],[115,-8],[118,-4],[116,4],[109,1],[98,2]],
  // Australia
  [[114,-22],[122,-17],[131,-12],[136,-12],[137,-15],[142,-11],[146,-18],[153,-27],[150,-37],[141,-38],[136,-35],[129,-32],[115,-34],[113,-26]],
];

function pointInPoly(lon: number, lat: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isLand(lon: number, lat: number): boolean {
  for (const poly of CONTINENTS) {
    if (pointInPoly(lon, lat, poly)) return true;
  }
  return false;
}

interface GlobeDot {
  x: number;
  y: number;
  z: number;
  land: boolean;
}

interface GlobePulse {
  from: [number, number];
  to: [number, number];
  amount: string;
  phase: number;
}

const SAMPLE_PULSES: GlobePulse[] = [
  { from: [-74, 40.7], to: [-0.1, 51.5], amount: '$15', phase: 0.0 },
  { from: [2.3, 48.8], to: [-87.6, 41.8], amount: '$25', phase: 0.35 },
  { from: [13.4, 52.5], to: [139.6, 35.6], amount: '$10', phase: 0.65 },
  { from: [-122.4, 37.7], to: [4.9, 52.3], amount: '$50', phase: 0.2 },
];

function DottedGlobe({ activeAmounts }: { activeAmounts: string[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeAmountsKey = activeAmounts.join('|');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Precompute sphere surface dots
    const dots: GlobeDot[] = [];
    const latStep = 3.2;
    for (let lat = -78; lat <= 78; lat += latStep) {
      const phi = ((90 - lat) * Math.PI) / 180;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const lonStep = Math.max(3.2, latStep / Math.max(0.25, sinPhi));
      for (let lon = -180; lon < 180; lon += lonStep) {
        const land = isLand(lon, lat);
        if (!land && Math.random() > 0.14) continue;
        const theta = (lon * Math.PI) / 180;
        dots.push({
          x: sinPhi * Math.cos(theta),
          y: cosPhi,
          z: sinPhi * Math.sin(theta),
          land,
        });
      }
    }

    const toVec = (lon: number, lat: number) => {
      const phi = ((90 - lat) * Math.PI) / 180;
      const theta = (lon * Math.PI) / 180;
      return {
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(theta),
      };
    };

    let rot = -0.5;
    const tilt = 0.28;
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    let raf = 0;

    const project = (vx: number, vy: number, vz: number, rotAngle: number, R: number, cx: number, cy: number) => {
      const cosR = Math.cos(rotAngle);
      const sinR = Math.sin(rotAngle);
      // Y-axis rotation
      const rx = vx * cosR - vz * sinR;
      const rz = vx * sinR + vz * cosR;
      // X-axis tilt
      const ty = vy * cosTilt - rz * sinTilt;
      const tz = vy * sinTilt + rz * cosTilt;
      return {
        sx: cx + rx * R,
        sy: cy - ty * R,
        z: tz,
      };
    };

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.52;
      const cy = h * 0.54;
      const R = Math.min(w, h) * 0.44;

      // Dark sphere base + subtle atmospheric rim glow
      const rim = ctx.createRadialGradient(cx - R * 0.15, cy - R * 0.2, R * 0.15, cx, cy, R * 1.08);
      rim.addColorStop(0, 'rgba(38, 42, 54, 0.45)');
      rim.addColorStop(0.75, 'rgba(14, 15, 20, 0.85)');
      rim.addColorStop(0.96, 'rgba(80, 95, 130, 0.18)');
      rim.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.06, 0, Math.PI * 2);
      ctx.fill();

      // Solid dark inner globe sphere so back-side doesn't look flat
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(12, 13, 17, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      // Render surface dots
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const p = project(d.x, d.y, d.z, rot, R, cx, cy);
        if (p.z < -0.05) continue;

        const depthAlpha = Math.max(0, Math.min(1, (p.z + 0.05) / 1.05));
        if (d.land) {
          const alpha = 0.25 + depthAlpha * 0.68;
          ctx.fillStyle = `rgba(235, 240, 250, ${alpha.toFixed(2)})`;
          const dotR = (1.1 + depthAlpha * 0.8) * dpr;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, dotR, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(120, 130, 150, ${(depthAlpha * 0.14).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, 0.85 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Animated meteor arcs + ripple rings + +$XX labels
      const now = performance.now() * 0.00028;
      SAMPLE_PULSES.forEach((pulse, idx) => {
        const t = (now + pulse.phase) % 1;
        const vA = toVec(pulse.from[0], pulse.from[1]);
        const vB = toVec(pulse.to[0], pulse.to[1]);

        const pA = project(vA.x, vA.y, vA.z, rot, R, cx, cy);
        const pB = project(vB.x, vB.y, vB.z, rot, R, cx, cy);

        // Midpoint elevated above globe surface
        const mx = (vA.x + vB.x) * 0.5;
        const my = (vA.y + vB.y) * 0.5;
        const mz = (vA.z + vB.z) * 0.5;
        const mLen = Math.hypot(mx, my, mz) || 1;
        const arcH = 1.45;
        const pM = project((mx / mLen) * arcH, (my / mLen) * arcH, (mz / mLen) * arcH, rot, R, cx, cy);

        if (pA.z > -0.1 || pB.z > -0.1) {
          // Shooting beam tail along quadratic bezier
          const grad = ctx.createLinearGradient(pA.sx, pA.sy, pB.sx, pB.sy);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(Math.max(0, t - 0.15), 'rgba(255,255,255,0.08)');
          grad.addColorStop(t, 'rgba(255,255,255,0.95)');
          grad.addColorStop(Math.min(1, t + 0.05), 'rgba(255,255,255,0)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');

          ctx.strokeStyle = grad;
          ctx.lineWidth = 2 * dpr;
          ctx.beginPath();
          ctx.moveTo(pA.sx, pA.sy);
          ctx.quadraticCurveTo(pM.sx, pM.sy, pB.sx, pB.sy);
          ctx.stroke();

          // Glowing head along curve
          const omt = 1 - t;
          const hx = omt * omt * pA.sx + 2 * omt * t * pM.sx + t * t * pB.sx;
          const hy = omt * omt * pA.sy + 2 * omt * t * pM.sy + t * t * pB.sy;
          const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 12 * dpr);
          glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
          glow.addColorStop(0.35, 'rgba(200, 225, 255, 0.5)');
          glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(hx, hy, 12 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Destination sonar pulse ring & +$XX label when visible on front hemisphere
        if (pB.z > 0.1) {
          const ringT = (t * 1.4) % 1;
          const ringR = (6 + ringT * 24) * dpr;
          ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - ringT) * 0.55})`;
          ctx.lineWidth = 1.4 * dpr;
          ctx.beginPath();
          ctx.arc(pB.sx, pB.sy, ringR, 0, Math.PI * 2);
          ctx.stroke();

          // Inner bright node
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(pB.sx, pB.sy, 3.5 * dpr, 0, Math.PI * 2);
          ctx.fill();

          // +$XX callout text
          const amtText = activeAmounts[idx % Math.max(1, activeAmounts.length)] || pulse.amount;
          ctx.font = `600 ${12 * dpr}px sans-serif`;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fillText(`+${amtText}`, pB.sx - 14 * dpr, pB.sy - 14 * dpr);
        }
      });

      // Keep the turn continuous and wrap it at exactly one full revolution.
      // The amount key below prevents the 15s polling refresh from restarting it.
      rot = (rot + 0.0045) % (Math.PI * 2);
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [activeAmountsKey]);

  return <canvas ref={canvasRef} className="w-full h-full block" />;
}

export default function LivePage() {
  const { isOwner, isLoaded } = useAuth();
  const [loans, setLoans] = useState<LoanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastCheckedSec, setLastCheckedSec] = useState(0);
  const [now, setNow] = useState(0);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/loan-requests');
      if (res.ok) {
        const data = await res.json();
        setLoans(Array.isArray(data) ? data : data.requests || []);
        setLastCheckedSec(0);
        setNow(Date.now());
      }
    } catch { /* silent */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOwner) {
      fetchData();
      const iv = setInterval(fetchData, 15000);
      const secIv = setInterval(() => setLastCheckedSec((s) => s + 1), 1000);
      const clockIv = setInterval(() => setNow(Date.now()), 1000);
      return () => {
        clearInterval(iv);
        clearInterval(secIv);
        clearInterval(clockIv);
      };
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

  const activeAmounts = repaidLoans.slice(0, 4).map((l) => `$${getTotalDue(Number(l.amount) || 0).toFixed(0)}`);

  const locationCounts = repaidLoans.reduce<Record<string, number>>((counts, loan) => {
    if (loan.repayment_country) counts[loan.repayment_country] = (counts[loan.repayment_country] || 0) + 1;
    return counts;
  }, {});
  const locations = Object.entries(locationCounts).sort((a, b) => b[1] - a[1]);
  const capturedLocations = repaidLoans.filter((loan) => loan.repayment_country).length;

  const timeAgo = (iso: string) => {
    const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  };

  // Build cumulative pace line from repaid loans
  const pacePath = (() => {
    if (repaidLoans.length === 0) return 'M 0 42 L 220 42';
    const sorted = [...repaidLoans].reverse().slice(-10);
    let running = 0;
    const vals = sorted.map((l) => {
      running += getTotalDue(Number(l.amount) || 0);
      return running;
    });
    const maxV = Math.max(...vals, 1);
    return vals
      .map((v, i) => {
        const x = (i / Math.max(1, vals.length - 1)) * 220;
        const y = 44 - (v / maxV) * 36;
        return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
      })
      .join(' ');
  })();

  return (
    <div className="min-h-[calc(100vh-3.5rem)] w-full bg-[#090a0d] text-white rounded-2xl border border-white/[0.06] overflow-hidden flex flex-col xl:flex-row relative shadow-[0_24px_90px_rgba(0,0,0,0.25)]">
      {/* Main Globe + Left HUD Area */}
      <div className="relative flex-1 min-h-[600px] xl:min-h-[680px] flex flex-col justify-between p-6 sm:p-8 overflow-hidden">
        {/* Background 3D Rotating Dotted Globe */}
        <div className="absolute inset-0 xl:left-[14%] flex items-center justify-center pointer-events-none">
          <DottedGlobe activeAmounts={activeAmounts} />
        </div>

        {/* Top-Left Brand + Revenue */}
        <div className="relative z-10 max-w-md space-y-5">
          <div>
            <p className="text-lg font-extrabold tracking-tight text-white">Sotarium</p>
            <p className="text-xs text-neutral-400 mt-1">Revenue, Sotarium total</p>
            <p className="text-5xl sm:text-7xl font-bold tracking-[-0.06em] text-white mt-0.5 tabular-nums drop-shadow-[0_0_28px_rgba(255,255,255,0.12)]">
              ${totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
          </div>

          {/* Floating Dark Glass HUD Cards */}
          <div className="space-y-2.5 max-w-[300px]">
            {/* Row 1: Paybacks | Fees Earned */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-3">
                <p className="text-[11px] text-neutral-400">Paybacks</p>
                <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">{repaidLoans.length}</p>
              </div>
              <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-3">
                <p className="text-[11px] text-neutral-400">Fees</p>
                <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">${totalInterest.toFixed(0)}</p>
              </div>
            </div>

            {/* Row 2: Total Lent */}
            <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-3">
              <p className="text-[11px] text-neutral-400">Total lent</p>
              <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">
                ${totalLent.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-neutral-500 mt-1">last checked {lastCheckedSec}s ago</p>
            </div>

            {/* Row 3: Active Loans */}
            <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#acff46] animate-pulse" />
                <span className="text-[11px] font-medium text-neutral-200">Active loans</span>
              </div>
              <span className="text-lg font-bold text-white tabular-nums">{activeLoans.length}</span>
            </div>

            {/* Row 4: Pace Chart */}
            <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Pace</span>
                <span className="text-[10px] font-semibold text-[#acff46]">+25% rate</span>
              </div>
              <svg viewBox="0 0 220 48" className="w-full h-11 overflow-visible">
                <line x1="0" y1="44" x2="220" y2="44" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                <path d={pacePath} fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="220" cy={pacePath.split(' ').slice(-1)[0] || 42} r="3" fill="#ffffff" />
              </svg>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Paybacks Feed */}
      <div className="w-full xl:w-[390px] shrink-0 bg-[#0d0e12]/95 border-t xl:border-t-0 xl:border-l border-white/[0.07] p-4 flex flex-col gap-3 max-h-[680px]">
        <div className="flex items-center justify-between px-1 pt-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-white">Paybacks</h2>
            <span className="inline-flex items-center gap-1 text-[9px] uppercase tracking-[0.16em] text-[#acff46]">
              <Radio className="w-3 h-3" /> live
            </span>
          </div>
          <span className="text-[11px] text-neutral-500">{repaidLoans.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
          {loading ? (
            <p className="text-xs text-neutral-500 py-8 text-center">Loading paybacks…</p>
          ) : repaidLoans.length === 0 ? (
            <p className="text-xs text-neutral-500 py-8 text-center">No paybacks yet.</p>
          ) : (
            repaidLoans.slice(0, 25).map((loan, i) => {
              const paid = getTotalDue(Number(loan.amount) || 0);
              const isHighlighted = i < 4;
              return (
                <div
                  key={loan.id}
                  className={`flex items-center justify-between rounded-xl px-3 py-2.5 border transition-colors ${
                    isHighlighted
                      ? 'bg-gradient-to-r from-[#7c6121]/45 via-[#5c4718]/35 to-[#3d2f10]/30 border-[#b38e32]/40'
                      : 'bg-[#15161b] border-white/[0.05] hover:bg-[#1a1c22]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-6 h-6 rounded-md bg-[#acff46]/15 flex items-center justify-center shrink-0">
                      <ShoppingBag className="w-3.5 h-3.5 text-[#acff46]" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-bold text-white truncate">
                          #{loan.id.slice(0, 6).toUpperCase()}
                        </span>
                        <span className="text-neutral-300 truncate">{loan.user_name || 'Borrower'}</span>
                        <span className="text-[10px] text-neutral-400 shrink-0">
                          {timeAgo(loan.updated_at || loan.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[10px] text-neutral-500">
                        <MapPin className="w-3 h-3 text-[#acff46]/80" />
                        <span>{loan.repayment_country || 'Location not captured'}</span>
                        {loan.repayment_at && <span className="text-neutral-600">at payback</span>}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-white shrink-0 ml-2 tabular-nums">
                    ${paid.toFixed(0)}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="rounded-xl bg-[#15161b] border border-white/[0.06] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Globe2 className="w-3.5 h-3.5 text-neutral-300" />
              <span className="text-xs font-semibold text-white">Live locations</span>
            </div>
            <span className="text-[10px] text-neutral-500">{capturedLocations}/{repaidLoans.length} captured</span>
          </div>
          {locations.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {locations.slice(0, 6).map(([country, count]) => (
                <span key={country} className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] border border-white/[0.06] px-2 py-1 text-[10px] text-neutral-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#acff46]" />
                  {country}<span className="text-neutral-500">{count}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[10px] leading-relaxed text-neutral-500">New paybacks will show the player&apos;s country captured during checkout.</p>
          )}
        </div>
      </div>
    </div>
  );
}
