#!/usr/bin/env node
/**
 * Write "golf babies" sketches with Claude: two babies on a golf course,
 * talking golf or doing something dumb on the course, as short AI video Reels.
 *
 *   npm run babies                                  # 3 sketches, mixed styles
 *   npm run babies -- --style talk "range etiquette"  # babies chatting golf
 *   npm run babies -- --style slapstick --count 5   # physical comedy
 *   npm run babies -- --pool 20                     # write 20, keep the best 3
 *
 * Claude writes a pool of sketches (12 by default, never fewer than 3x the
 * count), a second call judges them as a tough golf-comedy editor, and only
 * the top --count become drafts. Writing is cheap and the video is not, so
 * the culling happens here rather than after paying for renders.
 *
 * Drafts land in scripts/drafts/ like every other script, so `npm run review`
 * gates them. After approving one, turn it into a video:
 *
 *   npm run render:babies -- <slug>
 *
 * The babies are a recurring pair whose looks live in scripts/lib/babies.mjs.
 *
 * Requires ANTHROPIC_API_KEY in .env.
 */
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  writerSystem,
  SKETCH_SCHEMA,
  JUDGE_SYSTEM,
  JUDGE_SCHEMA,
  judgeListing,
  BABIES_DEDUPE as BABIES_DEDUPE_SYSTEM,
  buildSketch,
} from "./lib/babies-writer.mjs";
import { loadCorpus, judgeDuplicates } from "./lib/dedupe.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scriptsDir = join(root, "scripts");
const draftsDir = join(scriptsDir, "drafts");
const rejectedDir = join(scriptsDir, "rejected");

if (!process.env.ANTHROPIC_API_KEY) {
  try {
    process.loadEnvFile(join(root, ".env"));
  } catch {
    // no .env file — fall through to the check below
  }
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Add it to .env (see .env.example).");
  process.exit(1);
}

// ---- Args: [--count N] [--pool N] [--style talk|slapstick|mix] [topic...] ----
const args = process.argv.slice(2);
let count = 3;
let pool;
let style = "mix";
const topicWords = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--count" || args[i] === "-n") count = parseInt(args[++i], 10);
  else if (args[i] === "--pool") pool = parseInt(args[++i], 10);
  else if (args[i] === "--style") style = args[++i];
  else topicWords.push(args[i]);
}
if (!Number.isFinite(count) || count < 1) {
  console.error("--count must be a positive integer.");
  process.exit(1);
}
pool ??= Math.max(12, count * 3);
if (!Number.isFinite(pool) || pool < count) {
  console.error("--pool must be a number at least as large as --count.");
  process.exit(1);
}
if (!["talk", "slapstick", "mix"].includes(style)) {
  console.error(`--style must be talk, slapstick or mix (got "${style}").`);
  process.exit(1);
}
const topic = topicWords.join(" ").trim() || "the everyday indignities of weekend golf";

// Hooks across every script, so the babies don't redo a premise Bogey or they
// have already used.
const hooksIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => {
          try {
            return JSON.parse(readFileSync(join(dir, f), "utf8")).hook;
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : [];
const existingHooks = [...hooksIn(scriptsDir), ...hooksIn(draftsDir), ...hooksIn(rejectedDir)];

// Past babies sketches as premises (the hook plus what physically happened),
// not just hooks. Hooks alone let the same gag back in under new wording: the
// flagstick tug aired three times in three weeks, twice with the same hook.
const babiesCorpus = loadCorpus([scriptsDir, draftsDir, rejectedDir]).filter((s) => s.kind === "babies");
const existingPremises = babiesCorpus.map((s) => `${s.hook} — ${String(s.action ?? "").split(/[;.]/)[0].trim()}`);

const SYSTEM = writerSystem(style);

const schema = SKETCH_SCHEMA;

const userPrompt =
  `Write ${pool} distinct golf-baby sketches about: ${topic}. Vary the premise, the setting ` +
  `and which comedy technique each one leans on.` +
  (existingPremises.length
    ? `\n\nThese babies sketches already exist. Do NOT redo any of these gags, even in a new ` +
      `setting or with new lines — the same physical bit (tugging the flagstick, a runaway ` +
      `cart, the hat over the eyes as the WHOLE joke) is the same sketch to a viewer:\n` +
      existingPremises.map((h) => `- ${h}`).join("\n")
    : "") +
  (existingHooks.length
    ? `\n\nAnd don't reuse or lightly reword any of these hooks from the rest of the page:\n` +
      existingHooks.map((h) => `- ${h}`).join("\n")
    : "");

// ---- Generate -------------------------------------------------------------
const client = new Anthropic();
console.log(`👶👶  Writing ${pool} ${style} sketch(es) on "${topic}" to keep the best ${count}...\n`);

// Streamed: a 12-sketch pool needs an output budget the SDK refuses to wait
// on without streaming.
const response = await client.messages
  .stream({
    model: "claude-opus-4-8",
    max_tokens: 32000,
    thinking: { type: "adaptive" },
    system: SYSTEM,
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: userPrompt }],
  })
  .finalMessage();

const textBlock = response.content.find((b) => b.type === "text");
if (!textBlock) {
  console.error("No text output from the model. Stop reason:", response.stop_reason);
  process.exit(1);
}
const { sketches: written_ } = JSON.parse(textBlock.text);

// ---- Judge ----------------------------------------------------------------
const JUDGE = JUDGE_SYSTEM;
const judgeSchema = JUDGE_SCHEMA;

