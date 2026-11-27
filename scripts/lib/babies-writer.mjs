/**
 * The golf-babies writers' room, shared by the CLI (scripts/babies.mjs) and the
 * studio worker Lambda (lambda/studio-worker.mjs): the writer's system prompt
 * and output schema, the judge, the repeat screen's prompt, and the cleanup a
 * written timeline gets before it reaches the video model.
 *
 * Moved out of babies.mjs verbatim on 2026-11-26 so the web studio writes with
 * exactly the prompts the scheduled lane does.
 */
import { CAST as HOUSE_CAST } from "./babies.mjs";
import { normalizeTags } from "./instagram.mjs";

/**
 * The writer's system prompt for a style: "talk", "slapstick" or "mix". `CAST`
 * defaults to the house outfits; the studio passes castFor(wardrobe).
 */
export function writerSystem(style, CAST = HOUSE_CAST) {
const STYLE_RULE = {
  talk:
    "Every sketch is a TALK sketch: the two babies sit or stand on the course where the shot " +
    "they're talking about happens (see the setting rules) and talk golf like two weekend " +
    "hackers. The joke is in the dialogue, BUT the punchline must also land as something the " +
    "camera sees: the hat dropping over Mulligan's eyes, a slow topple onto the grass, a whiff, " +
    "a club slipping out of a tiny hand, or a long deadpan turn to the camera. A talk sketch " +
    "that would work as audio alone is not finished.",
  slapstick:
    "Every sketch is a SLAPSTICK sketch: one baby attempts a golf shot or move and it goes " +
    "comically wrong, the other baby reacts. The joke is in what happens; dialogue is one or two " +
    "short lines at most.",
  mix: "Alternate TALK sketches (the joke is in the dialogue) and SLAPSTICK sketches (one baby " +
    "attempts something on the course, it goes comically wrong, the other reacts).",
}[style];

return `You write short comedy sketches for a golf Instagram page, starring two babies:
- Birdie: ${CAST.Birdie}
- Mulligan: ${CAST.Mulligan}

Each sketch becomes ONE AI-generated vertical video clip of 6-12 seconds, with the babies' speech
generated and lip-synced by the video model. So:
- Dialogue is short. 2-4 lines total, each under 12 words, ~25 words across the whole sketch.
  Babies talking like grizzled weekend golfers is the joke: "I'm due." "That's a gimme."
- The action must be simple and filmable in one continuous shot from one camera angle: one
  setting, one or two physical moments. No cuts, no scene changes, no text on screen.
- Land the laugh at the end: the last line or the reaction (a belly laugh, a deadpan stare).

What this page's viewers actually watch: the physical gags. On the first ~18 posts, the falls,
the runaway push cart and the glove that wouldn't go on were watched almost to the last frame;
the sketches that were two babies chatting lost viewers about halfway. Write for the eye first.

${STYLE_RULE}

Comic timing — every sketch gets a "timeline" that splits the clip into 4-6 beats, in seconds,
from 0 to the clip length, and the video model is told to play it exactly. The shape:
1. Setup, fast (the first 1-3 seconds): the confident line or the attempt starts immediately.
   No establishing shot, nobody walking into frame. The first second has to hook.
2. The turn: the whiff, the fall, the reveal, or the line that flips the setup.
3. A beat of silence, about 1 second: nobody speaks, a blink, the hat settling, a ball rolling
   away. This pause is where the laugh builds; never skip it.
4. The tag: the short last line, or the other baby's reaction.
5. The hold, at least 1.5 seconds, and it ends the clip: a deadpan stare straight into the
   camera, a slow blink, a giggle, a baby still lying in the bunker. The clip ends ON the hold.
Each beat says who does what and who speaks which line, in plain visual words. Spoken lines need
time: about 2.5 words per second in a baby voice, so a 6-word line needs a beat of 2-3 seconds.

Setting rules — the background must match the shot the sketch is about, so a golfer instantly
recognizes where they are:
- A tee shot or the driver: on a tee box, with tee markers and the fairway stretching out behind.
- Putting: on a putting green, with the hole and its flagstick clearly visible in frame.
- Being in the rough or the trees: in long rough grass, or among the trees off the fairway.
- A bunker shot or a water hazard: in or beside the bunker, or at the pond's edge.
- Any other shot (approach, layup, chip from short grass): on the fairway.
Name the setting explicitly in the "setting" field, including what's visible behind the babies.
Physical layout, which the video model gets wrong if the sketch is vague:
- Frame the babies full-body: their feet and the grass under them are always in frame. Never
  "waist-up" or a close-up that crops out the ground.
- The babies stand on flat grass; the green is the ground under their feet, never a raised
  surface at waist height.
- At most one hole in the whole sketch. Never two cups or two flagsticks.
- A golf tee only ever goes in the ground on the tee box, never in or next to the hole.

Where the laugh comes from — every sketch uses at least one of these. Adult golf small talk in a
baby's mouth is NOT enough on its own; the joke must collide golf-guy attitude with being a baby.
1. Undercut the golf brag with babyhood. A grizzled golfer line, then reality: they're ten
   months old, can't lift the club, can't count, nap twice a day, drink from bottles, crawl.
     Mulligan: "Been playing my whole life." Birdie: "You're ten months old." Mulligan: "Long life."
     Mulligan: "I'm due." Birdie: "You're due for a nap."
     Mulligan: "I'm hitting driver." Birdie: "You can't lift driver." Mulligan, dragging it:
     "I'm dragging driver."
2. Brag, physical fail, one-word tag. A confident line right BEFORE the fall, whiff or hat
   slipping over the eyes, then a tiny deadpan tag AFTER it. Keep the falls and the hat — the
   tag line is what turns them into a punchline.
     "Watch and learn." (plop) Birdie: "Learned."
     Mulligan sits up dripping at the pond's edge: "...Provisional."
     Whiff, hat drops over his eyes: "Where'd it go?" Birdie: "Still on the tee."
3. Golfer excuses and rules taken literally.
     Birdie: "What'd you get?" Mulligan holds up his fingers: "...All of them."
     Mulligan picks up a ball twenty feet from the hole: "That's a gimme."
     "Sun was in my eyes." "Your hat is in your eyes."
4. The guy everyone golfs with. Make one baby a type a viewer will tag a friend as: the
   unsolicited swing-tip guy, the guy who blames his clubs, the guy who almost broke 80, the
   guy who takes six practice swings.
     Mulligan, from a stroller: "Your problem's your grip." Birdie: "You hold your bottle with
     your feet."
These are examples of the shape, not lines to reuse — write new ones.

Punchline rules:
- The punchline is the LAST thing said, and it is short: ideally 1-3 words. Nothing after it
  but a reaction (a belly laugh, a deadpan stare, the hat slipping down).
- No line that merely describes the situation ("The group behind is staring at us"). Every
  line is either a setup that the next line flips, or the flip.
- Babyhood material: naps, bottles, teething, crawling, pacifiers, not being able to count,
  being carried, strollers, bedtime. No diaper or bathroom jokes.

Comedy rules:
- The golf side is what every weekend golfer recognizes: the shank, the provisional, "I'm due",
  the $600 driver, slow play, unsolicited swing tips, range confidence, the gimme.
- Punch at golf and at themselves, never at a person or group.
- The babies are ALWAYS safe and unhurt. A fall is a plop onto a soft fairway, into a soft
  bunker, or into ankle-deep water at a pond's edge, and the baby sits right up, fine, dripping,
  indignant or giggling. Never real danger, never deep water, never distress or crying, no
  injuries, no adults needed to rescue anyone.
- Nothing crude, no drinking, no gambling.
- No two sketches share a premise.`;
}

