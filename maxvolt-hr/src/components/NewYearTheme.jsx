import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, PartyPopper } from 'lucide-react';

// New Year 2027 theme: lights and confetti on every page, a countdown chip and a fireworks greeting. It switches itself on and off by date
// (Indian time). Add ?newyear=preview to any address to see it outside those dates.
const SEASON = { from: '2026-12-26', to: '2027-01-07' };
const MIDNIGHT = Date.parse('2027-01-01T00:00:00+05:30');
const COLOURS = ['#d4a017', '#f5c542', '#e0527a', '#2aa198', '#6c8cff', '#ff8a3d'];

const istDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const preview = () => new URLSearchParams(window.location.search).get('newyear') === 'preview';
export const newYearActive = () => preview() || (istDay() >= SEASON.from && istDay() <= SEASON.to);

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: just show it again */ } },
};

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

function countdown(now) {
  const s = Math.max(0, Math.floor((MIDNIGHT - now) / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor(s / 3600) % 24, m: Math.floor(s / 60) % 60, s: s % 60, over: s === 0 };
}

function Fireworks() {
  const ref = useRef(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const cv = ref.current, ctx = cv.getContext('2d');
    let parts = [], frame = 0, raf = 0;
    const size = () => { cv.width = window.innerWidth; cv.height = window.innerHeight; };
    size(); window.addEventListener('resize', size);
    const burst = () => {
      const x = cv.width * (0.1 + Math.random() * 0.8), y = cv.height * (0.08 + Math.random() * 0.45);
      const colour = COLOURS[Math.floor(Math.random() * COLOURS.length)];
      for (let i = 0; i < 56; i++) {
        const a = (Math.PI * 2 * i) / 56, v = 1.5 + Math.random() * 3.5;
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, colour });
      }
    };
    const tick = () => {
      if (frame % 34 === 0 && frame < 420) burst();      // about seven seconds of bursts
      frame += 1;
      ctx.clearRect(0, 0, cv.width, cv.height);
      parts = parts.filter((p) => p.life > 0);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.035; p.vx *= 0.985; p.life -= 0.012;
        ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.colour;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill();
      }
      if (frame < 420 || parts.length) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); };
  }, []);
  return <canvas ref={ref} className="absolute inset-0 pointer-events-none" aria-hidden="true" />;
}

function Countdown({ now }) {
  const c = countdown(now);
  if (c.over) return <p className="text-lg font-semibold text-amber-700 dark:text-amber-300">Happy New Year 2027!</p>;
  return (
    <div className="flex justify-center gap-2" role="timer" aria-label={`${c.d} days ${c.h} hours ${c.m} minutes to 2027`}>
      {[['Days', c.d], ['Hours', c.h], ['Mins', c.m], ['Secs', c.s]].map(([label, v]) => (
        <div key={label} className="w-16 rounded-xl border border-amber-300/70 bg-amber-50 dark:bg-amber-500/10 py-2">
          <div className="text-xl font-extrabold tabular-nums text-amber-800 dark:text-amber-200">{String(v).padStart(2, '0')}</div>
          <div className="text-[10px] uppercase tracking-wide text-amber-700/80 dark:text-amber-300/80">{label}</div>
        </div>
      ))}
    </div>
  );
}

