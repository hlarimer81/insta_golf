/**
 * Studio worker: turns one job from the web studio into a posted Reel.
 *
 *   dress   Claude turns the topic and any costume notes into outfits, so the
 *           babies read as who they're playing (skipped when there's nothing
 *           to dress them as)
 *   write   Claude writes a small pool of babies sketches on the job's topic
 *   judge   a second call scores them; the best one is kept
 *   render  Gemini Omni Flash makes the clip; it's stored at reels/<slug>.mp4
 *   publish posted to Instagram right away, then recorded in queue.json as a
 *           published babies entry so stats and the weekly report count it
 *
 * Invoked asynchronously by the studio API with { jobId }, with Lambda's own
 * retries turned off (template.yaml): a blind retry could pay for a second
 * render. Every step saves its result on the job before the next starts, so a
 * retry from the studio resumes rather than repeats: a job that already has a
 * sketch isn't rewritten, an in-flight Gemini request is polled rather than
 * resubmitted, and a rendered clip isn't rendered again.
 *
 * By default nothing gates the post: the studio is the owner's own button. A
 * job made with "preview before posting" (job.review) stops after the render
 * in status "review" instead. From there the owner posts it (job.approved),
 * or edits the prompt and re-renders, which runs this again from the render.
 */
import Anthropic from "@anthropic-ai/sdk";
import { makeS3, presignGet, updateJson } from "../scripts/lib/s3.mjs";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { graphPublish } from "../scripts/lib/instagram.mjs";
import { castFor, BABIES, DEFAULT_VIDEO_MODEL, BABIES_LANE } from "../scripts/lib/babies.mjs";
import {
  writerSystem,
  SKETCH_SCHEMA,
  JUDGE_SYSTEM,
  JUDGE_SCHEMA,
  judgeListing,
  buildSketch,
  slugify,
  usableSketch,
} from "../scripts/lib/babies-writer.mjs";
import { generateOmni } from "../scripts/lib/omni.mjs";
import { getJob, patchJob, listJobs } from "./studio-jobs.mjs";
import { readKeySecret, getIgToken } from "./secrets.mjs";
import { promptFor, captionFor, takeKey } from "./studio-media.mjs";

const WRITER_MODEL = "claude-opus-4-8";
// Six is enough for the judge to have a real choice of one, and keeps writing
// to a minute or two of the 15-minute Lambda budget.
const POOL = 6;
const DRESSER_MODEL = "claude-sonnet-5";

const DRESSER = `You are the costume designer for a golf Instagram page starring two babies,
Birdie and Mulligan, in short AI-generated videos. For a topical sketch, decide what each baby
wears so a viewer recognizes at a glance who or what they are playing.

- Describe clothing and props only, in plain visual words a video model can draw: the garment,
  its colours, any number on it, headwear, and one or two props (a headset, a clipboard, a
  whistle, a microphone). A team may be named, but always give its colours and number too,
  because those are what the model actually draws.
- Never write a real person's name, and never describe a face, hair or body: the babies are
  still babies, only dressed up. The video model refuses real people but draws costumes.
- Baby-sized and wholesome. Nothing crude, no drinking, no gambling.
- The owner's notes for a baby win over your own ideas and over what you know, which may be
  out of date: a player who has changed teams wears the team the owner names. Turn the notes
  into the description faithfully.
- With no notes for a baby, lean towards dressing them. If the topic or context is about real
  people, a team, a sport outside golf, a show, a holiday or any recognizable role (even
  obliquely: "a four-time MVP", "the coach", "benched"), dress both babies as the people or roles
  it is about. Read the context for clues, not just the topic. Only for a plain golf topic with
  nobody to play, return an empty string and that baby keeps the house outfit (Birdie: ${BABIES.Birdie.outfit};
  Mulligan: ${BABIES.Mulligan.outfit}).
- Each outfit is one phrase under 30 words of clothing and props only, written to follow the
  words "a baby in": start with the garment ("a black jersey..."), never with "a baby in".
- "roles" says in one short sentence who each baby is playing, for the sketch writer.`;

const DRESSER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    Birdie: { type: "string", description: "Birdie's outfit, or empty for the house outfit" },
    Mulligan: { type: "string", description: "Mulligan's outfit, or empty for the house outfit" },
    roles: { type: "string", description: "Who each baby is playing, one sentence, or empty" },
  },
  required: ["Birdie", "Mulligan", "roles"],
};