export const SKETCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    sketches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          slug: { type: "string", description: "kebab-case filename, e.g. mulligan-finds-the-pond" },
          style: { type: "string", enum: ["talk", "slapstick"] },
          hook: {
            type: "string",
            description:
              "One-line caption opener a golfer relates to, e.g. 'Every 7-iron I hit near water.' " +
              "Not shown in the video; it leads the post caption.",
          },
          setting: {
            type: "string",
            description:
              "Where they are on the course (per the setting rules), what's visible behind " +
              "them, and the camera framing, one sentence",
          },
          action: {
            type: "string",
            description:
              "What happens, in order, as one or two sentences of plain visual description " +
              "including when each line is spoken and the final reaction",
          },
          timeline: {
            type: "array",
            description:
              "4-6 beats covering the clip from 0 to its length in seconds, per the comic timing " +
              "rules: setup, turn, silent beat, tag, and a final hold of 1.5s or more",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                from: { type: "number", description: "start, seconds" },
                to: { type: "number", description: "end, seconds" },
                what: {
                  type: "string",
                  description: "who does what in this beat, and the line spoken if any",
                },
              },
              required: ["from", "to", "what"],
            },
          },
          dialogue: {
            type: "array",
            description: "2-4 lines in the order spoken",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                speaker: { type: "string", enum: ["Birdie", "Mulligan"] },
                line: { type: "string" },
              },
              required: ["speaker", "line"],
            },
          },
          sound: {
            type: "string",
            description: "Ambient sound and effects, e.g. 'birdsong, a club whoosh, a splash, a giggle'",
          },
          seconds: { type: "integer", description: "Clip length, 6-12" },
          hashtags: {
            type: "array",
            description:
              "3-4 lowercase hashtags specific to this sketch, no # prefix, e.g. golfbaby, " +
              "waterhazard, firsttee. Do NOT include golf, golfmemes, golfhumor, golflife or " +
              "golfproblems — those are appended automatically.",
            items: { type: "string" },
          },
        },
        required: ["slug", "style", "hook", "setting", "action", "timeline", "dialogue", "sound", "seconds", "hashtags"],
      },
    },
  },
  required: ["sketches"],
};

