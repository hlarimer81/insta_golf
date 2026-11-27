/**
 * Studio API, behind API Gateway's Cognito JWT authorizer: no request reaches
 * this code without a valid token from the studio's user pool, which only the
 * owner has an account in (self-signup is off).
 *
 *   GET  /jobs             recent jobs, newest first
 *   POST /jobs             {topic, context?, style?, birdieOutfit?, mulliganOutfit?,
 *                           autoDress?, hashtags?} → starts one, returns it
 *   GET  /jobs/{id}        one job, with a short-lived link to its video
 *   POST /jobs/{id}/retry  re-runs a failed or stuck job from where it stopped
 *   POST /jobs/{id}/rerender  {prompt?, caption?} new take with an edited prompt
 *   POST /jobs/{id}/publish   {caption?} posts a job waiting in review
 *   POST /jobs/{id}/discard   drops a job waiting in review (or failed)
 *
 * Starting a job invokes the worker asynchronously and returns at once; the
 * page polls GET /jobs/{id} while it writes, renders and posts.
 */
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { makeS3, presignGet } from "../scripts/lib/s3.mjs";
import { normalizeTags } from "../scripts/lib/instagram.mjs";
import { createJob, getJob, patchJob, listJobs, isStale, STALE_MS } from "./studio-jobs.mjs";
import { promptFor, captionFor, MAX_TAKES } from "./studio-media.mjs";

const lambda = new LambdaClient({});
const s3 = makeS3(process.env.AWS_REGION);

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body),
});

const STYLES = ["slapstick", "talk", "mix"];

// Every job is a paid render and a public post. A cap keeps a stuck button,
// a script or a stolen session from running up a bill or flooding the feed.
const maxPerDay = () => parseInt(process.env.MAX_JOBS_PER_DAY ?? "10", 10);

/** What the job list shows: no full sketch, no secrets. */
const summary = (j) => ({
  id: j.id,
  createdAt: j.createdAt,
  updatedAt: j.updatedAt,
  topic: j.topic,
  style: j.style,
  status: j.status,
  stale: isStale(j),
  hook: j.sketch?.hook ?? null,
  score: j.sketch?.score ?? null,
  permalink: j.permalink ?? null,
  error: j.error ?? null,
});

const startWorker = (jobId) =>
  lambda.send(
    new InvokeCommand({
      FunctionName: process.env.WORKER_FUNCTION,
      InvocationType: "Event",
      Payload: Buffer.from(JSON.stringify({ jobId })),
    }),
  );

const newId = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.padEnd(14, "0");

async function create(body) {
  const topic = String(body.topic ?? "").trim();
  const context = String(body.context ?? "").trim();
  const style = STYLES.includes(body.style) ? body.style : "slapstick";
  if (topic.length < 3 || topic.length > 300) return json(400, { error: "The topic needs 3 to 300 characters." });
  if (context.length > 2000) return json(400, { error: "Keep the context under 2,000 characters." });
  const birdieOutfit = String(body.birdieOutfit ?? "").trim();
  const mulliganOutfit = String(body.mulliganOutfit ?? "").trim();
  if (birdieOutfit.length > 300 || mulliganOutfit.length > 300) {
    return json(400, { error: "Keep each costume under 300 characters." });
  }
  const autoDress = body.autoDress !== false;
  const review = body.review === true;
  // Yours lead the caption; the sketch's and the house tags follow. Ten keeps
  // the total well under Instagram's 30-hashtag limit.
  const hashtags = [...new Set(normalizeTags(body.hashtags ?? ""))];
  if (hashtags.length > 10) return json(400, { error: "Up to 10 extra hashtags." });

  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const today = (await listJobs(200)).filter((j) => new Date(j.createdAt).getTime() > dayAgo);
  if (today.length >= maxPerDay()) {
    return json(429, { error: `That's ${today.length} videos in the last 24 hours, the studio's daily cap.` });
  }

  const now = new Date().toISOString();
  const job = await createJob({
    id: newId(),
    createdAt: now,
    updatedAt: now,
    topic,
    ...(context ? { context } : {}),
    ...(birdieOutfit ? { birdieOutfit } : {}),
    ...(mulliganOutfit ? { mulliganOutfit } : {}),
    autoDress,
    review,
    ...(hashtags.length ? { hashtags } : {}),
    style,
    status: "queued",
  });
  await startWorker(job.id);
  return json(202, summary(job));
}

async function retry(id) {
  const job = await getJob(id);
  if (!job) return json(404, { error: "No such job." });
  if (job.status === "published") return json(409, { error: "Already posted." });
  if (job.status !== "failed" && !isStale(job)) {
    return json(409, { error: "Still working on it. A stuck job can be retried after 16 quiet minutes." });
  }
  // Conditional, so two clicks can't start two workers on one job.
  try {
    await patchJob(
      id,
      { status: "queued", error: null },
      {
        condition: "#status = :failed OR #updatedAt < :staleBefore",
        values: { ":failed": "failed", ":staleBefore": new Date(Date.now() - STALE_MS).toISOString() },
      },
    );
  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") return json(409, { error: "Already retrying." });
    throw e;
  }
  await startWorker(id);
  return json(202, summary(await getJob(id)));
}

const MAX_PROMPT = 8000;
const MAX_CAPTION = 2200; // Instagram's caption limit

/** Read a JSON body, or null when it isn't JSON. */
function bodyOf(event) {
  try {
    return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body || "{}");
  } catch {
    return null;
  }
}

