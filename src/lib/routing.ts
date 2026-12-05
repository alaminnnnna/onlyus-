import type { ActiveWorkflow, AppTab } from '../types';

export interface PairedRouteState {
  tab: AppTab;
  workflow: ActiveWorkflow;
  transferId: string | null;
  photoId: string | null;
}

const VALID_TABS: readonly AppTab[] = ['home', 'photos', 'chat', 'inbox', 'settings'];

export function parsePairedRoute(pathnameWithSearch: string): PairedRouteState {
  const raw = (pathnameWithSearch || '/').trim() || '/';
  let pathname = '/';
  let params = new URLSearchParams();

  try {
    const parsed = new URL(raw, 'https://onlyus.local');
    pathname = parsed.pathname.toLowerCase();
    params = parsed.searchParams;
  } catch {
    const qIdx = raw.indexOf('?');
    pathname = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).toLowerCase();
    params = new URLSearchParams(qIdx >= 0 ? raw.slice(qIdx + 1) : '');
  }

  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const transferParam = params.get('transfer')?.trim() || null;
  const photoParam = params.get('photo')?.trim() || null;
  const tabParam = params.get('tab')?.toLowerCase() as AppTab | undefined;
  const fallbackTab: AppTab =
    tabParam && (VALID_TABS as readonly string[]).includes(tabParam) ? tabParam : 'home';

  if (trimmed === '/camera') {
    return {
      tab: fallbackTab,
      workflow: 'camera',
      transferId: transferParam,
      photoId: null,
    };
  }

  if (trimmed === '/send') {
    return {
      tab: fallbackTab,
      workflow: 'send',
      transferId: transferParam,
      photoId: null,
    };
  }

  if (trimmed === '/photos') {
    return {
      tab: 'photos',
      workflow: 'none',
      transferId: transferParam,
      photoId: photoParam,
    };
  }

  if (trimmed === '/chat') {
    return {
      tab: 'chat',
      workflow: 'none',
      transferId: null,
      photoId: photoParam,
    };
  }

  if (trimmed === '/notifications' || trimmed === '/inbox') {
    return {
      tab: 'inbox',
      workflow: 'none',
      transferId: null,
      photoId: photoParam,
    };
  }

  if (trimmed === '/settings') {
    return {
      tab: 'settings',
      workflow: 'none',
      transferId: null,
      photoId: photoParam,
    };
  }

  return {
    tab: 'home',
    workflow: 'none',
    transferId: null,
    photoId: photoParam,
  };
}

export function buildPairedRouteUrl(state: {
  tab: AppTab;
  workflow?: ActiveWorkflow;
  transferId?: string | null;
  photoId?: string | null;
}): string {
  const workflow = state.workflow ?? 'none';
  const params = new URLSearchParams();

  if (workflow === 'camera') {
    if (state.tab !== 'home') {
      params.set('tab', state.tab);
    }
    const qs = params.toString();
    return qs ? `/camera?${qs}` : '/camera';
  }

  if (workflow === 'send') {
    if (state.tab !== 'home') {
      params.set('tab', state.tab);
    }
    const qs = params.toString();
    return qs ? `/send?${qs}` : '/send';
  }

  let basePath = '/';
  switch (state.tab) {
    case 'photos':
      basePath = '/photos';
      if (state.transferId) params.set('transfer', state.transferId);
      break;
    case 'chat':
      basePath = '/chat';
      break;
    case 'inbox':
      basePath = '/notifications';
      break;
    case 'settings':
      basePath = '/settings';
      break;
    case 'home':
    default:
      basePath = '/';
      break;
  }

  if (state.photoId) {
    params.set('photo', state.photoId);
  }

  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function parsePairingStepFromSearch(pathnameWithSearch: string): 'name' | 'connect' | null {
  try {
    const parsed = new URL(pathnameWithSearch || '/', 'https://onlyus.local');
    const step = parsed.searchParams.get('step')?.toLowerCase();
    if (step === 'connect') return 'connect';
    if (step === 'name') return 'name';
    return null;
  } catch {
    return null;
  }
}

export function buildUnpairedStepUrl(
  basePath: '/create' | '/join' | '/join/passkey',
  step: 'name' | 'connect',
  existingSearch = '',
): string {
  let cleanBase = basePath as string;
  const params = new URLSearchParams();

  try {
    const parsed = new URL(existingSearch || '/', 'https://onlyus.local');
    const code = parsed.searchParams.get('code');
    if (code && basePath === '/join') {
      cleanBase = `/join/${encodeURIComponent(code)}`;
    }
  } catch {
    // Ignore malformed search
  }

  if (step === 'connect') {
    params.set('step', 'connect');
  }
  const qs = params.toString();
  return qs ? `${cleanBase}?${qs}` : cleanBase;
}