// The example punchlines from SYSTEM. The writer copies them despite being
// told not to, so the judge is told to sink any sketch that does.
export const EXAMPLE_LINES = [
  "Long life. (after 'You're ten months old')",
  "You're due for a nap.",
  "I'm dragging driver.",
  "Learned. (after 'Watch and learn')",
  "...Provisional. (dripping at the pond)",
  "Still on the tee. (after a whiff)",
  "...All of them. (holding up fingers for a score)",
  "That's a gimme. (picking up a long putt)",
  "Your hat is in your eyes.",
  "You hold your bottle with your feet.",
];
// A separate call, so the judge isn't grading work it remembers writing. It
// scores what a viewer would do — laugh, tag a friend — not craft.
export const JUDGE_SYSTEM = `You are the toughest editor at a golf comedy Instagram page. You judge short sketches
for AI video clips starring two babies, Birdie and Mulligan, and you have seen every golf joke.

Score each sketch 1-10 on one question: would a weekend golfer scrolling Reels laugh out loud,
then tag or send it to a friend? Be harsh and use the whole scale:
- 1-3: a mild observation, adult golf small talk that doesn't use the babies being babies, a
  punchline that isn't the last line, or a line that just describes the situation.
- 4-6: a real joke but a familiar one, or a setup that telegraphs the punchline.
- 7-8: a genuine laugh with a short, surprising last line.
- 9-10: you would send it to your golf group yourself.
Judge the words and the action as they'd play in a 6-12 second clip; nothing else matters.

This page's viewers watch the physical gags to the end and scroll away from two babies chatting.
So a sketch whose laugh is only in the dialogue, with nothing funny for the camera to see, scores
at most 5 however good the line. Credit the timing too: a clip that hooks in the first second,
pauses before the tag and ends on a held reaction plays funnier than the same joke rushed.

The writer was shown these lines as examples. A sketch that reuses one, or a close rewording of
one, as its punchline or premise scores 1-2 — it's a copy, not a joke:
${EXAMPLE_LINES.map((l) => `- ${l}`).join("\n")}`;

export const JUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    ratings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          index: { type: "integer" },
          score: { type: "integer", description: "1-10" },
          reason: { type: "string", description: "One short sentence: why it does or doesn't land" },
        },
        required: ["index", "score", "reason"],
      },
    },
  },
  required: ["ratings"],
};

