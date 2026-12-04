import React, { useEffect, useState } from 'react';
import { Bell, Check, Lock, ShieldAlert, Unlink } from 'lucide-react';
import { api } from '../lib/api';
import { type CameraPreferences } from '../lib/cameraSettings';
import { triggerHaptic } from '../lib/haptics';
import {
  type BrowserNotificationPermission,
  sendBrowserNotification,
} from '../lib/notifications';
import { type AppThemeId, THEME_PRESETS } from '../lib/theme';
import { formatRelativeTime } from '../lib/validation';
import type { DeviceRecord, UserSnapshot } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { PartnerPairAvatar } from './PartnerPairAvatar';
import { PWAInstallButton } from './PWAInstallButton';
import { BlurFadeText } from './reactbits/BlurFadeText';

interface SettingsViewProps {
  snapshot: UserSnapshot;
  themeId: AppThemeId;
  cameraPrefs: CameraPreferences;
  notificationPermission: BrowserNotificationPermission;
  onRequestNotifications: () => Promise<void>;
  onSelectTheme: (themeId: AppThemeId) => void;
  onUpdateCameraPrefs: (next: CameraPreferences) => void;
  onProfileUpdated: (snapshot: UserSnapshot) => void;
  onLockRoom?: () => void;
  onUnpaired: (snapshot: UserSnapshot) => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  snapshot,
  themeId,
  cameraPrefs,
  notificationPermission,
  onRequestNotifications,
  onSelectTheme,
  onUpdateCameraPrefs,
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
        <BlurFadeText as="h1" className="font-display text-2xl font-semibold tracking-tight">
          Settings
        </BlurFadeText>
        <p className="theme-muted-text mt-0.5 text-xs">
          Your device stays paired until you choose to disconnect.
        </p>
      </div>

      {/* Profile */}
      <section className="theme-surface rounded-2xl border p-5">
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
              className="theme-composer-input min-h-[44px] w-full rounded-xl border px-3.5 text-sm outline-none focus:border-[#161413] dark:focus:border-white/50"
            />
          </div>
          <button
            type="submit"
            disabled={savingName}
            className="theme-primary-btn min-h-[44px] cursor-pointer rounded-xl px-5 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
          >
            {savingName ? 'Saving...' : 'Save name'}
          </button>
        </form>
      </section>