// A string of lights and flags along the top of every page. It never takes clicks.
function Garland() {
  return (
    <div aria-hidden="true" className="fixed inset-x-0 top-0 h-5 z-[45] pointer-events-none overflow-hidden print:hidden">
      <style>{'@keyframes ny-glow{0%,100%{opacity:1}50%{opacity:.45}}@media (prefers-reduced-motion:reduce){.ny-bulb{animation:none!important}}'}</style>
      <svg className="w-full h-full" width="100%" height="20">
        <defs>
          <pattern id="ny-string" width="120" height="20" patternUnits="userSpaceOnUse">
            <path d="M0 1 Q30 9 60 1 T120 1" fill="none" stroke="#b8860b" strokeWidth="1.2" />
            {[[12, 4], [30, 5], [48, 4], [72, 1], [90, 0], [108, 1]].map(([x, y], i) => (
              i % 3 === 1
                ? <path key={x} d={`M${x - 5} ${y} L${x + 5} ${y} L${x} ${y + 11} Z`} fill={COLOURS[i % COLOURS.length]} />
                : <circle key={x} className="ny-bulb" cx={x} cy={y + 5} r="3.2" fill={COLOURS[(i + 1) % COLOURS.length]} style={{ animation: `ny-glow 1.8s ${i * 0.3}s ease-in-out infinite` }} />
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="20" fill="url(#ny-string)" />
      </svg>
    </div>
  );
}

// Light confetti drifting down behind everything the person does.
function Confetti() {
  const ref = useRef(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const cv = ref.current, ctx = cv.getContext('2d');
    let raf = 0, last = 0;
    const size = () => { cv.width = window.innerWidth; cv.height = window.innerHeight; };
    size(); window.addEventListener('resize', size);
    const piece = (y) => ({ x: Math.random(), y, v: 0.35 + Math.random() * 0.55, w: 4 + Math.random() * 4, a: Math.random() * 6, colour: COLOURS[Math.floor(Math.random() * COLOURS.length)] });
    const parts = Array.from({ length: 34 }, () => piece(Math.random() * window.innerHeight));
    const tick = (t) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 33) return;                 // 30 frames a second is plenty, and easy on tablets
      last = t;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.globalAlpha = 0.55;
      parts.forEach((p, i) => {
        p.y += p.v; p.a += 0.035;
        if (p.y > cv.height + 10) parts[i] = piece(-10);
        ctx.save();
        ctx.translate(p.x * cv.width + Math.sin(p.a) * 14, p.y); ctx.rotate(p.a);
        ctx.fillStyle = p.colour; ctx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2);
        ctx.restore();
      });
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="fixed inset-0 z-[45] pointer-events-none print:hidden" />;
}

/** A festive card for the sign-in page. */
export function NewYearCard({ className = '' }) {
  const now = useNow();
  if (!newYearActive()) return null;
  const over = countdown(now).over;
  return (
    <div className={`rounded-2xl border border-amber-300/70 bg-gradient-to-r from-amber-50 via-white to-rose-50 dark:from-amber-500/10 dark:via-transparent dark:to-rose-500/10 px-4 py-3 text-center ${className}`}>
      <p className="text-xs font-medium text-muted-foreground">{over ? 'A fresh start' : 'Goodbye 2026'}</p>
      <p className="text-lg font-extrabold gold-text">{over ? 'Happy New Year 2027!' : 'Welcome 2027 ✨'}</p>
    </div>
  );
}

export default function NewYearTheme() {
  const now = useNow();
  const path = window.location.pathname;
  const kiosk = path.startsWith('/kiosk');
  // no pop-up over pages a visitor or candidate is busy filling in
  const quiet = kiosk || /^\/(joining-form|candidate-documents|offer-accept|payslip-view|application-status|ApplyForJob|careers?|PublicBusinessCard)/i.test(path);
  const over = countdown(now).over;
  const seenKey = `newyear-2027-seen-${over ? 'after' : istDay()}`;
  const [open, setOpen] = useState(false);
  const [chip, setChip] = useState(() => store.get('newyear-2027-chip-hidden') !== istDay());
  const active = newYearActive();

  // once a day, and again when the clock strikes twelve on an open screen
  useEffect(() => {
    if (!active || quiet || store.get(seenKey)) return;
    store.set(seenKey, '1');
    setOpen(true);
  }, [active, quiet, seenKey]);

  if (!active) return null;
  const c = countdown(now);

  return (
    <>
      <Garland />
      <Confetti />

      {chip && !open && !path.startsWith('/login') && (      // the sign-in page already has its own card
        <div className={`fixed left-3 z-[45] flex items-center rounded-full border border-amber-300 bg-white/95 dark:bg-zinc-900/95 shadow-lg ${kiosk ? 'bottom-3' : 'bottom-20 lg:bottom-4'}`}>
          <button type="button" onClick={() => !quiet && setOpen(true)} className="flex items-center gap-1.5 pl-3 pr-2 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
            <Sparkles className="w-4 h-4" />
            {over ? 'Happy New Year 2027!' : `Welcome 2027 in ${c.d > 0 ? `${c.d}d ${c.h}h` : `${c.h}h ${c.m}m`}`}
          </button>
          <button type="button" aria-label="Hide for today" onClick={() => { store.set('newyear-2027-chip-hidden', istDay()); setChip(false); }} className="pr-2.5 pl-1 py-1.5 text-muted-foreground">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-5 bg-amber-50/80 dark:bg-black/70 backdrop-blur-sm pointer-events-auto" role="dialog" aria-modal="true" aria-label="New Year greeting" onClick={() => setOpen(false)}>
          <Fireworks />
          <div className="relative w-full max-w-md rounded-3xl border border-amber-300 bg-card shadow-2xl p-7 text-center space-y-4" onClick={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="absolute right-3 top-3 text-muted-foreground"><X className="w-5 h-5" /></button>
            <PartyPopper className="w-12 h-12 mx-auto text-amber-500" />
            <p className="text-sm font-medium text-muted-foreground">{over ? 'Goodbye 2026. A new chapter begins.' : 'Goodbye 2026'}</p>
            <h2 className="text-3xl sm:text-4xl font-extrabold gold-text">{over ? 'Happy New Year 2027!' : 'Welcome 2027'}</h2>
            <p className="text-sm text-muted-foreground">Thank you for everything you gave this year. Here's to a bright, safe and successful 2027 from all of us at Maxvolt Energy.</p>
            <Countdown now={now} />
            <button type="button" onClick={() => setOpen(false)} className="rounded-full bg-primary text-primary-foreground px-6 py-2 text-sm font-semibold">Cheers to 2027</button>
          </div>
        </div>
      )}
    </>
  );
}
