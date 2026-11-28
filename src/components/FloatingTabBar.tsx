import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Home, Image, Inbox, MessageCircle, Plus, Settings } from 'lucide-react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { triggerHaptic } from '../lib/haptics';
import type { AppTab } from '../types';

export interface FloatingTabBarProps {
  activeTab: AppTab;
  unreadInboxCount: number;
  unreadChatCount?: number;
  onSelectTab: (tab: AppTab) => void;
  onStartSend: () => void;
  embedded?: boolean;
  layoutIdPrefix?: string;
  ariaLabel?: string;
}

const TAB_ITEMS: Array<{
  id: AppTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'photos', label: 'Photos', icon: Image },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const FloatingTabBar: React.FC<FloatingTabBarProps> = ({
  activeTab,
  unreadInboxCount,
  unreadChatCount = 0,
  onSelectTab,
  onStartSend,
  embedded = false,
  layoutIdPrefix = 'ios-floating-dock',
  ariaLabel = 'Mobile navigation',
}) => {
  const reducedMotion = Boolean(useReducedMotion());
  const dockRef = useRef<HTMLDivElement | null>(null);
  const orbRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Liquid-glass drag & magnetic scrub state
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [hoveringDock, setHoveringDock] = useState(false);

  const dragPointerRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
    lastIndex: number;
  } | null>(null);

  const suppressNextClickRef = useRef(false);

  // Motion values for the 120fps refractive liquid-glass lens
  const lensXRaw = useMotionValue(0);
  const lensWidthRaw = useMotionValue(54);
  const lensX = useSpring(lensXRaw, { stiffness: 580, damping: 32, mass: 0.42 });
  const lensWidth = useSpring(lensWidthRaw, { stiffness: 520, damping: 34, mass: 0.45 });

  // Pointer hover specular sheen
  const sheenRawX = useMotionValue(140);
  const sheenX = useSpring(sheenRawX, { stiffness: 380, damping: 28 });
  const sheenBg = useMotionTemplate`radial-gradient(125px circle at ${sheenX}px 50%, rgba(244,96,126,0.16), transparent 72%)`;

  // Magnetic pull for detached circular Send orb
  const orbRawX = useMotionValue(0);
  const orbRawY = useMotionValue(0);
  const orbX = useSpring(orbRawX, { stiffness: 460, damping: 22, mass: 0.45 });
  const orbY = useSpring(orbRawY, { stiffness: 460, damping: 22, mass: 0.45 });

  const syncLensToTabIndex = useCallback((idx: number) => {
    const dockEl = dockRef.current;
    const btnEl = tabRefs.current[idx];
    if (!dockEl || !btnEl) return;
    const dockRect = dockEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    lensXRaw.set(btnRect.left - dockRect.left);
    lensWidthRaw.set(btnRect.width);
  }, [lensXRaw, lensWidthRaw]);

  useEffect(() => {
    const idx = TAB_ITEMS.findIndex((t) => t.id === activeTab);
    if (idx >= 0 && !isScrubbing) {
      syncLensToTabIndex(idx);
    }
  }, [activeTab, isScrubbing, syncLensToTabIndex]);

  const resolveTabAtClientX = (clientX: number): { idx: number; clampedLeft: number; width: number } => {
    const dockEl = dockRef.current;
    if (!dockEl) return { idx: 0, clampedLeft: 4, width: 54 };
    const dockRect = dockEl.getBoundingClientRect();

    let bestIdx = 0;
    let bestDist = Infinity;
    let avgWidth = 54;

    TAB_ITEMS.forEach((_, idx) => {
      const btn = tabRefs.current[idx];
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      avgWidth = r.width;
      const center = r.left + r.width / 2;
      const dist = Math.abs(clientX - center);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });

    const firstRect = tabRefs.current[0]?.getBoundingClientRect();
    const lastRect = tabRefs.current[TAB_ITEMS.length - 1]?.getBoundingClientRect();
    const minLeft = firstRect ? firstRect.left - dockRect.left : 4;
    const maxLeft = lastRect
      ? lastRect.left - dockRect.left
      : Math.max(4, dockRect.width - avgWidth - 4);
    const desiredLeft = clientX - dockRect.left - avgWidth / 2;
    const clampedLeft = Math.max(minLeft, Math.min(maxLeft, desiredLeft));

    return { idx: bestIdx, clampedLeft, width: avgWidth };
  };

  const handleDockPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const currentIdx = Math.max(0, TAB_ITEMS.findIndex((t) => t.id === activeTab));
    dragPointerRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      lastIndex: currentIdx,
    };
  };

  const handleDockPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const dockEl = dockRef.current;
    if (dockEl && !reducedMotion && e.pointerType !== 'touch') {
      const rect = dockEl.getBoundingClientRect();
      sheenRawX.set(e.clientX - rect.left);
    }

    const drag = dragPointerRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = Math.abs(e.clientX - drag.startX);
    const dy = Math.abs(e.clientY - drag.startY);

    if (!drag.active) {
      if (dx > 7 && dx > dy * 1.15) {
        drag.active = true;
        suppressNextClickRef.current = true;
        setIsScrubbing(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture failure on synthetic pointers
        }
      } else {
        return;
      }
    }

    const { idx, clampedLeft, width } = resolveTabAtClientX(e.clientX);
    lensXRaw.set(clampedLeft);
    lensWidthRaw.set(width);

    if (idx !== drag.lastIndex) {
      drag.lastIndex = idx;
      triggerHaptic(8);
    }
    setScrubIndex(idx);
  };

  const finishScrub = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragPointerRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const wasActive = drag.active;
    const targetIdx = drag.lastIndex;
    dragPointerRef.current = null;

    if (wasActive) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      setIsScrubbing(false);
      setScrubIndex(null);
      const chosen = TAB_ITEMS[targetIdx];
      if (chosen) {
        triggerHaptic(12);
        syncLensToTabIndex(targetIdx);
        onSelectTab(chosen.id);
      }
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);
    }
  };

  const handleOrbMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (reducedMotion || e.pointerType === 'touch') return;
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    orbRawX.set(Math.max(-5, Math.min(5, dx * 0.24)));
    orbRawY.set(Math.max(-4, Math.min(4, dy * 0.24)));
  };

  const resetOrb = () => {
    orbRawX.set(0);
    orbRawY.set(0);
  };

  const outerClass = embedded
    ? 'relative z-10 flex max-w-full items-center justify-center'
    : 'pb-safe pointer-events-none fixed bottom-2.5 left-0 right-0 z-30 flex items-center justify-center px-2.5 md:bottom-5';

  return (
    <div className={outerClass}>
      <motion.div
        initial={reducedMotion || embedded ? false : { y: 24, opacity: 0, scale: 0.96 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 28 }}
        className="pointer-events-auto flex max-w-full items-center gap-1.5 sm:gap-2.5"
      >
        {/* Main Floating Liquid-Glass Swipeable Tab Capsule */}
        <nav
          ref={dockRef}
          aria-label={ariaLabel}
          onPointerEnter={() => setHoveringDock(true)}
          onPointerDown={handleDockPointerDown}
          onPointerMove={handleDockPointerMove}
          onPointerUp={finishScrub}
          onPointerCancel={finishScrub}
          onPointerLeave={() => setHoveringDock(false)}
          style={{ touchAction: 'pan-y' }}
          className="relative flex h-[54px] items-center gap-0.5 overflow-hidden rounded-full border border-black/[0.08] bg-white/82 p-1 shadow-[0_14px_38px_-10px_rgba(22,20,19,0.22),0_2px_8px_rgba(22,20,19,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] backdrop-blur-2xl backdrop-saturate-180 dark:border-white/[0.11] dark:bg-[#141418]/88 dark:shadow-[0_18px_46px_-8px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.12)] sm:h-[58px] sm:p-1.5"
        >
          {/* Pointer-reactive ambient sheen */}
          {!reducedMotion && (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full transition-opacity duration-200"
              style={{
                background: sheenBg,
                opacity: hoveringDock || isScrubbing ? 1 : 0,
              }}
            />
          )}

          {/* Elevated Glossy Liquid-Glass Lens shown while horizontally swiping across tabs */}
          {isScrubbing && !reducedMotion && (
            <motion.div
              aria-hidden="true"
              style={{
                x: lensX,
                width: lensWidth,
                willChange: 'transform',
              }}
              initial={{ scale: 0.94, opacity: 0.6 }}
              animate={{ scale: 1.07, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 520, damping: 26 }}
              className="pointer-events-none absolute bottom-1 top-1 left-0 z-10 rounded-full border border-black/[0.08] bg-gradient-to-b from-white/95 via-white/60 to-white/35 shadow-[0_6px_18px_rgba(22,20,19,0.16),inset_0_1.5px_1px_rgba(255,255,255,0.95),inset_0_-1px_1px_rgba(0,0,0,0.04)] backdrop-blur-md backdrop-brightness-110 dark:border-white/[0.22] dark:from-white/[0.26] dark:via-white/[0.12] dark:to-white/[0.06] dark:shadow-[0_8px_22px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.35)]"
            />
          )}

          {TAB_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const isSelected = activeTab === item.id;
            const isScrubHovered = isScrubbing && scrubIndex === idx;
            const visuallyActive = isScrubbing ? isScrubHovered : isSelected;
            const badgeCount =
              item.id === 'inbox'
                ? unreadInboxCount
                : item.id === 'chat'
                  ? unreadChatCount
                  : 0;

            return (
              <motion.button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                data-testid={`${layoutIdPrefix}-tab-${item.id}`}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  triggerHaptic(10);
                  onSelectTab(item.id);
                }}
                whileTap={reducedMotion ? undefined : { scale: 0.88 }}
                transition={{ type: 'spring', stiffness: 620, damping: 24 }}
                aria-current={isSelected ? 'page' : undefined}
                className={`relative z-20 flex min-h-[44px] shrink-0 cursor-pointer flex-col items-center justify-center rounded-full py-1 transition-colors select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B83B52] dark:focus-visible:ring-[#F4607E] ${
                  embedded
                    ? 'min-w-[50px] px-1.5 sm:min-w-[58px] sm:px-2'
                    : 'min-w-[52px] px-1.5 sm:min-w-[74px] sm:px-3'
                } ${
                  visuallyActive
                    ? 'text-[#B83B52] dark:text-[#F4607E]'
                    : 'text-[#524D48] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]'
                }`}
              >
                {!isScrubbing && isSelected && (
                  <motion.span
                    layoutId={`${layoutIdPrefix}-active-pill`}
                    transition={
                      reducedMotion
                        ? { duration: 0.01 }
                        : { type: 'spring', stiffness: 520, damping: 29, mass: 0.78 }
                    }
                    className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-b from-black/[0.045] to-black/[0.075] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:from-white/[0.15] dark:to-white/[0.08] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                  />
                )}

                <motion.div
                  initial={false}
                  className="relative z-10 flex items-center justify-center"
                  animate={
                    reducedMotion
                      ? undefined
                      : isScrubHovered
                        ? { scale: 1.22, y: -3 }
                        : !isScrubbing && isSelected
                          ? { scale: [1, 1.24, 0.94, 1.04, 1], y: [0, -2, 0.5, 0] }
                          : { scale: 1, y: 0 }
                  }
                  transition={
                    isScrubHovered
                      ? { type: 'spring', stiffness: 520, damping: 22 }
                      : { type: 'tween', duration: 0.38, ease: [0.22, 1, 0.36, 1] }
                  }
                >
                  <Icon className="h-[18px] w-[18px]" strokeWidth={visuallyActive ? 2.35 : 1.9} />
                  {badgeCount > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B83B52] px-1 font-mono text-[10px] font-semibold tabular-nums text-white shadow-xs dark:bg-[#F4607E] dark:text-[#09090B]">
                      {badgeCount > 9 ? '9+' : badgeCount}
                    </span>
                  )}
                </motion.div>

                <span className="relative z-10 mt-0.5 whitespace-nowrap text-[10px] font-semibold tracking-tight leading-none">
                  {item.label}
                </span>
              </motion.button>
            );
          })}
        </nav>

        {/* Detached Circular iOS Action Orb */}
        <motion.button
          ref={orbRef}
          type="button"
          onClick={() => {
            triggerHaptic(14);
            onStartSend();
          }}
          onPointerMove={handleOrbMove}
          onPointerLeave={resetOrb}
          onPointerCancel={resetOrb}
          whileHover={reducedMotion ? undefined : { scale: 1.07 }}
          whileTap={reducedMotion ? undefined : { scale: 0.86 }}
          transition={{ type: 'spring', stiffness: 580, damping: 20 }}
          style={reducedMotion ? undefined : { x: orbX, y: orbY, willChange: 'transform' }}
          aria-label="Send Photos"
          data-testid={embedded ? undefined : 'floating-send-orb'}
          className={`flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-black/[0.08] bg-[#161413]/92 text-white shadow-[0_14px_34px_-8px_rgba(22,20,19,0.42),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl transition-colors hover:bg-[#2C2825] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B83B52] dark:border-white/[0.16] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:shadow-[0_14px_34px_-8px_rgba(0,0,0,0.75)] dark:hover:bg-white ${
            embedded ? 'h-[48px] w-[48px] sm:h-[52px] sm:w-[52px]' : 'h-[52px] w-[52px] sm:h-[56px] sm:w-[56px]'
          }`}
        >
          <Plus className="h-5 w-5" strokeWidth={2.4} />
        </motion.button>
      </motion.div>
    </div>
  );
};