      {/* Room Password Lock */}
      <section className="theme-surface rounded-2xl border p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="theme-surface-alt flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-[#161413] dark:text-[#F5F5F7]">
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
              className="theme-composer-input min-h-[44px] w-full rounded-xl border px-3.5 text-sm outline-none focus:border-[#161413] dark:focus:border-white/50"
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

      {/* Appearance Themes Gallery (Liquid Glass, Midnight Glass, Paper, Obsidian, Rose, Sage) */}
      <section className="theme-surface rounded-2xl border p-5">
        <div>
          <h2 className="text-base font-semibold">Theme &amp; Appearance</h2>
          <p className="theme-muted-text mt-0.5 text-xs">
            Choose an optical glass finish or serene paper palette for your private room.
          </p>
        </div>

        <div
          data-testid="theme-selector-grid"
          className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3"
        >
          {THEME_PRESETS.map((preset) => {
            const active = themeId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`theme-option-${preset.id}`}
                aria-pressed={active}
                onClick={() => {
                  triggerHaptic(8);
                  onSelectTheme(preset.id);
                }}
                className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left transition-all active:scale-[0.98] ${
                  active
                    ? 'border-[#161413] ring-2 ring-[#161413]/20 dark:border-[#F5F5F7] dark:ring-white/25'
                    : 'theme-divider hover:border-[#161413]/40 dark:hover:border-white/30'
                }`}
              >
                {/* Miniature Optical Preview Stage */}
                <div
                  className="relative flex h-20 w-full items-center justify-center overflow-hidden p-2.5"
                  style={{ background: preset.previewBg }}
                >
                  {preset.isGlass && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-3 -top-3 h-14 w-14 rounded-full blur-md"
                      style={{
                        background: preset.isDark
                          ? 'radial-gradient(circle, rgba(255,94,132,0.5), rgba(56,189,248,0.28))'
                          : 'radial-gradient(circle, rgba(244,114,182,0.55), rgba(147,197,253,0.45))',
                      }}
                    />
                  )}
                  <div
                    className="relative flex w-full flex-col gap-1.5 rounded-xl border p-2"
                    style={{
                      background: preset.previewCard,
                      borderColor: preset.isDark
                        ? 'rgba(255,255,255,0.22)'
                        : preset.isGlass
                          ? 'rgba(255,255,255,0.85)'
                          : 'rgba(0,0,0,0.08)',
                      backdropFilter: preset.isGlass ? 'blur(12px)' : undefined,
                      boxShadow: preset.isGlass
                        ? preset.isDark
                          ? 'inset 0 1px 0 rgba(255,255,255,0.25), 0 8px 18px rgba(0,0,0,0.45)'
                          : 'inset 0 1px 0 rgba(255,255,255,0.95), 0 8px 18px rgba(15,23,42,0.12)'
                        : undefined,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="h-1.5 w-8 rounded-full opacity-75"
                        style={{ backgroundColor: preset.previewInk }}
                      />
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: preset.previewAccent }}
                      />
                    </div>
                    <span
                      className="h-1.5 w-12 rounded-full opacity-35"
                      style={{ backgroundColor: preset.previewInk }}
                    />
                  </div>

                  {active && (
                    <span
                      className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full shadow-xs"
                      style={{
                        backgroundColor: preset.previewAccent,
                        color: preset.isDark ? '#09090B' : '#FFFFFF',
                      }}
                    >
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                    </span>
                  )}
                </div>

                <div className="theme-surface-alt flex-1 border-t px-3 py-2.5">
                  <p className="text-xs font-semibold leading-snug">{preset.label}</p>
                  <p className="theme-muted-text mt-0.5 line-clamp-2 text-[10.5px] leading-snug">
                    {preset.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Camera Preferences (HQ clarity, Instant live send, Live Photo motion) */}
      <section
        data-testid="settings-camera-section"
        className="theme-surface theme-divider divide-y rounded-2xl border"
      >
        <div className="p-5">
          <h2 className="text-base font-semibold">Camera &amp; Live Photo</h2>
          <p className="theme-muted-text mt-0.5 text-xs">
            Customize capture quality, instant background delivery, and motion frames.
          </p>
        </div>

        {(
          [
            {
              key: 'hqEnhance',
              testId: 'setting-camera-hq',
              title: 'HQ clarity enhance',
              subtitle: 'Auto-balance crisp detail and dynamic range on every snap.',
              checked: cameraPrefs.hqEnhance,
            },
            {
              key: 'instantLiveSend',
              testId: 'setting-camera-instant',
              title: 'Instant background send',
              subtitle: 'Deliver shots to your partner right away without pausing to review.',
              checked: cameraPrefs.instantLiveSend,
            },
            {
              key: 'livePhotoMotion',
              testId: 'setting-camera-livephoto',
              title: 'Live Photo motion',
              subtitle: 'Capture a brief 1.5s motion clip around every shutter press.',
              checked: cameraPrefs.livePhotoMotion,
            },
            {
              key: 'showGrid',
              testId: 'setting-camera-grid',
              title: 'Composition grid',
              subtitle: 'Show subtle rule-of-thirds lines in the viewfinder.',
              checked: cameraPrefs.showGrid,
            },
          ] as const
        ).map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="text-sm font-medium">{item.title}</p>
              <p className="theme-muted-text mt-0.5 text-xs">{item.subtitle}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={item.checked}
              data-testid={item.testId}
              onClick={() => {
                triggerHaptic(8);
                onUpdateCameraPrefs({
                  ...cameraPrefs,
                  [item.key]: !item.checked,
                });
              }}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                item.checked
                  ? 'border-transparent bg-emerald-600 dark:bg-emerald-500'
                  : 'theme-surface-alt'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  item.checked ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        ))}

        <div className="flex items-center justify-between gap-4 p-5">
          <div className="min-w-0">
            <p className="text-sm font-medium">Default frame size</p>
            <p className="theme-muted-text mt-0.5 text-xs">
              Aspect ratio used when capturing inside camera.
            </p>
          </div>
          <div className="theme-surface-alt flex shrink-0 items-center gap-1 rounded-xl border p-1">
            {(['full', '4:3', '16:9', '1:1'] as const).map((ratio) => {
              const active = cameraPrefs.aspectRatio === ratio;
              return (
                <button
                  key={ratio}
                  type="button"
                  data-testid={`setting-camera-aspect-${ratio === 'full' ? 'full' : ratio.replace(':', 'x')}`}
                  onClick={() => {
                    triggerHaptic(10);
                    onUpdateCameraPrefs({ ...cameraPrefs, aspectRatio: ratio });
                  }}
                  className={`cursor-pointer rounded-lg px-2 py-1.5 font-mono text-[11px] font-semibold uppercase transition-colors ${
                    active ? 'theme-primary-btn' : 'theme-muted-text hover:opacity-80'
                  }`}
                >
                  {ratio === 'full' ? 'Full' : ratio}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Notifications & Install */}
      <section className="theme-surface theme-divider divide-y rounded-2xl border">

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
              <Bell className="h-4 w-4" />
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
        <section className="theme-surface rounded-2xl border p-5">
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
        <section className="theme-surface rounded-2xl border p-5">
          <h2 className="text-base font-semibold">This device</h2>
          <ul className="theme-divider mt-3 divide-y text-sm">
            {devices.slice(0, 5).map((d) => (
              <li key={d.id} className="flex items-center justify-between py-2.5">
                <span className="font-medium">{d.device_name}</span>
                <span className="theme-muted-text text-xs">
                  {formatRelativeTime(d.last_seen)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Honest Privacy & Security Information */}
      <section className="theme-surface theme-muted-text rounded-2xl border p-5 text-xs leading-relaxed">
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
