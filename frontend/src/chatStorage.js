export const LEGACY_CHAT_STORAGE_KEYS = [
  "fieldwise-chat-history",
  "fieldwise-chat-conversation",
];

export function getChatStorageKeys(userId) {
  const scope = userId == null ? "guest" : `user-${userId}`;
  return {
    messages: `fieldwise-chat-history:${scope}`,
    conversation: `fieldwise-chat-conversation:${scope}`,
  };
}