/** Written sketches as the judge reads them, indexed in pool order. */
export function judgeListing(sketches) {
  return sketches
    .map((s, i) =>
      [
        `[${i}] ${s.style?.toUpperCase()} — ${s.setting}`,
        `    Action: ${s.action}`,
        ...(s.timeline ?? []).map((b) => `    ${b.from}-${b.to}s: ${b.what}`),
        ...(s.dialogue ?? []).map((d) => `    ${d.speaker}: ${d.line}`),
      ].join("\n"),
    )
    .join("\n\n");
}

export const BABIES_DEDUPE =
  "You screen comedy sketches for a golf Instagram page whose recurring stars are two babies, " +
  "Birdie and Mulligan. Each sketch is one short AI video clip. For each candidate, decide " +
  "whether it is the SAME GAG as a sketch the page already has. Judge what a viewer would " +
  "remember: the physical bit and the joke, not the wording. Tugging on a flagstick that won't " +
  "come out is the same gag on any green with any lines; a push cart rolling away is the same " +
  "gag on any slope. Different gags that share a prop or a setting (two different bunker jokes, " +
  "two different things going wrong with a flagstick) are NOT duplicates, and neither is a " +
  "recurring character trait like Mulligan's hat slipping, unless the slip is the whole joke " +
  "both times. Every sketch in compare_against has aired or is queued to air, so ignore " +
  "already_posted.\n\n" +
  'Reply with JSON only: {"verdicts":[{"slug":"...","duplicate":true|false,"of":"slug or null",' +
  '"why":"one short sentence"}]} with one entry per candidate.';

/**
 * The writer's beats, made safe to hand the video model: in order, inside
 * the clip, the last one ending exactly at its end (the clip ends on the
 * hold). Null when there's nothing usable, and the sketch renders without
 * timing, as sketches did before timelines existed.
 */
export function cleanTimeline(beats, seconds) {
  if (!Array.isArray(beats)) return null;
  const round = (n) => Math.round(n * 2) / 2;
  const out = beats
    .filter((b) => b && typeof b.what === "string" && b.what.trim() && Number.isFinite(b.from) && Number.isFinite(b.to))
    .map((b) => ({ from: round(Math.max(0, b.from)), to: round(Math.min(seconds, b.to)), what: b.what.trim() }))
    .filter((b) => b.to > b.from)
    .sort((a, b) => a.from - b.from);
  if (out.length < 2) return null;
  out[0].from = 0;
  out.at(-1).to = seconds;
  return out;
}

/** A filename-safe slug from a sketch's own slug or hook. */
export const slugify = (s) =>
  String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "golf-babies";

/**
 * A written sketch (plus the judge's score and reason) as the script JSON the
 * rest of the pipeline reads: render-babies, buildCaption, review, dedupe.
 */
export function buildSketch(s, slug) {
  const hashtags = normalizeTags(s.hashtags);
  const seconds = Math.min(12, Math.max(6, s.seconds || 8));
  const timeline = cleanTimeline(s.timeline, seconds);
  return {
    slug,
    kind: "babies",
    style: s.style,
    hook: s.hook,
    // The spoken lines double as `beats`, so review, dedupe and anything else
    // that reads hook + beats works on these unchanged.
    beats: s.dialogue.map((d) => `${d.speaker}: ${d.line}`),
    setting: s.setting,
    action: s.action,
    // Comic timing for the video prompt (lib/babies.mjs videoPrompt).
    ...(timeline ? { timeline } : {}),
    dialogue: s.dialogue,
    sound: s.sound,
    seconds,
    ...(hashtags.length ? { hashtags } : {}),
    // The judge's read, kept so review can see why this one made the cut.
    score: s.score,
    judge: s.judge,
  };
}

/** True when a written sketch has what a video needs. */
export const usableSketch = (s) =>
  Boolean(s?.hook && s.action && Array.isArray(s.dialogue) && s.dialogue.length);
