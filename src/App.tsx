import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { AppLayout } from './components/AppLayout';
import { CameraCaptureView } from './components/CameraCaptureView';
import { ChatView } from './components/ChatView';
import { HomeView } from './components/HomeView';
import { InboxView } from './components/InboxView';
import { LandingPage } from './components/LandingPage';
import { PairingView } from './components/PairingView';
import { PhotoGalleryView } from './components/PhotoGalleryView';
import { PhotoViewerModal } from './components/PhotoViewerModal';
import { RoomLockScreen } from './components/RoomLockScreen';
import { SendPhotosView } from './components/SendPhotosView';
import { SettingsView } from './components/SettingsView';
import { api, setInMemoryAuthToken } from './lib/api';
import {
  encryptBytesWithRoomKey,
  getStoredDeviceToken,
  getStoredPrivateKey,
  getStoredRoomKey,
  packEncryptedPhotoFrame,
  preparePhotoForUpload,
  storeRoomKey,
  unwrapRoomKey,
} from './lib/crypto';
import { RealtimeClient } from './lib/realtime';
import {
  type CameraPreferences,
  readCameraPreferences,
  writeCameraPreferences,
} from './lib/cameraSettings';
import { type LiveBatchStatus, LiveCameraBatchQueue } from './lib/liveCameraQueue';
import { packLivePhotoContainer } from './lib/livePhoto';
import {
  buildBrowserNotificationPayload,
  type BrowserNotificationPermission,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from './lib/notifications';
import { buildPairedRouteUrl, parsePairedRoute } from './lib/routing';
import {
  type AppThemeId,
  getThemeMeta,
  LEGACY_THEME_STORAGE_KEY,
  resolveInitialTheme,
  THEME_PRESET_STORAGE_KEY,
} from './lib/theme';
import { MAX_BATCH_FILES, parseUnpairedRoute, validatePhotoFile } from './lib/validation';
import type {
  ActiveWorkflow,
  AppTab,
  ChatMessageRecord,
  PhotoRecord,
  SelectedPhotoDraft,
  TransferRecord,
  UserSnapshot,
} from './types';

interface ToastItem {
  id: string;
  message: string;
  tone?: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

const DRAFT_NAME_STORAGE_KEY = 'onlyus_draft_display_name';

export default function App() {
  const initialRoute = useMemo(() => {
    try {
      return `${window.location.pathname}${window.location.search}` || '/';
    } catch {
      return '/';
    }
  }, []);
  const initialPaired = useMemo(() => parsePairedRoute(initialRoute), [initialRoute]);

  const [booting, setBooting] = useState(true);
  const [snapshot, setSnapshot] = useState<UserSnapshot | null>(null);
  const [privateKey, setPrivateKey] = useState<CryptoKey | null>(null);
  const [roomKey, setRoomKey] = useState<CryptoKey | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>(initialPaired.tab);
  const [activeWorkflow, setActiveWorkflow] = useState<ActiveWorkflow>(initialPaired.workflow);
  const [activeTransferFilter, setActiveTransferFilter] = useState<string | null>(
    initialPaired.transferId,
  );

  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatDockHidden, setChatDockHidden] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [roomUnlocked, setRoomUnlocked] = useState(true);
  const [hasMorePhotos, setHasMorePhotos] = useState(false);
  const [loadingMorePhotos, setLoadingMorePhotos] = useState(false);

  const [drafts, setDrafts] = useState<SelectedPhotoDraft[]>([]);
  const [viewerState, setViewerState] = useState<{
    photo: PhotoRecord;
    list: PhotoRecord[];
  } | null>(null);

  const [wsConnected, setWsConnected] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [routeLocation, setRouteLocation] = useState<string>(initialRoute);
  const [themeId, setThemeId] = useState<AppThemeId>(() => {
    try {
      return resolveInitialTheme(
        window.localStorage.getItem(THEME_PRESET_STORAGE_KEY),
        window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY),
      );
    } catch {
      return 'light';
    }
  });

  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationPermission>(() => getBrowserNotificationPermission());
  const [notifBannerDismissed, setNotifBannerDismissed] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('onlyus_notif_banner_dismissed') === '1';
    } catch {
      return false;
    }
  });

  const [cameraPrefs, setCameraPrefs] = useState<CameraPreferences>(() => readCameraPreferences());
  const directPickerInputRef = useRef<HTMLInputElement>(null);
  const realtimeRef = useRef<RealtimeClient | null>(null);
  const liveCameraQueueRef = useRef<LiveCameraBatchQueue<SelectedPhotoDraft> | null>(null);
  const [liveCameraStatus, setLiveCameraStatus] = useState<LiveBatchStatus>({
    total: 0,
    uploaded: 0,
    inFlight: 0,
    failed: 0,
    isBusy: false,
  });

  const lastNotifyTransferRef = useRef<Set<string>>(new Set());
  const lastNotifyCompletedTransferRef = useRef<Set<string>>(new Set());
  const knownMessageIdsRef = useRef<Set<string> | null>(null);
  const knownTransferIdsRef = useRef<Set<string> | null>(null);
  const notifiedMessageIdsRef = useRef<Set<string>>(new Set());
  const markingSeenInFlightRef = useRef(false);

  const snapshotRef = useRef<UserSnapshot | null>(snapshot);
  const photosRef = useRef<PhotoRecord[]>(photos);
  const activeTabRef = useRef<AppTab>(activeTab);
  const activeWorkflowRef = useRef<ActiveWorkflow>(activeWorkflow);
  const activeTransferFilterRef = useRef<string | null>(activeTransferFilter);
  const pendingViewerPhotoIdRef = useRef<string | null>(initialPaired.photoId);
  const inAppHistoryDepthRef = useRef<number>(0);
  const prevRoomStatusRef = useRef<string | null>(null);
  const typingClearTimerRef = useRef<number | null>(null);

  snapshotRef.current = snapshot;
  photosRef.current = photos;
  activeTabRef.current = activeTab;
  activeWorkflowRef.current = activeWorkflow;
  activeTransferFilterRef.current = activeTransferFilter;

  useEffect(() => {
    if (activeTab === 'chat' && activeWorkflow === 'none') {
      setUnreadChatCount(0);
    } else {
      setChatDockHidden(false);
    }
  }, [activeTab, activeWorkflow]);

  useEffect(() => {
    const meta = getThemeMeta(themeId);
    document.documentElement.setAttribute('data-theme', themeId);
    document.documentElement.classList.toggle('dark', meta.isDark);
    const themeMetaEl = document.querySelector('meta[name="theme-color"]');
    if (themeMetaEl) {
      themeMetaEl.setAttribute('content', meta.metaThemeColor);
    }
    try {
      window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, themeId);
      window.localStorage.setItem(LEGACY_THEME_STORAGE_KEY, meta.isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [themeId]);

  const navigateRoute = useCallback((nextPath: string, replace = false) => {
    const normalized = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    try {
      const current = `${window.location.pathname}${window.location.search}` || '/';
      if (current !== normalized) {
        if (replace) {
          window.history.replaceState({}, '', normalized);
        } else {
          window.history.pushState({}, '', normalized);
          inAppHistoryDepthRef.current += 1;
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
      setRouteLocation(normalized);
    } catch {
      setRouteLocation(normalized);
    }
  }, []);

  const navigatePaired = useCallback(
    (
      next: {
        tab: AppTab;
        workflow?: ActiveWorkflow;
        transferId?: string | null;
        photoId?: string | null;
      },
      replace = false,
    ) => {
      const workflow = next.workflow ?? 'none';
      const transferId =
        next.tab === 'photos' && workflow === 'none' ? (next.transferId ?? null) : null;
      const photoId = workflow === 'none' ? (next.photoId ?? null) : null;

      setActiveWorkflow(workflow);
      setActiveTab(next.tab);
      setActiveTransferFilter(transferId);
      if (next.tab === 'chat' && workflow === 'none') {
        setUnreadChatCount(0);
      }

      const targetUrl = buildPairedRouteUrl({
        tab: next.tab,
        workflow,
        transferId,
        photoId,
      });
      navigateRoute(targetUrl, replace);
    },
    [navigateRoute],
  );

  // Sync app UI (tabs, camera/send workflows, gallery filters, photo modal) cleanly on browser Back/Forward
  useEffect(() => {
    const handlePopState = () => {
      let nextLoc = '/';
      try {
        nextLoc = `${window.location.pathname}${window.location.search}` || '/';
      } catch {
        nextLoc = '/';
      }
      inAppHistoryDepthRef.current = Math.max(0, inAppHistoryDepthRef.current - 1);
      setRouteLocation(nextLoc);

      if (snapshotRef.current?.room?.status === 'active') {
        const parsed = parsePairedRoute(nextLoc);
        setActiveWorkflow(parsed.workflow);
        setActiveTab(parsed.tab);
        setActiveTransferFilter(parsed.transferId);
        if (parsed.tab === 'chat' && parsed.workflow === 'none') {
          setUnreadChatCount(0);
        }

        if (parsed.photoId) {
          const match = photosRef.current.find((p) => p.id === parsed.photoId);
          if (match) {
            const scoped = parsed.transferId
              ? photosRef.current.filter((p) => p.transfer_id === parsed.transferId)
              : photosRef.current;
            setViewerState({
              photo: match,
              list: scoped.length > 0 ? scoped : photosRef.current,
            });
            pendingViewerPhotoIdRef.current = null;
          } else {
            pendingViewerPhotoIdRef.current = parsed.photoId;
          }
        } else {
          pendingViewerPhotoIdRef.current = null;
          setViewerState(null);
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const addToast = useCallback(
    (
      message: string,
      tone: 'info' | 'error' = 'info',
      options?: { actionLabel?: string; onAction?: () => void },
    ) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [
        ...prev.slice(-2),
        {
          id,
          message,
          tone,
          actionLabel: options?.actionLabel,
          onAction: options?.onAction,
        },
      ]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const resetRoomState = useCallback(() => {
    setTransfers([]);
    setPhotos([]);
    setMessages([]);
    setUnreadChatCount(0);
    setRoomKey(null);
    setRoomUnlocked(true);
    setViewerState(null);
    pendingViewerPhotoIdRef.current = null;
    knownMessageIdsRef.current = null;
    knownTransferIdsRef.current = null;
    notifiedMessageIdsRef.current.clear();
    lastNotifyTransferRef.current.clear();
    lastNotifyCompletedTransferRef.current.clear();
    try {
      window.sessionStorage.removeItem(DRAFT_NAME_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleUpdateCameraPrefs = useCallback((next: CameraPreferences) => {
    setCameraPrefs(next);
    writeCameraPreferences(next);
  }, []);

  const handleDirectPickerFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const incoming = Array.from(fileList);
      const validDrafts: SelectedPhotoDraft[] = [];
      let skipped = 0;

      for (const file of incoming.slice(0, MAX_BATCH_FILES)) {
        const check = validatePhotoFile({ name: file.name, type: file.type, size: file.size });
        if (!check.valid) {
          skipped += 1;
          continue;
        }
        validDrafts.push({
          id: crypto.randomUUID(),
          file,
          previewUrl: URL.createObjectURL(file),
          name: check.safeName,
          size: file.size,
          mimeType: check.normalizedMime,
          isHeic: check.isHeic,
          source: 'picker',
        });
      }

      if (skipped > 0) {
        addToast(
          `${skipped} unsupported or oversized file${skipped === 1 ? '' : 's'} skipped.`,
          'error',
        );
      }
      if (validDrafts.length > 0) {
        setDrafts((prev) => [...prev, ...validDrafts].slice(0, MAX_BATCH_FILES));
        navigatePaired({
          tab: activeTabRef.current,
          workflow: 'send',
          transferId: activeTransferFilterRef.current,
        });
      }
    },
    [addToast, navigatePaired],
  );

  const handleOpenSendDirectPicker = useCallback(() => {
    if (drafts.length > 0) {
      navigatePaired({
        tab: activeTabRef.current,
        workflow: 'send',
        transferId: activeTransferFilterRef.current,
      });
      return;
    }
    if (directPickerInputRef.current) {
      directPickerInputRef.current.click();
    } else {
      navigatePaired({
        tab: activeTabRef.current,
        workflow: 'send',
        transferId: activeTransferFilterRef.current,
      });
    }
  }, [drafts.length, navigatePaired]);

  const handleOpenCameraWorkflow = useCallback(() => {
    navigatePaired({
      tab: activeTabRef.current,
      workflow: 'camera',
      transferId: activeTransferFilterRef.current,
    });
  }, [navigatePaired]);

  const handleCloseWorkflow = useCallback(() => {
    if (inAppHistoryDepthRef.current > 0 && activeWorkflowRef.current !== 'none') {
      window.history.back();
    } else {
      navigatePaired(
        {
          tab: activeTabRef.current,
          workflow: 'none',
          transferId: activeTransferFilterRef.current,
        },
        true,
      );
    }
  }, [navigatePaired]);

  const handleRequestNotifications = useCallback(async () => {
    const result = await requestBrowserNotificationPermission();
    setNotificationPermission(result);
    if (result === 'granted') {
      addToast('Browser notifications enabled for new snaps & messages.');
      setNotifBannerDismissed(true);
    } else if (result === 'denied') {
      addToast('Notifications are blocked in your browser settings.', 'error');
      setNotifBannerDismissed(true);
    }
  }, [addToast]);

  const handleDismissNotificationBanner = useCallback(() => {
    setNotifBannerDismissed(true);
    try {
      window.sessionStorage.setItem('onlyus_notif_banner_dismissed', '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const markPartnerMessagesSeen = useCallback(
    async (candidateMessages: ChatMessageRecord[], userId: string) => {
      if (markingSeenInFlightRef.current) return;
      const hasUnseen = candidateMessages.some(
        (m) => m.sender_id !== userId && !m.seen_at && !m.id.startsWith('temp-'),
      );
      if (!hasUnseen) return;

      markingSeenInFlightRef.current = true;
      try {
        const res = await api.markMessagesSeen();
        if (res.seenIds.length > 0 && res.seenAt) {
          const seenAt = res.seenAt;
          const seenIdSet = new Set(res.seenIds);
          setMessages((prev) =>
            prev.map((m) =>
              m.sender_id !== userId && !m.seen_at && seenIdSet.has(m.id)
                ? { ...m, seen_at: seenAt }
                : m,
            ),
          );
        }
      } catch {
        // Non-fatal
      } finally {
        markingSeenInFlightRef.current = false;
      }
    },
    [],
  );

  const loadRoomData = useCallback(async () => {
    if (snapshotRef.current?.room?.status !== 'active') return;
    try {
      const [trRes, phRes, msgRes] = await Promise.all([
        api.listTransfers(),
        api.listPhotos({ limit: 60, offset: 0 }),
        api.listMessages(100),
      ]);

      const currentUserId = snapshotRef.current?.user.id;
      const viewingChat =
        activeTabRef.current === 'chat' && activeWorkflowRef.current === 'none';

      // Baseline diff detection for partner messages that arrived via reconnect or fallback poll
      if (knownMessageIdsRef.current === null) {
        knownMessageIdsRef.current = new Set(msgRes.messages.map((m) => m.id));
        if (currentUserId && !viewingChat) {
          const initialUnseen = msgRes.messages.filter(
            (m) => m.sender_id !== currentUserId && !m.seen_at,
          ).length;
          if (initialUnseen > 0) {
            setUnreadChatCount((prev) => Math.max(prev, initialUnseen));
          }
        }
      } else if (currentUserId) {
        const known = knownMessageIdsRef.current;
        const freshPartnerMsgs = msgRes.messages.filter(
          (m) => m.sender_id !== currentUserId && !known.has(m.id),
        );
        for (const m of msgRes.messages) {
          known.add(m.id);
        }

        for (const fresh of freshPartnerMsgs) {
          if (notifiedMessageIdsRef.current.has(fresh.id)) continue;
          notifiedMessageIdsRef.current.add(fresh.id);
          if (!viewingChat) {
            setUnreadChatCount((c) => c + 1);
            addToast(`${fresh.sender_name || 'Partner'} sent a private message.`, 'info', {
              actionLabel: 'Reply',
              onAction: () => navigatePaired({ tab: 'chat', workflow: 'none' }),
            });
          }
          if (!viewingChat || document.visibilityState !== 'visible' || !document.hasFocus()) {
            const note = buildBrowserNotificationPayload({
              type: 'message',
              senderName: fresh.sender_name,
            });
            void sendBrowserNotification({
              ...note,
              onClick: () => {
                navigatePaired({ tab: 'chat', workflow: 'none' });
                setUnreadChatCount(0);
              },
            });
          }
        }
      }

      // Baseline diff detection for completed partner photo batches arriving via reconnect/poll
      if (knownTransferIdsRef.current === null) {
        knownTransferIdsRef.current = new Set(
          trRes.transfers.filter((t) => t.status === 'completed').map((t) => t.id),
        );
      } else if (currentUserId) {
        const knownTr = knownTransferIdsRef.current;
        for (const tr of trRes.transfers) {
          if (tr.status !== 'completed') continue;
          const wasKnown = knownTr.has(tr.id);
          knownTr.add(tr.id);
          if (
            !wasKnown &&
            tr.sender_id !== currentUserId &&
            tr.photo_count > 0 &&
            !lastNotifyCompletedTransferRef.current.has(tr.id)
          ) {
            lastNotifyCompletedTransferRef.current.add(tr.id);
            addToast(
              `Received ${tr.photo_count} new photo${tr.photo_count === 1 ? '' : 's'}.`,
              'info',
              {
                actionLabel: 'View',
                onAction: () =>
                  navigatePaired({ tab: 'photos', workflow: 'none', transferId: tr.id }),
              },
            );
            const viewingInboxOrPhotos =
              (activeTabRef.current === 'inbox' || activeTabRef.current === 'photos') &&
              activeWorkflowRef.current === 'none' &&
              document.visibilityState === 'visible' &&
              document.hasFocus();
            if (!viewingInboxOrPhotos) {
              const note = buildBrowserNotificationPayload({
                type: 'snap',
                senderName: tr.sender_name,
                photoCount: tr.photo_count,
              });
              void sendBrowserNotification({
                ...note,
                onClick: () => {
                  navigatePaired({ tab: 'photos', workflow: 'none', transferId: tr.id });
                },
              });
            }
          }
        }
      }

      setTransfers(trRes.transfers);
      setPhotos(phRes.photos);
      setMessages((prev) => {
        const pendingOptimistic = prev.filter(
          (m) =>
            m.id.startsWith('temp-') &&
            !msgRes.messages.some((srv) => srv.sender_id === m.sender_id && srv.iv === m.iv),
        );
        return [...msgRes.messages, ...pendingOptimistic];
      });
      setHasMorePhotos(phRes.photos.length >= 60);
    } catch {
      // Room may not be active yet
    }
  }, [addToast, navigatePaired]);

  const openPhotoViewer = useCallback(
    (photo: PhotoRecord, list: PhotoRecord[]) => {
      pendingViewerPhotoIdRef.current = null;
      setViewerState({ photo, list });
      navigatePaired({
        tab: activeTabRef.current,
        workflow: 'none',
        transferId: activeTransferFilterRef.current,
        photoId: photo.id,
      });
    },
    [navigatePaired],
  );

  const closePhotoViewer = useCallback(() => {
    pendingViewerPhotoIdRef.current = null;
    setViewerState(null);
    void loadRoomData();
    try {
      const currentParsed = parsePairedRoute(
        `${window.location.pathname}${window.location.search}`,
      );
      if (currentParsed.photoId) {
        if (inAppHistoryDepthRef.current > 0) {
          window.history.back();
        } else {
          navigateRoute(
            buildPairedRouteUrl({
              tab: activeTabRef.current,
              workflow: activeWorkflowRef.current,
              transferId: activeTransferFilterRef.current,
              photoId: null,
            }),
            true,
          );
        }
      }
    } catch {
      // Ignore history errors
    }
  }, [loadRoomData, navigateRoute]);

  // Restore ?photo=<id> modal automatically once photos finish loading on refresh
  useEffect(() => {
    const pendingPhotoId = pendingViewerPhotoIdRef.current;
    if (!pendingPhotoId || photos.length === 0) return;
    const found = photos.find((p) => p.id === pendingPhotoId);
    if (found) {
      const scoped = activeTransferFilter
        ? photos.filter((p) => p.transfer_id === activeTransferFilter)
        : photos;
      setViewerState({
        photo: found,
        list: scoped.length > 0 ? scoped : photos,
      });
      pendingViewerPhotoIdRef.current = null;
    }
  }, [photos, activeTransferFilter]);

  // Unwrap or restore room AES-256-GCM key whenever active room is present
  useEffect(() => {
    const room = snapshot?.room;
    if (!room || room.status !== 'active') {
      setRoomKey(null);
      return;
    }

    let cancelled = false;

    const hydrateRoomKey = async () => {
      if (privateKey && room.wrappedRoomKey && room.keySenderPublicJwk) {
        try {
          const key = await unwrapRoomKey(privateKey, room.keySenderPublicJwk, room.wrappedRoomKey);
          await storeRoomKey(room.id, key);
          if (!cancelled) {
            setRoomKey(key);
            void loadRoomData();
          }
          return;
        } catch {
          // Fall back to locally persisted room key if available
        }
      }

      const cachedKey = await getStoredRoomKey(room.id);
      if (cachedKey && !cancelled) {
        setRoomKey(cachedKey);
        void loadRoomData();
      }
    };

    void hydrateRoomKey();

    return () => {
      cancelled = true;
    };
  }, [snapshot?.room?.id, snapshot?.room?.status, snapshot?.room?.wrappedRoomKey, privateKey, loadRoomData]);

  // Initial persistent session hydration from IndexedDB device token + HttpOnly cookie
  useEffect(() => {
    let active = true;

    const hydrateSession = async () => {
      try {
        const storedToken = await getStoredDeviceToken();
        if (storedToken) {
          setInMemoryAuthToken(storedToken);
        }

        const res = await api.getSession();
        if (!active) return;

        if (!res.authenticated || !res.user) {
          setSnapshot(null);
          return;
        }

        const snap: UserSnapshot = {
          user: res.user,
          room: res.room ?? null,
          unreadNotifications: res.unreadNotifications ?? 0,
        };
        if (snap.room?.status === 'active' && snap.room.hasPassword) {
          setRoomUnlocked(false);
        } else {
          setRoomUnlocked(true);
        }
        prevRoomStatusRef.current = snap.room?.status ?? null;
        setSnapshot(snap);

        const key = await getStoredPrivateKey(snap.user.id);
        if (key && active) {
          setPrivateKey(key);
        }
      } catch {
        if (active) {
          setSnapshot(null);
        }
      } finally {
        if (active) {
          setBooting(false);
        }
      }
    };

    void hydrateSession();

    return () => {
      active = false;
    };
  }, []);

  // Mark partner messages seen automatically while Chat tab is actively visible & unlocked
  useEffect(() => {
    if (
      !snapshot?.user.id ||
      snapshot.room?.status !== 'active' ||
      !roomUnlocked ||
      activeTab !== 'chat' ||
      activeWorkflow !== 'none'
    ) {
      return;
    }

    const triggerSeenIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void markPartnerMessagesSeen(messages, snapshot.user.id);
      }
    };

    triggerSeenIfVisible();
    window.addEventListener('focus', triggerSeenIfVisible);
    document.addEventListener('visibilitychange', triggerSeenIfVisible);
    return () => {
      window.removeEventListener('focus', triggerSeenIfVisible);
      document.removeEventListener('visibilitychange', triggerSeenIfVisible);
    };
  }, [
    snapshot?.user.id,
    snapshot?.room?.status,
    roomUnlocked,
    activeTab,
    activeWorkflow,
    messages,
    markPartnerMessagesSeen,
  ]);

  // Refresh state smoothly when returning to app/tab on mobile
  useEffect(() => {
    if (!snapshot?.user.id) return;
    const onFocusOrVisible = () => {
      setNotificationPermission(getBrowserNotificationPermission());
      if (document.visibilityState === 'visible') {
        void api
          .getMe()
          .then((updated) => {
            setSnapshot(updated);
            if (updated.room?.status === 'active') {
              void loadRoomData();
            }
          })
          .catch(() => {});
      }
    };
    window.addEventListener('online', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('online', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [snapshot?.user.id, loadRoomData]);

  // Fallback poll while pairing is pending so approval/confirmation updates reliably
  useEffect(() => {
    if (!snapshot?.user.id || snapshot.room?.status !== 'pending') return;
    const id = window.setInterval(() => {
      void api.getMe().then(setSnapshot).catch(() => {});
    }, 2500);
    return () => clearInterval(id);
  }, [snapshot?.user.id, snapshot?.room?.status]);

  // Light background safety sync while active room tab is visible (catches dropped WS frames cleanly)
  useEffect(() => {
    if (!snapshot?.user.id || snapshot.room?.status !== 'active') return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRoomData();
      }
    }, 4500);
    return () => clearInterval(id);
  }, [snapshot?.user.id, snapshot?.room?.status, loadRoomData]);

  // Auth / Pairing Route Guards (WAIT until booting === false, use replaceState so Back doesn't loop)
  useEffect(() => {
    if (booting) return;

    const status = snapshot?.room?.status ?? null;
    const prev = prevRoomStatusRef.current;
    if (prev === 'pending' && status === 'active') {
      setRoomUnlocked(true);
    }
    prevRoomStatusRef.current = status;

    if (!snapshot || !snapshot.room) {
      const trimmedPath = (routeLocation.split('?')[0] || '/').toLowerCase();
      const isAllowedUnpaired =
        trimmedPath === '/' ||
        trimmedPath === '/create' ||
        trimmedPath === '/join' ||
        trimmedPath.startsWith('/join/');
      if (!isAllowedUnpaired) {
        inAppHistoryDepthRef.current = 0;
        navigateRoute('/', true);
      }
      return;
    }

    if (status === 'pending') {
      const expectedBase = snapshot.room.role === 'creator' ? '/create' : '/join';
      const currentPath = (routeLocation.split('?')[0] || '/').toLowerCase();
      if (!currentPath.startsWith(expectedBase) || routeLocation.includes('?step=')) {
        navigateRoute(expectedBase, true);
      }
      return;
    }

    if (status === 'active') {
      const parsedUnpaired = parseUnpairedRoute(routeLocation);
      if (parsedUnpaired.page !== 'landing' || window.location.search.includes('code=')) {
        inAppHistoryDepthRef.current = 0;
        navigatePaired({ tab: 'home', workflow: 'none' }, true);
        return;
      }

      const parsedPaired = parsePairedRoute(routeLocation);
      if (
        parsedPaired.tab !== activeTabRef.current ||
        parsedPaired.workflow !== activeWorkflowRef.current ||
        parsedPaired.transferId !== activeTransferFilterRef.current
      ) {
        setActiveWorkflow(parsedPaired.workflow);
        setActiveTab(parsedPaired.tab);
        setActiveTransferFilter(parsedPaired.transferId);
      }
    }
  }, [
    booting,
    snapshot?.user?.id,
    snapshot?.room?.status,
    snapshot?.room?.role,
    routeLocation,
    navigateRoute,
    navigatePaired,
  ]);

  // Realtime WebSocket subscription
  useEffect(() => {
    if (!snapshot?.user.id) {
      realtimeRef.current?.disconnect();
      realtimeRef.current = null;
      return;
    }

    const currentUserId = snapshot.user.id;

    const client = new RealtimeClient({
      onStatusChange: setWsConnected,
      onReconnect: () => {
        void api
          .getMe()
          .then((updated) => {
            setSnapshot(updated);
            if (updated.room?.status === 'active') {
              void loadRoomData();
            }
          })
          .catch(() => {});
      },
      onEvent: (event, payload) => {
        if (
          event === 'pairing:requested' ||
          event === 'pairing:approved' ||
          event === 'pairing:confirmed' ||
          event === 'pairing:unpaired'
        ) {
          void api.getMe().then((updated) => {
            setSnapshot(updated);
            if (event === 'pairing:requested') {
              if (document.visibilityState !== 'visible' || !document.hasFocus()) {
                const payloadNote = buildBrowserNotificationPayload({
                  type: 'pairing',
                  senderName: updated.room?.partner?.displayName,
                });
                void sendBrowserNotification(payloadNote);
              }
            } else if (event === 'pairing:confirmed') {
              setRoomUnlocked(true);
              addToast('Partner connected. Your private room is ready.');
            } else if (event === 'pairing:unpaired') {
              resetRoomState();
              inAppHistoryDepthRef.current = 0;
              navigateRoute('/', true);
              addToast('Your partner disconnected.');
            }
          });
          return;
        }

        if (event === 'partner:presence') {
          const data = payload as { userId: string; online: boolean };
          setSnapshot((prev) => {
            if (!prev?.room?.partner || prev.room.partner.id !== data.userId) return prev;
            return {
              ...prev,
              room: {
                ...prev.room,
                partner: { ...prev.room.partner, online: data.online },
              },
            };
          });
          return;
        }

        if (event === 'transfer:created') {
          const tr = payload as TransferRecord;
          setTransfers((prev) => {
            if (prev.some((item) => item.id === tr.id)) return prev;
            return [tr, ...prev];
          });
          if (
            tr.sender_id !== currentUserId &&
            tr.transfer_name !== 'Camera Snap' &&
            !lastNotifyTransferRef.current.has(tr.id)
          ) {
            lastNotifyTransferRef.current.add(tr.id);
            addToast(`${tr.sender_name} is sending ${tr.photo_count} photo${tr.photo_count === 1 ? '' : 's'}.`);
          }
          return;
        }

        if (event === 'transfer:completed' || event === 'transfer:updated') {
          const tr = payload as TransferRecord;
          if (event === 'transfer:completed') {
            knownTransferIdsRef.current?.add(tr.id);
          }
          setTransfers((prev) => {
            const exists = prev.some((item) => item.id === tr.id);
            if (!exists) return [tr, ...prev];
            return prev.map((item) => (item.id === tr.id ? { ...item, ...tr } : item));
          });
          if (
            event === 'transfer:completed' &&
            tr.sender_id !== currentUserId &&
            tr.photo_count > 0 &&
            !lastNotifyCompletedTransferRef.current.has(tr.id)
          ) {
            lastNotifyCompletedTransferRef.current.add(tr.id);
            addToast(`Received ${tr.photo_count} new photo${tr.photo_count === 1 ? '' : 's'}.`, 'info', {
              actionLabel: 'View',
              onAction: () =>
                navigatePaired({ tab: 'photos', workflow: 'none', transferId: tr.id }),
            });
            const viewingInboxOrPhotos =
              (activeTabRef.current === 'inbox' || activeTabRef.current === 'photos') &&
              activeWorkflowRef.current === 'none' &&
              document.visibilityState === 'visible' &&
              document.hasFocus();
            if (!viewingInboxOrPhotos) {
              const note = buildBrowserNotificationPayload({
                type: 'snap',
                senderName: tr.sender_name,
                photoCount: tr.photo_count,
              });
              void sendBrowserNotification({
                ...note,
                onClick: () => {
                  navigatePaired({ tab: 'photos', workflow: 'none', transferId: tr.id });
                },
              });
            }
          }
          return;
        }

        if (event === 'transfer:deleted' || event === 'transfer:expired') {
          const data = payload as { transferId: string };
          setTransfers((prev) => prev.filter((t) => t.id !== data.transferId));
          setPhotos((prev) => prev.filter((p) => p.transfer_id !== data.transferId));
          if (event === 'transfer:expired') {
            addToast('A transfer expired and was removed.');
          }
          return;
        }

        if (event === 'photo:created') {
          const photo = payload as PhotoRecord;
          setPhotos((prev) => {
            if (prev.some((p) => p.id === photo.id)) return prev;
            return [photo, ...prev];
          });
          setTransfers((prev) =>
            prev.map((tr) =>
              tr.id === photo.transfer_id
                ? {
                    ...tr,
                    uploaded_count: tr.uploaded_count + 1,
                    photo_count: Math.max(tr.photo_count, tr.uploaded_count + 1),
                    unviewed_count:
                      photo.sender_id !== currentUserId
                        ? (tr.unviewed_count ?? 0) + 1
                        : tr.unviewed_count,
                  }
                : tr,
            ),
          );
          return;
        }

        if (event === 'photo:deleted') {
          const data = payload as { photoId: string; transferId: string };
          setPhotos((prev) => prev.filter((p) => p.id !== data.photoId));
          setTransfers((prev) =>
            prev.map((tr) =>
              tr.id === data.transferId
                ? { ...tr, photo_count: Math.max(0, tr.photo_count - 1) }
                : tr,
            ),
          );
          return;
        }

        if (event === 'photo:updated') {
          const data = payload as { photoId: string; favorite?: boolean };
          if (typeof data.favorite === 'boolean') {
            const fav = data.favorite;
            setPhotos((prev) =>
              prev.map((p) => (p.id === data.photoId ? { ...p, favorite: fav } : p)),
            );
            setViewerState((prev) => {
              if (!prev) return null;
              return {
                photo: prev.photo.id === data.photoId ? { ...prev.photo, favorite: fav } : prev.photo,
                list: prev.list.map((p) => (p.id === data.photoId ? { ...p, favorite: fav } : p)),
              };
            });
          }
          return;
        }

        if (event === 'partner:typing') {
          const data = payload as { userId: string; isTyping: boolean };
          if (data.userId !== currentUserId) {
            if (typingClearTimerRef.current !== null) {
              clearTimeout(typingClearTimerRef.current);
              typingClearTimerRef.current = null;
            }
            setPartnerTyping(Boolean(data.isTyping));
            if (data.isTyping) {
              typingClearTimerRef.current = window.setTimeout(() => {
                setPartnerTyping(false);
              }, 3500);
            }
          }
          return;
        }

        if (event === 'message:created') {
          const msg = payload as ChatMessageRecord;
          knownMessageIdsRef.current?.add(msg.id);
          if (msg.sender_id !== currentUserId) {
            setPartnerTyping(false);
          }
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            const matchingTempIdx = prev.findIndex(
              (m) => m.id.startsWith('temp-') && m.sender_id === msg.sender_id && m.iv === msg.iv,
            );
            if (matchingTempIdx >= 0) {
              const next = [...prev];
              next[matchingTempIdx] = msg;
              return next;
            }
            return [...prev, msg];
          });

          const viewingChat =
            activeTabRef.current === 'chat' && activeWorkflowRef.current === 'none';

          if (msg.sender_id !== currentUserId) {
            if (!notifiedMessageIdsRef.current.has(msg.id)) {
              notifiedMessageIdsRef.current.add(msg.id);
              if (!viewingChat) {
                setUnreadChatCount((c) => c + 1);
                addToast(`${msg.sender_name || 'Partner'} sent a private message.`, 'info', {
                  actionLabel: 'Reply',
                  onAction: () => navigatePaired({ tab: 'chat', workflow: 'none' }),
                });
              }
              if (!viewingChat || document.visibilityState !== 'visible' || !document.hasFocus()) {
                const note = buildBrowserNotificationPayload({
                  type: 'message',
                  senderName: msg.sender_name,
                });
                void sendBrowserNotification({
                  ...note,
                  onClick: () => {
                    navigatePaired({ tab: 'chat', workflow: 'none' });
                    setUnreadChatCount(0);
                  },
                });
              }
            }
          }
          return;
        }

        if (event === 'message:seen') {
          const data = payload as { viewerId: string; seenAt: string; messageIds?: string[] };
          if (data.viewerId !== currentUserId && data.seenAt) {
            const idSet = Array.isArray(data.messageIds) ? new Set(data.messageIds) : null;
            setMessages((prev) =>
              prev.map((m) =>
                m.sender_id === currentUserId &&
                !m.seen_at &&
                (!idSet || idSet.has(m.id))
                  ? { ...m, seen_at: data.seenAt }
                  : m,
              ),
            );
          }
          return;
        }

        if (event === 'message:deleted') {
          const data = payload as { messageId: string };
          setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
          return;
        }

        if (event === 'room:password-updated') {
          const data = payload as { hasPassword: boolean };
          setSnapshot((prev) => {
            if (!prev?.room) return prev;
            return {
              ...prev,
              room: { ...prev.room, hasPassword: data.hasPassword },
            };
          });
        }
      },
    });

    realtimeRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      realtimeRef.current = null;
    };
  }, [snapshot?.user.id, loadRoomData, addToast, navigatePaired, navigateRoute, resetRoomState]);

  const handleClearDrafts = () => {
    for (const d of drafts) {
      URL.revokeObjectURL(d.previewUrl);
    }
    setDrafts([]);
  };

  const handleRemoveDraft = (id: string) => {
    setDrafts((prev) => {
      const target = prev.find((d) => d.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((d) => d.id !== id);
    });
  };

  const handleReorderDraft = (index: number, direction: -1 | 1) => {
    setDrafts((prev) => {
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleLoadMorePhotos = async () => {
    setLoadingMorePhotos(true);
    try {
      const res = await api.listPhotos({ limit: 60, offset: photos.length });
      setPhotos((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const fresh = res.photos.filter((p) => !existing.has(p.id));
        return [...prev, ...fresh];
      });
      setHasMorePhotos(res.photos.length >= 60);
    } catch {
      addToast('Could not load older photos.', 'error');
    } finally {
      setLoadingMorePhotos(false);
    }
  };

  const handleDeleteSinglePhoto = async (photoId: string) => {
    await api.deletePhoto(photoId);
    setPhotos((prev) => prev.filter((p) => p.id !== photoId));
    setViewerState((prev) => {
      if (!prev) return null;
      const nextList = prev.list.filter((p) => p.id !== photoId);
      if (nextList.length === 0) return null;
      return { photo: nextList[0], list: nextList };
    });
    addToast('Photo deleted.');
  };

  const handleToggleFavorite = async (photoId: string) => {
    const existing = photos.find((p) => p.id === photoId);
    const previous = existing ? Boolean(existing.favorite) : false;
    const optimisticNext = !previous;

    const applyFavoriteState = (value: boolean) => {
      setPhotos((prev) => prev.map((p) => (p.id === photoId ? { ...p, favorite: value } : p)));
      setViewerState((prev) => {
        if (!prev) return null;
        return {
          photo: prev.photo.id === photoId ? { ...prev.photo, favorite: value } : prev.photo,
          list: prev.list.map((p) => (p.id === photoId ? { ...p, favorite: value } : p)),
        };
      });
    };

    applyFavoriteState(optimisticNext);

    try {
      const res = await api.togglePhotoFavorite(photoId, optimisticNext);
      applyFavoriteState(res.favorite);
    } catch {
      applyFavoriteState(previous);
      addToast('Could not update favorite.', 'error');
    }
  };

  const handleBulkDeletePhotos = async (photoIds: string[]) => {
    const { deletedIds } = await api.bulkDeletePhotos(photoIds);
    const deletedSet = new Set(deletedIds);
    setPhotos((prev) => prev.filter((p) => !deletedSet.has(p.id)));
    addToast(`Deleted ${deletedIds.length} photo${deletedIds.length === 1 ? '' : 's'}.`);
  };

  useEffect(() => {
    if (!roomKey) {
      liveCameraQueueRef.current = null;
      return;
    }

    const queue = new LiveCameraBatchQueue<SelectedPhotoDraft>({
      concurrency: 3,
      finalizeDelayMs: 1600,
      createTransfer: async (firstDraft) => {
        const { transfer } = await api.createTransfer({
          transferName: 'Camera Snap',
          photoCount: 1,
          totalSize: Math.max(1, firstDraft.file.size),
          allowDownload: true,
          allowZipDownload: true,
          viewingMode: 'normal',
          expiresAt: null,
        });
        return transfer.id;
      },
      uploadItem: async (transferId, draft, sortOrder) => {
        const controller = new AbortController();
        const prepared = await preparePhotoForUpload(draft.file, false);
        const stillBytes = new Uint8Array(await prepared.uploadBlob.arrayBuffer());
        const framedBytes = packLivePhotoContainer(stillBytes, draft.liveMotionFrames);
        const photoEnc = await encryptBytesWithRoomKey(roomKey, framedBytes);
        let thumbEnc: { ciphertext: Uint8Array; ivB64: string } | null = null;
        if (prepared.thumbBlob) {
          thumbEnc = await encryptBytesWithRoomKey(
            roomKey,
            await prepared.thumbBlob.arrayBuffer(),
          );
        }

        const metadata = {
          originalFilename: draft.file.name,
          mimeType: prepared.uploadMime,
          fileSize: prepared.uploadBlob.size,
          width: prepared.width,
          height: prepared.height,
          sortOrder,
          caption: null,
          encryptionMetadata: {
            alg: 'AES-GCM-256' as const,
            iv: photoEnc.ivB64,
            thumbIv: thumbEnc?.ivB64 ?? null,
          },
        };
        const packedFrame = packEncryptedPhotoFrame(
          metadata,
          thumbEnc?.ciphertext ?? null,
          photoEnc.ciphertext,
        );

        await api.uploadEncryptedPhotoFrame(
          transferId,
          packedFrame,
          controller.signal,
          () => {},
        );
        URL.revokeObjectURL(draft.previewUrl);
      },
      completeTransfer: async (transferId) => {
        await api.completeTransfer(transferId);
        void loadRoomData();
      },
      onStatusChange: (status) => {
        setLiveCameraStatus(status);
      },
      onError: () => {
        addToast('Could not send one live photo.', 'error');
      },
    });

    liveCameraQueueRef.current = queue;
    return () => {
      void queue.flush();
    };
  }, [roomKey, addToast, loadRoomData]);

  const handleInstantSendPhoto = useCallback(
    (draft: SelectedPhotoDraft) => {
      if (!roomKey || !liveCameraQueueRef.current) {
        addToast('Encryption key not ready yet.', 'error');
        return;
      }
      liveCameraQueueRef.current.enqueue(draft);
    },
    [roomKey, addToast],
  );

  const handleFlushLiveCameraBatch = useCallback(() => {
    void liveCameraQueueRef.current?.flush();
  }, []);

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#66615C] dark:bg-[#09090B] dark:text-[#9898A2]">
        Loading OnlyUs...
      </div>
    );
  }

  // Show dedicated /, /create, /join, or /join/passkey pages before room is active
  if (!snapshot || !snapshot.room || snapshot.room.status !== 'active') {
    const parsedRoute = parseUnpairedRoute(routeLocation);
    const hasPendingRoom = snapshot?.room?.status === 'pending';
    const effectivePage: 'landing' | 'create' | 'join' =
      hasPendingRoom && parsedRoute.page !== 'landing'
        ? snapshot.room?.role === 'creator'
          ? 'create'
          : 'join'
        : parsedRoute.page;

    const joinMode = parsedRoute.page === 'join' ? parsedRoute.mode : 'join-code';
    const prefillCode = parsedRoute.page === 'join' ? parsedRoute.prefillCode : '';

    return (
      <MotionConfig reducedMotion="user">
        <AnimatePresence mode="wait">
          {effectivePage !== 'landing' ? (
            <motion.div
              key={effectivePage === 'create' ? 'route-create-page' : 'route-join-page'}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            >
              <PairingView
                routePage={effectivePage}
                joinMode={joinMode}
                prefillCode={prefillCode}
                routeLocation={routeLocation}
                snapshot={snapshot}
                privateKey={privateKey}
                onNavigateRoute={navigateRoute}
                onAuthenticated={(snap, privKey) => {
                  setSnapshot(snap);
                  setPrivateKey(privKey);
                }}
                onUpdated={setSnapshot}
              />
            </motion.div>
          ) : (
            <motion.div
              key="landing-screen"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
            >
              <LandingPage onNavigateRoute={navigateRoute} />
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    );
  }

  const partnerName = snapshot.room.partner?.displayName || 'Partner';
  const partnerOnline = Boolean(snapshot.room.partner?.online);
  const unreadInboxCount = transfers.filter(
    (t) => t.sender_id !== snapshot.user.id && (t.unviewed_count ?? 0) > 0 && t.status !== 'expired',
  ).length;

  if (snapshot.room.hasPassword && !roomUnlocked) {
    return (
      <MotionConfig reducedMotion="user">
        <RoomLockScreen
          partnerName={partnerName}
          onUnlocked={() => setRoomUnlocked(true)}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <input
        ref={directPickerInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
        aria-label="Direct photo picker"
        data-testid="direct-send-file-input"
        className="hidden"
        onChange={(e) => {
          handleDirectPickerFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <AppLayout
        activeTab={activeTab}
        activeWorkflow={activeWorkflow}
        partnerName={partnerName}
        partnerOnline={partnerOnline}
        wsConnected={wsConnected}
        unreadInboxCount={unreadInboxCount}
        unreadChatCount={unreadChatCount}
        hideFloatingDock={activeWorkflow === 'none' && activeTab === 'chat' && chatDockHidden}
        themeId={themeId}
        toasts={toasts}
        showNotificationPrompt={notificationPermission === 'default' && !notifBannerDismissed}
        onEnableNotifications={() => void handleRequestNotifications()}
        onDismissNotificationPrompt={handleDismissNotificationBanner}
        onDismissToast={dismissToast}
        onSelectTab={(tab) => {
          navigatePaired({
            tab,
            workflow: 'none',
            transferId: tab === 'photos' ? activeTransferFilter : null,
          });
        }}
        onStartSend={handleOpenSendDirectPicker}
        onStartCamera={handleOpenCameraWorkflow}
      >
        {activeWorkflow === 'send' ? (
          <SendPhotosView
            roomKey={roomKey}
            drafts={drafts}
            onAddDrafts={(items) => setDrafts((prev) => [...prev, ...items])}
            onRemoveDraft={handleRemoveDraft}
            onReorderDraft={handleReorderDraft}
            onClearDrafts={handleClearDrafts}
            onBack={handleCloseWorkflow}
            onComplete={(tid) => {
              navigatePaired({ tab: 'photos', workflow: 'none', transferId: tid }, true);
              void loadRoomData();
            }}
          />
        ) : activeWorkflow === 'camera' ? (
          <CameraCaptureView
            cameraPrefs={cameraPrefs}
            onUpdateCameraPrefs={handleUpdateCameraPrefs}
            liveBatchStatus={liveCameraStatus}
            onInstantSendPhoto={handleInstantSendPhoto}
            onFlushLiveBatch={handleFlushLiveCameraBatch}
            onAddAndGoToSend={(captured) => {
              setDrafts((prev) => [...prev, ...captured]);
              navigatePaired({
                tab: activeTabRef.current,
                workflow: 'send',
                transferId: activeTransferFilterRef.current,
              });
            }}
            onBack={handleCloseWorkflow}
          />
        ) : activeTab === 'home' ? (
          <HomeView
            userName={snapshot.user.displayName}
            partnerName={partnerName}
            partnerOnline={partnerOnline}
            roomKey={roomKey}
            recentTransfers={transfers}
            recentPhotos={photos}
            onOpenSend={handleOpenSendDirectPicker}
            onOpenCamera={handleOpenCameraWorkflow}
            onOpenGallery={() =>
              navigatePaired({ tab: 'photos', workflow: 'none', transferId: null })
            }
            onOpenPhotoViewer={(photo) => openPhotoViewer(photo, photos)}
          />
        ) : activeTab === 'photos' ? (
          <PhotoGalleryView
            currentUserId={snapshot.user.id}
            roomKey={roomKey}
            photos={photos}
            transfers={transfers}
            activeTransferFilter={activeTransferFilter}
            hasMore={hasMorePhotos}
            loadingMore={loadingMorePhotos}
            onLoadMore={() => void handleLoadMorePhotos()}
            onClearTransferFilter={() =>
              navigatePaired({ tab: 'photos', workflow: 'none', transferId: null })
            }
            onOpenViewer={(photo, visibleList) => openPhotoViewer(photo, visibleList)}
            onBulkDelete={handleBulkDeletePhotos}
            onToast={addToast}
          />
        ) : activeTab === 'chat' ? (
          <ChatView
            currentUserId={snapshot.user.id}
            partnerName={partnerName}
            partnerOnline={partnerOnline}
            partnerTyping={partnerTyping}
            dockHidden={chatDockHidden}
            roomKey={roomKey}
            messages={messages}
            onDockHiddenChange={setChatDockHidden}
            onTypingChange={(typing) => realtimeRef.current?.sendTyping(typing)}
            onOptimisticMessageAdd={(optMsg) =>
              setMessages((prev) => [...prev, optMsg])
            }
            onOptimisticMessageResolve={(tempId, saved) => {
              knownMessageIdsRef.current?.add(saved.id);
              setMessages((prev) => {
                const withoutDup = prev.filter((m) => m.id !== saved.id);
                const hasTemp = withoutDup.some((m) => m.id === tempId);
                const normalizedSaved: ChatMessageRecord = { ...saved, optimisticStatus: 'sent' };
                if (hasTemp) {
                  return withoutDup.map((m) => (m.id === tempId ? normalizedSaved : m));
                }
                return [...withoutDup, normalizedSaved];
              });
            }}
            onOptimisticMessageFail={(tempId) =>
              setMessages((prev) => prev.filter((m) => m.id !== tempId))
            }
            onMessageSent={(msg) => {
              knownMessageIdsRef.current?.add(msg.id);
              setMessages((prev) =>
                prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
              );
            }}
            onMessageDeleted={(messageId) =>
              setMessages((prev) => prev.filter((m) => m.id !== messageId))
            }
            onOpenCamera={handleOpenCameraWorkflow}
            onOpenSendPhotos={handleOpenSendDirectPicker}
            onToast={addToast}
          />
        ) : activeTab === 'inbox' ? (
          <InboxView
            currentUserId={snapshot.user.id}
            roomKey={roomKey}
            transfers={transfers}
            onViewTransfer={(tid) =>
              navigatePaired({ tab: 'photos', workflow: 'none', transferId: tid })
            }
            onTransferUpdated={(updated) =>
              setTransfers((prev) =>
                prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)),
              )
            }
            onTransferDeleted={(tid) => {
              setTransfers((prev) => prev.filter((t) => t.id !== tid));
              setPhotos((prev) => prev.filter((p) => p.transfer_id !== tid));
            }}
            onToast={addToast}
          />
        ) : (
          <SettingsView
            snapshot={snapshot}
            themeId={themeId}
            cameraPrefs={cameraPrefs}
            notificationPermission={notificationPermission}
            onRequestNotifications={handleRequestNotifications}
            onSelectTheme={setThemeId}
            onUpdateCameraPrefs={handleUpdateCameraPrefs}
            onProfileUpdated={setSnapshot}
            onLockRoom={() => {
              setRoomUnlocked(false);
              navigatePaired({ tab: activeTabRef.current, workflow: 'none' }, true);
            }}
            onUnpaired={(updated) => {
              setSnapshot(updated);
              resetRoomState();
              setActiveWorkflow('none');
              setActiveTab('home');
              setActiveTransferFilter(null);
              inAppHistoryDepthRef.current = 0;
              navigateRoute('/', true);
            }}
            onToast={addToast}
          />
        )}

        {viewerState && (
          <PhotoViewerModal
            photos={viewerState.list}
            initialPhoto={viewerState.photo}
            currentUserId={snapshot.user.id}
            roomKey={roomKey}
            onClose={closePhotoViewer}
            onToggleFavorite={handleToggleFavorite}
            onDeletePhoto={handleDeleteSinglePhoto}
            onToast={addToast}
          />
        )}
      </AppLayout>
    </MotionConfig>
  );
}
