import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Heart,
  ImagePlus,
  Lock,
  ShieldCheck,
  Sparkles,
  Wifi,
} from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';
import { triggerHaptic } from '../lib/haptics';
import type { AppTab } from '../types';
import { FloatingTabBar } from './FloatingTabBar';

interface LandingPageProps {
  onNavigateRoute: (path: string) => void;
}

const PREVIEW_MEMORIES = [
  {
    id: 'm1',
    title: 'Golden hour · Holding hands',
    meta: 'From Maya · Just now · 12.4 MB',
    image: '/assets/aistudio/6081183da1349dcc6709ced92e8c4dfa_61aaf8a9.jpg',
    alt: 'Couple standing close holding hands in warm golden light',
  },
  {
    id: 'm2',
    title: 'Close together · Late night',
    meta: 'From Liam · 4m ago · 8.9 MB',
    image: '/assets/aistudio/2bc2dbcbd68a65ce451b47b62cc1630a_a38b83e7.jpg',
    alt: 'Intimate close-up of two partners looking side by side',
  },
];

const DEMO_TABS: Record<
  AppTab,
  { kicker: string; title: string; summary: string; metric: string }
> = {
  home: {
    kicker: 'Private Room',
    title: 'Connected with Maya',
    summary: '48 shared photos · Encrypted AES-256-GCM tunnel ready.',
    metric: 'Active now',
  },
  photos: {
    kicker: 'Shared Gallery',
    title: 'Top Favorites & Batches',
    summary: 'Tap any memory to decrypt locally, favorite with haptic feedback, or export as ZIP.',
    metric: '14 Favorites',
  },
  chat: {
    kicker: 'Inbox',
    title: 'Encrypted 1:1 Notes',
    summary: 'Slide across the floating liquid-glass bar and message live with zero server visibility.',
    metric: 'Live E2EE',
  },
  inbox: {
    kicker: 'Notification',
    title: 'Weekend at Big Sur',
    summary: '18 full-resolution frames delivered live without refreshing.',
    metric: '100% Delivered',
  },
  settings: {
    kicker: 'Room Controls',
    title: 'Password Lock & Keys',
    summary: 'Lock your room with a shared password, switch themes, or manage paired devices.',
    metric: 'Verified 1:1',
  },
};

