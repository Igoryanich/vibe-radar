// Send one owner-approved text, word for word (run by send-public.yml). Files hold Telegram HTML the owner saw in a preview:
//   approved/public-YYYY-MM-DD.html → daily issue, to the channel
//   approved/video-YYYY-MM-DD.html  → new YouTube video, to the channel, with the video's picture on top
//   approved/chat-YYYY-MM-DD.html   → message to the chat linked to the channel
import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { Telegram } from "../src/telegram.ts";

const file = process.env.FILE ?? "";
const kind = /^approved\/(public|video|chat)-\d{4}-\d{2}-\d{2}\.html$/.exec(file)?.[1];
if (!kind) throw new Error(`FILE must be approved/{public,video,chat}-YYYY-MM-DD.html, got "${file}"`);
if (!config.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN not set");
const text = readFileSync(file, "utf8").trim();
if (!text) throw new Error("empty file");
const tg = new Telegram(config.TELEGRAM_BOT_TOKEN);

let chatId: string | number = config.PUBLIC_CHANNEL_ID;
if (kind === "chat") {
  const ch = await tg.call<{ linked_chat_id?: number }>("getChat", { chat_id: config.PUBLIC_CHANNEL_ID });
  if (!ch.linked_chat_id) throw new Error("no chat linked to the channel");
  chatId = ch.linked_chat_id;
}
const youtube = /https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}/.exec(text)?.[0];
if (kind === "video" && !youtube) throw new Error("video post without a YouTube link");
const msg = await tg.call<{ message_id: number }>("sendMessage", {
  chat_id: chatId, text, parse_mode: "HTML",
  link_preview_options: kind === "video" ? { url: youtube, prefer_large_media: true, show_above_text: true } : { is_disabled: true },
});
console.log("sent", file, "message_id", msg.message_id);
