import React from 'react';
import { Bell, Plus, WifiOff, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { ActiveWorkflow, AppTab } from '../types';
import { FloatingTabBar } from './FloatingTabBar';

interface ToastItem {
  id: string;
  message: string;
  tone?: 'info' | 'error';
}

interface AppLayoutProps {
  activeTab: AppTab;
  activeWorkflow: ActiveWorkflow;
  partnerName: string;
  partnerOnline: boolean;
  wsConnected: boolean;
  unreadInboxCount: number;
  unreadChatCount?: number;
  toasts: ToastItem[];
  showNotificationPrompt?: boolean;
  onEnableNotifications?: () => void;
  onDismissNotificationPrompt?: () => void;
  onDismissToast: (id: string) => void;
  onSelectTab: (tab: AppTab) => void;
  onStartSend: () => void;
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
  toasts,
  showNotificationPrompt = false,
  onEnableNotifications,
  onDismissNotificationPrompt,
  onDismissToast,
  onSelectTab,
  onStartSend,
  children,
}) => {
  const isOnline = useOnlineStatus();

  const isFullPageChat = activeWorkflow === 'none' && activeTab === 'chat';

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'photos', label: 'Photos' },
    { id: 'chat', label: 'Chat' },
    { id: 'inbox', label: 'Inbox' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div
      className={
        isFullPageChat
          ? 'flex h-[100dvh] flex-col overflow-hidden bg-white text-[#161413] dark:bg-[#0B0B0F] dark:text-[#F5F5F7]'
          : 'min-h-screen bg-[#FAF9F7] text-[#161413] dark:bg-[#09090B] dark:text-[#F5F5F7]'
      }
    >
      {/* Desktop 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E9E6E1] bg-white/95 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#121216]/90">
        <div className="mx-auto flex h-[52px] max-w-6xl items-center justify-between gap-4 px-4 md:h-16 md:gap-8 md:px-6">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="shrink-0 cursor-pointer whitespace-nowrap font-display text-xl font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7]"
          >
            OnlyUs<span className="text-[#B83B52] dark:text-[#F4607E]">.</span>
          </button>

          {/* Mobile compact partner indicator */}
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-[#66615C] dark:text-[#9898A2] md:hidden">
            <span className="truncate font-medium text-[#161413] dark:text-[#F5F5F7]">{partnerName}</span>
            <span aria-hidden="true">·</span>
            <span className={partnerOnline ? 'text-[#B83B52] dark:text-[#F4607E]' : ''}>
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
                    <span className="ml-1.5 font-mono text-xs tabular-nums text-[#B83B52] dark:text-[#F4607E]">
                      ({count})
                    </span>
                  )}
                  {active && (
                    <motion.span
                      layoutId="desktop-top-nav-underline"
                      transition={{ type: 'spring', stiffness: 480, damping: 32 }}
                      className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#B83B52] dark:bg-[#F4607E]"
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
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#161413] px-3.5 py-2 text-xs font-semibold text-white transition-transform active:scale-95 hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white md:px-4 md:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>Send Photos</span>
            </button>
          </div>
        </div>
      </header>

      {/* Offline / Reconnecting Banner */}
      {(!isOnline || !wsConnected) && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/50 dark:text-amber-200">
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
          className="border-b border-[#B83B52]/20 bg-[#B83B52]/[0.05] px-4 py-2.5 dark:border-[#F4607E]/20 dark:bg-[#F4607E]/[0.08]"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2 text-[#161413] dark:text-[#F5F5F7]">
              <Bell className="h-3.5 w-3.5 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
              <span>Allow browser notifications to get instant alerts when a new snap or message arrives.</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="enable-notifications-btn"
                onClick={onEnableNotifications}
                className="min-h-[32px] cursor-pointer rounded-lg bg-[#161413] px-3 font-semibold text-white hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
              >
                Allow alerts
              </button>
              {onDismissNotificationPrompt && (
                <button
                  type="button"
                  data-testid="dismiss-notifications-btn"
                  onClick={onDismissNotificationPrompt}
                  aria-label="Dismiss notification prompt"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#66615C] hover:bg-black/5 dark:text-[#9898A2] dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main
        className={
          isFullPageChat
            ? 'flex min-h-0 w-full flex-1 flex-col'
            : 'mx-auto max-w-6xl px-4 pb-24 pt-5 md:px-6 md:pb-28 md:pt-8'
        }
      >
        {children}
      </main>

      {/* Subtle Toast Notifications (positioned cleanly above floating dock) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-24 left-4 right-4 z-40 flex flex-col items-center gap-2 md:bottom-24 md:left-auto md:right-6 md:items-end"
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
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => onDismissToast(toast.id)}
                className="text-xs font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2]"
              >
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}

      {/* iOS App Store-Inspired Floating Liquid Glass Dock */}
      {activeWorkflow === 'none' && (
        <div className={isFullPageChat ? 'md:hidden' : undefined}>
          <FloatingTabBar
            activeTab={activeTab}
            unreadInboxCount={unreadInboxCount}
            unreadChatCount={unreadChatCount}
            onSelectTab={onSelectTab}
            onStartSend={onStartSend}
          />
        </div>
      )}
    </div>
  );
};
