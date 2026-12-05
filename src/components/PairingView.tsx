import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Link2,
  PlusCircle,
  QrCode,
  RefreshCw,
  ScanLine,
  Share2,
  Shield,
  Sparkles,
  User,
  UserCheck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api, setInMemoryAuthToken } from '../lib/api';
import {
  createWrappedRoomKeysForPairing,
  generateDeviceIdentity,
  getPendingInvite,
  storeDeviceToken,
  storePendingInvite,
  storePrivateKeyForUser,
  storeRoomKey,
} from '../lib/crypto';
import { triggerHaptic } from '../lib/haptics';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from '../lib/notifications';
import {
  formatPairingCodeDisplay,
  normalizePairingCode,
} from '../lib/validation';
import {
  buildUnpairedStepUrl,
  parsePairingStepFromSearch,
} from '../lib/routing';
import type { UserSnapshot } from '../types';
import { QrScannerModal } from './QrScannerModal';

export type JoinRouteMode = 'join-code' | 'passkey';

interface PairingViewProps {
  routePage: 'create' | 'join';
  joinMode: JoinRouteMode;
  prefillCode?: string;
  routeLocation?: string;
  snapshot: UserSnapshot | null;
  privateKey: CryptoKey | null;
  onAuthenticated: (snapshot: UserSnapshot, privateKey: CryptoKey) => void;
  onUpdated: (snapshot: UserSnapshot) => void;
  onNavigateRoute: (path: string, replace?: boolean) => void;
}

const DRAFT_NAME_STORAGE_KEY = 'onlyus_draft_display_name';

function getDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android Chrome';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Safari';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  return 'Web Browser';
}

const PASSKEY_ADJECTIVES = ['Velvet', 'Amber', 'Linen', 'Solstice', 'Harbor', 'Cedar', 'Silver', 'Lunar'];
const PASSKEY_NOUNS = ['Moon', 'Haven', 'Studio', 'River', 'Orchard', 'Cove', 'Lantern', 'Cloud'];