/** Outfits for the job, or null when the babies keep the house outfits. */
async function dress(client, job, log) {
  const notes = { Birdie: job.birdieOutfit ?? "", Mulligan: job.mulliganOutfit ?? "" };
  if (!notes.Birdie && !notes.Mulligan && job.autoDress === false) return null;
  await log({ status: "dressing" });
  const res = await client.messages.create({
    model: DRESSER_MODEL,
    max_tokens: 2000,
    system: DRESSER,
    output_config: { format: { type: "json_schema", schema: DRESSER_SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          `TOPIC: ${job.topic}`,
          ...(job.context ? [`CONTEXT: ${job.context}`] : []),
          `OWNER'S NOTES FOR BIRDIE: ${notes.Birdie || "(none)"}`,
          `OWNER'S NOTES FOR MULLIGAN: ${notes.Mulligan || "(none)"}`,
          ...(job.autoDress === false ? ["Dress only the babies the owner gave notes for; leave the other empty."] : []),
        ].join("\n"),
      },
    ],
  });
  const text = res.content.find((b) => b.type === "text");
  if (!text) throw new Error(`the costume step returned nothing (stop reason: ${res.stop_reason})`);
  const out = JSON.parse(text.text);
  const wardrobe = {
    ...(out.Birdie?.trim() ? { Birdie: out.Birdie.trim() } : {}),
    ...(out.Mulligan?.trim() ? { Mulligan: out.Mulligan.trim() } : {}),
  };
  if (!wardrobe.Birdie && !wardrobe.Mulligan) return null;
  return { ...wardrobe, ...(out.roles?.trim() ? { roles: out.roles.trim() } : {}) };
}

const env = (k, d) => process.env[k] ?? d;

/** The owner's topic, framed for the writer. The rules are the house rules. */
function topicalPrompt(job, avoid, wardrobe) {
  return [
    `Write ${POOL} distinct golf-baby sketches riffing on this. The page's owner picked it because`,
    `it's in the news right now, or just funny to them:`,
    ``,
    `TOPIC: ${job.topic}`,
    ...(job.context ? [``, `CONTEXT FROM THE OWNER: ${job.context}`] : []),
    ``,
    `Birdie and Mulligan bring it onto the golf course: they react to it, reenact it in golf terms,`,
    `or apply it to their own game. Someone who has seen the story should get the reference within`,
    `the first second or two; someone who hasn't should still laugh at the golf. Name the event by`,
    `what happened, never by a real person's name, face or voice: the babies are not anyone, and`,
    `the video model refuses real people. The comedy, safety and setting rules all still apply.`,
    ...(wardrobe
      ? [
          ``,
          `TODAY THEY'RE IN COSTUME, which is how viewers will know who's who:`,
          ...(wardrobe.Birdie ? [`- Birdie wears ${wardrobe.Birdie}`] : []),
          ...(wardrobe.Mulligan ? [`- Mulligan wears ${wardrobe.Mulligan}`] : []),
          ...(wardrobe.roles ? [`Roles: ${wardrobe.roles}`] : []),
          `Play the babies as those roles and let the action use the costume's props. Describe the`,
          `outfits the same way in "setting" and "action". Mulligan's hat only slips over his eyes if`,
          `his costume has a hat.`,
          `A baby whose costume puts a prop in their hands (a microphone, a clipboard) holds that`,
          `prop, not a club: the gag uses the prop, and nobody swings, putts or hits a ball unless`,
          `the sketch hands them a club on screen. Keep "action", "timeline", "dialogue" and "sound"`,
          `telling the same story: no club sounds without a club.`,
        ]
      : []),
    `Vary the premise, the setting and which comedy technique each one leans on.`,
    ...(avoid.length
      ? [``, `The studio has already made these; don't redo them:`, ...avoid.map((h) => `- ${h}`)]
      : []),
  ].join("\n");
}

