import assert from "node:assert/strict";
import { test } from "node:test";
import { issueProblems, weekday } from "../src/pipeline/public.ts";

test("weekday: 2026-12-13 is Sunday", () => {
  assert.equal(weekday("2026-12-13"), 0);
  assert.equal(weekday("2026-12-14"), 1);
});

test("issueProblems: missing link, too few weekly news, jargon", () => {
  const urls = new Map([["gh:a/b", "https://github.com/a/b"]]);
  const text = "🗓 <b>Главное</b>\n• one <a href=\"https://x.com/1\">s</a>\n🛠 <b>P</b>\n<b>B</b> — скилл для всех";
  const p = issueProblems(text, { used: ["gh:a/b"], urls, news: 10, weekly: true });
  assert.equal(p.length, 3);
  const ok = "• 1\n• 2\n🛠 <b>B</b> — навык <a href=\"https://github.com/a/b\">проект</a>";
  assert.deepEqual(issueProblems(ok, { used: ["gh:a/b"], urls, news: 2, weekly: false }), []);
});
