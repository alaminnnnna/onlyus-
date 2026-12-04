import React, { useCallback, useEffect, useRef, useState } from 'react';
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
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [snapshot, setSnapshot] = useState<UserSnapshot | null>(null);
  const [privateKey, setPrivateKey] = useState<CryptoKey | null>(null);
  const [roomKey, setRoomKey] = useState<CryptoKey | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [activeWorkflow, setActiveWorkflow] = useState<ActiveWorkflow>('none');
  const [activeTransferFilter, setActiveTransferFilter] = useState<string | null>(null);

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
  const [routeLocation, setRouteLocation] = useState<string>(() => {
    try {
      return `${window.location.pathname}${window.location.search}`;
    } catch {
      return '/';
    }
  });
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
  const activeTabRef = useRef<AppTab>(activeTab);
  const activeWorkflowRef = useRef<ActiveWorkflow>(activeWorkflow);
  const prevRoomStatusRef = useRef<string | null>(null);
  const typingClearTimerRef = useRef<number | null>(null);


  useEffect(() => {
    activeTabRef.current = activeTab;
    activeWorkflowRef.current = activeWorkflow;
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
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== normalized) {
        if (replace) {
          window.history.replaceState({}, '', normalized);
        } else {
          window.history.pushState({}, '', normalized);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
      setRouteLocation(normalized);
    } catch {
      setRouteLocation(normalized);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      try {
        setRouteLocation(`${window.location.pathname}${window.location.search}`);
      } catch {
        setRouteLocation('/');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const addToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = crypto.randomUUID();
    setToasts([{ id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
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
        addToast(`${skipped} unsupported or oversized file${skipped === 1 ? '' : 's'} skipped.`, 'error');
      }
      if (validDrafts.length > 0) {
        setDrafts((prev) => [...prev, ...validDrafts].slice(0, MAX_BATCH_FILES));
        setActiveWorkflow('send');
      }
    },
    [addToast],
  );

  const handleOpenSendDirectPicker = useCallback(() => {
    if (drafts.length > 0) {
      setActiveWorkflow('send');
      return;
    }
    if (directPickerInputRef.current) {
      directPickerInputRef.current.click();
    } else {
      setActiveWorkflow('send');
    }
  }, [drafts.length]);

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

  const loadRoomData = useCallback(async () => {
    try {
      const [trRes, phRes, msgRes] = await Promise.all([
        api.listTransfers(),
        api.listPhotos({ limit: 60, offset: 0 }),
        api.listMessages(100),
      ]);
      setTransfers(trRes.transfers);
      setPhotos(phRes.photos);
      setMessages(msgRes.messages);
      setHasMorePhotos(phRes.photos.length >= 60);
    } catch {
      // Room may not be active yet
    }
  }, []);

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
        if (snap.room?.status === 'pending' && window.location.pathname === '/') {
          navigateRoute(snap.room.role === 'creator' ? '/create' : '/join', true);
        }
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

  // Refresh state smoothly when returning to app/tab on mobile
  useEffect(() => {
    if (!snapshot?.user.id) return;
    const onFocusOrVisible = () => {
      setNotificationPermission(getBrowserNotificationPermission());
      if (document.visibilityState === 'visible') {
        void api.getMe().then(setSnapshot).catch(() => {});
        void loadRoomData();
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

  // Sync URL cleanly on pending transition (to /create or /join) and normalize URL to / once active
  useEffect(() => {
    const status = snapshot?.room?.status ?? null;
    const prev = prevRoomStatusRef.current;
    if (prev === 'pending' && status === 'active') {
      setRoomUnlocked(true);
    }
    prevRoomStatusRef.current = status;

    if (status === 'pending' && prev !== 'pending') {
      const target = snapshot?.room?.role === 'creator' ? '/create' : '/join';
      navigateRoute(target, true);
    } else if (status === 'active') {
      const parsed = parseUnpairedRoute(routeLocation);
      if (parsed.page !== 'landing' || window.location.search.includes('code=')) {
        navigateRoute('/', true);
      }
    }
  }, [snapshot?.room?.status, snapshot?.room?.role, routeLocation, navigateRoute]);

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
        void api.getMe().then(setSnapshot).catch(() => {});
        void loadRoomData();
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
              setTransfers([]);
              setPhotos([]);
              setMessages([]);
              setUnreadChatCount(0);
              setRoomKey(null);
              setRoomUnlocked(true);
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
            addToast(`Received ${tr.photo_count} new photo${tr.photo_count === 1 ? '' : 's'}.`);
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
                  setActiveWorkflow('none');
                  setActiveTransferFilter(tr.id);
                  setActiveTab('photos');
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
          if (msg.sender_id !== currentUserId) {
            setPartnerTyping(false);
          }
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return [...prev, msg];
          });
          const viewingChat =
            activeTabRef.current === 'chat' && activeWorkflowRef.current === 'none';
          if (msg.sender_id !== currentUserId) {
            if (!viewingChat) {
              setUnreadChatCount((c) => c + 1);
              addToast(`${msg.sender_name || 'Partner'} sent a private message.`);
            }
            if (!viewingChat || document.visibilityState !== 'visible' || !document.hasFocus()) {
              const note = buildBrowserNotificationPayload({
                type: 'message',
                senderName: msg.sender_name,
              });
              void sendBrowserNotification({
                ...note,
                onClick: () => {
                  setActiveWorkflow('none');
                  setActiveTab('chat');
                  setUnreadChatCount(0);
                },
              });
            }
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
  }, [snapshot?.user.id, loadRoomData, addToast]);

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

  // Show dedicated /, /create, /join, /join/password, or /join/passkey pages before room is active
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
        setActiveWorkflow('none');
        setActiveTab(tab);
        if (tab === 'chat') {
          setUnreadChatCount(0);
        }
        if (tab !== 'photos') {
          setActiveTransferFilter(null);
        }
      }}
      onStartSend={handleOpenSendDirectPicker}
      onStartCamera={() => setActiveWorkflow('camera')}
    >
      {activeWorkflow === 'send' ? (
        <SendPhotosView
          roomKey={roomKey}
          drafts={drafts}
          onAddDrafts={(items) => setDrafts((prev) => [...prev, ...items])}
          onRemoveDraft={handleRemoveDraft}
          onReorderDraft={handleReorderDraft}
          onClearDrafts={handleClearDrafts}
          onBack={() => setActiveWorkflow('none')}
          onComplete={(tid) => {
            setActiveWorkflow('none');
            setActiveTransferFilter(tid);
            setActiveTab('photos');
            void loadRoomData();
          }}
        />
      ) : activeWorkflow === 'camera' ? (
        <CameraCaptureView
          cameraPrefs={cameraPrefs}
          onToggleLivePhoto={() =>
            handleUpdateCameraPrefs({
              ...cameraPrefs,
              livePhotoMotion: !cameraPrefs.livePhotoMotion,
            })
          }
          liveBatchStatus={liveCameraStatus}
          onInstantSendPhoto={handleInstantSendPhoto}
          onFlushLiveBatch={handleFlushLiveCameraBatch}
          onAddAndGoToSend={(captured) => {
            setDrafts((prev) => [...prev, ...captured]);
            setActiveWorkflow('send');
          }}
          onBack={() => setActiveWorkflow('none')}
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
          onOpenCamera={() => setActiveWorkflow('camera')}
          onOpenGallery={() => {
            setActiveTransferFilter(null);
            setActiveTab('photos');
          }}
          onOpenPhotoViewer={(photo) => setViewerState({ photo, list: photos })}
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
          onClearTransferFilter={() => setActiveTransferFilter(null)}
          onOpenViewer={(photo, visibleList) =>
            setViewerState({ photo, list: visibleList })
          }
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
          onMessageSent={(msg) =>
            setMessages((prev) =>
              prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
            )
          }
          onMessageDeleted={(messageId) =>
            setMessages((prev) => prev.filter((m) => m.id !== messageId))
          }
          onOpenCamera={() => setActiveWorkflow('camera')}
          onOpenSendPhotos={handleOpenSendDirectPicker}
          onToast={addToast}
        />
      ) : activeTab === 'inbox' ? (
        <InboxView
          currentUserId={snapshot.user.id}
          roomKey={roomKey}
          transfers={transfers}
          onViewTransfer={(tid) => {
            setActiveTransferFilter(tid);
            setActiveTab('photos');
          }}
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
            setActiveWorkflow('none');
          }}
          onUnpaired={(updated) => {
            setSnapshot(updated);
            setTransfers([]);
            setPhotos([]);
            setMessages([]);
            setUnreadChatCount(0);
            setRoomKey(null);
            setRoomUnlocked(true);
            setActiveTab('home');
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
          onClose={() => {
            setViewerState(null);
            void loadRoomData();
          }}
          onToggleFavorite={handleToggleFavorite}
          onDeletePhoto={handleDeleteSinglePhoto}
          onToast={addToast}
        />
      )}
    </AppLayout>
    </MotionConfig>
  );
}