const listing = judgeListing(written_);

console.log(`⚖️   Judging ${written_.length} sketches...\n`);
const verdict = await client.messages.create({
  model: "claude-opus-4-8",
  max_tokens: 8000,
  thinking: { type: "adaptive" },
  system: JUDGE,
  output_config: { effort: "medium", format: { type: "json_schema", schema: judgeSchema } },
  messages: [{ role: "user", content: `Score every one of these sketches:\n\n${listing}` }],
});
const verdictText = verdict.content.find((b) => b.type === "text");
if (!verdictText) {
  console.error("No text output from the judge. Stop reason:", verdict.stop_reason);
  process.exit(1);
}
const ratingOf = new Map(JSON.parse(verdictText.text).ratings.map((r) => [r.index, r]));
// An unrated sketch sorts last rather than sneaking through on a missing score.
const ranked = written_
  .map((s, i) => ({ s, r: ratingOf.get(i) ?? { score: 0, reason: "not rated" } }))
  .sort((a, b) => b.r.score - a.r.score);

// ---- Screen for repeats ---------------------------------------------------
// The writer is shown every past premise and still reaches for the same gags
// (the flagstick tug aired three times in three weeks), so the best of the
// pool are checked against the existing babies sketches before any is kept:
// the same lexical shortlist + Claude verdict that screens the tips. Only the
// top of the ranking is screened, enough to fill the count with room to
// spare, so a big pool doesn't mean a big screening bill.
const BABIES_DEDUPE = BABIES_DEDUPE_SYSTEM;

const screenN = Math.min(ranked.length, count * 2 + 2);
const toScreen = ranked.slice(0, screenN).map((x, i) => ({
  x,
  candidate: {
    slug: `candidate-${i}`,
    hook: x.s.hook,
    beats: (x.s.dialogue ?? []).map((d) => `${d.speaker}: ${d.line}`),
    action: x.s.action,
  },
}));
const repeats = new Set();
if (babiesCorpus.length) {
  console.log(`🔁  Screening the top ${screenN} against ${babiesCorpus.length} existing babies sketches...\n`);
  try {
    const verdicts = await judgeDuplicates({
      client,
      candidates: toScreen.map((t) => t.candidate),
      corpus: babiesCorpus,
      system: BABIES_DEDUPE,
      shortlistSize: 8,
    });
    const bySlug = new Map(verdicts.map((v) => [v.slug, v]));
    for (const t of toScreen) {
      const v = bySlug.get(t.candidate.slug);
      if (v?.duplicate) {
        repeats.add(t.x);
        console.log(`🔁  repeat of ${v.of}: ${t.x.s.hook} — ${v.why}`);
      }
    }
  } catch (e) {
    // Nobody is watching the scheduled run: a failed screen costs a possible
    // repeat, which is better than an empty queue.
    console.warn(`⚠️  Repeat screen failed, keeping the ranking unscreened: ${e.message.slice(0, 200)}`);
  }
}
// Unscreened sketches below the screened top only ever fill in if too many
// above them were repeats.
const eligible = ranked.filter((x) => !repeats.has(x));

// The judge favors talk sketches, whose joke is all on the page, so a mix
// keeps the best of each style before filling the rest on score. Otherwise
// the falls never make it to video.
const kept = new Set(
  style === "mix" && count >= 2
    ? ["talk", "slapstick"].map((st) => eligible.find((x) => x.s.style === st)).filter(Boolean)
    : [],
);
for (const x of eligible) if (kept.size < count) kept.add(x);

for (const { s, r } of eligible.filter((x) => !kept.has(x))) {
  console.log(`✂️   ${r.score}/10  ${s.dialogue?.at(-1)?.line ?? s.hook}  — ${r.reason}`);
}
console.log();
const sketches = ranked
  .filter((x) => kept.has(x))
  .map(({ s, r }) => ({ ...s, score: r.score, judge: r.reason }));

// ---- Write ----------------------------------------------------------------
const slugify = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "golf-babies";
const slugTaken = (slug) =>
  [scriptsDir, draftsDir, rejectedDir].some((d) => existsSync(join(d, `${slug}.json`)));
const uniqueDraftPath = (slug) => {
  let candidate = slug;
  let n = 2;
  while (slugTaken(candidate)) candidate = `${slug}-${n++}`;
  return join(draftsDir, `${candidate}.json`);
};

mkdirSync(draftsDir, { recursive: true });
let written = 0;
for (const s of sketches) {
  if (!s.hook || !s.action || !Array.isArray(s.dialogue) || !s.dialogue.length) {
    console.warn("Skipping malformed sketch:", JSON.stringify(s));
    continue;
  }
  const outPath = uniqueDraftPath(slugify(s.slug || s.hook));
  const slug = outPath.split("/").pop().replace(/\.json$/, "");
  const sketch = buildSketch(s, slug);
  writeFileSync(outPath, JSON.stringify(sketch, null, 2) + "\n");
  console.log(
    `👶  ${s.score}/10  ${s.hook}\n    ${sketch.beats.join("\n    ")}\n    ` +
      `(${s.judge})\n    → scripts/drafts/${slug}.json`,
  );
  written++;
}

console.log(
  `\n✅  Wrote ${written} draft(s). Review with "npm run review", then\n` +
    `   make the video with "npm run render:babies -- <slug>".`,
);
