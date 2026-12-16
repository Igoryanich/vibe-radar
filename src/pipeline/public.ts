// The public «Ai Weekly» channel: once a day, one issue built from all radars —
// GitHub projects from this radar, one agent skill from skill-radar, one news item (when a news feed is set).
// It is separate from this radar's own posts: own schedule, prompt, publication key and repeat list.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Config } from "../config.ts";
import { Db, json } from "../db.ts";
import type { Llm } from "../llm.ts";
import { errMsg, log } from "../log.ts";
import { ruDate } from "../prompt.ts";
import { checkPost, normalizeLink } from "../textcheck.ts";
import { hoursAgo, localDate, localHour, nowIso } from "../util.ts";
import { allowedLinks, currentScan, type ProjectRow, selectedItem, trustedFacts } from "./editorial.ts";

const COLS = "id, key, name, url, scan, hype_score, stage, status, post_count, last_post_at, last_post_message_id, published_metrics";
const USED_KEY = "public:used";

const answerSchema = z.object({ text: z.string().min(1), used_keys: z.array(z.string()) });

type Item = ReturnType<typeof selectedItem> & { project_key: string };

/** Facts for the writer: the radar's verdict and measured counters, without links to the private channel. */
function toItem(db: Db, p: ProjectRow, cfg: Config): Item {
  const { previous_post: _drop, ...rest } = selectedItem(db, { ...p, post_count: 0 }, cfg) as ReturnType<typeof selectedItem> & { previous_post?: unknown };
  return { ...rest, project_key: p.key } as Item;
}

/** Item keys a link points at: news by URL, GitHub repos as gh:owner/repo, other sites as web:host. */
export function keysOfLink(href: string): string[] {
  const keys = [`news:${href}`];
  try {
    const u = new URL(href);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const [owner, repo] = u.pathname.split("/").filter(Boolean);
    if (host === "github.com" && owner && repo) keys.push(`gh:${owner.toLowerCase()}/${repo.toLowerCase()}`);
    else if (host.endsWith(".github.io") && owner) keys.push(`gh:${host.slice(0, -".github.io".length)}/${owner.toLowerCase()}`, `web:${host}`);
    else keys.push(`web:${host}`);
  } catch {
    /* not a URL */
  }
  return keys;
}

/** Items in issues the owner sent by hand (approved/public-YYYY-MM-DD.html, see scripts/send-public.ts). */
export function sentByHand(dir: string, sinceDay: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const day = f.match(/^public-(\d{4}-\d{2}-\d{2})\.html$/)?.[1];
    if (!day || day < sinceDay) continue;
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/href="([^"]+)"/g)) for (const k of keysOfLink(m[1])) out.add(k);
  }
  return out;
}

