export interface ChatReplyPreview {
  id: string;
  senderName: string;
  snippet: string;
}

export interface DecodedChatMessage {
  text: string;
  replyTo: ChatReplyPreview | null;
}

interface ChatEnvelopePayload {
  __onlyusChat: 1;
  text: string;
  replyTo?: ChatReplyPreview | null;
}

export function encodeChatEnvelope(
  text: string,
  replyTo?: ChatReplyPreview | null,
): string {
  if (!replyTo) return text;
  const trimmedSnippet = replyTo.snippet.trim().slice(0, 140);
  const payload: ChatEnvelopePayload = {
    __onlyusChat: 1,
    text,
    replyTo: {
      id: replyTo.id,
      senderName: replyTo.senderName,
      snippet: trimmedSnippet,
    },
  };
  return JSON.stringify(payload);
}

export function decodeChatEnvelope(plaintext: string): DecodedChatMessage {
  if (!plaintext.startsWith('{')) {
    return { text: plaintext, replyTo: null };
  }
  try {
    const parsed = JSON.parse(plaintext) as Partial<ChatEnvelopePayload>;
    if (parsed && parsed.__onlyusChat === 1 && typeof parsed.text === 'string') {
      const replyTo =
        parsed.replyTo &&
        typeof parsed.replyTo.id === 'string' &&
        typeof parsed.replyTo.senderName === 'string' &&
        typeof parsed.replyTo.snippet === 'string'
          ? parsed.replyTo
          : null;
      return { text: parsed.text, replyTo };
    }
  } catch {
    // Legacy plain-text message starting with '{'
  }
  return { text: plaintext, replyTo: null };
}

export function computeNextChatDockHidden(params: {
  inputFocused: boolean;
  hasDraftText: boolean;
  scrollDeltaY: number;
  prevHidden: boolean;
}): boolean {
  const { inputFocused, hasDraftText, scrollDeltaY, prevHidden } = params;
  if (inputFocused || hasDraftText) {
    return true;
  }
  if (scrollDeltaY > 14) {
    return true;
  }
  if (scrollDeltaY < -10) {
    return false;
  }
  return prevHidden;
}
