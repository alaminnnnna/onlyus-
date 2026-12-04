import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { triggerHaptic } from '../lib/haptics';

interface RoomLockScreenProps {
  partnerName: string;
  onUnlocked: () => void;
}

export const RoomLockScreen: React.FC<RoomLockScreenProps> = ({
  partnerName,
  onUnlocked,
}) => {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      await api.unlockRoom(password.trim());
      triggerHaptic(14);
      onUnlocked();
    } catch (err) {
      triggerHaptic([20, 30, 20]);
      setError(err instanceof Error ? err.message : 'Incorrect room password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] px-4 py-8 text-[#161413] dark:bg-[#09090B] dark:text-[#F5F5F7]">
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 380, damping: 28 }}
        className="w-full max-w-md rounded-3xl border border-[#E9E6E1] bg-white p-7 shadow-xl dark:border-white/[0.09] dark:bg-[#121216] sm:p-8"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF9F7] text-[#161413] ring-1 ring-[#E9E6E1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:ring-white/[0.08]">
          <Lock className="h-5 w-5" />
        </div>

        <div className="mt-5 text-center">
          <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#66615C] dark:text-[#9898A2]">
            Room Locked
          </span>
          <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
            OnlyUs · {partnerName}
          </h1>
          <p className="mt-2 text-sm text-[#66615C] dark:text-[#9898A2]">
            Enter your shared room password to open private photos and chat.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="room-unlock-password" className="sr-only">
              Room password
            </label>
            <input
              id="room-unlock-password"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter room password"
              className="min-h-[48px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-base text-[#161413] outline-none transition-colors focus:border-[#161413] focus:bg-white dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:focus:border-white/40"
            />
          </div>

          <button
            type="submit"
            disabled={busy || !password.trim()}
            data-testid="unlock-room-submit"
            className="min-h-[48px] w-full cursor-pointer rounded-xl bg-[#161413] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#2C2825] disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
          >
            {busy ? 'Verifying...' : 'Unlock room'}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-[#66615C] dark:text-[#9898A2]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
          <span>End-to-end encrypted 1:1 space</span>
        </div>
      </motion.div>
    </div>
  );
};
