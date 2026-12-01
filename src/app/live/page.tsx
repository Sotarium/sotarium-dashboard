'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { ShieldAlert } from 'lucide-react';
import { getTotalDue, getInterest } from '@/lib/interest';
import UserProfileModal, { type UserProfileData } from '@/components/UserProfileModal';

interface LoanItem {
  id: string;
  user_id: string;
  user_name?: string;
  amount: number | string;
  amount_paid?: number | string;
  status: string;
  created_at: string;
  updated_at?: string;
  repayment_country?: string | null;
  repayment_at?: string | null;
  user_avatar?: string;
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

const COUNTRY_CENTERS: Record<string, [number, number]> = {
  australia: [134, -25], brazil: [-51, -10], canada: [-106, 57],
  france: [2, 46], germany: [10, 51], india: [79, 22], japan: [138, 36],
  mexico: [-102, 23], netherlands: [5, 52], "new zealand": [172, -41],
  poland: [19, 52], portugal: [-8, 39], spain: [-4, 40], switzerland: [8, 47],
  uk: [-3, 55], "united kingdom": [-3, 55], usa: [-100, 38], "united states": [-100, 38],
};

const COUNTRY_ALIASES: Record<string, string> = {
  au: 'australia', australia: 'australia',
  br: 'brazil', brazil: 'brazil',
  ca: 'canada', canada: 'canada',
  fr: 'france', france: 'france',
  de: 'germany', germany: 'germany',
  in: 'india', india: 'india',
  jp: 'japan', japan: 'japan',
  mx: 'mexico', mexico: 'mexico',
  nl: 'netherlands', netherlands: 'netherlands',
  nz: 'new zealand', 'new zealand': 'new zealand',
  pl: 'poland', poland: 'poland',
  pt: 'portugal', portugal: 'portugal',
  es: 'spain', spain: 'spain',
  ch: 'switzerland', switzerland: 'switzerland',
  gb: 'united kingdom', uk: 'united kingdom', 'united kingdom': 'united kingdom',
  us: 'united states', usa: 'united states', 'united states': 'united states',
  'united states of america': 'united states',
};

function countryKey(country: string): string {
  const normalized = country.trim().toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ');
  return COUNTRY_ALIASES[normalized] || normalized;
}

interface LocationMarker {
  country: string;
  count: number;
  loans: LoanItem[];
}

function DottedGlobe({
  activeLocations,
  onSelectLoan,
  onHoverLocation,
}: {
  activeLocations: LocationMarker[];
  onSelectLoan: (loan: LoanItem) => void;
  onHoverLocation: (location: LocationMarker | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeLocationsRef = useRef(activeLocations);
  const activeLocationsKey = activeLocations.map(({ country, count, loans }) => `${country}:${count}:${loans.map((loan) => loan.id).join(',')}`).join('|');

  useEffect(() => {
    activeLocationsRef.current = activeLocations;
  }, [activeLocations]);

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
    let hitTargets: { x: number; y: number; radius: number; location: LocationMarker }[] = [];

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
      hitTargets = [];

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

      // Only show markers backed by captured repayment-country data.
      const pulse = performance.now() * 0.002;
      activeLocationsRef.current.forEach(({ country, count, loans }) => {
        const center = COUNTRY_CENTERS[countryKey(country)];
        if (!center) return;
        const v = toVec(center[0], center[1]);
        const p = project(v.x, v.y, v.z, rot, R, cx, cy);
        const isFront = p.z > 0.08;
        // Keep captured repayment markers clearly visible through the full
        // rotation. Back-side markers are dimmed, but never disappear.
        const markerAlpha = isFront ? 1 : 0.72;

        const ringR = (7 + ((pulse + count) % 16)) * dpr;
        ctx.strokeStyle = `rgba(172, 255, 70, ${(0.32 * markerAlpha).toFixed(2)})`;
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(172, 255, 70, ${markerAlpha})`;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, (isFront ? 4.5 : 4) * dpr, 0, Math.PI * 2);
        ctx.fill();

        if (isFront) {
          ctx.font = `600 ${11 * dpr}px sans-serif`;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.fillText(`${country} · ${count}`, p.sx + 8 * dpr, p.sy - 8 * dpr);
          hitTargets.push({ x: p.sx, y: p.sy, radius: 18 * dpr, location: { country, count, loans } });
        }
      });

      // Keep the turn continuous and wrap it at exactly one full revolution.
      // The amount key below prevents the 15s polling refresh from restarting it.
      rot = (rot + 0.0045) % (Math.PI * 2);
      raf = requestAnimationFrame(draw);
    };

    const getTarget = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const x = (event.clientX - rect.left) * dpr;
      const y = (event.clientY - rect.top) * dpr;
      return hitTargets.find((target) => Math.hypot(target.x - x, target.y - y) <= target.radius) || null;
    };
    const handlePointerMove = (event: PointerEvent) => {
      const target = getTarget(event);
      canvas.style.cursor = target ? 'pointer' : 'default';
      onHoverLocation(target?.location || null);
    };
    const handlePointerLeave = () => {
      canvas.style.cursor = 'default';
      onHoverLocation(null);
    };
    const handleClick = (event: PointerEvent) => {
      const target = getTarget(event);
      if (target?.location.loans[0]) onSelectLoan(target.location.loans[0]);
    };

    raf = requestAnimationFrame(draw);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerleave', handlePointerLeave);
    canvas.addEventListener('click', handleClick);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('click', handleClick);
    };
  }, [activeLocationsKey, onHoverLocation, onSelectLoan]);

  return <canvas ref={canvasRef} className="w-full h-full block pointer-events-auto" />;
}

export default function LivePage() {
  const { isOwner, isLoaded } = useAuth();
  const [loans, setLoans] = useState<LoanItem[]>([]);
  const [hoveredLocation, setHoveredLocation] = useState<LocationMarker | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserProfileData | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/loan-requests');
      if (res.ok) {
        const data = await res.json();
        setLoans(Array.isArray(data) ? data : data.requests || []);
      }
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    if (isOwner) {
      const initialFetch = window.setTimeout(() => void fetchData(), 0);
      const iv = setInterval(fetchData, 15000);
      return () => {
        clearTimeout(initialFetch);
        clearInterval(iv);
      };
    }
  }, [isOwner, fetchData]);

  const handleSelectLoan = useCallback((loan: LoanItem) => {
    setSelectedUserId(loan.user_id);
    setSelectedUser({
      id: loan.user_id,
      username: loan.user_name || 'Borrower',
      displayName: loan.user_name || 'Borrower',
      avatarUrl: loan.user_avatar || 'https://cdn.discordapp.com/embed/avatars/0.png',
    });
  }, []);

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

  const repaymentLocationLoans = loans.filter((loan) => Boolean(loan.repayment_country));
  const locationGroups = repaymentLocationLoans.reduce<Record<string, { country: string; loans: LoanItem[] }>>((groups, loan) => {
    const country = loan.repayment_country!.trim();
    const key = countryKey(country);
    if (!groups[key]) groups[key] = { country, loans: [] };
    groups[key].loans.push(loan);
    return groups;
  }, {});
  const locationMarkers = Object.values(locationGroups)
    .sort((a, b) => b.loans.length - a.loans.length)
    .map(({ country, loans: locationLoans }) => ({
      country,
      count: locationLoans.length,
      loans: locationLoans,
    }));

  return (
    <div className="min-h-[calc(100vh-3.5rem)] w-full bg-[#090a0d] text-white rounded-2xl border border-white/[0.06] overflow-hidden relative shadow-[0_24px_90px_rgba(0,0,0,0.25)]">
      {/* Main Globe + Left HUD Area */}
      <div className="relative min-h-[600px] xl:min-h-[680px] flex flex-col justify-between p-6 sm:p-8 overflow-hidden">
        {/* Background 3D Rotating Dotted Globe */}
        <div className="absolute inset-0 xl:left-[14%] flex items-center justify-center pointer-events-none">
          <DottedGlobe activeLocations={locationMarkers} onSelectLoan={handleSelectLoan} onHoverLocation={setHoveredLocation} />
          {hoveredLocation && (
            <div className="absolute top-7 right-7 rounded-xl border border-[#acff46]/30 bg-[#10130f]/90 px-3 py-2 shadow-xl backdrop-blur-md pointer-events-none">
              <p className="text-xs font-semibold text-white">{hoveredLocation.country}</p>
              <p className="mt-0.5 text-[10px] text-[#acff46]">{hoveredLocation.count} repayment{hoveredLocation.count === 1 ? '' : 's'} · click to view profile</p>
            </div>
          )}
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
            </div>

            {/* Row 3: Active Loans */}
            <div className="rounded-xl bg-[#141519]/85 backdrop-blur-md border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-neutral-200">Active loans</span>
              </div>
              <span className="text-lg font-bold text-white tabular-nums">{activeLoans.length}</span>
            </div>
          </div>
        </div>
      </div>
      <UserProfileModal
        isOpen={Boolean(selectedUserId)}
        onClose={() => { setSelectedUserId(null); setSelectedUser(null); }}
        userId={selectedUserId}
        initialUser={selectedUser}
      />
    </div>
  );
}
