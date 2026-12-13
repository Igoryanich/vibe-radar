// Send one owner-approved public issue, word for word, to the «Ai Weekly» channel (run by send-public.yml).
// The file is the draft the owner saw in the preview: approved/public-YYYY-MM-DD.html (Telegram HTML).
import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { Telegram } from "../src/telegram.ts";

const file = process.env.FILE ?? "";
if (!/^approved\/public-\d{4}-\d{2}-\d{2}\.html$/.test(file)) throw new Error(`FILE must be approved/public-YYYY-MM-DD.html, got "${file}"`);
if (!config.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN not set");
const text = readFileSync(file, "utf8").trim();
if (!text) throw new Error("empty file");
const tg = new Telegram(config.TELEGRAM_BOT_TOKEN);
const msg = await tg.call<{ message_id: number }>("sendMessage", {
  chat_id: config.PUBLIC_CHANNEL_ID, text, parse_mode: "HTML", link_preview_options: { is_disabled: true },
});
console.log("sent", file, "message_id", msg.message_id);
