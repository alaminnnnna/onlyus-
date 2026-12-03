import React, { useEffect, useState } from 'react';
import { Bell, Lock, Moon, ShieldAlert, Sun, Unlink } from 'lucide-react';
import { api } from '../lib/api';
import {
  type BrowserNotificationPermission,
  sendBrowserNotification,
} from '../lib/notifications';
import { formatRelativeTime } from '../lib/validation';
import type { DeviceRecord, UserSnapshot } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { PartnerPairAvatar } from './PartnerPairAvatar';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  snapshot: UserSnapshot;
  darkMode: boolean;
  notificationPermission: BrowserNotificationPermission;
  onRequestNotifications: () => Promise<void>;
  onToggleDarkMode: () => void;
  onProfileUpdated: (snapshot: UserSnapshot) => void;
  onLockRoom?: () => void;
  onUnpaired: (snapshot: UserSnapshot) => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  snapshot,
  darkMode,
  notificationPermission,
  onRequestNotifications,
  onToggleDarkMode,
  onProfileUpdated,
  onLockRoom,
  onUnpaired,
  onToast,
}) => {
  const [displayName, setDisplayName] = useState(snapshot.user.displayName);
  const [savingName, setSavingName] = useState(false);
  const [newRoomPassword, setNewRoomPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState<'block' | 'report' | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const hasRoomPassword = Boolean(snapshot.room?.hasPassword);

  useEffect(() => {
    api
      .getDevices()
      .then((res) => setDevices(res.devices))
      .catch(() => {});
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSavingName(true);
    try {
      const updated = await api.updateProfile(displayName.trim());
      onProfileUpdated(updated);
      onToast('Name updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update profile.', 'error');
    } finally {
      setSavingName(false);
    }
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRoomPassword.trim();
    if (trimmed.length < 4) {
      onToast('Room password must be at least 4 characters.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      const updated = await api.updateRoomPassword(trimmed);
      onProfileUpdated(updated);
      setNewRoomPassword('');
      onToast('Room password updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update room password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRemovePassword = async () => {
    setSavingPassword(true);
    try {
      const updated = await api.updateRoomPassword(null);
      onProfileUpdated(updated);
      onToast('Room password lock removed.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUnpair = async () => {
    setBusyAction(true);
    try {
      const updated = await api.unpair();
      setConfirmUnpair(false);
      onUnpaired(updated);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not disconnect.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleBlockOrReport = async () => {
    if (!confirmBlock) return;
    setBusyAction(true);
    try {
      const updated = await api.blockOrReport(confirmBlock);
      setConfirmBlock(null);
      onToast(
        confirmBlock === 'block'
          ? 'Partner blocked and disconnected.'
          : 'Report submitted and connection closed.',
      );
      onUnpaired(updated);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="animate-fade-up mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
          Your device stays paired until you choose to disconnect.
        </p>
      </div>

      {/* Profile */}
      <section className="rounded-2xl border border-[#E9E6E1] bg-white p-5 dark:border-white/[0.09] dark:bg-[#121216]">
        <h2 className="text-base font-semibold">Your name</h2>
        <form onSubmit={handleSaveProfile} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="settings-display-name" className="sr-only">
              Display name
            </label>
            <input
              id="settings-display-name"
              type="text"
              maxLength={60}
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-sm outline-none focus:border-[#B83B52] focus:bg-white dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
            />
          </div>
          <button
            type="submit"
            disabled={savingName}
            className="min-h-[44px] cursor-pointer rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
          >
            {savingName ? 'Saving...' : 'Save name'}
          </button>
        </form>
      </section>

      {/* Room Password Lock */}
      <section className="rounded-2xl border border-[#E9E6E1] bg-white p-5 dark:border-white/[0.09] dark:bg-[#121216]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FAF9F7] text-[#B83B52] dark:bg-[#19191F] dark:text-[#F4607E]">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold">Room password lock</h2>
              <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
                {hasRoomPassword
                  ? 'Protected — opening this room requires the shared password.'
                  : 'Require a shared password before opening photos or chat.'}
              </p>
            </div>
          </div>

          {hasRoomPassword && onLockRoom && (
            <button
              type="button"
              onClick={onLockRoom}
              data-testid="lock-room-now-button"
              className="min-h-[38px] shrink-0 cursor-pointer rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
            >
              Lock now
            </button>
          )}
        </div>

        <form onSubmit={handleSetPassword} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="settings-room-password" className="sr-only">
              Room password
            </label>
            <input
              id="settings-room-password"
              type="password"
              minLength={4}
              maxLength={128}
              value={newRoomPassword}
              onChange={(e) => setNewRoomPassword(e.target.value)}
              placeholder={hasRoomPassword ? 'Enter new password (4+ chars)' : 'Set room password (4+ chars)'}
              className="min-h-[44px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-sm outline-none focus:border-[#B83B52] focus:bg-white dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
            />
          </div>
          <button
            type="submit"
            disabled={savingPassword || newRoomPassword.trim().length < 4}
            data-testid="save-room-password-button"
            className="min-h-[44px] cursor-pointer rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
          >
            {savingPassword ? 'Saving...' : hasRoomPassword ? 'Update password' : 'Enable lock'}
          </button>
          {hasRoomPassword && (
            <button
              type="button"
              disabled={savingPassword}
              onClick={() => void handleRemovePassword()}
              className="min-h-[44px] cursor-pointer rounded-xl border border-red-200 px-4 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              Remove
            </button>
          )}
        </form>
      </section>

      {/* Appearance & App */}
      <section className="divide-y divide-[#E9E6E1] rounded-2xl border border-[#E9E6E1] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#121216]">
        <div className="flex items-center justify-between gap-4 p-5">
          <div>
            <p className="text-sm font-medium">Appearance</p>
            <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
              {darkMode ? 'Obsidian dark theme enabled' : 'Light theme enabled'}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleDarkMode}
            data-testid="toggle-dark-mode"
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 p-5">
          <div>
            <p className="text-sm font-medium">Browser alerts</p>
            <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
              {notificationPermission === 'granted'
                ? 'Enabled — alerts notify you when new snaps or messages arrive.'
                : notificationPermission === 'denied'
                  ? 'Blocked in browser settings — allow notifications in site settings to enable.'
                  : notificationPermission === 'unsupported'
                    ? 'Not supported in this browser.'
                    : 'Not enabled yet — allow browser alerts for new snaps & messages.'}
            </p>
          </div>
          {notificationPermission === 'granted' ? (
            <button
              type="button"
              data-testid="settings-notifications-button"
              onClick={() => {
                void sendBrowserNotification({
                  title: 'OnlyUs',
                  body: 'Browser alerts are active for new snaps & messages.',
                  tag: 'onlyus-test',
                });
              }}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
            >
              <Bell className="h-4 w-4 text-[#B83B52] dark:text-[#F4607E]" />
              <span>Test alert</span>
            </button>
          ) : notificationPermission !== 'unsupported' ? (
            <button
              type="button"
              data-testid="settings-notifications-button"
              onClick={() => void onRequestNotifications()}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-[#161413] px-4 text-sm font-semibold text-white hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
            >
              <Bell className="h-4 w-4" />
              <span>{notificationPermission === 'denied' ? 'Blocked' : 'Allow alerts'}</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-4 p-5">
          <div>
            <p className="text-sm font-medium">Install as app</p>
            <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
              Add OnlyUs to your home screen for quick camera and gallery access.
            </p>
          </div>
          <PWAInstallButton />
        </div>
      </section>

      {/* Partner & Connection */}
      {snapshot.room?.partner && (
        <section className="rounded-2xl border border-[#E9E6E1] bg-white p-5 dark:border-white/[0.09] dark:bg-[#121216]">
          <div className="flex items-center gap-3.5">
            <PartnerPairAvatar
              userName={snapshot.user.displayName}
              partnerName={snapshot.room.partner.displayName}
              partnerOnline={snapshot.room.partner.online}
              size="sm"
            />
            <div>
              <h2 className="text-base font-semibold">Partner connection</h2>
              <p className="text-sm text-[#66615C] dark:text-[#9898A2]">
                Connected with{' '}
                <span className="font-medium text-[#161413] dark:text-[#F5F5F7]">
                  {snapshot.room.partner.displayName}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setConfirmUnpair(true)}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
            >
              <Unlink className="h-4 w-4" />
              <span>Disconnect</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmBlock('block')}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-red-200 px-4 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <ShieldAlert className="h-4 w-4" />
              <span>Block user</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmBlock('report')}
              className="min-h-[44px] cursor-pointer rounded-xl px-3 text-sm font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2]"
            >
              Report
            </button>
          </div>
        </section>
      )}

      {/* Connected Devices */}
      {devices.length > 0 && (
        <section className="rounded-2xl border border-[#E9E6E1] bg-white p-5 dark:border-white/[0.09] dark:bg-[#121216]">
          <h2 className="text-base font-semibold">This device</h2>
          <ul className="mt-3 divide-y divide-[#E9E6E1] text-sm dark:divide-white/[0.08]">
            {devices.slice(0, 5).map((d) => (
              <li key={d.id} className="flex items-center justify-between py-2.5">
                <span className="font-medium text-[#161413] dark:text-[#F5F5F7]">{d.device_name}</span>
                <span className="text-xs text-[#66615C] dark:text-[#9898A2]">
                  {formatRelativeTime(d.last_seen)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Honest Privacy & Security Information */}
      <section className="rounded-2xl border border-[#E9E6E1] bg-white p-5 text-xs leading-relaxed text-[#66615C] dark:border-white/[0.09] dark:bg-[#121216] dark:text-[#9898A2]">
        <h2 className="text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]">
          Privacy &amp; security disclosures
        </h2>
        <ul className="mt-2.5 space-y-1.5">
          <li>
            • Photos and chat messages are encrypted in your browser with AES-256-GCM before upload; the server cannot read image or text content.
          </li>
          <li>
            • Disabling downloads prevents normal save buttons inside OnlyUs, but web browsers cannot prevent screenshots, screen recording, or external cameras.
          </li>
          <li>
            • Camera photos are kept in temporary browser memory and cleared after sending, though operating systems and browsers cannot guarantee zero local caching.
          </li>
        </ul>
      </section>

      <ConfirmDialog
        open={confirmUnpair}
        title="Disconnect from your partner?"
        description="You will both leave this private room immediately. You can pair again later with a new code."
        confirmLabel="Disconnect"
        destructive
        busy={busyAction}
        onConfirm={() => void handleUnpair()}
        onCancel={() => setConfirmUnpair(false)}
      />

      <ConfirmDialog
        open={confirmBlock !== null}
        title={confirmBlock === 'block' ? 'Block and disconnect?' : 'Report and disconnect?'}
        description={
          confirmBlock === 'block'
            ? 'This immediately ends the connection and prevents this device from pairing with you again.'
            : 'This logs a safety report and immediately disconnects the private room.'
        }
        confirmLabel={confirmBlock === 'block' ? 'Block & disconnect' : 'Submit report'}
        destructive
        busy={busyAction}
        onConfirm={() => void handleBlockOrReport()}
        onCancel={() => setConfirmBlock(null)}
      />
    </div>
  );
};
