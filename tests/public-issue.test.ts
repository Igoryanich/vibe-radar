import assert from "node:assert/strict";
import { test } from "node:test";
import { issueProblems, keysOfLink, sentByHand, weekday } from "../src/pipeline/public.ts";

test("weekday: 2026-12-13 is Sunday", () => {
  assert.equal(weekday("2026-12-13"), 0);
  assert.equal(weekday("2026-12-14"), 1);
});

test("issueProblems: missing link, too few weekly news, jargon", () => {
  const urls = new Map([["gh:a/b", ["https://github.com/a/b", "https://a.dev"]]]);
  const text = "🗓 <b>Главное</b>\n🎬 one <a href=\"https://x.com/1\">s</a>\n🛠 <b>P</b>\n<b>B</b> — скилл для всех";
  const p = issueProblems(text, { used: ["gh:a/b"], urls, news: 10, weekly: true });
  assert.equal(p.length, 3);
  const ok = "x\n🌍 <b>Г</b>\n🎬 <a href=\"https://x.com/1\">1</a>\n🎨 <a href=\"https://x.com/2\">2</a>\n🛠 <b>B</b> — навык <a href=\"https://github.com/a/b\">проект</a>";
  assert.deepEqual(issueProblems(ok, { used: ["gh:a/b"], urls, news: 2, weekly: false }), []);
});

test("issueProblems: project name with mcp is not jargon; any own link counts", () => {
  const urls = new Map([["gh:a/b-mcp", ["https://github.com/a/b-mcp", "https://b.dev"]]]);
  const text = "x\n🌍 <b>Г</b>\n🎬 <a href=\"https://x.com/1\">1</a>\n🎨 <a href=\"https://x.com/2\">2</a>\n🛠 <b>b-mcp</b> — навык <a href=\"https://b.dev\">сайт</a>";
  assert.deepEqual(issueProblems(text, { used: ["gh:a/b-mcp"], urls, news: 2, weekly: false }), []);
});

test("issues sent by hand count as used: GitHub repos, sites and news", () => {
  assert.deepEqual(keysOfLink("https://github.com/AlexsJones/llmfit"), ["news:https://github.com/AlexsJones/llmfit", "gh:alexsjones/llmfit"]);
  assert.ok(keysOfLink("https://www.no-slop-ui.dev").includes("web:no-slop-ui.dev"));
  const used = sentByHand(new URL("../approved", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "2026-12-16");
  assert.ok(used.has("gh:arjun988/blender-skills"));
  assert.ok(keysOfLink("https://doorlessai.github.io/explainer-video/").includes("gh:doorlessai/explainer-video"));
  assert.ok(!used.has("gh:maobao-ai/banana3-25d-parallax")); // only in the 13 Dec issue, before sinceDay
});