async function writeAndJudge(client, job, log, wardrobe) {
  const style = ["talk", "slapstick", "mix"].includes(job.style) ? job.style : "slapstick";
  const recent = (await listJobs(40)).filter((j) => j.id !== job.id && j.sketch?.hook);
  const avoid = recent.map((j) => `${j.sketch.hook} — ${String(j.sketch.action ?? "").split(/[;.]/)[0].trim()}`);

  await log({ status: "writing" });
  const response = await client.messages
    .stream({
      model: WRITER_MODEL,
      max_tokens: 20000,
      thinking: { type: "adaptive" },
      system: writerSystem(style, castFor(wardrobe ?? {})),
      output_config: { effort: "medium", format: { type: "json_schema", schema: SKETCH_SCHEMA } },
      messages: [{ role: "user", content: topicalPrompt(job, avoid, wardrobe) }],
    })
    .finalMessage();
  const text = response.content.find((b) => b.type === "text");
  if (!text) throw new Error(`the writer returned nothing (stop reason: ${response.stop_reason})`);
  const written = JSON.parse(text.text).sketches.filter(usableSketch);
  if (!written.length) throw new Error("the writer returned no usable sketches");

  await log({ status: "judging", poolSize: written.length });
  const verdict = await client.messages.create({
    model: WRITER_MODEL,
    max_tokens: 8000,
    thinking: { type: "adaptive" },
    system: JUDGE_SYSTEM,
    output_config: { effort: "medium", format: { type: "json_schema", schema: JUDGE_SCHEMA } },
    messages: [{ role: "user", content: `Score every one of these sketches:\n\n${judgeListing(written)}` }],
  });
  const vText = verdict.content.find((b) => b.type === "text");
  if (!vText) throw new Error(`the judge returned nothing (stop reason: ${verdict.stop_reason})`);
  const ratingOf = new Map(JSON.parse(vText.text).ratings.map((r) => [r.index, r]));
  const ranked = written
    .map((s, i) => ({ s, r: ratingOf.get(i) ?? { score: 0, reason: "not rated" } }))
    .sort((a, b) => b.r.score - a.r.score);

  const { s, r } = ranked[0];
  // The job id's tail keeps two studio jobs on similar topics from sharing an
  // S3 key or a queue slug.
  const slug = `${slugify(s.slug || s.hook).slice(0, 60)}-${job.id.slice(-6)}`;
  const sketch = {
    ...buildSketch({ ...s, score: r.score, judge: r.reason }, slug),
    // videoPrompt reads this, so a retry renders the same costumes.
    ...(wardrobe ? { wardrobe: { Birdie: wardrobe.Birdie, Mulligan: wardrobe.Mulligan } } : {}),
    source: "studio",
    topic: job.topic,
  };
  const runnersUp = ranked.slice(1).map(({ s, r }) => ({ score: r.score, hook: s.hook, reason: r.reason }));
  return { sketch, runnersUp };
}

async function render(job, sketch, keys, log) {
  const model = env("BABIES_VIDEO_MODEL", "") || DEFAULT_VIDEO_MODEL;
  if (!model.startsWith("gemini-omni")) {
    throw new Error(`the studio renders on Gemini Omni only; BABIES_VIDEO_MODEL is ${model}`);
  }
  if (!keys.GEMINI_API_KEY) throw new Error("the Gemini key secret (GEMINI_KEY_SECRET) is empty");
  const resume = job.geminiRequest?.model === model ? job.geminiRequest.id : undefined;
  await log({ status: "rendering", videoModel: model });
  try {
    return await generateOmni({
      key: keys.GEMINI_API_KEY,
      model,
      prompt: promptFor(job),
      seconds: sketch.seconds,
      resolution: env("FAL_VIDEO_RESOLUTION", "720p"),
      resume,
      onSubmit: (id) => log({ geminiRequest: { model, id } }),
      log: console.log,
    });
  } catch (err) {
    // A refusal or a dead request won't come back; the next try submits fresh.
    if (!err.resumable) await log({ geminiRequest: null });
    if (/RESOURCE_EXHAUSTED/.test(err.message)) {
      err.message += " (the Gemini key's project has no quota: billing must be on for Omni Flash)";
    }
    throw err;
  }
}

async function publish(job, sketch, s3, log) {
  await log({ status: "publishing" });
  const region = env("AWS_REGION");
  const bucket = env("S3_BUCKET");
  const version = env("GRAPH_API_VERSION", "v21.0");
  const token = await getIgToken(region);
  // The owner's edit if they made one; else their extra tags lead, then the
  // sketch's, then the house set (buildCaption drops repeats).
  const caption = captionFor(job);
  const videoUrl = await presignGet(s3, { bucket, key: job.videoKey, ttl: parseInt(env("S3_URL_TTL", "3600"), 10) });
  const mediaId = await graphPublish({
    igUser: env("IG_USER_ID"),
    token,
    videoUrl,
    caption,
    version,
    pollAttempts: parseInt(env("IG_POLL_ATTEMPTS", "30"), 10),
    pollIntervalMs: parseInt(env("IG_POLL_INTERVAL_MS", "10000"), 10),
  });
  const postedAt = new Date().toISOString();
  // Saved before anything else can fail, so a retry never posts it twice.
  await log({ mediaId, postedAt, caption });
  return { mediaId, postedAt, caption, token, version };
}

