import React from 'react';
import { Bell, Plus, WifiOff, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { AppThemeId } from '../lib/theme';
import type { ActiveWorkflow, AppTab } from '../types';
import { FloatingTabBar } from './FloatingTabBar';

interface ToastItem {
  id: string;
  message: string;
  tone?: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

interface AppLayoutProps {
  activeTab: AppTab;
  activeWorkflow: ActiveWorkflow;
  partnerName: string;
  partnerOnline: boolean;
  wsConnected: boolean;
  unreadInboxCount: number;
  unreadChatCount?: number;
  hideFloatingDock?: boolean;
  themeId?: AppThemeId;
  toasts: ToastItem[];
  showNotificationPrompt?: boolean;
  onEnableNotifications?: () => void;
  onDismissNotificationPrompt?: () => void;
  onDismissToast: (id: string) => void;
  onSelectTab: (tab: AppTab) => void;
  onStartSend: () => void;
  onStartCamera?: () => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeTab,
  activeWorkflow,
  partnerName,
  partnerOnline,
  wsConnected,
  unreadInboxCount,
  unreadChatCount = 0,
  hideFloatingDock = false,
  themeId = 'light',
  toasts,
  showNotificationPrompt = false,
  onEnableNotifications,
  onDismissNotificationPrompt,
  onDismissToast,
  onSelectTab,
  onStartSend,
  onStartCamera,
  children,
}) => {
  const isOnline = useOnlineStatus();

  const isFullPageChat = activeWorkflow === 'none' && activeTab === 'chat';
  const isFullScreenCamera = activeWorkflow === 'camera';
  const isLiquidGlass = themeId === 'liquid-glass';
  const isMidnightGlass = themeId === 'midnight-glass';

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'photos', label: 'Photos' },
    { id: 'chat', label: 'Inbox' },
    { id: 'inbox', label: 'Notification' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div
      className={
        isFullPageChat
          ? 'theme-canvas relative flex h-[100dvh] flex-col overflow-hidden'
          : 'theme-canvas relative min-h-screen'
      }
    >
      {/* Subtle Architectural Prism Mesh (soft frosted refraction depth behind glass surfaces) */}
      {(isLiquidGlass || isMidnightGlass) && (
        <div
          aria-hidden="true"
          data-testid="liquid-glass-backdrop"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        >
          <div
            className="absolute -left-[12%] -top-[14%] h-[58vh] w-[62vw] rounded-full blur-[110px]"
            style={{
              background: isLiquidGlass
                ? 'radial-gradient(circle, rgba(203, 213, 225, 0.5) 0%, rgba(226, 232, 240, 0.25) 60%, transparent 100%)'
                : 'radial-gradient(circle, rgba(51, 65, 85, 0.24) 0%, rgba(30, 41, 59, 0.14) 60%, transparent 100%)',
            }}
          />
          <div
            className="absolute -right-[10%] top-[20%] h-[50vh] w-[54vw] rounded-full blur-[115px]"
            style={{
              background: isLiquidGlass
                ? 'radial-gradient(circle, rgba(219, 234, 254, 0.45) 0%, rgba(226, 232, 240, 0.2) 62%, transparent 100%)'
                : 'radial-gradient(circle, rgba(71, 85, 105, 0.2) 0%, rgba(30, 58, 138, 0.12) 60%, transparent 100%)',
            }}
          />
        </div>
      )}

      {/* Desktop 3-Zone Top Bar (hidden during fullscreen camera capture) */}
      {!isFullScreenCamera && (
        <header className="theme-header sticky top-0 z-30 border-b">
        <div className="mx-auto flex h-[52px] max-w-6xl items-center justify-between gap-4 px-4 md:h-16 md:gap-8 md:px-6">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="shrink-0 cursor-pointer whitespace-nowrap font-display text-xl font-semibold tracking-tight"
          >
            OnlyUs<span className="theme-muted-text">.</span>
          </button>

          {/* Mobile compact partner indicator */}
          <div className="flex min-w-0 items-center gap-1.5 text-xs theme-muted-text md:hidden">
            <span className="truncate font-medium text-[#161413] dark:text-[#F5F5F7]">{partnerName}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                partnerOnline
                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                  : 'theme-muted-text'
              }
            >
              {partnerOnline ? 'Active' : 'Away'}
            </span>
          </div>

          {/* Zone 2: Desktop Single-Line Nav Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-7 text-sm font-medium md:flex"
          >
            {navItems.map((item) => {
              const active = activeWorkflow === 'none' && activeTab === item.id;
              const count =
                item.id === 'inbox'
                  ? unreadInboxCount
                  : item.id === 'chat'
                    ? unreadChatCount
                    : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative shrink-0 cursor-pointer whitespace-nowrap py-1 transition-colors ${
                    active
                      ? 'text-[#161413] dark:text-[#F5F5F7]'
                      : 'text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  <span>{item.label}</span>
                  {count > 0 && (
                    <span className="ml-1.5 font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      ({count})
                    </span>
                  )}
                  {active && (
                    <motion.span
                      layoutId="desktop-top-nav-underline"
                      transition={{ type: 'spring', stiffness: 480, damping: 32 }}
                      className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#161413] dark:bg-[#F5F5F7]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={onStartSend}
              className="theme-primary-btn inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-transform active:scale-95 hover:opacity-90 md:px-4 md:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>Send Photos</span>
            </button>
          </div>
        </div>
        </header>
      )}

      {!isFullScreenCamera && (
        <>
          {/* Offline / Reconnecting Banner */}
          {(!isOnline || !wsConnected) && (
            <div className="relative z-10 border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/50 dark:text-amber-200">
              <span className="inline-flex items-center gap-1.5">
                <WifiOff className="h-3.5 w-3.5" />
                {!isOnline
                  ? 'You are offline. Changes will sync when reconnected.'
                  : 'Reconnecting to live updates...'}
              </span>
            </div>
          )}

          {/* Browser Notification Permission Prompt */}
          {showNotificationPrompt && onEnableNotifications && (
            <div
              data-testid="notification-permission-banner"
              className="theme-glass-panel relative z-10 border-x-0 border-t-0 px-4 py-2.5"
            >
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <Bell className="theme-accent-text h-3.5 w-3.5 shrink-0" />
                  <span>Allow browser notifications to get instant alerts when a new snap or message arrives.</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="enable-notifications-btn"
                    onClick={onEnableNotifications}
                    className="theme-primary-btn min-h-[32px] cursor-pointer rounded-lg px-3 font-semibold hover:opacity-90"
                  >
                    Allow alerts
                  </button>
                  {onDismissNotificationPrompt && (
                    <button
                      type="button"
                      data-testid="dismiss-notifications-btn"
                      onClick={onDismissNotificationPrompt}
                      aria-label="Dismiss notification prompt"
                      className="theme-muted-text flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Main Content Area */}
      <main
        className={
          isFullScreenCamera
            ? 'relative z-50'
            : isFullPageChat
              ? 'relative z-10 flex min-h-0 w-full flex-1 flex-col'
              : 'relative z-10 mx-auto max-w-6xl px-4 pb-24 pt-5 md:px-6 md:pb-28 md:pt-8'
        }
      >
        {children}
      </main>

      {/* Subtle Toast Notifications (never obstructs dock or chat composer on mobile) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className={`pointer-events-none fixed left-4 right-4 z-40 flex flex-col items-center gap-2 md:bottom-24 md:left-auto md:right-6 md:top-auto md:items-end ${
            isFullPageChat ? 'top-[62px]' : 'bottom-24'
          }`}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex max-w-sm items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${
                toast.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
                  : 'border-[#E9E6E1] bg-white text-[#161413] dark:border-white/[0.1] dark:bg-[#121216] dark:text-[#F5F5F7]'
              }`}
            >
              <span
                onClick={() => {
                  if (toast.onAction) {
                    toast.onAction();
                    onDismissToast(toast.id);
                  }
                }}
                className={toast.onAction ? 'cursor-pointer font-medium' : ''}
              >
                {toast.message}
              </span>
              <div className="flex shrink-0 items-center gap-2.5">
                {toast.onAction && toast.actionLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      onDismissToast(toast.id);
                    }}
                    className="cursor-pointer rounded-lg bg-[#161413] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 dark:bg-[#F5F5F7] dark:text-[#09090B]"
                  >
                    {toast.actionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDismissToast(toast.id)}
                  className="cursor-pointer text-xs font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2]"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* iOS App Store-Inspired Floating Liquid Glass Dock */}
      {activeWorkflow === 'none' && (
        <motion.div
          initial={false}
          animate={
            hideFloatingDock
              ? { y: 92, opacity: 0, scale: 0.96 }
              : { y: 0, opacity: 1, scale: 1 }
          }
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          data-testid="floating-dock-wrapper"
          data-dock-hidden={hideFloatingDock ? 'true' : 'false'}
          aria-hidden={hideFloatingDock || undefined}
          className={`${isFullPageChat ? 'md:hidden' : ''} ${
            hideFloatingDock ? 'pointer-events-none' : ''
          }`}
        >
          <FloatingTabBar
            activeTab={activeTab}
            unreadInboxCount={unreadInboxCount}
            unreadChatCount={unreadChatCount}
            onSelectTab={onSelectTab}
            onStartSend={onStartSend}
            onStartCamera={onStartCamera}
          />
        </motion.div>
      )}
    </div>
  );
};
