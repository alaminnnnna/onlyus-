import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Camera,
  Check,
  Copy,
  Heart,
  Lock,
  Send,
  Smile,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api';
import { decryptTextWithRoomKey, encryptTextWithRoomKey } from '../lib/crypto';
import { triggerHaptic } from '../lib/haptics';
import { formatRelativeTime } from '../lib/validation';
import type { ChatMessageRecord } from '../types';

interface ChatViewProps {
  currentUserId: string;
  partnerName: string;
  partnerOnline: boolean;
  roomKey: CryptoKey | null;
  messages: ChatMessageRecord[];
  onMessageSent: (msg: ChatMessageRecord) => void;
  onMessageDeleted: (messageId: string) => void;
  onOpenCamera: () => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

const QUICK_EMOJIS = ['❤️', '🥰', '😂', '🥹', '✨', '🔥', '😘', '📸', '🫶', '🌙'];
const STARTER_PROMPTS = ['Hey there ❤️', 'Miss you', 'Sending a snap 📸', 'How’s your day? ✨'];

function formatDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Today';
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(date, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const ChatView: React.FC<ChatViewProps> = ({
  currentUserId,
  partnerName,
  partnerOnline,
  roomKey,
  messages,
  onMessageSent,
  onMessageDeleted,
  onOpenCamera,
  onToast,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [showEmojis, setShowEmojis] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [heartedIds, setHeartedIds] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!roomKey || messages.length === 0) return;
    let cancelled = false;

    const decryptMissing = async () => {
      const pending = messages.filter((m) => !(m.id in decryptedMap));
      if (pending.length === 0) return;

      const entries: Array<[string, string]> = [];
      for (const msg of pending) {
        try {
          const plain = await decryptTextWithRoomKey(roomKey, msg.ciphertext, msg.iv);
          entries.push([msg.id, plain]);
        } catch {
          entries.push([msg.id, '[Unable to decrypt message]']);
        }
      }

      if (!cancelled && entries.length > 0) {
        setDecryptedMap((prev) => ({
          ...prev,
          ...Object.fromEntries(entries),
        }));
      }
    };

    void decryptMissing();
    return () => {
      cancelled = true;
    };
  }, [messages, roomKey, decryptedMap]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);
  };

  const sendRawText = async (content: string) => {
    const trimmed = content.trim();
    if (!trimmed || sending) return;
    if (!roomKey) {
      onToast('Encryption key is still loading. Wait a moment and retry.', 'error');
      return;
    }

    setSending(true);
    try {
      const { ciphertextB64, ivB64 } = await encryptTextWithRoomKey(roomKey, trimmed);
      setText('');
      setShowEmojis(false);
      triggerHaptic(8);
      const res = await api.sendMessage({ ciphertext: ciphertextB64, iv: ivB64 });
      setDecryptedMap((prev) => ({ ...prev, [res.message.id]: trimmed }));
      onMessageSent(res.message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send message.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendRawText(text);
  };

  const handleDelete = async (messageId: string) => {
    try {
      triggerHaptic(6);
      await api.deleteMessage(messageId);
      onMessageDeleted(messageId);
    } catch {
      onToast('Could not delete message.', 'error');
    }
  };

  const handleCopyMessage = async (msgId: string, body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      triggerHaptic(6);
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId((curr) => (curr === msgId ? null : curr)), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const toggleHeartReaction = (msgId: string) => {
    triggerHaptic(10);
    setHeartedIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const groupedMessages = useMemo(() => {
    return messages.map((msg, idx) => {
      const prev = messages[idx - 1];
      const next = messages[idx + 1];
      const isMine = msg.sender_id === currentUserId;
      const prevSame = Boolean(prev && prev.sender_id === msg.sender_id);
      const nextSame = Boolean(next && next.sender_id === msg.sender_id);
      const dayLabel = formatDayLabel(msg.created_at);
      const prevDayLabel = prev ? formatDayLabel(prev.created_at) : null;
      const showDayDivider = dayLabel !== prevDayLabel;
      return {
        msg,
        isMine,
        isGroupStart: showDayDivider || !prevSame,
        isGroupEnd: !nextSame || (next ? formatDayLabel(next.created_at) !== dayLabel : true),
        showDayDivider,
        dayLabel,
      };
    });
  }, [messages, currentUserId]);

  const partnerInitial = (partnerName || 'P').trim().charAt(0).toUpperCase();

  return (
    <div
      data-testid="chat-fullpage-view"
      className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-white pb-[76px] dark:bg-[#0B0B0F] md:pb-0"
    >
      {/* Subtle Ambient Top Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full bg-[#B83B52]/[0.05] blur-3xl dark:bg-[#F4607E]/[0.08]"
      />

      {/* Full-Width Partner Header */}
      <header className="relative z-10 border-b border-[#E9E6E1]/90 bg-white/90 px-4 py-3 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#101016]/90 sm:px-6">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#B83B52] to-[#8C263B] font-display text-base font-semibold text-white shadow-xs dark:from-[#F4607E] dark:to-[#C83D5C] dark:text-[#09090B]">
              {partnerInitial}
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white dark:border-[#101016] ${
                  partnerOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                }`}
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate font-display text-lg font-semibold leading-tight text-[#161413] dark:text-[#F5F5F7]">
                  {partnerName}
                </h1>
                {partnerOnline && (
                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    Online
                  </span>
                )}
              </div>
              <p className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-[#66615C] dark:text-[#9898A2]">
                <Lock className="h-3 w-3 text-[#B83B52] dark:text-[#F4607E]" />
                <span>Private 1:1 E2EE · {messages.length} {messages.length === 1 ? 'note' : 'notes'}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onOpenCamera();
            }}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#B83B52]/25 bg-[#B83B52]/[0.07] px-3 text-xs font-semibold text-[#B83B52] transition-colors hover:bg-[#B83B52]/[0.14] dark:border-[#F4607E]/30 dark:bg-[#F4607E]/[0.12] dark:text-[#F4607E] dark:hover:bg-[#F4607E]/[0.2]"
          >
            <Camera className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Instant snap</span>
          </button>
        </div>
      </header>

      {/* Full-Width Messages Feed */}
      <div
        ref={feedRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-y-auto bg-gradient-to-b from-[#FAF9F7]/75 via-[#FCFBFA] to-[#FAF9F7]/50 px-4 py-4 dark:from-[#0B0B0F] dark:via-[#0F0F15] dark:to-[#0C0C11] sm:px-6"
      >
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-4xl flex-col items-center justify-center px-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-3xl border border-[#B83B52]/20 bg-[#B83B52]/[0.07] text-[#B83B52] dark:border-[#F4607E]/25 dark:bg-[#F4607E]/[0.12] dark:text-[#F4607E]">
              <Sparkles className="h-6 w-6" />
            </div>
            <p className="mt-4 font-display text-xl font-semibold text-[#161413] dark:text-[#F5F5F7]">
              Say hi to {partnerName}
            </p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2]">
              Every message encrypts inside your browser before traveling live to your partner.
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendRawText(prompt)}
                  className="cursor-pointer rounded-full border border-[#E9E6E1] bg-white px-3.5 py-2 text-xs font-medium text-[#161413] shadow-2xs transition-transform active:scale-95 hover:border-[#B83B52]/40 hover:bg-[#FAF9F7] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:border-[#F4607E]/40"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl space-y-1">
            {groupedMessages.map(
              ({ msg, isMine, isGroupStart, isGroupEnd, showDayDivider, dayLabel }) => {
                const bodyText = decryptedMap[msg.id] ?? 'Decrypting...';
                const hearted = Boolean(heartedIds[msg.id]);

                const bubbleCorners = isMine
                  ? `${isGroupStart ? 'rounded-t-2xl' : 'rounded-t-md'} ${
                      isGroupEnd ? 'rounded-bl-2xl rounded-br-sm' : 'rounded-bl-2xl rounded-br-md'
                    }`
                  : `${isGroupStart ? 'rounded-t-2xl' : 'rounded-t-md'} ${
                      isGroupEnd ? 'rounded-br-2xl rounded-bl-sm' : 'rounded-br-2xl rounded-bl-md'
                    }`;

                return (
                  <React.Fragment key={msg.id}>
                    {showDayDivider && (
                      <div className="my-4 flex items-center justify-center">
                        <span className="rounded-full border border-[#E9E6E1] bg-white/90 px-3 py-0.5 font-mono text-[10px] font-medium text-[#66615C] dark:border-white/[0.08] dark:bg-[#19191F] dark:text-[#9898A2]">
                          {dayLabel}
                        </span>
                      </div>
                    )}

                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ type: 'spring', stiffness: 480, damping: 32 }}
                      className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'} ${
                        isGroupStart ? 'mt-3' : 'mt-0.5'
                      }`}
                    >
                      <div
                        className={`flex max-w-[84%] items-end gap-1.5 sm:max-w-[74%] ${
                          isMine ? 'flex-row' : 'flex-row-reverse'
                        }`}
                      >
                        {/* Subtle hover/focus action pill */}
                        <div className="mb-1 hidden shrink-0 items-center gap-0.5 rounded-full border border-[#E9E6E1] bg-white/95 p-0.5 shadow-xs group-hover:inline-flex dark:border-white/[0.1] dark:bg-[#19191F]">
                          <button
                            type="button"
                            onClick={() => toggleHeartReaction(msg.id)}
                            aria-label="React with heart"
                            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors ${
                              hearted
                                ? 'text-[#B83B52] dark:text-[#F4607E]'
                                : 'text-[#9898A2] hover:text-[#B83B52] dark:hover:text-[#F4607E]'
                            }`}
                          >
                            <Heart className={`h-3 w-3 ${hearted ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg.id, bodyText)}
                            aria-label="Copy message"
                            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#9898A2] transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
                          >
                            {copiedMsgId === msg.id ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                          {isMine && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(msg.id)}
                              aria-label="Delete message"
                              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#9898A2] transition-colors hover:text-red-500"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {/* Message Bubble */}
                        <div
                          onDoubleClick={() => toggleHeartReaction(msg.id)}
                          className={`relative select-text break-words px-4 py-2.5 text-[14.5px] leading-relaxed shadow-2xs ${bubbleCorners} ${
                            isMine
                              ? 'bg-gradient-to-br from-[#1B1817] to-[#12100F] text-white dark:from-[#F5F5F7] dark:to-[#E4E4EA] dark:text-[#09090B]'
                              : 'border border-[#E9E6E1] bg-white text-[#161413] dark:border-white/[0.09] dark:bg-[#191921] dark:text-[#F5F5F7]'
                          }`}
                        >
                          {bodyText}
                          {hearted && (
                            <motion.span
                              initial={{ scale: 0.5 }}
                              animate={{ scale: 1 }}
                              transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                              className={`absolute -bottom-2 ${
                                isMine ? 'left-2' : 'right-2'
                              } inline-flex items-center justify-center rounded-full border border-[#E9E6E1] bg-white px-1.5 py-0.5 text-[10px] shadow-xs dark:border-white/[0.12] dark:bg-[#22222C]`}
                            >
                              ❤️
                            </motion.span>
                          )}
                        </div>
                      </div>

                      {isGroupEnd && (
                        <span
                          className={`px-1 text-[10px] text-[#8A847E] dark:text-[#8E8E98] ${
                            hearted ? 'mt-2.5' : 'mt-1'
                          }`}
                        >
                          {formatRelativeTime(msg.created_at)}
                        </span>
                      )}
                    </motion.div>
                  </React.Fragment>
                );
              },
            )}
          </div>
        )}
        <div ref={listEndRef} />

        {/* Jump to Latest Button */}
        <AnimatePresence>
          {showScrollBottom && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 10, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.9 }}
              onClick={() => listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}
              aria-label="Scroll to latest messages"
              className="sticky bottom-2 left-1/2 flex h-9 w-9 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-[#E9E6E1] bg-white/95 text-[#161413] shadow-md backdrop-blur-md dark:border-white/[0.12] dark:bg-[#1E1E26] dark:text-[#F5F5F7]"
            >
              <ArrowDown className="h-4 w-4" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Expandable Quick Emoji Strip */}
      <AnimatePresence>
        {showEmojis && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden border-t border-[#E9E6E1]/80 bg-[#FAF9F7] px-4 py-2 dark:border-white/[0.08] dark:bg-[#0D0D11] sm:px-6"
          >
            <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-1 overflow-x-auto">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    triggerHaptic(5);
                    setText((prev) => `${prev}${emoji}`);
                    inputRef.current?.focus();
                  }}
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-lg transition-transform hover:scale-115 hover:bg-white active:scale-90 dark:hover:bg-[#1E1E26]"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-Width Composer Bar */}
      <form
        onSubmit={handleSend}
        className="relative z-10 border-t border-[#E9E6E1] bg-white/95 px-3 py-2.5 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#101016]/95 sm:px-6"
      >
        <div className="mx-auto flex w-full max-w-4xl items-center gap-2">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(6);
              setShowEmojis((v) => !v);
            }}
            aria-label="Toggle quick emojis"
            className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
              showEmojis
                ? 'bg-[#B83B52]/12 text-[#B83B52] dark:bg-[#F4607E]/18 dark:text-[#F4607E]'
                : 'text-[#66615C] hover:bg-[#F3F0EC] hover:text-[#161413] dark:text-[#9898A2] dark:hover:bg-[#1F1F26] dark:hover:text-[#F5F5F7]'
            }`}
          >
            <Smile className="h-5 w-5" />
          </button>

          <input
            ref={inputRef}
            type="text"
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Message ${partnerName}...`}
            aria-label="Write an encrypted message"
            data-testid="chat-message-input"
            className="min-h-[44px] flex-1 rounded-full border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-sm text-[#161413] outline-none transition-colors placeholder:text-[#8E8882] focus:border-[#B83B52] focus:bg-white dark:border-white/[0.1] dark:bg-[#191921] dark:text-[#F5F5F7] dark:placeholder:text-[#767682] dark:focus:border-[#F4607E] dark:focus:bg-[#1E1E28]"
          />

          <motion.button
            type="submit"
            disabled={!text.trim() || sending || !roomKey}
            whileTap={{ scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 520, damping: 24 }}
            aria-label="Send message"
            data-testid="chat-send-button"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#B83B52] text-white shadow-xs transition-opacity hover:bg-[#9F2E43] disabled:opacity-35 dark:bg-[#F4607E] dark:text-[#09090B] dark:hover:bg-[#FF7591]"
          >
            <Send className="h-4 w-4" />
          </motion.button>
        </div>
      </form>
    </div>
  );
};
