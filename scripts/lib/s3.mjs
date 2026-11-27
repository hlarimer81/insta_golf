/**
 * Small S3 helpers shared by the local enqueue command and the cloud Lambda.
 * Credentials come from the default AWS chain (env/.env locally, IAM role in
 * Lambda), so nothing here reads secrets directly.
 */
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream } from "node:fs";

export const makeS3 = (region) => new S3Client({ region });

export async function uploadFile(s3, { bucket, key, path, contentType = "video/mp4" }) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: createReadStream(path),
      ContentType: contentType,
    }),
  );
}

export function presignGet(s3, { bucket, key, ttl = 3600 }) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: ttl,
  });
}

export async function getJson(s3, { bucket, key }) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (e) {
    if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

export async function putJson(s3, { bucket, key, data }) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(data, null, 2),
      ContentType: "application/json",
    }),
  );
}

/**
 * Read-modify-write a JSON object without losing a concurrent writer's change.
 *
 * Two writers touch queue.json now: the poster Lambda, which holds it for
 * minutes while Instagram processes a video, and the studio worker, which
 * appends what it posts. A plain get → put lets whichever finishes second wipe
 * the other's change, so the put is conditional on the ETag that was read
 * (If-None-Match: * when the object didn't exist) and `mutate` re-runs on a
 * fresh read when it loses the race. `mutate` edits the object in place.
 */
export async function updateJson(s3, { bucket, key, empty = {}, attempts = 6 }, mutate) {
  for (let i = 1; ; i++) {
    let data = structuredClone(empty);
    let etag = null;
    try {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      data = JSON.parse(await res.Body.transformToString());
      etag = res.ETag;
    } catch (e) {
      if (!(e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404)) throw e;
    }
    await mutate(data);
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: JSON.stringify(data, null, 2),
          ContentType: "application/json",
          ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
        }),
      );
      return data;
    } catch (e) {
      const lost = e.name === "PreconditionFailed" || e.$metadata?.httpStatusCode === 412 ||
        e.name === "ConditionalRequestConflict" || e.$metadata?.httpStatusCode === 409;
      if (!lost || i >= attempts) throw e;
      await new Promise((r) => setTimeout(r, 200 * i + Math.random() * 300));
    }
  }
}