const APPROVED_DIR = new URL("../../approved", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function usedRecently(db: Db, cfg: Config): Set<string> {
  const used = json<Record<string, string>>(db.kvGet(USED_KEY), {});
  const since = hoursAgo(24 * cfg.PUBLIC_REPEAT_DAYS);
  const out = new Set(Object.entries(used).filter(([, at]) => at >= since).map(([k]) => k));
  for (const k of sentByHand(APPROVED_DIR, since.slice(0, 10))) out.add(k);
  return out;
}

function rememberUsed(db: Db, cfg: Config, keys: string[]) {
  const used = json<Record<string, string>>(db.kvGet(USED_KEY), {});
  const since = hoursAgo(24 * cfg.PUBLIC_REPEAT_DAYS);
  const kept = Object.fromEntries(Object.entries(used).filter(([, at]) => at >= since));
  for (const k of keys) kept[k] = nowIso();
  db.kvSet(USED_KEY, JSON.stringify(kept));
}

/** Top fresh projects of one radar database that the public channel has not shown yet. */
function candidates(db: Db, cfg: Config, opts: { limit: number; checkVersion: boolean; skip: Set<string>; weekly?: boolean }): ProjectRow[] {
  return db
    .all<ProjectRow>(
      `SELECT ${COLS} FROM projects WHERE merged_into IS NULL AND last_scan_at >= ? AND status IN ('publish_post','digest_only')
         AND hype_score >= ? ORDER BY hype_score DESC, last_scan_at DESC LIMIT 80`,
      hoursAgo(opts.weekly ? 24 * 7 : cfg.PUBLIC_STALE_HOURS + 12), cfg.DIGEST_THRESHOLD,
    )
    .filter((p) => !opts.skip.has(p.key) && (!opts.checkVersion || currentScan(p)))
    .slice(0, opts.limit);
}

/** skill-radar's state database (its public `state` branch), or null when unavailable or stale. */
async function skillDb(cfg: Config): Promise<{ db: Db } | { skipped: string }> {
  if (!cfg.PUBLIC_SKILL_DB_URL) return { skipped: "no skill source" };
  try {
    const res = await fetch(cfg.PUBLIC_SKILL_DB_URL, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return { skipped: `skill db HTTP ${res.status}` };
    const path = join(tmpdir(), `skill-radar-${Date.now()}.db`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
    const db = new Db(path);
    const last = db.get<{ at: string | null }>("SELECT MAX(last_scan_at) AS at FROM projects")?.at;
    if (!last || last < hoursAgo(cfg.PUBLIC_STALE_HOURS)) return { skipped: `skill radar stale (last scan ${last})` };
    return { db };
  } catch (e) {
    return { skipped: `skill db: ${errMsg(e)}` };
  }
}

type News = { key: string; title: string; summary?: string; url: string; published_at?: string; source?: string };

/** News from this radar's own press feeds (config/sources.yaml, platform `press`): fresh, AI-relevant, not shown yet. */
function pressNews(db: Db, cfg: Config, skip: Set<string>, weekly: boolean): News[] {
  const since = hoursAgo(weekly ? 24 * 7 : cfg.PUBLIC_STALE_HOURS);
  return db
    .all<{ url: string; title: string; text: string | null; at: string | null; source: string }>(
      `SELECT i.url, i.title, i.text, COALESCE(i.item_created_at, i.first_seen) AS at, s.name AS source
         FROM items i JOIN sources s ON s.id = i.source_id
        WHERE i.platform = 'press' AND i.relevant = 1 AND i.first_seen >= ? AND COALESCE(i.item_created_at, i.first_seen) >= ?
        ORDER BY at DESC LIMIT 200`,
      since, since,
    )
    .filter((n) => n.url && n.title && !skip.has(`news:${n.url}`))
    .slice(0, weekly ? cfg.PUBLIC_WEEKLY_NEWS_MAX : cfg.PUBLIC_NEWS_MAX)
    .map((n) => ({ key: `news:${n.url}`, title: n.title, summary: (n.text ?? "").slice(0, weekly ? 200 : 500), url: n.url, published_at: n.at ?? undefined, source: n.source }));
}

/** News: an external JSON feed when PUBLIC_NEWS_URL is set, otherwise the radar's own press feeds. */
async function newsItems(db: Db, cfg: Config, skip: Set<string>, weekly: boolean): Promise<News[]> {
  if (!cfg.PUBLIC_NEWS_URL) return pressNews(db, cfg, skip, weekly);
  try {
    const res = await fetch(cfg.PUBLIC_NEWS_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return [];
    const list = (await res.json()) as News[];
    const since = hoursAgo(cfg.PUBLIC_STALE_HOURS);
    return list.filter((n) => n.url && n.title && (!n.published_at || n.published_at >= since) && !skip.has(`news:${n.url}`))
      .map((n) => ({ ...n, key: `news:${n.url}` }))
      .slice(0, 5);
  } catch (e) {
    log.warn("public news feed failed", { err: errMsg(e) });
    return [];
  }
}

const JARGON = /скилл|опенсорс|транскрибац|\bMCP\b|репозитори|плагин|\bCLI\b|\bAPI\b|фреймворк|деплой|инференс/i;

/** Fixed ending (owner, 2026-12-13): instead of a question to readers — ask them for finds to cover. */
export function publicFooter(chatUrl: string): string {
  const chat = chatUrl ? `<a href="${chatUrl}">в чат</a>` : "в чат";
  return `📬 <b>Подкиньте нам находку</b>\nЗнаете классный инструмент, навык для ИИ-помощника или проект, про который мало кто слышал? Киньте ссылку ${chat} с хештегом #находка — о лучших расскажем в канале и в видео.`;
}

/** Issue-level checks the generic post check does not cover: enough news, a link for every item, no jargon. */
export function issueProblems(text: string, opts: { used: string[]; urls: Map<string, string[]>; news: number; weekly: boolean; input?: string }): string[] {
  const out: string[] = [];
  const alt = text.match(/(бесплатн\S* )?(альтернатив|замен)\S*/i);
  if (alt && opts.input !== undefined && !/alternative|replacement|replace|альтернатив|замен/i.test(opts.input))
    out.push(`«${alt[0]}» — во входе нет платного аналога, который проект заменяет; убери это сравнение`);
  const hrefs = new Set([...text.matchAll(/href="([^"]+)"/g)].map((m) => normalizeLink(m[1])));
  const noLink = opts.used.filter((k) => opts.urls.has(k) && !(opts.urls.get(k) as string[]).some((u) => hrefs.has(normalizeLink(u))));
  if (noLink.length) out.push(`нет ссылки у пунктов: ${noLink.join(", ")} — у каждого пункта ссылка на его страницу`);
    // news = links inside the 🌍/🗓 section (it may stand anywhere; it ends at the next section or the end)
  const sec = text.split(/\n(?=(?:🌍|🗓) <b>)/)[1] ?? "";
  const head = sec.split(/\n(?=(?:🎁|🛠|⚡️|🧩|📬) <b>)/)[0];
  const bullets = (head.match(/<a\s+href=/g) ?? []).length;
  const need = Math.min(opts.weekly ? 6 : 4, opts.news);
  if (bullets < need) out.push(`новостей ${bullets}, нужно не меньше ${need} — добавь из NEWS_CANDIDATES`);
  // project names (bold) and code are not prose: «rust-blender-mcp» is a name, not jargon
  const j = text.replace(/<b>[^<]*<\/b>|<code>[^<]*<\/code>|<a [^>]*>|<\/a>/g, "").match(JARGON);
  if (j) out.push(`жаргон «${j[0]}» — замени простыми словами (навык, бесплатный код, программа…)`);
  return out;
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD local date. */
export function weekday(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

function systemPrompt(cfg: Config, day: string, weekly: boolean): string {
  const file = existsSync(cfg.PUBLIC_PROMPT_FILE) ? readFileSync(cfg.PUBLIC_PROMPT_FILE, "utf8") : "";
  if (!file) throw new Error(`no prompt at ${cfg.PUBLIC_PROMPT_FILE}`);
  const vars: Record<string, string> = {
    DATE: ruDate(day),
    MAX_CHARS: String(weekly ? cfg.PUBLIC_WEEKLY_MAX_CHARS : cfg.PUBLIC_MAX_CHARS),
    MODE: weekly ? "НЕДЕЛЯ" : "ДЕНЬ",
  };
  return file.replace(/\{\{([A-Z_]+)\}\}/g, (m, name: string) => {
    if (!(name in vars)) throw new Error(`prompt variable ${m} has no value`);
    return vars[name];
  });
}

/** Once a day after PUBLIC_HOUR_LOCAL: write the public issue and queue it for the public channel. */
export async function maybePublic(db: Db, llm: Llm, cfg: Config, force = false, now = Date.now()) {
  if (!cfg.PUBLIC_CHANNEL_ID) return { skipped: "no public channel" };
  const doneKey = `public:last:${cfg.PUBLIC_DRY_RUN ? "dry-run" : "live"}`;
  const day = localDate(cfg.TIMEZONE, new Date(now));
  if (!force && localHour(cfg.TIMEZONE, new Date(now)) < cfg.PUBLIC_HOUR_LOCAL) return { skipped: "not yet" };
  if (!force && db.kvGet(doneKey) === day) return { skipped: "already done today" };

  const skip = usedRecently(db, cfg);
  const weekly = weekday(day) === cfg.PUBLIC_WEEKLY_DAY;
  const github = candidates(db, cfg, { limit: weekly ? 12 : 8, checkVersion: true, skip, weekly }).map((p) => toItem(db, p, cfg));
  if (github.length < 2) {
    db.kvSet(doneKey, day);
    return { skipped: `only ${github.length} fresh projects` };
  }
  const sk = await skillDb(cfg);
  const skills = "db" in sk ? candidates(sk.db, cfg, { limit: weekly ? 6 : 4, checkVersion: false, skip, weekly }).map((p) => toItem(sk.db, p, cfg)) : [];
  const news = await newsItems(db, cfg, skip, weekly);

  const all = [...github, ...skills];
  const links = allowedLinks(all);
  for (const n of news) links.add(normalizeLink(n.url));
  const facts = { radar: trustedFacts(all), news };
  const keys = new Set([...all.map((x) => x.project_key), ...news.map((n) => n.key)]);
  // every URL of an item (its page, the posts about it, their outbound links) counts as that item's link
  const urls = new Map(all.map((x) => [x.project_key, JSON.stringify(x).match(/https?:\/\/[^"\s\\]+/g) ?? []] as [string, string[]]));
  const user =
    `GITHUB_CANDIDATES:\n${JSON.stringify(github)}\n\nSKILL_CANDIDATES:\n${JSON.stringify(skills)}\n\nNEWS_CANDIDATES:\n${JSON.stringify(news)}`;

  let note = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await llm.json({ system: systemPrompt(cfg, day, weekly), user: user + note, schema: answerSchema, tier: "editor", paid: true, maxTokens: 16384, temperature: 0.5 });
    let text = r.text.trim();
    const problems = checkPost(text, { maxChars: weekly ? cfg.PUBLIC_WEEKLY_MAX_CHARS : cfg.PUBLIC_MAX_CHARS, allowedLinks: links, data: facts });
    const used = r.used_keys.filter((k) => keys.has(k));
    if (!used.length) problems.push("used_keys пуст или не из входа");
    // A first-time reader must see at once that the issue has the free fun finds, not only news.
    if (!/В выпуске:[^\n]*🎁/.test(text.slice(0, 400))) problems.push("вторая строка должна быть «В выпуске: … 🎁 доступно и интересно …» — ровно как в формате");
    if (!text.includes("🎁 <b>ДОСТУПНО И ИНТЕРЕСНО</b>")) problems.push("нет раздела «🎁 ДОСТУПНО И ИНТЕРЕСНО»");

    // Style problems are retried, but on the last attempt they do not block the issue; checkPost problems always do.
    const soft = issueProblems(text, { used, urls, news: news.length, weekly, input: JSON.stringify([...github, ...skills]) });
    if (soft.length && (problems.length || attempt < 3)) problems.push(...soft);
    else if (soft.length) log.warn("public issue accepted with style notes", { soft });
    if (/каждый день|ежедневн|каждый вечер|по вечерам/i.test(text)) problems.push("обещание частоты или времени выпусков");
    if (!problems.length) {
      text = `${text.trim()}\n\n${publicFooter(cfg.PUBLIC_CHAT_URL)}`;
      const channel = cfg.PUBLIC_DRY_RUN ? "dry-run" : cfg.PUBLIC_CHANNEL_ID;
      db.run(
        `INSERT INTO publications(key, channel, kind, text, extra, status, priority, created_at) VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(key, channel) DO NOTHING`,
        `public:${day}`, channel, "public", text, JSON.stringify({ link_preview_options: { is_disabled: true } }), "pending", 98, nowIso(),
      );
      if (!cfg.PUBLIC_DRY_RUN) rememberUsed(db, cfg, used);
      db.kvSet(doneKey, day);
      return { queued: true, weekly, dry_run: cfg.PUBLIC_DRY_RUN, used, github: github.length, skills: skills.length, news: news.length, ...("skipped" in sk ? { skill_note: sk.skipped } : {}) };
    }
    log.warn("public draft failed checks", { problems, attempt });
    note = `\n\nПрошлый вариант не прошёл проверку: ${problems.join("; ")}. Исправь и верни JSON заново.` +
      (problems.some((p) => p.startsWith("цифры")) ? " Неподтверждённые числа удали или замени измеренными из items[].metrics." : "");
  }
  return { error: "draft failed checks 4 times" };
}
