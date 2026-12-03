export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export type OnlyUsAlertEvent =
  | { type: 'message'; senderName?: string | null }
  | { type: 'snap'; senderName?: string | null; photoCount?: number }
  | { type: 'pairing'; senderName?: string | null };

export function buildBrowserNotificationPayload(event: OnlyUsAlertEvent): {
  title: string;
  body: string;
  tag: string;
} {
  const name = (event.senderName || 'Your partner').trim() || 'Your partner';

  if (event.type === 'message') {
    return {
      title: `${name} · OnlyUs`,
      body: 'Sent you a new private message',
      tag: 'onlyus-chat',
    };
  }

  if (event.type === 'snap') {
    const count = Math.max(1, Number(event.photoCount ?? 1));
    return {
      title: `${name} · OnlyUs`,
      body: count === 1 ? 'Sent you a new snap 📸' : `Sent you ${count} new photos 📸`,
      tag: 'onlyus-snap',
    };
  }

  return {
    title: 'OnlyUs',
    body: `${name} wants to join your private room`,
    tag: 'onlyus-pairing',
  };
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (!isBrowserNotificationSupported()) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isBrowserNotificationSupported()) {
    return 'unsupported';
  }
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return getBrowserNotificationPermission();
  }
}

export async function sendBrowserNotification(options: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}): Promise<boolean> {
  if (getBrowserNotificationPermission() !== 'granted') {
    return false;
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.active && typeof reg.showNotification === 'function') {
        await reg.showNotification(options.title, {
          body: options.body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: options.tag,
        });
        return true;
      }
    }
  } catch {
    // Fall back to standard Notification constructor
  }

  try {
    const notif = new window.Notification(options.title, {
      body: options.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: options.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
        options.onClick?.();
        notif.close();
      } catch {
        // Ignore focus errors
      }
    };
    return true;
  } catch {
    return false;
  }
}
