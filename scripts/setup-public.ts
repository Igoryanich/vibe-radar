// One-off setup of the public «Ai Weekly» channel and its linked chat (run by setup-public.yml).
// MODE=check  → only report what the bot can do there.
// MODE=post   → channel: welcome photo (pinned) + first post; chat: topics with a pinned first message each.
// Run "post" once: Telegram has no way to list existing topics, so a second run would duplicate them.
import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { Telegram } from "../src/telegram.ts";

const token = config.TELEGRAM_BOT_TOKEN;
const channel = config.PUBLIC_CHANNEL_ID;
const mode = process.env.MODE ?? "check";
if (!token) throw new Error("TELEGRAM_BOT_TOKEN not set");
const tg = new Telegram(token);
const YOUTUBE = "https://www.youtube.com/channel/UC-sApWm7Z5Pkdp8REJAXbwQ";

const me = await tg.call<{ id: number; username: string }>("getMe", {});
const ch = await tg.call<{ title: string; username?: string; linked_chat_id?: number }>("getChat", { chat_id: channel });
const chMember = await tg.call<Record<string, unknown>>("getChatMember", { chat_id: channel, user_id: me.id });
console.log("channel:", ch.title, ch.username ? `@${ch.username}` : "(private)", "| bot:", chMember.status, "can_post:", chMember.can_post_messages);

let chat: { id: number; title?: string; username?: string; is_forum?: boolean; invite_link?: string } | null = null;
let chatMember: Record<string, unknown> | null = null;
if (ch.linked_chat_id) {
  chat = await tg.call<NonNullable<typeof chat>>("getChat", { chat_id: ch.linked_chat_id }).catch((e) => {
    console.log("chat: bot cannot see the linked chat —", String(e));
    return { id: ch.linked_chat_id as number };
  });
  chatMember = await tg.call("getChatMember", { chat_id: ch.linked_chat_id, user_id: me.id }).catch(() => null);
  console.log("chat:", chat?.title, chat?.username ? `@${chat.username}` : "(no @)", "| forum:", chat?.is_forum,
    "| bot:", chatMember?.status, "can_manage_topics:", chatMember?.can_manage_topics, "can_pin:", chatMember?.can_pin_messages);
} else console.log("chat: no discussion group linked to the channel");

if (mode !== "post") process.exit(0);

const chatAdmin = chatMember?.status === "administrator" || chatMember?.status === "creator";
let chatLink = chat?.username ? `https://t.me/${chat.username}` : chat?.invite_link ?? "";
if (!chatLink && chat && chatAdmin) chatLink = await tg.call<string>("exportChatInviteLink", { chat_id: chat.id }).catch(() => "");

// --- Chat topics first, so the channel posts can link to them.
const topics: { name: string; icon: number; text: string }[] = [
  { name: "🔎 Находки", icon: 0x6FB9F0, text: "Сюда кидаем находки для следующего топа 👇\nФормат: ссылка + чем удивило + что успели проверить.\nСамые интересные войдут в следующее видео, и я назову, кто их нашёл." },
  { name: "🛠 Не запускается", icon: 0xFFD67E, text: "Не получается запустить проект из видео? Пришлите: название проекта, систему (Windows / Mac), что делали и текст ошибки или скриншот.\n⚠️ Никогда не присылайте ключи, пароли и токены.\nСомневаетесь в команде установки — киньте её сюда до запуска, обсудим." },
  { name: "🎨 Что получилось", icon: 0xCB86DB, text: "Попробовали героиню, которая повторяет мимику? Запишите, как она кривляется вместе с вами, и киньте сюда 😄\nСюда же — всё, что у вас получилось с нейросетями из видео." },
  { name: "💬 Болталка", icon: 0x8EEE98, text: "Просто общаемся: знакомимся, делимся, что нового в ИИ попробовали. Привет! 👋" },
  { name: "📌 Правила", icon: 0xFF93B2, text: "Правила чата:\n1. Без спама и оскорблений.\n2. Рекламу своих проектов — только в «Находках» и не чаще раза в неделю.\n3. Ссылки — на официальные сайты и GitHub.\n4. Без пиратки, взломов и чужих личных данных.\n5. Вопрос новичка — это нормально." },
];
const topicLink: Record<string, string> = {};
if (chat?.is_forum && chatAdmin && chatMember?.can_manage_topics) {
  for (const t of topics) {
    const topic = await tg.call<{ message_thread_id: number }>("createForumTopic", { chat_id: chat.id, name: t.name, icon_color: t.icon });
    const msg = await tg.call<{ message_id: number }>("sendMessage", { chat_id: chat.id, message_thread_id: topic.message_thread_id, text: t.text });
    await tg.call("pinChatMessage", { chat_id: chat.id, message_id: msg.message_id, disable_notification: true }).catch((e) => console.log("pin in topic failed:", String(e)));
    topicLink[t.name] = chat.username ? `https://t.me/${chat.username}/${topic.message_thread_id}` : `https://t.me/c/${String(chat.id).replace(/^-100/, "")}/${topic.message_thread_id}`;
    console.log("topic created:", t.name);
  }
} else if (chat && chatAdmin) {
  // Discussion groups of channels cannot have topics (Telegram, 2026-12): one pinned guide with hashtags instead.
  const guide = [
    "👋 Привет! Это чат канала Ai Weekly.",
    "",
    "Чтобы всё легко находилось, ставьте хештег:",
    "🔎 #находка — нейросеть или проект для следующего топа (ссылка + чем удивило). Лучшие войдут в видео, и я назову, кто нашёл.",
    "🛠 #помогите — не получается запустить: проект, система (Windows / Mac), что делали, текст ошибки или скриншот.",
    "🎨 #результат — покажите, что получилось (например, видео с героиней, которая повторяет мимику 😄).",
    "",
    "⚠️ Никогда не присылайте ключи, пароли и токены.",
    "",
    "Правила: без спама и оскорблений; реклама своих проектов — только с #находка и не чаще раза в неделю; ссылки — на официальные сайты и GitHub; без пиратки, взломов и чужих личных данных. Вопрос новичка — это нормально.",
  ].join("\n");
  const msg = await tg.call<{ message_id: number }>("sendMessage", { chat_id: chat.id, text: guide });
  await tg.call("pinChatMessage", { chat_id: chat.id, message_id: msg.message_id, disable_notification: true }).catch((e) => console.log("pin in chat failed:", String(e)));
  console.log("chat guide posted and pinned:", msg.message_id);
} else console.log("chat skipped: bot is not an admin there");

