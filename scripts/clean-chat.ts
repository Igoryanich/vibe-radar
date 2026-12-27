// Delete «X вступил / покинул» notices in the chat linked to the public channel (run at the end of every radar cycle).
// Telegram keeps a bot's unread updates for 24 h and lets a bot delete messages up to 48 h old, so a run every ~30 min
// catches all of them. Needs the bot to be an admin of the chat with «Удаление сообщений».
import { config } from "../src/config.ts";
import { Telegram } from "../src/telegram.ts";
import { joinLeaveNotices } from "../src/chatclean.ts";

if (!config.TELEGRAM_BOT_TOKEN) { console.log("clean-chat: no token, skipped"); process.exit(0); }
const tg = new Telegram(config.TELEGRAM_BOT_TOKEN);
const ch = await tg.call<{ linked_chat_id?: number }>("getChat", { chat_id: config.PUBLIC_CHANNEL_ID });
if (!ch.linked_chat_id) { console.log("clean-chat: no chat linked to the channel"); process.exit(0); }
const chatId = ch.linked_chat_id;
const me = await tg.call<{ id: number }>("getMe", {});
const member = await tg.call<{ status: string; can_delete_messages?: boolean }>("getChatMember", { chat_id: chatId, user_id: me.id });
const canDelete = member.status === "creator" || (member.status === "administrator" && member.can_delete_messages === true);
console.log("clean-chat: bot is", member.status, "| can delete:", canDelete);

const updates = await tg.call<{ update_id: number; message?: any }[]>("getUpdates", { allowed_updates: ["message"], timeout: 0 });
const ids = joinLeaveNotices(updates, chatId);
let deleted = 0;
if (canDelete) {
  for (const id of ids) {
    try { await tg.call("deleteMessage", { chat_id: chatId, message_id: id }); deleted++; }
    catch (e) { console.log("clean-chat: could not delete", id, String(e)); }
  }
}
// Acknowledge what was read only once it is handled; without the right, keep the updates so they are deleted later.
if (updates.length && (canDelete || ids.length === 0)) {
  await tg.call("getUpdates", { offset: updates[updates.length - 1].update_id + 1, timeout: 0, allowed_updates: ["message"] });
}
console.log(`clean-chat: ${updates.length} updates, ${ids.length} join/leave notices, ${deleted} deleted`);