const MagneticPrimaryButton: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
}> = ({ onClick, children, testId }) => {
  const reducedMotion = Boolean(useReducedMotion());
  const ref = useRef<HTMLButtonElement | null>(null);
  const rx = useMotionValue(0);
  const ry = useMotionValue(0);
  const sx = useSpring(rx, { stiffness: 460, damping: 24, mass: 0.45 });
  const sy = useSpring(ry, { stiffness: 460, damping: 24, mass: 0.45 });

  return (
    <motion.button
      ref={ref}
      type="button"
      data-testid={testId}
      onClick={() => {
        triggerHaptic(12);
        onClick();
      }}
      onPointerMove={(e) => {
        if (reducedMotion || e.pointerType === 'touch' || !ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        rx.set(Math.max(-6, Math.min(6, (e.clientX - (rect.left + rect.width / 2)) * 0.14)));
        ry.set(Math.max(-4, Math.min(4, (e.clientY - (rect.top + rect.height / 2)) * 0.16)));
      }}
      onPointerLeave={() => {
        rx.set(0);
        ry.set(0);
      }}
      whileHover={reducedMotion ? undefined : { scale: 1.02 }}
      whileTap={reducedMotion ? undefined : { scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 560, damping: 22 }}
      style={reducedMotion ? undefined : { x: sx, y: sy, willChange: 'transform' }}
      className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#161413] px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#2C2825] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B83B52] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
    >
      {children}
    </motion.button>
  );
};

export const LandingPage: React.FC<LandingPageProps> = ({ onNavigateRoute }) => {
  const reducedMotion = Boolean(useReducedMotion());
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [heroMemoryIndex, setHeroMemoryIndex] = useState(0);
  const [heroFavorited, setHeroFavorited] = useState(true);
  const [demoTab, setDemoTab] = useState<AppTab>('photos');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Smooth GPU-composited pointer parallax for hero showcase stage
  const ptrX = useMotionValue(0);
  const ptrY = useMotionValue(0);
  const smoothX = useSpring(ptrX, { stiffness: 220, damping: 26, mass: 0.6 });
  const smoothY = useSpring(ptrY, { stiffness: 220, damping: 26, mass: 0.6 });
  const cardShiftX = useTransform(smoothX, [-1, 1], [-10, 10]);
  const cardShiftY = useTransform(smoothY, [-1, 1], [-8, 8]);
  const backdropShiftX = useTransform(smoothX, [-1, 1], [6, -6]);
  const backdropShiftY = useTransform(smoothY, [-1, 1], [5, -5]);

  const activeMemory = PREVIEW_MEMORIES[heroMemoryIndex] ?? PREVIEW_MEMORIES[0];
  const activeDemo = DEMO_TABS[demoTab];

  const markBroken = (key: string) => {
    setBrokenImages((prev) => ({ ...prev, [key]: true }));
  };

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-[#161413] dark:bg-[#09090B] dark:text-[#F5F5F7]">
      {/* Top Bar Contract: [Brand] — [4 single-line links] — [1 primary action] */}
      <header className="sticky top-0 z-30 border-b border-[#E9E6E1] bg-white/90 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#09090B]/90">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="shrink-0 whitespace-nowrap font-display text-2xl font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7]"
          >
            OnlyUs<span className="text-[#B83B52] dark:text-[#F4607E]">.</span>
          </a>

          <nav
            aria-label="Landing navigation"
            className="hidden items-center gap-7 text-sm font-medium text-[#66615C] dark:text-[#9898A2] md:flex"
          >
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="shrink-0 whitespace-nowrap py-1 transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
            >
              How it works
            </a>
            <a
              href="#experience"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById('experience')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="shrink-0 whitespace-nowrap py-1 transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
            >
              Experience
            </a>
            <a
              href="#privacy"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById('privacy')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="shrink-0 whitespace-nowrap py-1 transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
            >
              Privacy
            </a>
            <button
              type="button"
              data-testid="landing-nav-join"
              onClick={() => onNavigateRoute('/join')}
              className="shrink-0 cursor-pointer whitespace-nowrap py-1 transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
            >
              Join room
            </button>
          </nav>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              data-testid="landing-header-cta"
              onClick={() => {
                triggerHaptic(10);
                onNavigateRoute('/create');
              }}
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-xl bg-[#161413] px-4 py-2 text-xs font-semibold text-white transition-transform active:scale-95 hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white sm:text-sm"
            >
              Create room
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6 lg:pb-24 lg:pt-16">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-stretch lg:gap-12">
            {/* Hero Left: Editorial Copy & Single Dominant CTA */}
            <motion.div
              initial={reducedMotion ? false : { opacity: 0.92, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              className="flex flex-col justify-between lg:col-span-6"
            >
              <div>
                <p className="text-xs font-medium text-[#B83B52] dark:text-[#F4607E]">
                  Private 1:1 Photo Transfer · Only between us
                </p>

                <h1 className="mt-4 font-display text-[clamp(2.35rem,4.3vw,3.9rem)] font-semibold leading-[1.06] tracking-tight text-[#161413] dark:text-[#F5F5F7]">
                  A quiet place to send photos only to each other.
                </h1>

                <p className="mt-5 max-w-[52ch] text-base leading-relaxed text-[#66615C] dark:text-[#9898A2] sm:text-[17px]">
                  Pair two devices once, select up to 50 full-resolution photos, and tap Send All. Everything encrypts inside your browser and lands live in your partner’s gallery without refreshing.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <MagneticPrimaryButton onClick={() => onNavigateRoute('/create')} testId="landing-hero-cta">
                    <span>Create a room</span>
                    <ArrowRight className="h-4 w-4" />
                  </MagneticPrimaryButton>

                  <button
                    type="button"
                    data-testid="landing-hero-join"
                    onClick={() => {
                      triggerHaptic(8);
                      onNavigateRoute('/join');
                    }}
                    className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-xl border border-[#E9E6E1] bg-white px-5 py-2.5 text-sm font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.08] dark:bg-[#121216] dark:text-[#F5F5F7] dark:hover:bg-[#1E1D22]"
                  >
                    Join with code / QR
                  </button>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center gap-3 text-xs text-[#66615C] dark:text-[#9898A2]">
                  <span>Have a secret passkey?</span>
                  <button
                    type="button"
                    data-testid="landing-quick-passkey"
                    onClick={() => onNavigateRoute('/join/passkey')}
                    className="cursor-pointer font-semibold text-[#B83B52] hover:underline dark:text-[#F4607E]"
                  >
                    Join with Passkey →
                  </button>
                </div>
              </div>

              <div className="mt-10 border-t border-[#E9E6E1] pt-6 dark:border-white/[0.08]">
                <div className="grid grid-cols-3 gap-3 text-left sm:gap-4">
                  <div>
                    <p className="whitespace-nowrap font-mono text-base font-semibold tabular-nums text-[#161413] dark:text-[#F5F5F7] sm:text-lg">
                      256-bit
                    </p>
                    <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
                      Client-side AES-GCM
                    </p>
                  </div>
                  <div>
                    <p className="whitespace-nowrap font-mono text-base font-semibold tabular-nums text-[#161413] dark:text-[#F5F5F7] sm:text-lg">
                      50 max
                    </p>
                    <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
                      Original quality &amp; ZIP
                    </p>
                  </div>
                  <div>
                    <p className="whitespace-nowrap font-mono text-base font-semibold tabular-nums text-[#161413] dark:text-[#F5F5F7] sm:text-lg">
                      1:1 lock
                    </p>
                    <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
                      Strictly two devices
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Hero Right: 120fps Interactive Visual Stage */}
            <div
              ref={stageRef}
              onPointerMove={(e) => {
                if (reducedMotion || e.pointerType === 'touch' || !stageRef.current) return;
                const rect = stageRef.current.getBoundingClientRect();
                const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
                const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
                ptrX.set(nx);
                ptrY.set(ny);
              }}
              onPointerLeave={() => {
                ptrX.set(0);
                ptrY.set(0);
              }}
              className="relative overflow-hidden rounded-3xl border border-[#E9E6E1] bg-[#EFECE7] shadow-sm dark:border-white/[0.08] dark:bg-[#121216] lg:col-span-6 lg:min-h-[480px]"
            >
              {/* Main Hero Image with subtle opposing GPU parallax */}
              <motion.div
                style={
                  reducedMotion
                    ? undefined
                    : { x: backdropShiftX, y: backdropShiftY, scale: 1.04, willChange: 'transform' }
                }
                className="relative aspect-[16/11] w-full lg:aspect-auto lg:h-full"
              >
                {brokenImages['hero'] ? (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#F3EFE9] via-[#E8DFD6] to-[#DCD0C4] dark:from-[#1B191E] dark:to-[#121115]">
                    <ImagePlus className="h-10 w-10 text-[#B83B52]/50 dark:text-[#F4607E]/50" />
                  </div>
                ) : (
                  <img
                    src="/assets/aistudio/313179507ebdc1ae60db9838a90ce3b0_8cfd7f95.jpg"
                    alt="Couple embracing beside calm water as the sun sets"
                    referrerPolicy="no-referrer"
                    onError={() => markBroken('hero')}
                    className="h-full w-full object-cover object-[center_55%]"
                  />
                )}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent"
                />
              </motion.div>

              {/* Floating Interactive Memory Card */}
              <motion.div
                style={
                  reducedMotion
                    ? undefined
                    : { x: cardShiftX, y: cardShiftY, willChange: 'transform' }
                }
                className="absolute bottom-4 left-4 right-4 rounded-2xl border border-white/20 bg-[#141417]/80 p-3.5 text-white shadow-2xl backdrop-blur-xl sm:bottom-5 sm:left-5 sm:right-5 sm:p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-zinc-800">
                      <AnimatePresence mode="wait">
                        <motion.img
                          key={activeMemory.id}
                          src={activeMemory.image}
                          alt={activeMemory.alt}
                          referrerPolicy="no-referrer"
                          initial={reducedMotion ? false : { opacity: 0, scale: 1.06 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={reducedMotion ? undefined : { opacity: 0, scale: 0.96 }}
                          transition={{ duration: 0.2 }}
                          className="h-full w-full object-cover"
                        />
                      </AnimatePresence>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">
                        {activeMemory.title}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-300">
                        {activeMemory.meta}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {/* Interactive photo switcher */}
                    <div className="flex items-center gap-1 rounded-lg bg-white/10 p-1">
                      {PREVIEW_MEMORIES.map((mem, idx) => (
                        <button
                          key={mem.id}
                          type="button"
                          onClick={() => {
                            triggerHaptic(8);
                            setHeroMemoryIndex(idx);
                          }}
                          className={`min-h-[30px] cursor-pointer rounded-md px-2 font-mono text-[11px] font-medium transition-colors ${
                            heroMemoryIndex === idx
                              ? 'bg-white text-[#161413]'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          0{idx + 1}
                        </button>
                      ))}
                    </div>

                    {/* Interactive 120fps bouncy favorite toggle */}
                    <motion.button
                      type="button"
                      onClick={() => {
                        triggerHaptic(15);
                        setHeroFavorited((f) => !f);
                      }}
                      whileTap={reducedMotion ? undefined : { scale: 0.82 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                      aria-label={heroFavorited ? 'Unfavorite preview' : 'Favorite preview'}
                      aria-pressed={heroFavorited}
                      className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
                        heroFavorited
                          ? 'bg-[#E1566E]/25 text-[#E1566E]'
                          : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      <motion.span
                        initial={false}
                        animate={
                          reducedMotion
                            ? undefined
                            : heroFavorited
                              ? { scale: [1, 1.25, 0.94, 1] }
                              : { scale: 1 }
                        }
                        transition={{ type: 'tween', duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                        className="inline-flex items-center justify-center"
                      >
                        <Heart
                          className={`h-4 w-4 ${heroFavorited ? 'fill-[#E1566E]' : ''}`}
                        />
                      </motion.span>
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* Section 2: How OnlyUs Works */}
        <section
          id="how-it-works"
          className="border-t border-[#E9E6E1] bg-white py-16 dark:border-white/[0.08] dark:bg-[#0D0D11] lg:py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-[#B83B52] dark:text-[#F4607E]">
                How it works
              </p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7] sm:text-4xl">
                Built for calm, private delivery in three steps.
              </h2>
            </div>

            <div className="mt-10 grid gap-8 border-t border-[#E9E6E1] pt-10 dark:border-white/[0.08] md:grid-cols-3">
              {[
                {
                  num: '01',
                  title: 'Two-person pairing lock',
                  desc: 'Generate an 8-character code or QR invite. Both partners approve before the private room activates and persists on your browsers.',
                },
                {
                  num: '02',
                  title: 'Browser-side AES-256-GCM',
                  desc: 'Each device holds its own ECDH identity key and wraps a shared room key. Photos are encrypted in memory before uploading.',
                },
                {
                  num: '03',
                  title: 'One-tap batch & live inbox',
                  desc: 'Queue 1 to 50 photos at once with pause/resume control. Incoming shots decrypt live over WebSockets with ZIP export and favorites.',
                },
              ].map((step, i) => (
                <motion.div
                  key={step.num}
                  initial={reducedMotion ? false : { opacity: 0.9, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{
                    type: 'spring',
                    stiffness: 340,
                    damping: 26,
                    delay: reducedMotion ? 0 : i * 0.06,
                  }}
                  className="space-y-3"
                >
                  <span className="font-mono text-xs font-medium text-[#B83B52] dark:text-[#F4607E]">
                    {step.num}
                  </span>
                  <h3 className="text-lg font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7]">
                    {step.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                    {step.desc}
                  </p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 3: Asymmetric Showcase + Interactive iOS Floating Tab Bar Playground */}
        <section id="experience" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-stretch">
            {/* Editorial Visual Bento Left */}
            <div className="relative overflow-hidden rounded-3xl border border-[#E9E6E1] bg-[#EFECE7] dark:border-white/[0.08] dark:bg-[#121216] lg:col-span-7">
              <div className="aspect-[4/3] w-full lg:aspect-auto lg:h-full">
                {brokenImages['walk'] ? (
                  <div className="flex h-full min-h-[320px] items-center justify-center bg-[#EBE4DC] dark:bg-[#18171C]">
                    <Sparkles className="h-8 w-8 text-[#B83B52]" />
                  </div>
                ) : (
                  <img
                    src="/assets/aistudio/2bc2dbcbd68a65ce451b47b62cc1630a_a38b83e7.jpg"
                    alt="Close-up portrait of two partners side by side"
                    referrerPolicy="no-referrer"
                    onError={() => markBroken('walk')}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent"
              />
              <div className="absolute bottom-5 left-5 right-5 text-white sm:bottom-7 sm:left-7 sm:right-7">
                <p className="font-mono text-xs text-zinc-300">
                  Original resolution · Zero social noise
                </p>
                <p className="mt-1.5 font-display text-2xl font-semibold tracking-tight sm:text-[28px]">
                  Every transfer feels like handing film prints across the table.
                </p>
              </div>
            </div>

            {/* Interactive iOS Floating Dock Playground Right */}
            <div className="flex flex-col justify-between rounded-3xl border border-[#E9E6E1] bg-white p-4 shadow-xs dark:border-white/[0.08] dark:bg-[#121216] sm:p-7 lg:col-span-5">
              <div>
                <p className="text-xs font-medium text-[#B83B52] dark:text-[#F4607E]">
                  Interactive Navigation
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7]">
                  Floating touch dock with spring physics.
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                  Tap or glide across the dock below to preview the magnetic hover and bouncy spring transitions inside OnlyUs.
                </p>

                {/* Live Synchronized Mini Room Screen */}
                <div className="mt-6 min-h-[156px] overflow-hidden rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7] p-5 dark:border-white/[0.08] dark:bg-[#0D0D10]">
                  <motion.div
                    key={demoTab}
                    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#B83B52] dark:text-[#F4607E]">
                        {activeDemo.kicker}
                      </span>
                      <span className="font-mono text-[#66615C] dark:text-[#9898A2]">
                        {activeDemo.metric}
                      </span>
                    </div>
                    <h3 className="mt-2 font-display text-xl font-semibold text-[#161413] dark:text-[#F5F5F7]">
                      {activeDemo.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                      {activeDemo.summary}
                    </p>
                  </motion.div>
                </div>
              </div>

              <div className="mt-6 pt-2">
                <FloatingTabBar
                  activeTab={demoTab}
                  unreadInboxCount={2}
                  onSelectTab={setDemoTab}
                  onStartSend={() => onNavigateRoute('/create')}
                  embedded
                  layoutIdPrefix="landing-demo-dock"
                  ariaLabel="Interactive floating tab bar preview"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 4: Privacy Guarantees + Final Conversion */}
        <section
          id="privacy"
          className="border-t border-[#E9E6E1] bg-white py-16 dark:border-white/[0.08] dark:bg-[#0D0D11] lg:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-stretch lg:gap-12">
              <div className="overflow-hidden rounded-3xl border border-[#E9E6E1] bg-[#FAF9F7] dark:border-white/[0.08] dark:bg-[#121216] lg:col-span-5">
                {brokenImages['prints'] ? (
                  <div className="flex h-full min-h-[280px] items-center justify-center">
                    <Lock className="h-8 w-8 text-[#B83B52]" />
                  </div>
                ) : (
                  <img
                    src="/assets/aistudio/6081183da1349dcc6709ced92e8c4dfa_61aaf8a9.jpg"
                    alt="Two partners holding hands in warm film tones"
                    referrerPolicy="no-referrer"
                    onError={() => markBroken('prints')}
                    className="aspect-[4/3] h-full w-full object-cover lg:aspect-auto"
                  />
                )}
              </div>

              <div className="flex flex-col justify-between lg:col-span-7">
                <div>
                  <p className="text-xs font-medium text-[#B83B52] dark:text-[#F4607E]">
                    Private by architecture
                  </p>
                  <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7] sm:text-4xl">
                    Zero accounts, zero public feeds, one permanent link.
                  </h2>
                  <p className="mt-4 max-w-[58ch] text-base leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                    OnlyUs removes sign-up friction without weakening privacy. Once your two devices approve each other, your room token and encryption keys remain anchored locally so your space stays ready whenever you return.
                  </p>

                  <ul className="mt-7 divide-y divide-[#E9E6E1] border-t border-[#E9E6E1] text-sm dark:divide-[#26252B] dark:border-white/[0.08]">
                    <li className="flex items-start gap-3 py-3.5">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                      <span>
                        Server stores only encrypted photo frames; decryption keys never leave your paired devices.
                      </span>
                    </li>
                    <li className="flex items-start gap-3 py-3.5">
                      <Wifi className="mt-0.5 h-4 w-4 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                      <span>
                        Live transfer updates, incoming notifications, and favorite states sync in real time over WebSockets.
                      </span>
                    </li>
                    <li className="flex items-start gap-3 py-3.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                      <span>
                        Optional auto-expiration timers, one-time view photos, and instant unpair wipe from Settings.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <MagneticPrimaryButton onClick={() => onNavigateRoute('/create')} testId="landing-bottom-cta">
                    <span>Start your private room</span>
                    <ArrowRight className="h-4 w-4" />
                  </MagneticPrimaryButton>
                  <button
                    type="button"
                    onClick={() => onNavigateRoute('/join')}
                    className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-xl border border-[#E9E6E1] bg-white px-5 py-2.5 text-sm font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.08] dark:bg-[#121216] dark:text-[#F5F5F7] dark:hover:bg-[#1E1D22]"
                  >
                    Join partner’s room
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-[#E9E6E1] bg-[#FAF9F7] py-8 text-xs text-[#66615C] dark:border-white/[0.08] dark:bg-[#09090B] dark:text-[#9898A2]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-base font-semibold text-[#161413] dark:text-[#F5F5F7]">
              OnlyUs<span className="text-[#B83B52] dark:text-[#F4607E]">.</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>Only between us.</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="hover:text-[#161413] dark:hover:text-[#FAF9F7]"
            >
              How it works
            </a>
            <a
              href="#experience"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById('experience')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="hover:text-[#161413] dark:hover:text-[#FAF9F7]"
            >
              Experience
            </a>
            <button
              type="button"
              onClick={() => onNavigateRoute('/join')}
              className="cursor-pointer hover:text-[#161413] dark:hover:text-[#FAF9F7]"
            >
              Join room
            </button>
            <button
              type="button"
              onClick={() => onNavigateRoute('/create')}
              className="cursor-pointer font-medium text-[#161413] hover:underline dark:text-[#F5F5F7]"
            >
              Create room
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
