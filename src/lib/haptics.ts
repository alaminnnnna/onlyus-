export function triggerHaptic(
  pattern: number | number[] = 12,
  nav: Pick<Navigator, 'vibrate'> | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
): boolean {
  if (!nav || typeof nav.vibrate !== 'function') {
    return false;
  }
  try {
    return Boolean(nav.vibrate(pattern));
  } catch {
    return false;
  }
}