const a = (href: string | undefined, label: string) => (href ? `<a href="${href}">${label}</a>` : label);

// --- Channel: welcome photo + caption, pinned.
const caption = [
  "👋 Это Telegram-канал <b>Ai Weekly</b> с YouTube. Здесь — ссылки на нейросети из роликов, новые находки и обсуждение ваших экспериментов.",
  "",
  "🔎 <b>Следующий топ собираете вы</b>",
  `Нашли нейросеть или проект, который вас удивил? Киньте в ${a(chatLink || undefined, "чат")} с хештегом #находка. Самые интересные войдут в следующее видео — и я назову, кто их нашёл.`,
  "",
  "💬 <b>В чате:</b>",
  "• #находка — проект для следующего топа",
  "• #помогите — не получается запустить",
  "• #результат — покажите, что получилось",
  "• или просто пообщаться",
  "",
  `${a(chatLink || undefined, "Чат")} · ${a(YOUTUBE, "YouTube")}`,
].join("\n");
const form = new FormData();
form.set("chat_id", channel);
form.set("caption", caption);
form.set("parse_mode", "HTML");
form.set("photo", new Blob([readFileSync("assets/public-welcome.png")], { type: "image/png" }), "welcome.png");
const photoRes = (await (await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", body: form })).json()) as { ok: boolean; result?: { message_id: number }; description?: string };
if (!photoRes.ok || !photoRes.result) throw new Error(`welcome photo failed: ${photoRes.description}`);
await tg.call("pinChatMessage", { chat_id: channel, message_id: photoRes.result.message_id, disable_notification: true });
console.log("welcome posted and pinned:", photoRes.result.message_id);

// --- Channel: first content post.
const first = [
  "📈 <b>5 проектов недели с GitHub</b>",
  "",
  "1. <b>Magnitude</b> — запускает большие нейросети на обычном компьютере: часть держит в видеокарте, часть в памяти и на диске. Бесплатно, без интернета. На слабом ПК — медленно.",
  '→ <a href="https://github.com/magnitudedev/magnitude">проект</a>',
  "",
  "2. <b>Sculta</b> — 3D-модели для ИИ-помощников, весит меньше 2 МБ (Blender — почти гигабайт). Для предметов и деталей, не для персонажей.",
  '→ <a href="https://github.com/wrong-nebula/sculta">проект</a>',
  "",
  "3. <b>pixelcore</b> — пиксельные картинки, анимации и мини-игры по описанию словами. Нужен ИИ-помощник вроде Claude Code.",
  '→ <a href="https://github.com/xikhar/pixelcore">проект</a>',
  "",
  "4. <b>LangCore Live2D Studio</b> — оживляет нарисованного персонажа, он повторяет вашу мимику через камеру. Пробуется прямо в браузере.",
  '→ <a href="https://langcore-live2d-studio.togetherconsider.workers.dev">открыть</a>',
  "",
  "5. <b>awesome-free-ai-apis</b> — список бесплатных ИИ-сервисов: 89 сервисов, в 82 карта не нужна. Бесплатные тарифы иногда закрывают — проверяйте.",
  '→ <a href="https://github.com/RitOnchain/awesome-free-ai-apis">проект</a>',
  "",
  "<b>С чего начать:</b>",
  "• без установки → LangCore Live2D Studio (в браузере)",
  "• если есть Claude Code → pixelcore",
  "• запустить нейросеть на своём ПК → Magnitude",
  "",
  "💬 Что из этого попробовали бы первым? Пишите в комментариях. А если нашли что-то интереснее — киньте в чат с хештегом #находка.",
].join("\n");
const firstId = await tg.send(channel, first);
console.log("first post:", firstId);