function generateReadablePasskey(): string {
  const adj = PASSKEY_ADJECTIVES[Math.floor(Math.random() * PASSKEY_ADJECTIVES.length)];
  const noun = PASSKEY_NOUNS[Math.floor(Math.random() * PASSKEY_NOUNS.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${adj}-${noun}-${num}`;
}

export const PairingView: React.FC<PairingViewProps> = ({
  routePage,
  joinMode,
  prefillCode = '',
  routeLocation = '/',
  snapshot,
  privateKey,
  onAuthenticated,
  onUpdated,
  onNavigateRoute,
}) => {
  const [displayName, setDisplayName] = useState(() => {
    if (snapshot?.user.displayName) return snapshot.user.displayName;
    try {
      return window.sessionStorage.getItem(DRAFT_NAME_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [adultConfirmed, setAdultConfirmed] = useState(true);
  // Step 1 = Name, Step 2 = Create / Join method (synced with ?step=connect in URL)
  const [formStep, setFormStep] = useState<'name' | 'connect'>(() => {
    const urlStep = parsePairingStepFromSearch(routeLocation);
    if (urlStep) return urlStep;
    return snapshot && privateKey ? 'connect' : 'name';
  });

  // Create Room + optional passkey state (no passwords)
  const [showPasskeyOption, setShowPasskeyOption] = useState(false);
  const [createPasskey, setCreatePasskey] = useState('');
  const [createdPasskeyDisplay, setCreatedPasskeyDisplay] = useState<string | null>(null);

  // Join by Code / QR state
  const [inputCode, setInputCode] = useState<string>(prefillCode);

  // Join with Passkey state
  const [inputPasskey, setInputPasskey] = useState('');
  const [showPasskey, setShowPasskey] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(snapshot?.room?.codeExpiresAt ?? null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPasskey, setCopiedPasskey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remainingText, setRemainingText] = useState<string>('');

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const adultCheckRef = useRef<HTMLInputElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const passkeyInputRef = useRef<HTMLInputElement | null>(null);

  const room = snapshot?.room ?? null;

  useEffect(() => {
    setError(null);
    if (prefillCode) {
      setInputCode((prev) => prev || prefillCode);
    }
  }, [routePage, joinMode, prefillCode]);

  useEffect(() => {
    const urlStep = parsePairingStepFromSearch(routeLocation);
    if (urlStep) {
      setFormStep(urlStep);
    } else if (snapshot && privateKey) {
      setFormStep('connect');
    } else {
      setFormStep('name');
    }
  }, [routeLocation, snapshot, privateKey]);

  useEffect(() => {
    if (room) return;
    const timer = window.setTimeout(() => {
      if (formStep === 'name') {
        nameInputRef.current?.focus();
      } else if (routePage === 'join') {
        if (joinMode === 'join-code') {
          codeInputRef.current?.focus();
        } else {
          passkeyInputRef.current?.focus();
        }
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [formStep, routePage, joinMode, room]);

  useEffect(() => {
    if (!room || room.status !== 'pending' || room.role !== 'creator') {
      return;
    }
    if (createdCode) return;

    void getPendingInvite().then((saved) => {
      if (saved && saved.roomId === room.id) {
        setCreatedCode(saved.code);
        setQrDataUrl(saved.qrDataUrl);
        setExpiresAt(saved.expiresAt);
      }
    });
  }, [room?.id, room?.status, room?.role, createdCode]);

  useEffect(() => {
    if (snapshot?.room?.codeExpiresAt) {
      setExpiresAt(snapshot.room.codeExpiresAt);
    }
  }, [snapshot?.room?.codeExpiresAt]);

  useEffect(() => {
    if (!expiresAt) {
      setRemainingText('');
      return;
    }
    const tick = () => {
      const diff = Date.parse(expiresAt) - Date.now();
      if (diff <= 0) {
        setRemainingText('Expired');
      } else {
        const totalMins = Math.floor(diff / 60000);
        if (totalMins >= 60) {
          const hours = Math.floor(totalMins / 60);
          const mins = totalMins % 60;
          setRemainingText(`${hours}h ${mins}m`);
        } else {
          const secs = Math.floor((diff % 60000) / 1000);
          setRemainingText(`${totalMins}:${String(secs).padStart(2, '0')}`);
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  const ensureIdentity = async (fallbackName: string): Promise<{
    snap: UserSnapshot;
    privKey: CryptoKey;
  } | null> => {
    const cleanName = displayName.trim() || fallbackName;

    if (snapshot && privateKey) {
      if (displayName.trim() && displayName.trim() !== snapshot.user.displayName) {
        const updated = await api.updateProfile(cleanName);
        onUpdated(updated);
        return { snap: updated, privKey: privateKey };
      }
      return { snap: snapshot, privKey: privateKey };
    }

    if (!adultConfirmed) {
      setError('Check the 18+ confirmation box to continue.');
      adultCheckRef.current?.focus();
      return null;
    }
    if (!window.crypto?.subtle) {
      setError('Secure encryption requires HTTPS or localhost.');
      return null;
    }

    const identity = await generateDeviceIdentity();
    const res = await api.quickStart({
      displayName: cleanName,
      adultConfirmed: true,
      publicKeyJwk: identity.publicKeyJwk,
      deviceName: getDeviceLabel(),
    });

    if (res.token) {
      setInMemoryAuthToken(res.token);
      await storeDeviceToken(res.token);
    }
    await storePrivateKeyForUser(res.user.id, identity.privateKey);

    const baseSnap: UserSnapshot = {
      user: res.user,
      room: res.room,
      unreadNotifications: res.unreadNotifications,
    };

    onAuthenticated(baseSnap, identity.privateKey);
    return { snap: baseSnap, privKey: identity.privateKey };
  };

  const handleCompleteNameStep = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!adultConfirmed) {
      setError('Check the 18+ confirmation box to continue.');
      adultCheckRef.current?.focus();
      return;
    }
    triggerHaptic(8);
    if (getBrowserNotificationPermission() === 'default') {
      void requestBrowserNotificationPermission();
    }
    if (snapshot && privateKey && displayName.trim() && displayName.trim() !== snapshot.user.displayName) {
      setBusy(true);
      try {
        const updated = await api.updateProfile(displayName.trim());
        onUpdated(updated);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not update your name.');
        setBusy(false);
        return;
      } finally {
        setBusy(false);
      }
    }
    try {
      window.sessionStorage.setItem(DRAFT_NAME_STORAGE_KEY, displayName.trim());
    } catch {
      // Ignore storage errors
    }
    const targetBase: '/create' | '/join' | '/join/passkey' =
      routePage === 'create'
        ? '/create'
        : joinMode === 'passkey'
          ? '/join/passkey'
          : '/join';
    onNavigateRoute(buildUnpairedStepUrl(targetBase, 'connect', routeLocation));
    setFormStep('connect');
  };

  const handleCreateConnection = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const trimmedPasskey = createPasskey.trim();

    if (trimmedPasskey && trimmedPasskey.length < 6) {
      setError('Room passkey must be at least 6 characters (or leave blank).');
      return;
    }

    setBusy(true);
    try {
      const idResult = await ensureIdentity('Partner A');
      if (!idResult) {
        setBusy(false);
        return;
      }
      const res = await api.createPairing({
        roomPasskey: trimmedPasskey || undefined,
      });
      setCreatedCode(res.code);
      setQrDataUrl(res.qrDataUrl);
      setExpiresAt(res.expiresAt);
      setCreatedPasskeyDisplay(trimmedPasskey || null);
      await storePendingInvite({
        roomId: res.roomId,
        code: res.code,
        qrDataUrl: res.qrDataUrl,
        expiresAt: res.expiresAt,
      });
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const normalized = normalizePairingCode(inputCode);
    if (normalized.length < 6) {
      setError('Enter the 8-character invite code or scan your partner’s QR code.');
      codeInputRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      const idResult = await ensureIdentity('Partner B');
      if (!idResult) {
        setBusy(false);
        return;
      }
      const res = await api.joinPairing(normalized);
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send join request.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinWithPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = inputPasskey.trim();
    if (trimmed.length < 6) {
      setError('Enter the 6+ character shared room passkey.');
      passkeyInputRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      const idResult = await ensureIdentity('Partner B');
      if (!idResult) {
        setBusy(false);
        return;
      }
      const res = await api.joinPairingByPasskey(trimmed);
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect with passkey.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!snapshot || !privateKey || !room || !room.partner) return;
    setError(null);
    setBusy(true);
    try {
      triggerHaptic(14);
      const wrapped = await createWrappedRoomKeysForPairing(
        privateKey,
        snapshot.user.publicKeyJwk,
        room.partner.publicKeyJwk,
      );
      await storeRoomKey(room.id, wrapped.roomKey);
      const res = await api.approvePairing({
        roomId: room.id,
        wrappedRoomKeyForSelf: wrapped.wrappedRoomKeyForSelf,
        wrappedRoomKeyForPartner: wrapped.wrappedRoomKeyForPartner,
        keySenderPublicJwk: snapshot.user.publicKeyJwk,
      });
      await storePendingInvite(null);
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve pairing.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPending = async (redirectPath?: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.unpair();
      setCreatedCode(null);
      setQrDataUrl(null);
      setExpiresAt(null);
      setCreatedPasskeyDisplay(null);
      await storePendingInvite(null);
      onUpdated(res);
      if (redirectPath) {
        onNavigateRoute(redirectPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel request.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!createdCode) return;
    try {
      await navigator.clipboard.writeText(formatPairingCodeDisplay(createdCode));
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const directInviteUrl = createdCode
    ? `${window.location.origin}/join/${formatPairingCodeDisplay(createdCode)}`
    : '';

  const handleCopyLink = async () => {
    if (!directInviteUrl) return;
    try {
      await navigator.clipboard.writeText(directInviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleCopyPasskey = async () => {
    if (!createdPasskeyDisplay) return;
    try {
      await navigator.clipboard.writeText(createdPasskeyDisplay);
      setCopiedPasskey(true);
      setTimeout(() => setCopiedPasskey(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleShareInvite = async () => {
    if (!createdCode || !directInviteUrl) return;
    triggerHaptic(8);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join my private OnlyUs room',
          text: `Use invite code ${formatPairingCodeDisplay(createdCode)} to connect with me on OnlyUs.`,
          url: directInviteUrl,
        });
        return;
      } catch {
        // User cancelled native share sheet or unsupported payload; fallback to copy link
      }
    }
    await handleCopyLink();
  };

  const joinRouteTabs: Array<{
    id: JoinRouteMode;
    path: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'join-code', path: '/join', label: 'Code / QR', icon: QrCode },
    { id: 'passkey', path: '/join/passkey', label: 'Passkey', icon: Fingerprint },
  ];

  const isCreateFlow = room ? room.role === 'creator' : routePage === 'create';
  const activeStep = room ? 3 : formStep === 'name' ? 1 : 2;
  const resolvedDisplayName = displayName.trim() || snapshot?.user.displayName || (isCreateFlow ? 'Partner A' : 'Partner B');

  return (
    <div
      data-testid={isCreateFlow ? 'create-room-page' : 'join-room-page'}
      className="min-h-screen overflow-x-hidden bg-[#FAF9F7] px-3.5 py-4 text-[#161413] dark:bg-[#09090B] dark:text-[#F5F5F7] sm:px-6 sm:py-10"
    >
      <div className="mx-auto w-full max-w-5xl min-w-0">
        {/* Top Wordmark + Route Switcher */}
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E9E6E1] pb-3 dark:border-white/[0.08] sm:mb-6 sm:gap-3 sm:pb-4 lg:mb-10">
          <div className="flex items-baseline gap-2.5">
            <button
              type="button"
              onClick={() => onNavigateRoute('/')}
              className="cursor-pointer font-display text-2xl font-semibold tracking-tight"
            >
              OnlyUs<span className="text-[#B83B52] dark:text-[#F4607E]">.</span>
            </button>
            <span className="rounded-md bg-[#F3F0EC] px-2 py-0.5 font-mono text-[11px] font-medium text-[#66615C] dark:bg-white/[0.07] dark:text-[#9898A2]">
              {isCreateFlow ? '/create' : joinMode === 'passkey' ? '/join/passkey' : '/join'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {!room && (
              <button
                type="button"
                data-testid={isCreateFlow ? 'switch-to-join-route' : 'switch-to-create-route'}
                onClick={() => {
                  triggerHaptic(6);
                  onNavigateRoute(isCreateFlow ? '/join' : '/create');
                }}
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#B83B52]/30 bg-[#B83B52]/[0.06] px-3 text-xs font-semibold text-[#B83B52] transition-colors hover:bg-[#B83B52]/[0.12] dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.1] dark:text-[#F4607E] dark:hover:bg-[#F4607E]/[0.18]"
              >
                {isCreateFlow ? (
                  <>
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Join a room</span>
                  </>
                ) : (
                  <>
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>Create a room</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigateRoute('/')}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E9E6E1] bg-white px-3 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#121216] dark:text-[#F5F5F7] dark:hover:bg-[#19191F]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Overview</span>
            </button>
          </div>
        </header>

        <div className="grid min-w-0 gap-6 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* Editorial Side Panel */}
          <aside className="order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-5">
            <div className="overflow-hidden rounded-2xl border border-[#E9E6E1] bg-gradient-to-br from-[#F3EFE9] via-[#EBE4DC] to-[#E2D8CE] dark:border-white/[0.09] dark:from-[#16161B] dark:to-[#0F0F13]">
              <div className="aspect-[4/3] w-full overflow-hidden lg:aspect-[3/4]">
                <img
                  src="/assets/aistudio/6081183da1349dcc6709ced92e8c4dfa_61aaf8a9.jpg"
                  alt="Couple standing close holding hands in warm film light"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex items-center justify-between border-t border-[#E9E6E1]/80 bg-white/80 px-4 py-3 text-xs text-[#66615C] backdrop-blur-sm dark:border-white/[0.08] dark:bg-[#121216]/90 dark:text-[#9898A2]">
                <span>{isCreateFlow ? 'Host a private 1:1 room' : 'Join your partner'}</span>
                <span className="font-mono text-[11px]">AES-256-GCM</span>
              </div>
            </div>

            <ol className="divide-y divide-[#E9E6E1] border-t border-[#E9E6E1] text-xs dark:divide-white/[0.08] dark:border-white/[0.08]">
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">01</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">Enter your name</p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    Pick the name your partner sees when connecting — no email or password needed.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">02</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">
                    {isCreateFlow ? 'Create invite + optional passkey' : 'Send join request'}
                  </p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    {isCreateFlow
                      ? 'Generate a code, QR, or link—with an optional passkey phrase underneath.'
                      : 'Enter the invite code, scan their QR, or type their shared passkey.'}
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">03</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">One-tap approval</p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    When your partner requests to join, tap Approve and you both enter immediately.
                  </p>
                </div>
              </li>
            </ol>
          </aside>

          {/* Primary Dedicated Stepped Card */}
          <section className="animate-fade-up order-1 min-w-0 w-full rounded-2xl border border-[#E9E6E1] bg-white p-4 shadow-xs dark:border-white/[0.09] dark:bg-[#121216] sm:rounded-3xl sm:p-8 lg:order-2 lg:col-span-7">
            {/* Step Progress Header */}
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#B83B52] dark:text-[#F4607E]">
                {isCreateFlow ? 'Create Room' : 'Join Room'} · Step {activeStep} of 3
              </span>
              <div className="flex items-center gap-1.5" aria-hidden="true">
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={`h-1.5 rounded-full transition-all ${
                      step <= activeStep
                        ? 'w-6 bg-[#B83B52] dark:bg-[#F4607E]'
                        : 'w-2 bg-[#E9E6E1] dark:bg-white/[0.12]'
                    }`}
                  />
                ))}
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <AnimatePresence mode="wait">
              {/* STEP 3A: CREATOR PENDING / INCOMING JOIN REQUEST */}
              {room && room.status === 'pending' && room.role === 'creator' ? (
                <motion.div
                  key="step-creator-pending"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="mt-3 space-y-4 sm:mt-4 sm:space-y-5"
                >
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                      {room.partner ? 'Partner join request' : 'Invite your partner'}
                    </h1>
                    <p className="mt-1 text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2] sm:mt-1.5 sm:text-sm">
                      {room.partner
                        ? 'Review the request below and tap Approve to open your private room together.'
                        : 'Share your invite code, QR, or link. Their join request will appear right here.'}
                    </p>
                  </div>

                  {room.partner ? (
                    <div
                      data-testid="creator-approval-card"
                      className="rounded-2xl border border-[#B83B52]/35 bg-[#B83B52]/[0.05] p-4 dark:border-[#F4607E]/35 dark:bg-[#F4607E]/[0.08] sm:p-5"
                    >
                      <div className="flex items-start gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#B83B52] text-white dark:bg-[#F4607E] dark:text-[#09090B]">
                          <UserCheck className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-base font-semibold text-[#161413] dark:text-[#F5F5F7]">
                            {room.partner.displayName} wants to join
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                            Once you approve, both of you enter your encrypted room immediately.
                          </p>
                        </div>
                      </div>
                      <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleApprove}
                          data-testid="approve-join-btn"
                          className="min-h-[48px] flex-1 cursor-pointer rounded-xl bg-[#161413] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                        >
                          {busy ? 'Opening room...' : 'Approve & Enter Room'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCancelPending()}
                          className="min-h-[48px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-3.5 sm:space-y-4">
                      {createdCode ? (
                        <div
                          data-testid="creator-invite-card"
                          className="flex w-full min-w-0 flex-col items-center overflow-hidden rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7] p-4 text-center dark:border-white/[0.08] dark:bg-[#0D0D11] sm:p-5"
                        >
                          {qrDataUrl && (
                            <div className="rounded-2xl border border-[#E9E6E1] bg-white p-2.5 shadow-2xs dark:border-white/[0.12]">
                              <img
                                src={qrDataUrl}
                                alt="Pairing QR code"
                                className="h-36 w-36 rounded-lg sm:h-44 sm:w-44"
                              />
                            </div>
                          )}

                          <div className="mt-3.5 inline-flex items-center gap-2 rounded-full border border-[#B83B52]/20 bg-[#B83B52]/[0.06] px-3 py-1 text-[11px] font-medium text-[#B83B52] dark:border-[#F4607E]/25 dark:bg-[#F4607E]/[0.1] dark:text-[#F4607E]">
                            <span className="relative flex h-2 w-2">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-75" />
                              <span className="relative inline-flex h-2 w-2 rounded-full bg-current" />
                            </span>
                            <span>Waiting for partner to scan or enter code</span>
                          </div>

                          {/* Code Pill */}
                          <div className="mt-3 flex w-full items-center justify-between gap-2 rounded-xl border border-[#E9E6E1] bg-white px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#141418]">
                            <div className="min-w-0 text-left">
                              <p className="text-[10px] font-medium uppercase tracking-wider text-[#66615C] dark:text-[#9898A2]">
                                Invite code
                              </p>
                              <span
                                data-testid="pairing-code-display"
                                className="block font-mono text-xl font-semibold tracking-wider text-[#161413] dark:text-[#F5F5F7] sm:text-2xl"
                              >
                                {formatPairingCodeDisplay(createdCode)}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              aria-label="Copy pairing code"
                              className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#E9E6E1] bg-[#FAF9F7] px-3 text-xs font-semibold text-[#161413] transition-colors hover:bg-[#EFECE7] dark:border-white/[0.1] dark:bg-[#1E1E26] dark:text-[#F5F5F7]"
                            >
                              {copiedCode ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-[#B83B52] dark:text-[#F4607E]" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>

                          {/* Direct Link Pill */}
                          <div className="mt-2.5 flex w-full items-center gap-2 rounded-xl border border-[#E9E6E1] bg-white px-3 py-2 text-left dark:border-white/[0.08] dark:bg-[#141418]">
                            <Link2 className="h-3.5 w-3.5 shrink-0 text-[#66615C] dark:text-[#9898A2]" />
                            <span
                              data-testid="direct-invite-link"
                              className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#66615C] dark:text-[#9898A2]"
                            >
                              {directInviteUrl}
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyLink}
                              className="min-h-[32px] shrink-0 cursor-pointer rounded-lg bg-[#FAF9F7] px-2.5 text-[11px] font-semibold text-[#161413] hover:bg-[#EFECE7] dark:bg-white/[0.08] dark:text-[#F5F5F7] dark:hover:bg-white/[0.15]"
                            >
                              {copiedLink ? 'Copied' : 'Copy link'}
                            </button>
                          </div>

                          {createdPasskeyDisplay && (
                            <div className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl border border-[#B83B52]/25 bg-[#B83B52]/[0.05] px-3 py-2 text-left dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.08]">
                              <div className="flex min-w-0 items-center gap-2">
                                <Fingerprint className="h-3.5 w-3.5 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                                <span className="truncate font-mono text-xs font-medium text-[#161413] dark:text-[#F5F5F7]">
                                  Passkey: {createdPasskeyDisplay}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={handleCopyPasskey}
                                className="min-h-[30px] shrink-0 cursor-pointer rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#161413] dark:bg-[#19191F] dark:text-[#F5F5F7]"
                              >
                                {copiedPasskey ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          )}

                          {/* Primary Mobile Share Action + Expiry */}
                          <button
                            type="button"
                            onClick={() => void handleShareInvite()}
                            className="mt-3 flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#161413] px-4 text-xs font-semibold text-white transition-transform active:scale-[0.99] hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            <span>{copiedLink ? 'Invite link copied' : 'Share invite with partner'}</span>
                          </button>

                          {remainingText && (
                            <p className="mt-2.5 font-mono text-[11px] tabular-nums text-[#66615C] dark:text-[#9898A2]">
                              Expires in {remainingText}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] p-4 text-sm text-[#66615C] dark:border-white/[0.08] dark:bg-[#0D0D11] dark:text-[#9898A2]">
                          Waiting for your partner to join with your code{remainingText ? ` (expires in ${remainingText})` : ''}.
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCreateConnection()}
                          className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E6E1] px-3.5 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:text-[#F5F5F7] dark:hover:bg-[#19191F] sm:text-sm"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>New code</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCancelPending('/join')}
                          className="min-h-[42px] cursor-pointer rounded-xl px-3 text-xs font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7] sm:text-sm"
                        >
                          Join a room instead
                        </button>
                      </div>
                    </div>
                  )}
                </motion.div>
              ) : room && room.status === 'pending' && room.role === 'partner' ? (
                /* STEP 3B: PARTNER WAITING FOR CREATOR APPROVAL (NO EXTRA CONFIRM STEP!) */
                <motion.div
                  key="step-partner-waiting"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="mt-4 space-y-5"
                >
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                      Waiting for approval
                    </h1>
                    <p className="mt-1.5 text-sm text-[#66615C] dark:text-[#9898A2]">
                      Your join request is sitting on {room.partner?.displayName || 'your partner'}’s screen.
                    </p>
                  </div>

                  <div
                    data-testid="partner-waiting-card"
                    className="rounded-2xl border border-[#B83B52]/25 bg-[#FAF9F7] p-5 dark:border-[#F4607E]/25 dark:bg-[#0D0D11]"
                  >
                    <div className="flex items-center gap-3">
                      <span className="relative flex h-3 w-3 shrink-0">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#B83B52] opacity-75 dark:bg-[#F4607E]" />
                        <span className="relative inline-flex h-3 w-3 rounded-full bg-[#B83B52] dark:bg-[#F4607E]" />
                      </span>
                      <p className="text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]">
                        Waiting for {room.partner?.displayName || 'your partner'} to tap Approve...
                      </p>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                      As soon as they accept your request, this page opens your private room automatically.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCancelPending()}
                      className="mt-4 min-h-[44px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7]"
                    >
                      Cancel request
                    </button>
                  </div>
                </motion.div>
              ) : formStep === 'name' ? (
                /* STEP 1: DEDICATED NAME SCREEN (CLEAN & FOCUSED) */
                <motion.form
                  key="step-name"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  onSubmit={handleCompleteNameStep}
                  data-testid="pairing-step-name"
                  className="mt-4 space-y-5"
                >
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                      {isCreateFlow ? 'First, what’s your name?' : 'What’s your name?'}
                    </h1>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#66615C] dark:text-[#9898A2]">
                      {isCreateFlow
                        ? 'Your partner sees this name when you invite them. Next, you’ll create your room.'
                        : 'Your partner will see this name on their approval request.'}
                    </p>
                  </div>

                  {!isCreateFlow && prefillCode && (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-[#B83B52]/25 bg-[#B83B52]/[0.06] px-3 py-2 text-xs font-medium text-[#B83B52] dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.08] dark:text-[#F4607E]">
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Invite code ready: {prefillCode}</span>
                    </div>
                  )}

                  <div className="space-y-4 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/70 p-5 dark:border-white/[0.08] dark:bg-[#16161B]">
                    <div>
                      <label
                        htmlFor="quick-display-name"
                        className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#66615C] dark:text-[#9898A2]"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <User className="h-3.5 w-3.5" />
                          <span>Your name</span>
                        </span>
                        <span className="font-normal">Optional</span>
                      </label>
                      <input
                        ref={nameInputRef}
                        id="quick-display-name"
                        type="text"
                        maxLength={60}
                        value={displayName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDisplayName(val);
                          try {
                            window.sessionStorage.setItem(DRAFT_NAME_STORAGE_KEY, val);
                          } catch {
                            // Ignore storage errors
                          }
                          if (error) setError(null);
                        }}
                        placeholder={isCreateFlow ? 'e.g. Maya' : 'e.g. Liam'}
                        className="min-h-[48px] w-full rounded-xl border border-[#E9E6E1] bg-white px-4 text-base text-[#161413] outline-none transition-colors focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#0D0D11] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                      />
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#66615C] dark:text-[#9898A2]">
                      <input
                        ref={adultCheckRef}
                        id="quick-adult-check"
                        type="checkbox"
                        checked={adultConfirmed}
                        onChange={(e) => {
                          setAdultConfirmed(e.target.checked);
                          if (error) setError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-[#D4CFC8] accent-[#B83B52] dark:accent-[#F4607E]"
                      />
                      <span>I confirm I am 18+ and sharing privately with a consenting adult partner.</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    data-testid="step-name-continue"
                    className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/50 px-4 py-3 text-xs dark:border-white/[0.08] dark:bg-[#141418]">
                    <span className="text-[#66615C] dark:text-[#9898A2]">
                      {isCreateFlow
                        ? 'Already got an invite or passkey?'
                        : 'Want to start a brand-new room?'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateRoute(isCreateFlow ? '/join' : '/create')}
                      className="inline-flex cursor-pointer items-center gap-1 font-semibold text-[#B83B52] hover:underline dark:text-[#F4607E]"
                    >
                      <span>{isCreateFlow ? 'Go to Join page' : 'Go to Create page'}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.form>
              ) : isCreateFlow ? (
                /* STEP 2A: CREATE PAGE WITH PASSKEY OPTION BELOW (NO PASSWORD) */
                <motion.form
                  key="step-create-connect"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  onSubmit={handleCreateConnection}
                  data-testid="pairing-panel-create"
                  className="mt-4 space-y-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                        Create your room
                      </h1>
                      <p className="mt-1.5 text-sm text-[#66615C] dark:text-[#9898A2]">
                        Creates an invite code, QR, and direct link for <span className="font-medium text-[#161413] dark:text-[#F5F5F7]">{resolvedDisplayName}</span>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateRoute(buildUnpairedStepUrl('/create', 'name', routeLocation));
                        setFormStep('name');
                      }}
                      className="cursor-pointer rounded-lg border border-[#E9E6E1] bg-[#FAF9F7] px-2.5 py-1 text-xs font-medium text-[#66615C] hover:text-[#161413] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
                    >
                      Edit name
                    </button>
                  </div>

                  {/* Primary Create Action */}
                  <button
                    type="submit"
                    disabled={busy}
                    data-testid="create-room-submit"
                    className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#161413] px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                  >
                    <QrCode className="h-4 w-4" />
                    <span>{busy ? 'Creating Room...' : 'Create Room & Get Invite'}</span>
                  </button>

                  {/* Passkey Option Cleanly Underneath */}
                  <div className="rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/70 p-4 dark:border-white/[0.08] dark:bg-[#16161B]">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Fingerprint className="h-4 w-4 text-[#B83B52] dark:text-[#F4607E]" />
                        <div>
                          <p className="text-xs font-semibold text-[#161413] dark:text-[#F5F5F7]">
                            Optional room passkey
                          </p>
                          <p className="text-[11px] text-[#66615C] dark:text-[#9898A2]">
                            Let your partner join by typing a secret phrase
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="toggle-passkey-option"
                        onClick={() => {
                          triggerHaptic(6);
                          setShowPasskeyOption((v) => !v);
                        }}
                        className="cursor-pointer rounded-lg border border-[#E9E6E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#1F1F26] dark:text-[#F5F5F7]"
                      >
                        {showPasskeyOption ? 'Hide' : 'Add passkey'}
                      </button>
                    </div>

                    {showPasskeyOption && (
                      <div className="mt-3.5 space-y-2 border-t border-[#E9E6E1] pt-3.5 dark:border-white/[0.08]">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="create-room-passkey"
                            className="text-xs font-medium text-[#66615C] dark:text-[#9898A2]"
                          >
                            Passkey phrase (6+ characters)
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(6);
                              setCreatePasskey(generateReadablePasskey());
                              if (error) setError(null);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#B83B52] hover:underline dark:text-[#F4607E]"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>Generate phrase</span>
                          </button>
                        </div>
                        <input
                          id="create-room-passkey"
                          type="text"
                          maxLength={64}
                          value={createPasskey}
                          onChange={(e) => {
                            setCreatePasskey(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="e.g. Velvet-Moon-248"
                          className="min-h-[46px] w-full rounded-xl border border-[#E9E6E1] bg-white px-3.5 font-mono text-sm text-[#161413] outline-none transition-colors focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#0D0D11] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                        />
                      </div>
                    )}
                  </div>
                </motion.form>
              ) : (
                /* STEP 2B: JOIN PAGE (/join OR /join/passkey) */
                <motion.div
                  key="step-join-connect"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="mt-4 space-y-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                        {joinMode === 'passkey' ? 'Join with passkey' : 'Join with code or QR'}
                      </h1>
                      <p className="mt-1.5 text-sm text-[#66615C] dark:text-[#9898A2]">
                        Connecting as <span className="font-medium text-[#161413] dark:text-[#F5F5F7]">{resolvedDisplayName}</span>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateRoute(
                          buildUnpairedStepUrl(
                            joinMode === 'passkey' ? '/join/passkey' : '/join',
                            'name',
                            routeLocation,
                          ),
                        );
                        setFormStep('name');
                      }}
                      className="cursor-pointer rounded-lg border border-[#E9E6E1] bg-[#FAF9F7] px-2.5 py-1 text-xs font-medium text-[#66615C] hover:text-[#161413] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
                    >
                      Edit name
                    </button>
                  </div>

                  {/* Clean 2-Route Switcher (/join vs /join/passkey) */}
                  <nav
                    aria-label="Join methods"
                    className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7] p-1.5 dark:border-white/[0.08] dark:bg-[#0D0D11]"
                  >
                    {joinRouteTabs.map((tab) => {
                      const Icon = tab.icon;
                      const active = joinMode === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          data-testid={`pairing-mode-${tab.id}`}
                          onClick={() => {
                            triggerHaptic(6);
                            onNavigateRoute(
                              buildUnpairedStepUrl(
                                tab.path as '/join' | '/join/passkey',
                                'connect',
                                routeLocation,
                              ),
                            );
                          }}
                          className={`relative flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                            active
                              ? 'text-[#161413] dark:text-[#09090B]'
                              : 'text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="join-route-pill"
                              transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                              className="absolute inset-0 rounded-xl bg-white shadow-xs dark:bg-[#F5F5F7]"
                            />
                          )}
                          <span className="relative z-10 inline-flex items-center gap-1.5">
                            <Icon className="h-3.5 w-3.5" />
                            <span>{tab.label}</span>
                          </span>
                        </button>
                      );
                    })}
                  </nav>

                  {joinMode === 'join-code' ? (
                    <form
                      onSubmit={handleJoinWithCode}
                      data-testid="pairing-panel-join-code"
                      className="space-y-4 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/70 p-5 dark:border-white/[0.08] dark:bg-[#16161B]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="pairing-code-input"
                          className="text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]"
                        >
                          Enter code or invite link
                        </label>
                        <button
                          type="button"
                          onClick={() => setScannerOpen(true)}
                          data-testid="open-qr-scanner"
                          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E9E6E1] bg-white px-3 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#1F1F26] dark:text-[#F5F5F7] dark:hover:bg-[#282832]"
                        >
                          <ScanLine className="h-3.5 w-3.5 text-[#B83B52] dark:text-[#F4607E]" />
                          <span>Scan QR</span>
                        </button>
                      </div>

                      <input
                        ref={codeInputRef}
                        id="pairing-code-input"
                        type="text"
                        maxLength={256}
                        value={inputCode}
                        onChange={(e) => {
                          setInputCode(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="XXXX-XXXX or link"
                        className="min-h-[48px] w-full rounded-xl border border-[#E9E6E1] bg-white px-4 font-mono text-base uppercase tracking-wider text-[#161413] outline-none transition-colors focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#0D0D11] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                      />

                      <button
                        type="submit"
                        disabled={busy}
                        data-testid="join-code-submit"
                        className="min-h-[48px] w-full cursor-pointer rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                      >
                        {busy ? 'Sending request...' : 'Send Join Request'}
                      </button>
                    </form>
                  ) : (
                    <form
                      onSubmit={handleJoinWithPasskey}
                      data-testid="pairing-panel-passkey"
                      className="space-y-4 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/70 p-5 dark:border-white/[0.08] dark:bg-[#16161B]"
                    >
                      <div>
                        <label
                          htmlFor="passkey-phrase-input"
                          className="mb-1.5 block text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]"
                        >
                          Enter room passkey phrase
                        </label>
                        <div className="relative">
                          <input
                            ref={passkeyInputRef}
                            id="passkey-phrase-input"
                            type={showPasskey ? 'text' : 'password'}
                            maxLength={128}
                            value={inputPasskey}
                            onChange={(e) => {
                              setInputPasskey(e.target.value);
                              if (error) setError(null);
                            }}
                            placeholder="e.g. Velvet-Moon-248"
                            className="min-h-[48px] w-full rounded-xl border border-[#E9E6E1] bg-white pl-3.5 pr-11 font-mono text-sm text-[#161413] outline-none transition-colors focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#0D0D11] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPasskey((s) => !s)}
                            aria-label={showPasskey ? 'Hide passkey' : 'Show passkey'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
                          >
                            {showPasskey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={busy}
                        data-testid="join-passkey-submit"
                        className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                      >
                        <Fingerprint className="h-4 w-4" />
                        <span>{busy ? 'Sending request...' : 'Request to Join with Passkey'}</span>
                      </button>
                    </form>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mt-6 flex items-start gap-2.5 border-t border-[#E9E6E1] pt-5 text-xs text-[#66615C] dark:border-white/[0.08] dark:text-[#9898A2]">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
              <span>
                Only two paired devices can access this room. No public search or third-party access exists.
              </span>
            </div>
          </section>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetectedCode={(detected) => {
          setInputCode(detected);
          setScannerOpen(false);
        }}
      />
    </div>
  );
};
