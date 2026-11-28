import React, { useEffect, useRef, useState } from 'react';
import { Camera, Lock, Send, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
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
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const listEndRef = useRef<HTMLDivElement | null>(null);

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

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (!roomKey) {
      onToast('Encryption key is still loading. Wait a moment and retry.', 'error');
      return;
    }

    setSending(true);
    try {
      const { ciphertextB64, ivB64 } = await encryptTextWithRoomKey(roomKey, trimmed);
      setText('');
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

  const handleDelete = async (messageId: string) => {
    try {
      await api.deleteMessage(messageId);
      onMessageDeleted(messageId);
    } catch {
      onToast('Could not delete message.', 'error');
    }
  };

  return (
    <div className="animate-fade-up mx-auto flex h-[calc(100vh-14.5rem)] min-h-[420px] max-w-3xl flex-col overflow-hidden rounded-3xl border border-[#E9E6E1] bg-white shadow-xs dark:border-white/[0.09] dark:bg-[#121216] md:h-[calc(100vh-13rem)]">
      {/* Chat Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[#E9E6E1] px-5 py-3.5 dark:border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate font-display text-lg font-semibold text-[#161413] dark:text-[#F5F5F7]">
              {partnerName}
            </h1>
            <span
              className={`h-2 w-2 rounded-full ${
                partnerOnline
                  ? 'bg-[#B83B52] dark:bg-[#F4607E]'
                  : 'bg-[#D4CFC8] dark:bg-zinc-600'
              }`}
              aria-hidden="true"
            />
          </div>
          <p className="inline-flex items-center gap-1.5 text-xs text-[#66615C] dark:text-[#9898A2]">
            <Lock className="h-3 w-3 text-[#B83B52] dark:text-[#F4607E]" />
            <span>{partnerOnline ? 'Active now · End-to-end encrypted' : 'End-to-end encrypted chat'}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenCamera}
          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
        >
          <Camera className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Instant snap</span>
        </button>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#FAF9F7] text-[#B83B52] dark:bg-[#19191F] dark:text-[#F4607E]">
              <Lock className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-[#161413] dark:text-[#F5F5F7]">
              Private notes between you and {partnerName}
            </p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2]">
              Every message is encrypted in your browser before delivery and arrives live.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.sender_id === currentUserId;
            const bodyText = decryptedMap[msg.id] ?? '...';
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 460, damping: 30 }}
                className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex max-w-[82%] items-end gap-1.5 sm:max-w-[72%]">
                  {isMine && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(msg.id)}
                      aria-label="Delete message"
                      className="mb-1 hidden h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#9898A2] transition-colors hover:bg-red-500/10 hover:text-red-500 group-hover:inline-flex"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                  <div
                    className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words ${
                      isMine
                        ? 'rounded-br-md bg-[#161413] text-white dark:bg-[#F5F5F7] dark:text-[#09090B]'
                        : 'rounded-bl-md border border-[#E9E6E1] bg-[#FAF9F7] text-[#161413] dark:border-white/[0.08] dark:bg-[#19191F] dark:text-[#F5F5F7]'
                    }`}
                  >
                    {bodyText}
                  </div>
                </div>
                <span className="mt-1 px-1 text-[10px] text-[#66615C] dark:text-[#9898A2]">
                  {formatRelativeTime(msg.created_at)}
                </span>
              </motion.div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="flex items-center gap-2.5 border-t border-[#E9E6E1] bg-[#FAF9F7]/70 px-4 py-3 dark:border-white/[0.08] dark:bg-[#0D0D11] sm:px-5"
      >
        <input
          type="text"
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Message ${partnerName}...`}
          aria-label="Write an encrypted message"
          data-testid="chat-message-input"
          className="min-h-[44px] flex-1 rounded-full border border-[#E9E6E1] bg-white px-4 text-sm text-[#161413] outline-none transition-colors placeholder:text-[#8E8882] focus:border-[#B83B52] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:placeholder:text-[#767682] dark:focus:border-[#F4607E]"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending || !roomKey}
          aria-label="Send message"
          data-testid="chat-send-button"
          className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#161413] text-white transition-transform active:scale-92 disabled:opacity-40 dark:bg-[#F5F5F7] dark:text-[#09090B]"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};
