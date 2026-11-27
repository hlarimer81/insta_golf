# insta-golf 🧢

Automation for a faceless golf Instagram page fronted by **Bogey** — the
everyman caddie. Dry, honest, encouraging. **Text-on-screen only** (no face,
no voiceover), which is exactly what makes it automatable.

## What's here now

An end-to-end script-to-post pipeline for Bogey, with a human gate in the middle:

```
generate  →  drafts/  →  review  →  scripts/  →  render  →  out/*.mp4  →  schedule  →  Instagram
Bogey       awaiting    approve /  render       Remotion   finished       queue +      auto-posted
writes      review      reject     queue                   Reels          --live       Reels
```

- **Generator** — Claude writes Bogey-voice scripts (hook + beats) as drafts.
- **Review** — you approve or reject each draft before it can be rendered.
- **Renderer** — turns each approved script into a finished vertical MP4,
  styled with the Bogey brand kit, over optional b-roll and audio. Built on
  [Remotion](https://remotion.dev).
- **Scheduler** — queues approved+rendered Reels and auto-posts them to
  Instagram on a cadence (via the Graph API, with the video hosted on S3).

## Setup

```bash
npm install
```

## Usage

**Preview & tweak visually** (opens Remotion Studio in the browser):

```bash
npm run studio
```

**Render Reels to MP4:**

```bash
npm run render                                   # every scripts/*.json
npm run render scripts/stop-buying-a-new-driver.json   # just one
```

Output lands in `out/<slug>.mp4` (1080×1920, H.264 — Instagram-ready).

**Render a carousel** (a swipeable image post from the same script — cover →
one slide per beat → save/follow CTA):

```bash
npm run render:carousel -- your-chips-are-fat-because-you-scoop
```

Slides land in `out/carousels/<slug>/01.png …` (1080×1350, 4:5) in swipe order.

**Render a meme** (a single-image joke post — setup on top, punchline on the
bottom — from a `--kind joke` script):

```bash
npm run render:meme -- the-provisional-goes-straight
```

Lands in `out/memes/<slug>.png` (1080×1350, 4:5).

**Make a golf-babies Reel** (an AI video of two babies, Birdie and Mulligan,
talking golf or doing something dumb on the course, with generated,
lip-synced dialogue):

```bash
npm run babies                                     # 3 sketches, talk + slapstick mixed
npm run babies -- --style slapstick "water hazards"
npm run babies -- --style talk --count 5 "the first tee"
npm run babies -- --pool 20                        # write 20, keep the best 3
npm run review                                     # approve the ones you like (shows the judge's score)
npm run render:babies -- <slug> --prompt-only      # see the video prompt, spend nothing
npm run render:babies -- <slug>                    # generate out/<slug>.mp4
npm run enqueue -- <slug> --at 2026-11-03T12:00    # queues like any Reel
```

Claude writes a pool of sketches (12 by default), a second Claude call scores
each 1–10 as a harsh golf-comedy editor, and only the best `--count` become
drafts; in a mix, the best talk and best slapstick sketch are always kept so
the physical gags don't lose out to dialogue. Each sketch is a setting, action
and 2–4 short lines of dialogue; the
babies' looks are fixed in `scripts/lib/babies.mjs` so every clip describes them
the same way. The video comes from fal.ai, using the same `FAL_KEY` as the
backgrounds, on `bytedance/seedance-2.0/text-to-video` by default (6–12s,
vertical, with audio). Set `FAL_VIDEO_MODEL` to swap models. It takes a few
minutes per clip and **costs real money for each one, far more than an image**,
so check [fal.ai/pricing](https://fal.ai/pricing) first. If a run is
interrupted, re-running resumes the same request rather than paying twice, and
an existing video is never regenerated without `--force`.

**Watch every clip before you queue it.** Video models get hands, faces and
physics wrong, and a bad take is just `--force` away. Captions are the hook
plus hashtags (no AI-disclosure line; add one by hand if you want it).
`npm run render`, `rerender` and `refresh:bg` all skip babies
sketches, so they can't overwrite a generated clip with a text Reel.
They run on autopilot in their own lane: `npm run stage:babies -- --count N`
writes, renders and queues N of them at 20:00 UTC (the 21:00 poster firing),
alternating talk and slapstick, and the daily `babies` job in
`keep-queue-full.yml` keeps that lane at 7–14 days. There is no review gate on
that path; review happens on Instagram. `stage:week` and the main top-up
ignore the babies lane.

**Add an AI background** (fal.ai Flux → animated Ken-Burns b-roll behind the
text):

```bash
npm run bg -- your-chips-are-fat-because-you-scoop
npm run render -- scripts/your-chips-are-fat-because-you-scoop.json
```

`bg` saves the image to `public/broll/<slug>.png` and sets `brollSrc` on the
script automatically; the renderer pans/zooms it behind the dark scrim. Needs
`FAL_KEY` in `.env` (from [fal.ai](https://fal.ai); ~1–4¢/image). Pass
`--prompt "…"` to override the auto golf-scene prompt, or `--ratio 4:5` for a
carousel/meme-shaped image instead of the 9:16 Reel crop. The prompt is themed
to the script: a tip gets a clean cinematic course, a joke gets the situation
it's about.

## Scheduling & posting

Queue approved, rendered Reels and auto-post them to Instagram:

```bash
# Confirm your AWS/Instagram credentials work (prints the AWS account/identity,
# does a real S3 round-trip, validates the IG token — posts nothing)
npm run schedule -- check
```

```bash
# Plan a cadence: queue every approved Reel, one per day at 9am, from a start date
npm run schedule -- plan --per-day 1 --start 2026-08-10 --time 09:00

# Or queue one at a specific time
npm run schedule -- add your-chips-are-fat-because-you-scoop --at 2026-08-10T09:00

npm run schedule -- list          # see the queue and statuses

npm run schedule -- run           # DRY RUN — shows what's due, posts nothing
npm run schedule -- run --live    # actually posts everything due now
npm run schedule -- run --live --watch   # keep running, posting as items come due
```

`run` is **dry-run by default** — it never posts without `--live`. A Reel only
goes out once it's approved (in `scripts/`), rendered (in `out/`), due, and you
pass `--live`. The queue lives in `queue.json` (git-ignored).

At post time each Reel is uploaded to your S3 bucket, Instagram fetches it via a
short-lived presigned URL (the bucket stays private), and the caption is built
from the hook + beats + hashtags (override per-Reel with a `caption` field).

### One-time setup

Publishing needs a few credentials in `.env` (see `.env.example`):

1. **Instagram Business/Creator account** linked to a Facebook Page.
2. A **Meta app** with the Instagram Graph API. Put your app's `APP_ID` /
   `APP_SECRET` (App settings → Basic) in `.env`, generate a short-lived token
   in the [Graph API Explorer](https://developers.facebook.com/tools/explorer)
   (scopes: `instagram_basic`, `instagram_content_publish`, `pages_show_list`,
   `pages_read_engagement`, `business_management`, and `instagram_manage_insights`
   for analytics), then run **`npm run ig:setup`**
   — it exchanges the token and writes `IG_USER_ID` + a durable `IG_ACCESS_TOKEN`
   to `.env` for you.
3. An **S3 bucket** plus AWS credentials (`AWS_REGION`, `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`). The IAM user needs `s3:PutObject` /
   `s3:GetObject` on the bucket. The bucket can stay private.

## Babies Studio (make one now, from anywhere)

A signed-in web page for ad hoc babies Reels on whatever's funny today. Type a
topic (a headline, a trend) plus optional context, pick slapstick or talk, and
the studio writes a pool of sketches with the same writer, rules and judge as
`npm run babies`. It keeps the judge's top pick, renders it on Gemini Omni Flash
and **posts it to Instagram straight away**: no review gate and no queue slot.
The post is recorded in `queue.json` as a published babies entry, so
`npm run stats` and the weekly report count it.

```
CloudFront → S3 (web/studio/)        Cognito: invite-only, password + authenticator app
API Gateway (JWT authorizer) → studio-api Lambda → DynamoDB jobs
                                    ↘ studio-worker Lambda: write → judge → render → post
```

- **Preview before posting** (a checkbox, remembered per browser): the job
  stops after rendering. You watch the video, see the exact prompt the video model
  got, edit the prompt and/or caption, and then **Post it**, **Re-render**
  (up to 5 takes a job; each is a paid render) or **Discard**.
- **Costumes and hashtags:** optional outfits per baby (turned into clothing
  descriptions with no real names) and up to 10 extra hashtags, which lead the caption.
- **Cost:** about $0.50–0.90 a video (Claude plus ~$0.07/s of Omni Flash).
  `StudioMaxJobsPerDay` (default 10) caps how many any 24 hours can start.
- **Failures:** every step saves its result on the job, so **Retry** on a failed
  or stuck job picks up where it stopped. It never pays for a second sketch or
  render. Lambda's own retries are off for the same reason.
- **queue.json** now has two writers, the poster and the studio. Both write
  through `updateJson` (`scripts/lib/s3.mjs`), a conditional put that re-reads
  and retries if the other got in first. The local `enqueue` commands still
  write unconditionally, so don't run them while a studio job is posting.
- **Repeats:** studio sketches are saved to `s3://…/studio/sketches/`, not
  `scripts/`. The studio avoids its own last 40, but the scheduled generator
  doesn't see them.

**First-time setup:**

1. Create two Secrets Manager secrets (us-east-1), `ANTHROPIC_API_KEY` and
   `GEMINI_API_KEY`, each holding its key, either as the raw value or as a key/value pair.
2. `npm run build:lambda && sam deploy --guided --profile deployer`, giving
   `StudioUserEmail` (your sign-in), `AnthropicKeySecretArn` and `GeminiKeySecretArn`.
   `deploy-studio-step2.sh` does this non-interactively.
3. `STACK_NAME=<your stack> npm run deploy:studio` publishes the page and prints
   its URL. Use this for every later deploy as well.
4. Sign in with the temporary password Cognito emailed. You then set a password
   and scan a QR code with an authenticator app.

## Cloud automation (daily poster)

Post automatically every day without your computer running. The heavy/human
parts (generate, render) stay local; only the **posting** runs in AWS:

```
LOCAL (occasional)                       AWS (daily, unattended)
generate → render → enqueue ─► S3 ◄─── EventBridge cron → Lambda (poster)
                                        queue.json + reels/*.mp4 → Graph API
```

**Stage a whole week in one command** — generates scripts, renders them
(Reels, carousels, and memes, interleaved), and enqueues them, auto-appending
after whatever's already scheduled:

```bash
npm run stage:week                                   # 7 posts, next open week
npm run stage:week -- --count 14 --backgrounds       # two weeks + AI backgrounds
npm run stage:week -- --count 7 --humor 0 --topic "putting"   # tips only
npm run stage:week -- --start 2026-09-01 --start-format carousel
```

By default **half the run is humor**, spread evenly through it: tips alternate
Reel ↔ carousel, jokes alternate joke Reel ↔ meme, and day 1 is a tip. So a
14-day run comes out as 4 tip Reels, 3 carousels, 4 joke Reels, and 3 memes.
Use `--humor N` to change the split (`--humor 0` for tips only) and
`--humor-topic "…"` to steer the jokes.

This is the one-step way to top up. Animated diagrams are added automatically by
the generator when a beat is about weight/ball position; `--backgrounds` also
generates a themed fal.ai background per post — 9:16 for Reels, 4:5 for
carousels and memes (needs `FAL_KEY`). The commands below are the manual /
granular equivalents.

**Fill the cloud queue** (uploads the MP4 to S3 + appends to the queue, caption
baked in):

```bash
npm run enqueue -- your-chips-are-fat-because-you-scoop --at 2026-08-10T09:00
```

For a **carousel**, render the slides first, then enqueue with `--carousel`:

```bash
npm run render:carousel -- your-chips-are-fat-because-you-scoop
npm run enqueue -- your-chips-are-fat-because-you-scoop --at 2026-08-10T09:00 --carousel
```

For a **meme**, render the image first, then enqueue with `--meme`:

```bash
npm run render:meme -- the-provisional-goes-straight
npm run enqueue -- the-provisional-goes-straight --at 2026-08-10T09:00 --meme
```

The daily poster handles all three — Reels post as a video, carousels as a
multi-image post, memes as a single image. (After changing the poster, redeploy
with `npm run build:lambda && sam deploy --profile deployer`.)

**Check the queue** (⏳ pending / ✅ published / ❌ failed):

```bash
npm run enqueue -- list
```

**Check performance** — pulls likes/comments/reach/views/saves/shares for every
posted Reel from the Graph API:

```bash
npm run stats
```

Reach/views/saves/shares need the `instagram_manage_insights` permission on your
token (likes/comments work without it). If they come back blank, `stats` tells
you to regenerate the token with that scope and re-run `npm run ig:setup`.

**Deploy the daily poster** (one time), with [AWS SAM](https://docs.aws.amazon.com/serverless-application-model/):

```bash
# 1. Store the IG token in Secrets Manager. Easiest via the console (Store a new
#    secret → Other → Plaintext → paste the token). Or from the terminal,
#    reading it out of .env without touching shell history:
TOKEN_FILE="$(mktemp)"
printf '%s' "$(grep '^IG_ACCESS_TOKEN=' .env | cut -d= -f2-)" > "$TOKEN_FILE"
aws secretsmanager create-secret --name insta-golf/ig-token --secret-string "file://$TOKEN_FILE"
rm -f "$TOKEN_FILE"
# Note the returned secret ARN — that's IgTokenSecretArn below.

# 2. Bundle the Lambda and deploy
npm run build:lambda
sam deploy --guided \
  --template-file template.yaml \
  --stack-name insta-golf-poster
# When prompted, pass: BucketName, IgUserId, IgTokenSecretArn, ScheduleExpression
```

The Lambda runs on the schedule (default `cron(0 14 * * ? *)` = 14:00 UTC daily),
posts the next due Reel from `queue.json`, and writes status back. No rendering
and no local files are involved — just S3 + the Graph API.

> ⚠️ This posts with **no human review** — whatever you enqueue goes live on the
> schedule. Eyeball Reels before enqueuing, or add a review step back in.

## Hands-off operation (GitHub Actions)

`.github/workflows/keep-queue-full.yml` runs the account without you touching it.

| Job | When | What it does |
|---|---|---|
| `topup` | daily, 06:00 UTC | If fewer than 7 posts remain queued, stages enough to reach 14 and commits the new scripts back |
| `report` | Mondays, 14:00 UTC | Opens a GitHub issue with a week-over-week read (followers, views), written by Claude |

Both are also runnable by hand from the Actions tab (**Run workflow**).

The top-up is deliberately **daily and idempotent** — it's a no-op six days out
of seven. The queue drained on 2026-08-31 and the account sat dark for nine days;
a weekly refill would still have left a gap that big possible.

You can check the same thing locally at any time:

```bash
npm run ensure:queue -- --dry-run   # how much runway is left?
npm run report -- --dry-run         # what would this week's report say?
npm run followers                   # record today's follower count, print the history
```

### One-time setup

AWS access uses **OIDC role assumption** — no AWS keys are stored in GitHub. The
role `insta-golf-github-actions` is scoped to this one bucket plus SES; it can't
touch anything else in the account.

Set these in the repo (Settings → Secrets and variables → Actions):

| Kind | Name | Value |
|---|---|---|
| Secret | `ANTHROPIC_API_KEY` | script generation + the weekly read |
| Secret | `FAL_KEY` | AI backgrounds |
| Secret | `IG_ACCESS_TOKEN` | reading insights |
| Variable | `REPORT_FROM` | a **verified** SES identity |
| Variable | `REPORT_TO` | where the report goes |

SES is in sandbox mode, so both addresses must be verified identities. Add one
with `aws ses verify-email-identity --email-address you@example.com`, then click
the link that arrives.

> ⚠️ **The access token's data access expires 60 days after authorization** —
> currently 2026-11-17. When it lapses, insights reads and posting both stop, and
> nothing will tell you except the account going quiet. The weekly report carries
> a countdown and starts warning at 21 days out; re-authorize before then.

## Generating scripts

Let Bogey write the scripts for you. This calls Claude and drops finished
`scripts/*.json` files, ready to render.

```bash
npm run generate                          # 5 scripts, general golf tips
npm run generate -- "fixing a slice"      # 5 scripts on a topic
npm run generate -- --count 8 "putting"   # 8 scripts on a topic
npm run generate -- --kind joke "bunkers" # 5 golf jokes instead of tips
```

`--kind joke` writes humor instead of coaching: a setup (`hook`), 2–3 escalating
`beats`, and a `punchline`. One joke script feeds two formats — a joke Reel
(setup → beats → punchline, held long) and a single-image meme (setup →
punchline only), so both lines have to land on their own.

It reads existing scripts and won't repeat their hooks, and never overwrites a
file (colliding slugs become `slug-2`, `slug-3`, …).

New scripts land in `scripts/drafts/` — they aren't render-eligible until you
approve them (see below).

Needs an Anthropic API key from [console.anthropic.com](https://console.anthropic.com).
Put it in a git-ignored `.env` in the project root:

```bash
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env
```

## Reviewing scripts

Vet a batch of drafts before anything gets rendered:

```bash
npm run review
```

For each draft it shows the hook and beats, then waits for you:

- **`a`** approve → moves it to `scripts/` (now render-eligible)
- **`r`** reject → moves it to `scripts/rejected/` (kept for reference)
- **`s`** skip → leaves it in `scripts/drafts/` for later
- **`q`** quit → stop; undecided drafts stay put

The renderer only reads top-level `scripts/*.json`, so nothing reaches `out/`
until you've approved it here.

## Writing a script

Prefer to write one by hand? One JSON file per Reel in `scripts/`. Minimal example:

```json
{
  "slug": "fix-your-slice",
  "hook": "The 10-second slice fix.",
  "beats": ["Strengthen your grip.", "See 2 knuckles.", "That's it."]
}
```

Optional fields: `kind` (`"tip"`, the default, or `"joke"`), `punchline` (the
payoff line on a joke — held after the beats in a Reel, and the bottom line of a
meme), `signoff` (defaults to the Bogey signature), `hashtags` (topic tags for
the caption — see [Hashtags](#hashtags)), `brollSrc` and `audioSrc` (a URL, or a
path under `public/broll` / `public/audio`), and pacing overrides `hookSeconds` /
`secondsPerBeat` / `punchSeconds` / `signoffSeconds`. Full shape and defaults
live in `src/schema.ts`.

## Hashtags

Every caption ends with a house set (`#golf #golftips …`, overridable via
`IG_HASHTAGS` / `IG_HASHTAGS_HUMOR`) plus tags specific to that post. The
specific ones lead, duplicates are dropped.

They come from one of two places, resolved in `buildCaption`
(`scripts/lib/instagram.mjs`):

1. the script's own `hashtags` field, written by the generator against the
   actual content — this is the good path;
2. failing that, keyword matching on the script's text, which covers the
   scripts written before the field existed.

The fallback is **tips only, deliberately**. A tip is about the technique it
names, so its words are fair signal. A joke only mentions golf nouns in
passing — `im-due-optimism` lists a shank, a three-putt and a provisional while
being about none of them — and a confidently wrong niche tag is worse than no
tag, since it puts the post in front of people looking for something else.
Jokes keep the humor set, which already fits them.

Broad tags like `#golf` are far too large for an account this size to surface
in; the specific ones are the ones a search can plausibly reach.

## Music

Scripts get a background bed assigned by slug hash, so a re-render never swaps
a Reel's music.

**Instagram's trending-audio library cannot be used here.** It is unreachable
through the Content Publishing API, so every track is baked into the MP4 — which
makes music a licensing question, and a narrower one on a business account.

The beds sidestep that: `npm run beds` writes four ~38s loops that are
**original compositions generated in this repo** (`scripts/make-beds.mjs`), so
the account owns them outright. Output is deterministic, and `public/audio/*` is
git-ignored, so CI regenerates them per run exactly as `scripts/bg.mjs`
regenerates b-roll — no hosting, no repo variable. To use a licensed library
instead, drop files in `public/audio/` or point `BOGEY_AUDIO_TRACKS` at their
URLs. Details in [`public/audio/README.md`](public/audio/README.md).

An empty pool means silent Reels, which is the safe default — pointing
`audioSrc` at a file that isn't there fails the render.

Audio is baked in at render time, so adding music to something already queued
means re-rendering it: `npm run rerender` scores pending Reels, re-renders and
replaces the uploaded video, leaving captions and video keys alone. It is
resumable and takes a couple of minutes per Reel.

Default pacing is deliberately unhurried — 3s on the hook, 3s per beat, 4s on a
punchline, 2.5s on the sign-off — so every card is readable without pausing. A
4-beat tip Reel runs ~17.5s. Change it once in `VIDEO` in `src/brand.ts`; it
applies to everything rendered afterwards (already-rendered MP4s keep their old
pacing).

## Brand kit

Colors, fonts, and the sign-off line live in `src/brand.ts` — change them there
and every Reel restyles.

## Roadmap

- [x] Reel renderer (script → MP4)
- [x] Script generator (batch Bogey-voice hooks/beats/captions)
- [x] Review workflow (approve a batch before posting)
- [x] Scheduler / auto-post (Instagram Graph API — needs a Business account)
- [x] Analytics pull (what's landing)
