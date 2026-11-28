import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Link2,
  Lock,
  QrCode,
  RefreshCw,
  ScanLine,
  Shield,
  UserCheck,
} from 'lucide-react';
import { ApiError, api, setInMemoryAuthToken } from '../lib/api';
import {
  createWrappedRoomKeysForPairing,
  generateDeviceIdentity,
  getPendingInvite,
  storeDeviceToken,
  storePendingInvite,
  storePrivateKeyForUser,
  storeRoomKey,
} from '../lib/crypto';
import {
  extractJoinCodeFromLocation,
  formatPairingCodeDisplay,
  normalizePairingCode,
} from '../lib/validation';
import type { UserSnapshot } from '../types';
import { QrScannerModal } from './QrScannerModal';

interface PairingViewProps {
  snapshot: UserSnapshot | null;
  privateKey: CryptoKey | null;
  onAuthenticated: (snapshot: UserSnapshot, privateKey: CryptoKey) => void;
  onUpdated: (snapshot: UserSnapshot) => void;
  onBackToOverview?: () => void;
  focusCodeOnMount?: boolean;
}

function getDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android Chrome';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Safari';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  return 'Web Browser';
}

export const PairingView: React.FC<PairingViewProps> = ({
  snapshot,
  privateKey,
  onAuthenticated,
  onUpdated,
  onBackToOverview,
  focusCodeOnMount = false,
}) => {
  const [displayName, setDisplayName] = useState(snapshot?.user.displayName ?? '');
  const [adultConfirmed, setAdultConfirmed] = useState(true);
  const [createPassword, setCreatePassword] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [showJoinPassword, setShowJoinPassword] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(snapshot?.room?.codeExpiresAt ?? null);
  const [inputCode, setInputCode] = useState<string>(() =>
    typeof window !== 'undefined' ? extractJoinCodeFromLocation(window.location.href) : '',
  );
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remainingText, setRemainingText] = useState<string>('');

  const adultCheckRef = useRef<HTMLInputElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const joinPwdInputRef = useRef<HTMLInputElement | null>(null);

  const room = snapshot?.room ?? null;

  useEffect(() => {
    if (focusCodeOnMount && !room) {
      window.setTimeout(() => {
        codeInputRef.current?.focus();
      }, 120);
    }
  }, [focusCodeOnMount, room]);

  // Restore saved pending code & QR across reloads so creator never loses their active code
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
    createdNew: boolean;
  } | null> => {
    if (snapshot && privateKey) {
      return { snap: snapshot, privKey: privateKey, createdNew: false };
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

    const resolvedName = displayName.trim() || fallbackName;
    const identity = await generateDeviceIdentity();
    const res = await api.quickStart({
      displayName: resolvedName,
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

    return {
      snap: baseSnap,
      privKey: identity.privateKey,
      createdNew: true,
    };
  };

  const handleCreateConnection = async () => {
    setError(null);
    const trimmedPwd = createPassword.trim();
    if (trimmedPwd && trimmedPwd.length < 4) {
      setError('Room password must be at least 4 characters (or leave blank).');
      return;
    }

    setBusy(true);
    try {
      const idResult = await ensureIdentity('Partner A');
      if (!idResult) {
        setBusy(false);
        return;
      }
      const res = await api.createPairing(trimmedPwd || undefined);
      setCreatedCode(res.code);
      setQrDataUrl(res.qrDataUrl);
      setExpiresAt(res.expiresAt);
      await storePendingInvite({
        roomId: res.roomId,
        code: res.code,
        qrDataUrl: res.qrDataUrl,
        expiresAt: res.expiresAt,
      });
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create connection.');
    } finally {
      setBusy(false);
    }
  };

  const submitJoinWithCode = async (rawCode: string, pwd?: string) => {
    setError(null);
    const normalized = normalizePairingCode(rawCode);
    if (normalized.length < 6) {
      setError('Enter the 8-character pairing code from your partner.');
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
      const res = await api.joinPairing(normalized, pwd?.trim() || undefined);
      onUpdated(res);
    } catch (err) {
      if (err instanceof ApiError && err.requiresPassword) {
        setShowJoinPassword(true);
        window.setTimeout(() => joinPwdInputRef.current?.focus(), 60);
      }
      setError(err instanceof Error ? err.message : 'Could not join connection.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitJoinWithCode(inputCode, joinPassword);
  };

  const handleApprove = async () => {
    if (!snapshot || !privateKey || !room || !room.partner) return;
    setError(null);
    setBusy(true);
    try {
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

  const handleConfirm = async () => {
    if (!room) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.confirmPairing(room.id);
      onUpdated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm pairing.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPending = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.unpair();
      setCreatedCode(null);
      setQrDataUrl(null);
      setExpiresAt(null);
      await storePendingInvite(null);
      onUpdated(res);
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
    ? `${window.location.origin}/?code=${formatPairingCodeDisplay(createdCode)}`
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

  const activeStep = !room ? 1 : room.status === 'pending' && !room.partner && !room.approved ? 2 : 3;

  return (
    <div className="min-h-screen bg-[#FAF9F7] px-4 py-6 text-[#161413] dark:bg-[#09090B] dark:text-[#F5F5F7] sm:py-10">
      <div className="mx-auto max-w-5xl">
        {/* Top Wordmark */}
        <header className="mb-6 flex items-center justify-between gap-4 border-b border-[#E9E6E1] pb-4 dark:border-white/[0.08] lg:mb-10">
          <div className="flex items-baseline gap-2.5">
            <span className="font-display text-2xl font-semibold tracking-tight">
              OnlyUs<span className="text-[#B83B52] dark:text-[#F4607E]">.</span>
            </span>
            <span className="text-xs text-[#66615C] dark:text-[#9898A2]">
              {snapshot ? `Device: ${snapshot.user.displayName}` : 'Only between us.'}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden font-mono text-[11px] text-[#66615C] dark:text-[#9898A2] sm:inline">
              End-to-End Encrypted · 1:1
            </span>
            {onBackToOverview && (
              <button
                type="button"
                onClick={onBackToOverview}
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E9E6E1] bg-white px-3 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#121216] dark:text-[#F5F5F7] dark:hover:bg-[#19191F]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Overview</span>
              </button>
            )}
          </div>
        </header>

        <div className="grid gap-8 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* Desktop Editorial Panel */}
          <aside className="order-2 space-y-6 lg:order-1 lg:col-span-5">
            <div className="overflow-hidden rounded-2xl border border-[#E9E6E1] bg-gradient-to-br from-[#F3EFE9] via-[#EBE4DC] to-[#E2D8CE] dark:border-white/[0.09] dark:from-[#16161B] dark:to-[#0F0F13]">
              <div className="aspect-[4/3] w-full overflow-hidden lg:aspect-[3/4]">
                <img
                  src="/src/assets/images/pairing_editorial_still_1795812532801.jpg"
                  alt="Warm sunlit still life of two ceramic vessels side by side"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex items-center justify-between border-t border-[#E9E6E1]/80 bg-white/80 px-4 py-3 text-xs text-[#66615C] backdrop-blur-sm dark:border-white/[0.08] dark:bg-[#121216]/90 dark:text-[#9898A2]">
                <span>Two paired keys, one private room</span>
                <span className="font-mono text-[11px]">AES-256-GCM</span>
              </div>
            </div>

            <ol className="divide-y divide-[#E9E6E1] border-t border-[#E9E6E1] text-xs dark:divide-white/[0.08] dark:border-white/[0.08]">
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">01</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">Create, link, or scan QR</p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    No account or name required. Share a direct invite link or scan your partner&apos;s QR code.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">02</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">Optional room password lock</p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    Protect your room with a shared password verified securely before opening.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 py-3">
                <span className="font-mono text-[11px] text-[#B83B52] dark:text-[#F4607E]">03</span>
                <div>
                  <p className="font-medium text-[#161413] dark:text-[#F5F5F7]">Photos, instant camera &amp; chat</p>
                  <p className="mt-0.5 text-[#66615C] dark:text-[#9898A2]">
                    Send batches, snap mirrored shots live, and message privately in real time.
                  </p>
                </div>
              </li>
            </ol>
          </aside>

          {/* Primary Pairing Card */}
          <section className="animate-fade-up order-1 rounded-3xl border border-[#E9E6E1] bg-white p-6 shadow-xs dark:border-white/[0.09] dark:bg-[#121216] sm:p-8 lg:order-2 lg:col-span-7">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#B83B52] dark:text-[#F4607E]">
                Step {activeStep} of 3
              </span>
              <div className="flex items-center gap-1.5" aria-hidden="true">
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={`h-1.5 rounded-full transition-all ${
                      step <= activeStep
                        ? 'w-5 bg-[#B83B52] dark:bg-[#F4607E]'
                        : 'w-2 bg-[#E9E6E1] dark:bg-white/[0.12]'
                    }`}
                  />
                ))}
              </div>
            </div>

            <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Connect with your partner
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#66615C] dark:text-[#9898A2]">
              No sign-up or email needed. Pair two browsers once and keep your shared room connected.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
              >
                {error}
              </div>
            )}

            {/* Case 1: Creator waiting for partner or partner requested */}
            {room && room.status === 'pending' && room.role === 'creator' ? (
              <div className="mt-6 space-y-5">
                {room.partner ? (
                  <div className="rounded-2xl border border-[#B83B52]/30 bg-[#B83B52]/[0.04] p-4 dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.07]">
                    <div className="flex items-start gap-3">
                      <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                      <div>
                        <p className="text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]">
                          {room.partner.displayName} wants to connect with you
                        </p>
                        <p className="mt-1 text-xs text-[#66615C] dark:text-[#9898A2]">
                          Approve to establish your permanent shared encryption key.
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleApprove}
                        className="min-h-[48px] flex-1 cursor-pointer rounded-xl bg-[#161413] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                      >
                        {busy ? 'Approving...' : 'Approve connection'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleCancelPending}
                        className="min-h-[48px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {createdCode ? (
                      <div className="flex flex-col items-center rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7] p-5 text-center dark:border-white/[0.08] dark:bg-[#0D0D11]">
                        {qrDataUrl && (
                          <img
                            src={qrDataUrl}
                            alt="Pairing QR code"
                            className="h-44 w-44 rounded-xl border border-[#E9E6E1] bg-white p-2 shadow-xs"
                          />
                        )}
                        <p className="mt-4 text-xs font-medium text-[#66615C] dark:text-[#9898A2]">
                          Partner can scan this QR or open your direct link
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <span
                            data-testid="pairing-code-display"
                            className="font-mono text-2xl font-semibold tracking-wider text-[#161413] dark:text-[#F5F5F7]"
                          >
                            {formatPairingCodeDisplay(createdCode)}
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyCode}
                            aria-label="Copy pairing code"
                            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[#E9E6E1] bg-white text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7]"
                          >
                            {copiedCode ? (
                              <Check className="h-4 w-4 text-[#B83B52] dark:text-[#F4607E]" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                        </div>

                        <div className="mt-3 flex w-full max-w-sm items-center gap-2 rounded-xl border border-[#E9E6E1] bg-white px-3 py-2 text-left dark:border-white/[0.08] dark:bg-[#141418]">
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
                            className="shrink-0 cursor-pointer rounded-md bg-[#FAF9F7] px-2.5 py-1 text-[11px] font-semibold text-[#161413] hover:bg-[#EFECE7] dark:bg-white/[0.08] dark:text-[#F5F5F7] dark:hover:bg-white/[0.15]"
                          >
                            {copiedLink ? 'Copied' : 'Copy link'}
                          </button>
                        </div>

                        {remainingText && (
                          <p className="mt-2.5 font-mono text-xs tabular-nums text-[#66615C] dark:text-[#9898A2]">
                            Expires in {remainingText}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] p-4 text-sm text-[#66615C] dark:border-white/[0.08] dark:bg-[#0D0D11] dark:text-[#9898A2]">
                        Waiting for your partner to join with your code{remainingText ? ` (expires in ${remainingText})` : ''}.
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleCreateConnection}
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#E9E6E1] px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:text-[#F5F5F7] dark:hover:bg-[#19191F]"
                      >
                        <RefreshCw className="h-4 w-4" />
                        <span>New code</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleCancelPending}
                        className="min-h-[44px] cursor-pointer rounded-xl px-4 text-sm font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
                      >
                        Enter partner&apos;s code instead
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : room && room.status === 'pending' && room.role === 'partner' ? (
              /* Case 2: Partner joined and waiting for approval or ready to confirm */
              <div className="mt-6 space-y-4">
                {room.approved ? (
                  <div className="rounded-2xl border border-[#B83B52]/30 bg-[#B83B52]/[0.04] p-4 dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.07]">
                    <div className="flex items-start gap-3">
                      <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
                      <div>
                        <p className="text-sm font-semibold text-[#161413] dark:text-[#F5F5F7]">
                          {room.partner?.displayName || 'Your partner'} approved the connection
                        </p>
                        <p className="mt-1 text-xs text-[#66615C] dark:text-[#9898A2]">
                          Confirm to activate your persistent private space.
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleConfirm}
                        className="min-h-[48px] flex-1 cursor-pointer rounded-xl bg-[#161413] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                      >
                        {busy ? 'Activating...' : 'Confirm & enter room'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleCancelPending}
                        className="min-h-[48px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7] p-4 dark:border-white/[0.08] dark:bg-[#0D0D11]">
                    <p className="text-sm font-medium text-[#161413] dark:text-[#F5F5F7]">
                      Waiting for {room.partner?.displayName || 'your partner'} to approve...
                    </p>
                    <p className="mt-1 text-xs text-[#66615C] dark:text-[#9898A2]">
                      This page updates automatically as soon as they approve.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCancelPending}
                      className="mt-4 min-h-[44px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7]"
                    >
                      Cancel request
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Case 3: Ready to create connection or enter/scan pairing code */
              <div className="mt-6 space-y-5">
                {(!snapshot || !privateKey) && (
                  <div className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="quick-display-name"
                        className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#66615C] dark:text-[#9898A2]"
                      >
                        <span>Your name</span>
                        <span className="font-normal">Optional — can be edited later</span>
                      </label>
                      <input
                        id="quick-display-name"
                        type="text"
                        maxLength={60}
                        value={displayName}
                        onChange={(e) => {
                          setDisplayName(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Alex (optional)"
                        className="min-h-[46px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-sm text-[#161413] outline-none transition-colors focus:border-[#B83B52] focus:bg-white dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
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
                )}

                {/* Join by Code, Direct Link, or Live QR Scan */}
                <form onSubmit={handleJoin} className="space-y-3 rounded-2xl border border-[#E9E6E1] bg-[#FAF9F7]/70 p-4 dark:border-white/[0.08] dark:bg-[#16161B]">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pairing-code-input"
                      className="text-sm font-medium text-[#161413] dark:text-[#F5F5F7]"
                    >
                      Join with code, link, or QR
                    </label>
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      data-testid="open-qr-scanner"
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E9E6E1] bg-white px-3 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#1F1F26] dark:text-[#F5F5F7] dark:hover:bg-[#282832]"
                    >
                      <ScanLine className="h-3.5 w-3.5 text-[#B83B52] dark:text-[#F4607E]" />
                      <span>Scan QR</span>
                    </button>
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row">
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
                      placeholder="XXXX-XXXX or paste link"
                      className="min-h-[46px] flex-1 rounded-xl border border-[#E9E6E1] bg-white px-4 font-mono text-sm uppercase tracking-wider text-[#161413] outline-none transition-colors focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#0D0D11] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[46px] shrink-0 cursor-pointer rounded-xl bg-[#161413] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                    >
                      {busy ? 'Joining...' : 'Join room'}
                    </button>
                  </div>

                  {showJoinPassword ? (
                    <div className="pt-1">
                      <label
                        htmlFor="join-room-password"
                        className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#B83B52] dark:text-[#F4607E]"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Room password required</span>
                      </label>
                      <input
                        ref={joinPwdInputRef}
                        id="join-room-password"
                        type="password"
                        value={joinPassword}
                        onChange={(e) => {
                          setJoinPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Enter room password"
                        className="min-h-[44px] w-full rounded-xl border border-[#B83B52]/50 bg-white px-3.5 text-sm text-[#161413] outline-none dark:border-[#F4607E]/50 dark:bg-[#0D0D11] dark:text-[#F5F5F7]"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowJoinPassword(true)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
                    >
                      <Lock className="h-3 w-3" />
                      <span>Room has a password?</span>
                    </button>
                  )}
                </form>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-[#E9E6E1] dark:border-white/[0.08]" />
                  <span className="mx-3 shrink-0 text-xs text-[#66615C] dark:text-[#9898A2]">
                    or start a new private room
                  </span>
                  <div className="flex-grow border-t border-[#E9E6E1] dark:border-white/[0.08]" />
                </div>

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="create-room-password"
                      className="mb-1 flex items-center justify-between text-xs font-medium text-[#66615C] dark:text-[#9898A2]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Lock className="h-3 w-3" />
                        <span>Room password (optional)</span>
                      </span>
                      <span className="font-normal">4+ chars</span>
                    </label>
                    <input
                      id="create-room-password"
                      type="password"
                      value={createPassword}
                      onChange={(e) => {
                        setCreatePassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Leave blank for open invite"
                      className="min-h-[44px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-sm text-[#161413] outline-none transition-colors focus:border-[#B83B52] focus:bg-white dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:focus:border-[#F4607E]"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCreateConnection}
                    className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E9E6E1] bg-white px-4 text-sm font-semibold text-[#161413] transition-colors hover:bg-[#F3F0EC] disabled:opacity-50 dark:border-white/[0.12] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
                  >
                    <QrCode className="h-4 w-4 text-[#B83B52] dark:text-[#F4607E]" />
                    <span>{busy ? 'Please wait...' : 'Create connection & QR'}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="mt-6 flex items-start gap-2.5 border-t border-[#E9E6E1] pt-5 text-xs text-[#66615C] dark:border-white/[0.08] dark:text-[#9898A2]">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />
              <span>
                No public directory or user search exists. Only two paired devices can access this room.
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
