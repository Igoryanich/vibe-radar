// Which messages in the channel's chat are join/leave notices («X вступил в группу», «X покинул группу»).
// The owner asked to remove them (2026-12-27). Only service messages are matched: people's own texts are never touched.

type Msg = { message_id: number; chat: { id: number }; new_chat_members?: unknown[]; left_chat_member?: unknown };
type Update = { update_id: number; message?: Msg };

export function joinLeaveNotices(updates: Update[], chatId: number): number[] {
  const ids: number[] = [];
  for (const u of updates) {
    const m = u.message;
    if (!m || m.chat.id !== chatId) continue;
    if ((m.new_chat_members && m.new_chat_members.length > 0) || m.left_chat_member) ids.push(m.message_id);
  }
  return ids;
}
