import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCheck,
  Copy,
  ImagePlus,
  Lock,
  Reply,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api';
import {
  type ChatReplyPreview,
  computeNextChatDockHidden,
  decodeChatEnvelope,
  encodeChatEnvelope,
} from '../lib/chatFormat';
import { decryptTextWithRoomKey, encryptTextWithRoomKey } from '../lib/crypto';
import { triggerHaptic } from '../lib/haptics';
import { formatRelativeTime } from '../lib/validation';
import type { ChatMessageRecord } from '../types';
import { BlurFadeText } from './reactbits/BlurFadeText';

interface ChatViewProps {
  currentUserId: string;
  partnerName: string;
  partnerOnline?: boolean;
  partnerTyping?: boolean;
  dockHidden?: boolean;
  roomKey: CryptoKey | null;
  messages: ChatMessageRecord[];
  onDockHiddenChange?: (hidden: boolean) => void;
  onTypingChange?: (isTyping: boolean) => void;
  onOptimisticMessageAdd?: (msg: ChatMessageRecord) => void;
  onOptimisticMessageResolve?: (tempId: string, saved: ChatMessageRecord) => void;
  onOptimisticMessageFail?: (tempId: string) => void;
  onMessageSent: (msg: ChatMessageRecord) => void;
  onMessageDeleted: (messageId: string) => void;
  onOpenCamera: () => void;
  onOpenSendPhotos?: () => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

const QUICK_EMOJIS = ['❤️', '🥰', '😂', '🥹', '✨', '🔥', '😘', '📸', '🫶', '🌙'];
const REACTION_EMOJIS = ['❤️', '😂', '🥹', '🔥', '🫶'];
const STARTER_PROMPTS = ['Hey there', 'Miss you', 'Sending a photo', 'How’s your day?'];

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
  partnerOnline = false,
  partnerTyping = false,
  dockHidden = false,
  roomKey,
  messages,
  onDockHiddenChange,
  onTypingChange,
  onOptimisticMessageAdd,
  onOptimisticMessageResolve,
  onOptimisticMessageFail,
  onMessageSent,
  onMessageDeleted,
  onOpenCamera,
  onOpenSendPhotos,
  onToast,
}) => {
  const [text, setText] = useState('');
  const [showEmojis, setShowEmojis] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ChatReplyPreview | null>(null);
  const [activeActionMsgId, setActiveActionMsgId] = useState<string | null>(null);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [reactionsMap, setReactionsMap] = useState<Record<string, string>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [composerScrollable, setComposerScrollable] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const dockHiddenRef = useRef(dockHidden);
  const typingTimerRef = useRef<number | null>(null);
  const sentTypingTrueRef = useRef(false);
  const programmaticScrollUntilRef = useRef(0);
  const decryptedRef = useRef<Record<string, string>>({});
  const didInitialScrollRef = useRef(false);

  useEffect(() => {
    decryptedRef.current = decryptedMap;
  }, [decryptedMap]);

  useEffect(() => {
    dockHiddenRef.current = dockHidden;
  }, [dockHidden]);

  useEffect(() => {
    if (!roomKey || messages.length === 0) return;
    let cancelled = false;

    const pending = messages.filter((m) => !(m.id in decryptedRef.current));
    if (pending.length === 0) return;

    const decryptMissing = async () => {
      const entries = await Promise.all(
        pending.map(async (msg): Promise<[string, string]> => {
          try {
            const plain = await decryptTextWithRoomKey(roomKey, msg.ciphertext, msg.iv);
            return [msg.id, plain];
          } catch {
            return [msg.id, '[Unable to decrypt message]'];
          }
        }),
      );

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
  }, [messages, roomKey]);

  useEffect(() => {
    if (messages.length === 0 && !partnerTyping) return;
    programmaticScrollUntilRef.current = Date.now() + 600;
    const behavior: ScrollBehavior = didInitialScrollRef.current ? 'smooth' : 'auto';
    didInitialScrollRef.current = true;
    listEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, [messages.length, partnerTyping]);

  // Smoothly auto-adjust floating dock state when typing or blurring
  useEffect(() => {
    if (!onDockHiddenChange) return;
    const shouldHide = inputFocused || text.trim().length > 0;
    onDockHiddenChange(shouldHide);
  }, [inputFocused, text, onDockHiddenChange]);

  // Auto-resize multi-line composer textarea cleanly without spurious scrollbar line
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 112);
    el.style.height = `${nextHeight}px`;
    setComposerScrollable(el.scrollHeight > 112);
  }, [text]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) {
        clearTimeout(typingTimerRef.current);
      }
      if (sentTypingTrueRef.current) {
        onTypingChange?.(false);
      }
    };
  }, [onTypingChange]);

  const notifyTypingActivity = (hasValue: boolean) => {
    if (!onTypingChange) return;
    if (typingTimerRef.current !== null) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }

    if (!hasValue) {
      if (sentTypingTrueRef.current) {
        sentTypingTrueRef.current = false;
        onTypingChange(false);
      }
      return;
    }

    if (!sentTypingTrueRef.current) {
      sentTypingTrueRef.current = true;
      onTypingChange(true);
    }
    typingTimerRef.current = window.setTimeout(() => {
      sentTypingTrueRef.current = false;
      onTypingChange(false);
    }, 2200);
  };

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const deltaY = currentTop - lastScrollTopRef.current;
    lastScrollTopRef.current = currentTop;

    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);

    const isUserScroll = Date.now() > programmaticScrollUntilRef.current;
    const isScrollable = el.scrollHeight - el.clientHeight > 80;
    if (onDockHiddenChange && isUserScroll && isScrollable && Math.abs(deltaY) > 2) {
      const nextHidden = computeNextChatDockHidden({
        inputFocused,
        hasDraftText: text.trim().length > 0,
        scrollDeltaY: deltaY,
        prevHidden: dockHiddenRef.current,
      });
      if (nextHidden !== dockHiddenRef.current) {
        onDockHiddenChange(nextHidden);
      }
    }
  };

  const sendRawText = async (content: string, reply?: ChatReplyPreview | null) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    if (!roomKey) {
      onToast('Encryption key is still loading. Wait a moment and retry.', 'error');
      return;
    }

    setText('');
    setReplyTarget(null);
    setShowEmojis(false);
    notifyTypingActivity(false);
    triggerHaptic(8);
    if (!inputFocused) {
      onDockHiddenChange?.(false);
    }

    const tempId = `temp-${crypto.randomUUID()}`;
    try {
      const payloadPlain = encodeChatEnvelope(trimmed, reply);
      const { ciphertextB64, ivB64 } = await encryptTextWithRoomKey(roomKey, payloadPlain);

      const optimisticMsg: ChatMessageRecord = {
        id: tempId,
        room_id: messages[0]?.room_id ?? '',
        sender_id: currentUserId,
        sender_name: 'You',
        ciphertext: ciphertextB64,
        iv: ivB64,
        reply_to_photo_id: null,
        seen_at: null,
        created_at: new Date().toISOString(),
        optimisticStatus: 'sending',
      };

      setDecryptedMap((prev) => ({ ...prev, [tempId]: payloadPlain }));
      if (onOptimisticMessageAdd) {
        onOptimisticMessageAdd(optimisticMsg);
      }

      const res = await api.sendMessage({ ciphertext: ciphertextB64, iv: ivB64 });
      setDecryptedMap((prev) => {
        const next = { ...prev, [res.message.id]: payloadPlain };
        delete next[tempId];
        return next;
      });
      if (onOptimisticMessageResolve) {
        onOptimisticMessageResolve(tempId, res.message);
      } else {
        onMessageSent(res.message);
      }
    } catch (err) {
      onOptimisticMessageFail?.(tempId);
      setText(trimmed);
      if (reply) setReplyTarget(reply);
      onToast(err instanceof Error ? err.message : 'Could not send message.', 'error');
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await sendRawText(text, replyTarget);
  };

  const handleDelete = async (messageId: string) => {
    try {
      triggerHaptic(6);
      setActiveActionMsgId(null);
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
      setActiveActionMsgId(null);
      window.setTimeout(() => setCopiedMsgId((curr) => (curr === msgId ? null : curr)), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const setReaction = (msgId: string, emoji: string) => {
    triggerHaptic(10);
    setReactionsMap((prev) => ({
      ...prev,
      [msgId]: prev[msgId] === emoji ? '' : emoji,
    }));
    setActiveActionMsgId(null);
  };

  const latestMyMsgId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].sender_id === currentUserId) {
        return messages[i].id;
      }
    }
    return null;
  }, [messages, currentUserId]);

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
        isLatestMine: isMine && msg.id === latestMyMsgId,
        isGroupStart: showDayDivider || !prevSame,
        isGroupEnd: !nextSame || (next ? formatDayLabel(next.created_at) !== dayLabel : true),
        showDayDivider,
        dayLabel,
      };
    });
  }, [messages, currentUserId, latestMyMsgId]);

  return (
    <div
      data-testid="chat-fullpage-view"
      className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden"
    >
      {/* Full-Width Messages Feed (clean breathing room above floating composer & dock) */}
      <div
        ref={feedRef}
        onScroll={handleScroll}
        onClick={() => {
          if (activeActionMsgId) setActiveActionMsgId(null);
          if (document.activeElement === textareaRef.current) {
            textareaRef.current?.blur();
          }
        }}
        className={`relative flex-1 overflow-y-auto px-4 pt-5 transition-[padding] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:px-6 ${
          dockHidden ? 'pb-24 md:pb-24' : 'pb-[152px] md:pb-24'
        }`}
      >
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center px-4 text-center">
            <div className="theme-surface-alt theme-muted-text flex h-11 w-11 items-center justify-center rounded-xl border">
              <Lock className="h-4 w-4" />
            </div>
            <BlurFadeText
              as="p"
              className="mt-4 font-display text-xl font-semibold tracking-tight"
            >
              Private thread with {partnerName}
            </BlurFadeText>
            <p className="theme-muted-text mt-1.5 text-xs leading-relaxed">
              Messages encrypt inside your browser before traveling live to your partner.
            </p>

            <div className="theme-divider mt-7 flex w-full max-w-xs flex-col divide-y border-y">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendRawText(prompt)}
                  className="flex min-h-[42px] cursor-pointer items-center justify-between px-1 text-left text-xs font-medium text-[#161413] transition-opacity hover:opacity-70 dark:text-[#F5F5F7]"
                >
                  <span>{prompt}</span>
                  <span aria-hidden="true" className="theme-muted-text text-xs">
                    Send
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl space-y-1">
            {groupedMessages.map(
              ({ msg, isMine, isLatestMine, isGroupStart, isGroupEnd, showDayDivider, dayLabel }) => {
                const rawPlain = decryptedMap[msg.id] ?? 'Decrypting...';
                const decoded = decodeChatEnvelope(rawPlain);
                const reaction = reactionsMap[msg.id] || '';
                const showActions = activeActionMsgId === msg.id;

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
                        <span className="theme-muted-text font-mono text-[11px] font-medium">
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
                        className={`flex max-w-[85%] flex-col gap-1.5 sm:max-w-[74%] ${
                          isMine ? 'items-end' : 'items-start'
                        }`}
                      >
                        {/* Message Bubble */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveActionMsgId((curr) => (curr === msg.id ? null : msg.id));
                          }}
                          onDoubleClick={() => setReaction(msg.id, '❤️')}
                          className={`relative cursor-pointer select-text break-words px-4 py-2.5 text-left text-[14.5px] leading-relaxed shadow-2xs ${bubbleCorners} ${
                            isMine ? 'theme-bubble-mine' : 'theme-bubble-partner border'
                          }`}
                        >
                          {decoded.replyTo && (
                            <span
                              className={`mb-1.5 block rounded-lg border px-2.5 py-1 text-xs ${
                                isMine
                                  ? 'border-white/20 bg-white/10 text-white/90 dark:border-black/15 dark:bg-black/10 dark:text-[#09090B]/85'
                                  : 'theme-surface-alt theme-muted-text'
                              }`}
                            >
                              <span className="block font-semibold">{decoded.replyTo.senderName}</span>
                              <span className="line-clamp-1">{decoded.replyTo.snippet}</span>
                            </span>
                          )}

                          <span className="whitespace-pre-wrap">{decoded.text}</span>

                          {reaction && (
                            <motion.span
                              initial={{ scale: 0.5 }}
                              animate={{ scale: 1 }}
                              transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                              className={`absolute -bottom-2 ${
                                isMine ? 'left-2' : 'right-2'
                              } inline-flex items-center justify-center rounded-full border border-black/[0.08] bg-white px-1.5 py-0.5 text-[10px] shadow-xs dark:border-white/[0.14] dark:bg-[#22222C]`}
                            >
                              {reaction}
                            </motion.span>
                          )}
                        </button>

                        {/* Hover / Tap Quick Actions */}
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`theme-surface shrink-0 items-center gap-0.5 rounded-full border p-0.5 shadow-sm ${
                            showActions ? 'inline-flex' : 'hidden group-hover:inline-flex'
                          }`}
                        >
                          {REACTION_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => setReaction(msg.id, emoji)}
                              aria-label={`React with ${emoji}`}
                              className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-xs transition-transform hover:scale-125 ${
                                reaction === emoji ? 'bg-black/10 dark:bg-white/15' : ''
                              }`}
                            >
                              {emoji}
                            </button>
                          ))}
                          <span className="mx-0.5 h-3.5 w-px bg-black/10 dark:bg-white/15" />
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(6);
                              setReplyTarget({
                                id: msg.id,
                                senderName: isMine ? 'You' : partnerName,
                                snippet: decoded.text.slice(0, 120),
                              });
                              setActiveActionMsgId(null);
                              textareaRef.current?.focus();
                            }}
                            aria-label="Reply to message"
                            className="theme-muted-text flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
                          >
                            <Reply className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg.id, decoded.text)}
                            aria-label="Copy message"
                            className="theme-muted-text flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7]"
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
                              className="theme-muted-text flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:text-red-500"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {(isGroupEnd || isLatestMine) && (
                        <div
                          className={`theme-muted-text flex items-center gap-1.5 px-1 text-[10px] ${
                            reaction ? 'mt-2.5' : 'mt-1'
                          }`}
                        >
                          {isGroupEnd && <span>{formatRelativeTime(msg.created_at)}</span>}
                          {isLatestMine && (
                            <span
                              data-testid="chat-read-receipt"
                              className={`inline-flex items-center gap-0.5 font-medium ${
                                msg.seen_at
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'theme-muted-text'
                              }`}
                            >
                              {isGroupEnd && <span aria-hidden="true">·</span>}
                              {msg.optimisticStatus === 'sending' ? (
                                <span>Sending...</span>
                              ) : msg.seen_at ? (
                                <>
                                  <CheckCheck className="h-3 w-3" />
                                  <span>Seen</span>
                                </>
                              ) : partnerOnline ? (
                                <>
                                  <CheckCheck className="h-3 w-3 opacity-70" />
                                  <span>Delivered</span>
                                </>
                              ) : (
                                <>
                                  <Check className="h-3 w-3 opacity-70" />
                                  <span>Sent</span>
                                </>
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </motion.div>
                  </React.Fragment>
                );
              },
            )}

            {/* Live Partner Typing Bubble */}
            <AnimatePresence>
              {partnerTyping && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.18 }}
                  className="mt-2 flex items-center gap-2"
                >
                  <div className="theme-surface inline-flex items-center gap-1 rounded-2xl border px-3.5 py-2.5">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:140ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:280ms]" />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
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
              className="theme-surface sticky bottom-2 left-1/2 flex h-9 w-9 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border shadow-md"
            >
              <ArrowDown className="h-4 w-4" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Floating Optical Glass Composer Stack (clear 16px separation above floating dock on mobile) */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 px-2.5 transition-[padding] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:px-6 ${
          dockHidden ? 'pb-3 md:pb-4' : 'pb-[80px] md:pb-4'
        }`}
      >
        {/* Quote-Reply Preview */}
        <AnimatePresence>
          {replyTarget && (
            <motion.div
              initial={{ height: 0, opacity: 0, y: 6 }}
              animate={{ height: 'auto', opacity: 1, y: 0 }}
              exit={{ height: 0, opacity: 0, y: 6 }}
              transition={{ duration: 0.16 }}
              data-testid="chat-reply-banner"
              className="liquid-dock-shell pointer-events-auto mx-auto mb-2 w-full max-w-4xl overflow-hidden rounded-2xl border px-3.5 py-2"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold">
                    Replying to {replyTarget.senderName}
                  </p>
                  <p className="theme-muted-text truncate text-xs">
                    {replyTarget.snippet}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="theme-muted-text flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Expandable Quick Emoji Strip */}
        <AnimatePresence>
          {showEmojis && (
            <motion.div
              initial={{ height: 0, opacity: 0, y: 6 }}
              animate={{ height: 'auto', opacity: 1, y: 0 }}
              exit={{ height: 0, opacity: 0, y: 6 }}
              transition={{ duration: 0.16 }}
              className="liquid-dock-shell pointer-events-auto mx-auto mb-2 w-full max-w-4xl overflow-hidden rounded-2xl border px-2 py-1.5 sm:px-3 sm:py-2"
            >
              <div className="flex items-center justify-between gap-0.5 sm:gap-1">
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      triggerHaptic(5);
                      setText((prev) => `${prev}${emoji}`);
                      textareaRef.current?.focus();
                    }}
                    className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[17px] transition-transform hover:scale-115 hover:bg-black/5 active:scale-90 dark:hover:bg-white/10 sm:h-9 sm:w-9 sm:text-lg"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Monochrome Composer Capsule */}
        <form
          onSubmit={handleSend}
          className="liquid-dock-shell pointer-events-auto relative mx-auto w-full max-w-4xl rounded-[26px] border px-2 py-1.5 sm:px-3 sm:py-2"
        >
          <div className="flex w-full items-end gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onOpenCamera();
              }}
              aria-label="Open camera for instant snap"
              className="theme-muted-text flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/5 hover:text-[#161413] dark:hover:bg-white/10 dark:hover:text-[#F5F5F7]"
            >
              <Camera className="h-[19px] w-[19px]" />
            </button>

            {onOpenSendPhotos && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  onOpenSendPhotos();
                }}
                aria-label="Send photos from device"
                className="theme-muted-text hidden h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/5 hover:text-[#161413] dark:hover:bg-white/10 dark:hover:text-[#F5F5F7] sm:flex"
              >
                <ImagePlus className="h-[19px] w-[19px]" />
              </button>
            )}

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                triggerHaptic(6);
                setShowEmojis((v) => !v);
              }}
              aria-label="Toggle quick emojis"
              className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
                showEmojis
                  ? 'bg-black/[0.08] text-[#161413] dark:bg-white/[0.16] dark:text-[#F5F5F7]'
                  : 'theme-muted-text hover:bg-black/5 hover:text-[#161413] dark:hover:bg-white/10 dark:hover:text-[#F5F5F7]'
              }`}
            >
              <Smile className="h-[19px] w-[19px]" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              maxLength={2000}
              value={text}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onChange={(e) => {
                const nextVal = e.target.value;
                setText(nextVal);
                notifyTypingActivity(nextVal.trim().length > 0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={`Message ${partnerName}...`}
              aria-label="Write an encrypted message"
              data-testid="chat-message-input"
              className={`theme-composer-input max-h-28 min-h-[38px] flex-1 resize-none rounded-2xl border px-3.5 py-2 text-sm leading-[1.35] outline-none transition-colors focus:border-[#161413]/40 dark:focus:border-white/40 ${
                composerScrollable ? 'overflow-y-auto' : 'overflow-hidden'
              }`}
            />

            <motion.button
              type="submit"
              disabled={!text.trim() || !roomKey}
              onMouseDown={(e) => e.preventDefault()}
              whileTap={{ scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 520, damping: 24 }}
              aria-label="Send message"
              data-testid="chat-send-button"
              className="theme-primary-btn flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-xs transition-opacity hover:opacity-90 disabled:opacity-25"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
            </motion.button>
          </div>
        </form>

        {/* Subtle bottom pill handle when dock is tucked away */}
        {dockHidden && !inputFocused && onDockHiddenChange && (
          <button
            type="button"
            onClick={() => onDockHiddenChange(false)}
            aria-label="Show navigation bar"
            data-testid="chat-reveal-dock-handle"
            className="pointer-events-auto mx-auto mt-1 flex h-3 w-16 cursor-pointer items-center justify-center md:hidden"
          >
            <span className="h-1 w-9 rounded-full bg-black/20 dark:bg-white/25" />
          </button>
        )}
      </div>
    </div>
  );
};
