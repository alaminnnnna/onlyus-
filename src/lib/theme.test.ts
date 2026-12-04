import test from 'node:test';
import assert from 'node:assert/strict';
import { getThemeMeta, resolveInitialTheme, THEME_PRESETS } from './theme';

test('resolveInitialTheme honors valid preset or falls back to legacy dark/light', () => {
  assert.equal(resolveInitialTheme('liquid-glass', 'light'), 'liquid-glass');
  assert.equal(resolveInitialTheme('midnight-glass', null), 'midnight-glass');
  assert.equal(resolveInitialTheme('rose-quartz', null), 'rose-quartz');
  assert.equal(resolveInitialTheme('sage-mist', null), 'sage-mist');
  assert.equal(resolveInitialTheme(null, 'dark'), 'dark');
  assert.equal(resolveInitialTheme('unknown-value', null), 'light');
});

test('Liquid Glass and Midnight Glass expose correct polarity and optical flags', () => {
  const liquid = getThemeMeta('liquid-glass');
  const midnight = getThemeMeta('midnight-glass');
  assert.equal(liquid.isGlass, true);
  assert.equal(liquid.isDark, false);
  assert.equal(midnight.isGlass, true);
  assert.equal(midnight.isDark, true);
  assert.equal(THEME_PRESETS.length, 6);
});
