/**
 * The studio's job records, one DynamoDB item per video you ask for.
 *
 * A job moves queued → writing → judging → rendering → publishing → published,
 * or to failed from any step. The worker saves what each step produced (the
 * sketch, the Gemini request id, the S3 key, the media id) as soon as it has
 * it, so a retry picks up where the last attempt stopped and never pays for a
 * second sketch or a second render.
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const table = () => process.env.JOBS_TABLE;

export const TERMINAL = new Set(["published", "failed", "discarded"]);

/** Waiting on the owner, not on a Lambda: never stale. */
export const AWAITING_OWNER = new Set(["review"]);

/**
 * How long a job can sit in a working state before it's treated as dead. The
 * worker's Lambda timeout is 15 minutes, and every step refreshes updatedAt,
 * so anything quiet for longer than that was killed mid-step.
 */
export const STALE_MS = 16 * 60 * 1000;

export const isStale = (job, now = Date.now()) =>
  !TERMINAL.has(job.status) &&
  !AWAITING_OWNER.has(job.status) &&
  now - new Date(job.updatedAt).getTime() > STALE_MS;

export async function getJob(id) {
  const res = await db.send(new GetCommand({ TableName: table(), Key: { id } }));
  return res.Item ?? null;
}

export async function createJob(job) {
  await db.send(
    new PutCommand({ TableName: table(), Item: job, ConditionExpression: "attribute_not_exists(id)" }),
  );
  return job;
}

/** Set fields on a job and bump updatedAt. Returns the updated job. */
export async function patchJob(id, fields, { condition, values } = {}) {
  const all = { ...fields, updatedAt: new Date().toISOString() };
  const names = {};
  const vals = { ...(values ?? {}) };
  const sets = [];
  const removes = [];
  for (const [k, v] of Object.entries(all)) {
    names[`#${k}`] = k;
    if (v === null) removes.push(`#${k}`);
    else {
      vals[`:${k}`] = v;
      sets.push(`#${k} = :${k}`);
    }
  }
  const res = await db.send(
    new UpdateCommand({
      TableName: table(),
      Key: { id },
      UpdateExpression: [sets.length && `SET ${sets.join(", ")}`, removes.length && `REMOVE ${removes.join(", ")}`]
        .filter(Boolean)
        .join(" "),
      ExpressionAttributeNames: names,
      ...(Object.keys(vals).length ? { ExpressionAttributeValues: vals } : {}),
      ConditionExpression: condition ? `attribute_exists(id) AND (${condition})` : "attribute_exists(id)",
      ReturnValues: "ALL_NEW",
    }),
  );
  return res.Attributes;
}

/**
 * Every job, newest first. A scan: this is one person's studio, so the table
 * holds hundreds of items at most, and one scan page is 1 MB.
 */
export async function listJobs(limit = 50) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await db.send(new ScanCommand({ TableName: table(), ExclusiveStartKey }));
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