/**
 * Save the owner's edits, keeping an override only when it differs from what
 * would be generated anyway, so later fixes to the generator still apply.
 */
function edits(job, body) {
  const out = {};
  if (typeof body.prompt === "string") {
    const p = body.prompt.trim();
    if (p.length > MAX_PROMPT) throw Object.assign(new Error(`Keep the prompt under ${MAX_PROMPT} characters.`), { status: 400 });
    out.promptOverride = p && p !== promptFor({ ...job, promptOverride: null }) ? p : null;
  }
  if (typeof body.caption === "string") {
    const c = body.caption.trim();
    if (c.length > MAX_CAPTION) throw Object.assign(new Error(`Keep the caption under ${MAX_CAPTION} characters.`), { status: 400 });
    out.captionOverride = c && c !== captionFor({ ...job, captionOverride: null }) ? c : null;
  }
  return out;
}

/** Move a job on from `from` statuses, conditionally so two clicks can't both win. */
async function advance(id, from, fields) {
  const vals = Object.fromEntries(from.map((s, i) => [`:from${i}`, s]));
  try {
    return await patchJob(id, fields, {
      condition: from.map((_, i) => `#status = :from${i}`).join(" OR "),
      values: vals,
    });
  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") return null;
    throw e;
  }
}

async function rerender(id, body) {
  const job = await getJob(id);
  if (!job) return json(404, { error: "No such job." });
  if (!job.sketch) return json(409, { error: "There's no sketch to re-render yet." });
  if (!["review", "failed"].includes(job.status)) return json(409, { error: `Can't re-render a job that's ${job.status}.` });
  const take = (job.take ?? 1) + 1;
  if (take > MAX_TAKES) return json(409, { error: `That's the most takes for one job (${MAX_TAKES}). Start a new one.` });
  const updated = await advance(id, ["review", "failed"], {
    ...edits(job, body),
    status: "queued",
    error: null,
    take,
    // The old take stays in S3; this one renders to a new key.
    takes: [...(job.takes ?? []), ...(job.videoKey ? [job.videoKey] : [])],
    videoKey: null,
    geminiRequest: null,
  });
  if (!updated) return json(409, { error: "Already working on it." });
  await startWorker(id);
  return json(202, summary(updated));
}

async function publishNow(id, body) {
  const job = await getJob(id);
  if (!job) return json(404, { error: "No such job." });
  if (job.status !== "review") return json(409, { error: `Only a job waiting for review can be posted (this one is ${job.status}).` });
  const { captionOverride } = edits(job, { caption: body.caption });
  const updated = await advance(id, ["review"], {
    ...(typeof body.caption === "string" ? { captionOverride } : {}),
    approved: true,
    status: "queued",
  });
  if (!updated) return json(409, { error: "Already posting." });
  await startWorker(id);
  return json(202, summary(updated));
}

async function discard(id) {
  const updated = await advance(id, ["review", "failed"], { status: "discarded" });
  if (!updated) return json(409, { error: "Only a job waiting for review, or a failed one, can be discarded." });
  return json(200, summary(updated));
}

async function detail(id) {
  const job = await getJob(id);
  if (!job) return json(404, { error: "No such job." });
  const videoUrl = job.videoKey
    ? await presignGet(s3, { bucket: process.env.S3_BUCKET, key: job.videoKey, ttl: 3600 })
    : null;
  return json(200, {
    ...summary(job),
    context: job.context ?? null,
    birdieOutfit: job.birdieOutfit ?? null,
    mulliganOutfit: job.mulliganOutfit ?? null,
    wardrobe: job.wardrobe ?? null,
    hashtags: job.hashtags ?? [],
    review: Boolean(job.review),
    // What the video model got (or will get) and what Instagram will show.
    prompt: job.promptUsed ?? promptFor(job),
    nextPrompt: promptFor(job),
    promptEdited: Boolean(job.promptOverride),
    captionDraft: job.caption ?? captionFor(job),
    captionEdited: Boolean(job.captionOverride),
    take: job.take ?? 1,
    maxTakes: MAX_TAKES,
    sketch: job.sketch ?? null,
    runnersUp: job.runnersUp ?? [],
    caption: job.caption ?? null,
    mediaId: job.mediaId ?? null,
    postedAt: job.postedAt ?? null,
    attempts: job.attempts ?? 0,
    videoUrl,
  });
}

export async function handler(event) {
  const route = event.routeKey; // e.g. "POST /jobs/{id}/retry"
  const id = event.pathParameters?.id;
  try {
    if (route === "GET /jobs") return json(200, { jobs: (await listJobs(50)).map(summary), maxPerDay: maxPerDay() });
    const body = route.startsWith("POST ") ? bodyOf(event) : {};
    if (body === null) return json(400, { error: "Body must be JSON." });
    if (route === "POST /jobs") return await create(body);
    if (route === "POST /jobs/{id}/rerender") return await rerender(id, body);
    if (route === "POST /jobs/{id}/publish") return await publishNow(id, body);
    if (route === "POST /jobs/{id}/discard") return await discard(id);
    if (route === "GET /jobs/{id}") return await detail(id);
    if (route === "POST /jobs/{id}/retry") return await retry(id);
    return json(404, { error: `No route ${route}` });
  } catch (err) {
    if (err.status === 400) return json(400, { error: err.message });
    console.error(err);
    return json(500, { error: "Something went wrong on the server; check the studio-api logs." });
  }
}
