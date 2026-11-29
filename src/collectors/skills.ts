import { fetchText } from "../http.ts";
import type { Collector, RawItem } from "./types.ts";

// ── skills.sh — the largest public catalogue of agent skills (Claude Code, Codex, Cursor…) ────────────
// No API: the trending page (https://www.skills.sh/trending, "Trending (24h)") embeds its list as JSON in the
// Next.js payload: {"source":"owner/repo","skillId":"…","name":"…","installs":N}. A source is a GitHub repo
// ("owner/repo") or a site ("proseify.xyz"). Each repo becomes one item that links to the repo, so the skill
// joins the repo's project and the repo's own star growth is measured as usual.
//
// Install counts are gamed: in Nov 2026 a farm of identical "superpowers" clones (ai-video-generation,
// twitter-automation… under a dozen owners) sat near the top, each also carrying one or two copied real skills.
// A repo where at least half of the listed skills are listed by MIN_CLONE_OWNERS+ owners is treated as a clone
// and dropped. Only the top TOP_N repos are kept: a listing adds a mention, so more would crowd the scan.

const MIN_CLONE_OWNERS = 3;
const TOP_N = 25;
const ROW = /"source":"([^"]+)","skillId":"([^"]+)","name":"([^"]+)","installs":(\d+)/g;

export function parseSkillsSh(html: string, pageUrl = "https://www.skills.sh/trending"): RawItem[] {
  const plain = html.replace(/\\"/g, '"');
  const repos = new Map<string, { installs: number; skills: Map<string, number> }>();
  const ownersOf = new Map<string, Set<string>>();
  for (const m of plain.matchAll(ROW)) {
    const [, source, skillId, , n] = m;
    if (!/^[\w.-]+(?:\/[\w.-]+)?$/.test(source)) continue;
    const e = repos.get(source) ?? { installs: 0, skills: new Map<string, number>() };
    e.skills.set(skillId, Math.max(e.skills.get(skillId) ?? 0, Number(n)));
    e.installs = Math.max(e.installs, Number(n));
    repos.set(source, e);
    const owners = ownersOf.get(skillId) ?? new Set<string>();
    owners.add(source);
    ownersOf.set(skillId, owners);
  }
  const origin = new URL(pageUrl).origin;
  const out: RawItem[] = [];
  for (const [source, e] of repos) {
    const ids = [...e.skills.keys()];
    const cloned = ids.filter((id) => (ownersOf.get(id)?.size ?? 0) >= MIN_CLONE_OWNERS).length;
    if (cloned * 2 >= ids.length) continue;
    const top = [...e.skills].sort((a, b) => b[1] - a[1]);
    const link = source.includes("/") ? `https://github.com/${source}` : `https://${source}`;
    out.push({
      url: `${origin}/${source}/${top[0][0]}`,
      title: `${source.split("/").pop()} — skill «${top[0][0]}» in skills.sh trending`,
      text: `Agent skill(s) from ${source} on skills.sh trending (24h): ${top.slice(0, 8).map(([id, n]) => `${id} (${n} installs)`).join(", ")}.`,
      author: source.includes("/") ? source.split("/")[0] : undefined,
      link,
      links: [link],
      createdAt: null,
      metrics: { installs_24h: e.installs },
    });
  }
  return out.sort((a, b) => (b.metrics.installs_24h ?? 0) - (a.metrics.installs_24h ?? 0));
}

export const skillsShCollector: Collector = {
  async collect(source) {
    const { text } = await fetchText(source.url, { headers: { Accept: "text/html" } });
    const items = parseSkillsSh(text, source.url);
    if (!items.length) throw new Error("skills.sh: no skills found in the page (layout changed?)");
    return items.slice(0, TOP_N);
  },
};