async function permalinkOf(mediaId, token, version) {
  try {
    const qs = new URLSearchParams({ fields: "permalink", access_token: token });
    const res = await fetch(`https://graph.facebook.com/${version}/${mediaId}?${qs}`);
    return (await res.json()).permalink ?? null;
  } catch {
    return null;
  }
}

/** The posting record stats.mjs and the weekly report read. Idempotent. */
async function recordInQueue(s3, job, sketch) {
  await updateJson(
    s3,
    { bucket: env("S3_BUCKET"), key: env("CLOUD_QUEUE_KEY", "queue.json"), empty: { entries: [] } },
    (q) => {
      q.entries ??= [];
      if (q.entries.some((e) => e.mediaId === job.mediaId)) return;
      q.entries.push({
        slug: sketch.slug,
        type: "reel",
        publishAt: job.postedAt,
        status: "published",
        caption: job.caption,
        videoKey: job.videoKey,
        mediaId: job.mediaId,
        postedAt: job.postedAt,
        error: null,
        lane: BABIES_LANE,
        style: sketch.style,
        source: "studio",
      });
    },
  );
}

export async function handler(event) {
  const id = event?.jobId;
  if (!id) throw new Error("no jobId");
  let job = await getJob(id);
  if (!job) throw new Error(`no job ${id}`);
  if (job.status === "published" || job.status === "discarded") return { id, status: job.status };

  const log = async (fields) => {
    job = await patchJob(id, fields);
    console.log(JSON.stringify({ job: id, ...fields }));
  };
  const s3 = makeS3(env("AWS_REGION"));

  try {
    await log({ error: null, attempts: (job.attempts ?? 0) + 1 });
    const keys = {
      ANTHROPIC_API_KEY: await readKeySecret(env("ANTHROPIC_KEY_SECRET"), "ANTHROPIC_API_KEY"),
      GEMINI_API_KEY: await readKeySecret(env("GEMINI_KEY_SECRET"), "GEMINI_API_KEY"),
    };

    if (!job.sketch) {
      if (!keys.ANTHROPIC_API_KEY) throw new Error("the Anthropic key secret (ANTHROPIC_KEY_SECRET) is empty");
      const client = new Anthropic({ apiKey: keys.ANTHROPIC_API_KEY });
      // Saved on its own, so a writer failure after this doesn't redo it.
      if (job.wardrobe === undefined) await log({ wardrobe: (await dress(client, job, log)) ?? {} });
      const wardrobe = job.wardrobe?.Birdie || job.wardrobe?.Mulligan ? job.wardrobe : null;
      const { sketch, runnersUp } = await writeAndJudge(client, job, log, wardrobe);
      await log({ sketch, runnersUp, slug: sketch.slug });
      // A copy beside the video, for anyone who later wants it in scripts/.
      await s3.send(
        new PutObjectCommand({
          Bucket: env("S3_BUCKET"),
          Key: `studio/sketches/${sketch.slug}.json`,
          Body: JSON.stringify(sketch, null, 2) + "\n",
          ContentType: "application/json",
        }),
      );
    }

    if (!job.videoKey) {
      const mp4 = await render(job, job.sketch, keys, log);
      const videoKey = takeKey(job, env("S3_PREFIX", "reels/"));
      await s3.send(
        new PutObjectCommand({ Bucket: env("S3_BUCKET"), Key: videoKey, Body: mp4, ContentType: "video/mp4" }),
      );
      await log({ videoKey, geminiRequest: null, videoBytes: mp4.length, promptUsed: promptFor(job) });
    }

    if (job.review && !job.approved && !job.mediaId) {
      await log({ status: "review" });
      return { id, status: "review" };
    }

    let token;
    let version = env("GRAPH_API_VERSION", "v21.0");
    if (!job.mediaId) ({ token, version } = await publish(job, job.sketch, s3, log));
    token ??= await getIgToken(env("AWS_REGION"));

    await recordInQueue(s3, job, job.sketch);
    const permalink = job.permalink ?? (await permalinkOf(job.mediaId, token, version));
    await log({ status: "published", permalink });
    return { id, status: "published", mediaId: job.mediaId };
  } catch (err) {
    const message = String(err?.message ?? err).slice(0, 2000);
    console.error(`job ${id} failed: ${message}`);
    await patchJob(id, { status: "failed", error: message }).catch(() => {});
    // Returned, not thrown: retries are the studio's call, never Lambda's.
    return { id, status: "failed", error: message };
  }
}
