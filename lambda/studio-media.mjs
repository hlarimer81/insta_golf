/**
 * What a studio job sends to the video model and to Instagram. Shared by the
 * worker, which uses them, and the API, which shows them for review. Either
 * one can be overridden by hand from the review screen.
 */
import { videoPrompt } from "../scripts/lib/babies.mjs";
import { buildCaption } from "../scripts/lib/instagram.mjs";

/** The video prompt: the owner's edit if there is one, else built from the sketch. */
export const promptFor = (job) => job.promptOverride || (job.sketch ? videoPrompt(job.sketch) : null);

/** The caption: the owner's edit, else the sketch's, with the owner's extra tags leading. */
export const captionFor = (job) =>
  job.captionOverride ||
  (job.sketch
    ? buildCaption({ ...job.sketch, hashtags: [...(job.hashtags ?? []), ...(job.sketch.hashtags ?? [])] })
    : null);

/** S3 key for a take: the first keeps the plain name, re-renders get -t2, -t3… */
export const takeKey = (job, prefix = "reels/") =>
  `${prefix}${job.sketch.slug}${(job.take ?? 1) > 1 ? `-t${job.take}` : ""}.mp4`;

/** Most takes one job may render. Each is a paid render (~$0.50–0.90). */
export const MAX_TAKES = 5;
