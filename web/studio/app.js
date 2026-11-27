// Babies Studio front end. Sign-in is Cognito's hosted page (authorization
// code + PKCE, no client secret); the access token goes on every API call and
// API Gateway rejects anything without a valid one.
"use strict";

const CFG = window.STUDIO_CONFIG;
const $ = (id) => document.getElementById(id);
const WORKING = new Set(["queued", "dressing", "writing", "judging", "rendering", "publishing"]);
const STEP_LABEL = {
  queued: "Starting",
  dressing: "Picking costumes",
  writing: "Writing sketches",
  judging: "Picking the funniest",
  rendering: "Rendering video",
  review: "Ready to review",
  publishing: "Posting to Instagram",
  published: "Posted",
  failed: "Failed",
  discarded: "Discarded",
};

// ---- auth -----------------------------------------------------------------
const redirectUri = location.origin + "/";
const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomString = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

async function signIn() {
  const verifier = randomString();
  const state = randomString();
  sessionStorage.setItem("pkce", JSON.stringify({ verifier, state }));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const qs = new URLSearchParams({
    response_type: "code",
    client_id: CFG.clientId,
    redirect_uri: redirectUri,
    scope: "openid email",
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
  });
  location.assign(`${CFG.cognitoDomain}/oauth2/authorize?${qs}`);
}

function signOut() {
  localStorage.removeItem("tokens");
  const qs = new URLSearchParams({ client_id: CFG.clientId, logout_uri: redirectUri });
  location.assign(`${CFG.cognitoDomain}/logout?${qs}`);
}

async function tokenRequest(params) {
  const res = await fetch(`${CFG.cognitoDomain}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CFG.clientId, ...params }),
  });
  if (!res.ok) throw new Error(`token endpoint said ${res.status}`);
  const t = await res.json();
  const prev = JSON.parse(localStorage.getItem("tokens") || "{}");
  const tokens = {
    access: t.access_token,
    // A refresh grant doesn't return a new refresh token; keep the old one.
    refresh: t.refresh_token ?? prev.refresh,
    expiresAt: Date.now() + (t.expires_in - 60) * 1000,
  };
  localStorage.setItem("tokens", JSON.stringify(tokens));
  return tokens;
}

async function handleRedirect() {
  const qs = new URLSearchParams(location.search);
  if (!qs.has("code") && !qs.has("error")) return;
  history.replaceState(null, "", "/");
  if (qs.has("error")) throw new Error(qs.get("error_description") || qs.get("error"));
  const saved = JSON.parse(sessionStorage.getItem("pkce") || "{}");
  sessionStorage.removeItem("pkce");
  if (!saved.state || saved.state !== qs.get("state")) throw new Error("sign-in state didn't match; try again");
  await tokenRequest({
    grant_type: "authorization_code",
    code: qs.get("code"),
    redirect_uri: redirectUri,
    code_verifier: saved.verifier,
  });
}

async function accessToken() {
  let t = JSON.parse(localStorage.getItem("tokens") || "null");
  if (t && Date.now() < t.expiresAt) return t.access;
  if (t?.refresh) {
    try {
      t = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh });
      return t.access;
    } catch {
      /* fall through to a fresh sign-in */
    }
  }
  localStorage.removeItem("tokens");
  await signIn();
  return new Promise(() => {}); // the page is navigating away
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(CFG.apiUrl + path, {
    method,
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    localStorage.removeItem("tokens");
    await signIn();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

// ---- rendering ------------------------------------------------------------
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) n.append(kid);
  return n;
};
const ago = (iso) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};
const badgeClass = (j) =>
  j.status === "published" ? "published"
  : j.status === "review" ? "review"
  : j.status === "discarded" ? "discarded"
  : j.status === "failed" || j.stale ? "failed"
  : "working";
const badgeText = (j) => (j.stale ? "Stuck" : STEP_LABEL[j.status] ?? j.status);

let jobs = [];
function renderJobs() {
  const list = $("jobs");
  list.replaceChildren(
    ...jobs.map((j) =>
      el(
        "li",
        {},
        el(
          "button",
          { class: "job", type: "button", onclick: () => openDetail(j.id) },
          el("div", { class: "top" },
            el("span", { class: "topic" }, j.topic),
            el("span", { class: `badge ${badgeClass(j)}` }, badgeText(j))),
          j.hook ? el("span", { class: "hook" }, j.hook) : null,
          el("span", { class: "hint" }, ago(j.createdAt)),
        ),
      ),
    ),
  );
  $("empty").hidden = jobs.length > 0;
}

async function refresh() {
  const data = await api("/jobs");
  jobs = data.jobs;
  renderJobs();
  if (openId) {
    const j = jobs.find((x) => x.id === openId);
    if (j && j.status !== shownStatus) openDetail(openId);
  }
  schedule();
}

let timer;
function schedule() {
  clearTimeout(timer);
  const busy = jobs.some((j) => WORKING.has(j.status) && !j.stale);
  timer = setTimeout(() => refresh().catch(console.error), busy ? 5000 : 60000);
}

let openId = null;
let shownStatus = null;
async function openDetail(id) {
  openId = id;
  const dlg = $("detail");
  const body = $("detailBody");
  if (!dlg.open) {
    body.replaceChildren(el("p", { class: "hint" }, "Loading…"));
    dlg.showModal();
  }
  let j;
  try {
    j = await api(`/jobs/${encodeURIComponent(id)}`);
  } catch (e) {
    body.replaceChildren(el("p", { class: "error" }, e.message));
    return;
  }
  shownStatus = j.status;
  const s = j.sketch;
  const canRetry = j.status === "failed" || j.stale;
  const inReview = j.status === "review";
  const canRerender = s && (inReview || j.status === "failed") && j.take < j.maxTakes;
  const path = (action) => `/jobs/${encodeURIComponent(id)}/${action}`;

  // One handler for every action button: disable, call, refresh, reopen.
  const action = (label, cls, run) =>
    el("button", {
      class: cls,
      type: "button",
      onclick: async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          await run();
          await refresh();
          openDetail(id);
        } catch (e) {
          btn.disabled = false;
          alert(e.message);
        }
      },
    }, label);

  const promptBox = el("textarea", { class: "mono", rows: inReview || j.status === "failed" ? 12 : 8, spellcheck: "false" });
  promptBox.value = inReview || j.status === "failed" ? j.nextPrompt ?? "" : j.prompt ?? "";
  promptBox.readOnly = !canRerender;
  const captionBox = el("textarea", { rows: 7 });
  captionBox.value = j.captionDraft ?? "";
  captionBox.readOnly = !inReview && !canRerender;

  body.replaceChildren(...[
    el("h2", {}, j.topic),
    el("p", {}, el("span", { class: `badge ${badgeClass(j)}` }, badgeText(j)),
      j.take > 1 ? el("span", { class: "hint" }, ` · take ${j.take} of ${j.maxTakes}`) : null,
      WORKING.has(j.status) && !j.stale ? el("span", { class: "hint" }, ` · updated ${ago(j.updatedAt)}`) : null),
    inReview ? el("p", { class: "hint" }, "Not posted yet. Watch it, then post it, or edit the prompt and re-render.") : null,
    j.error ? el("p", { class: "error" }, j.error) : null,
    j.videoUrl ? el("video", { src: j.videoUrl, controls: true, playsinline: true }) : null,
    inReview
      ? el("div", { class: "row" },
          action("Post it", "primary", () => api(path("publish"), { method: "POST", body: { caption: captionBox.value } })),
          action("Discard", "secondary", async () => {
            if (!confirm("Discard this video? It won't be posted.")) return;
            await api(path("discard"), { method: "POST" });
          }))
      : null,
    s
      ? el("div", {},
          el("p", {}, el("strong", {}, s.hook), s.score != null ? el("span", { class: "hint" }, `  ·  judge ${s.score}/10`) : null),
          el("ul", { class: "lines" }, s.dialogue.map((d) => el("li", {}, `${d.speaker}: ${d.line}`))),
          el("p", { class: "hint" }, s.action),
          j.wardrobe?.Birdie ? el("p", { class: "hint" }, `Birdie wore: ${j.wardrobe.Birdie}`) : null,
          j.wardrobe?.Mulligan ? el("p", { class: "hint" }, `Mulligan wore: ${j.wardrobe.Mulligan}`) : null,
          j.wardrobe && !j.wardrobe.Birdie && !j.wardrobe.Mulligan
            ? el("p", { class: "hint" }, "No costumes: both babies wore their usual outfits. Fill in the costume fields to dress them.")
            : null,
          s.judge ? el("p", { class: "hint" }, `Judge: ${s.judge}`) : null)
      : null,
    s
      ? el("details", { class: "prompt", ...(canRerender ? { open: true } : {}) },
          el("summary", {}, canRerender ? "Video prompt (edit and re-render)" : "Video prompt",
            j.promptEdited ? el("span", { class: "hint" }, " · edited") : null),
          promptBox,
          canRerender
            ? el("div", { class: "row" },
                action(`Re-render with my edits (~$0.70)`, "primary", () =>
                  api(path("rerender"), { method: "POST", body: { prompt: promptBox.value, caption: captionBox.value } })),
                el("button", { class: "secondary", type: "button", onclick: () => (promptBox.value = j.nextPrompt ?? "") }, "Undo my edits"))
            : null,
          canRerender && j.promptEdited
            ? el("p", { class: "hint" }, "Clear the box completely to go back to the prompt built from the sketch.")
            : null)
      : null,
    j.captionDraft
      ? el("div", {},
          el("h3", {}, inReview ? "Caption (edit before posting)" : "Caption"),
          j.status === "published" ? el("pre", { class: "caption" }, j.caption ?? j.captionDraft) : captionBox)
      : null,
    el("div", { class: "row" },
      j.permalink ? el("a", { class: "primary", href: j.permalink, target: "_blank", rel: "noopener" }, "Open on Instagram") : null,
      canRetry ? action(j.attempts ? "Retry from where it stopped" : "Retry", "primary", () => api(path("retry"), { method: "POST" })) : null,
      j.status === "failed" ? action("Discard", "secondary", () => api(path("discard"), { method: "POST" })) : null),
  ].filter((n) => n != null));
}

$("detail").addEventListener("close", () => (openId = null));
$("detail").addEventListener("click", (e) => {
  if (e.target.matches("[data-close]") || e.target === $("detail")) $("detail").close();
});

$("make").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const btn = $("go");
  const err = $("formError");
  err.hidden = true;
  btn.disabled = true;
  btn.textContent = "Starting…";
  try {
    const job = await api("/jobs", {
      method: "POST",
      body: {
        topic: f.get("topic"),
        context: f.get("context"),
        style: f.get("style"),
        birdieOutfit: f.get("birdieOutfit"),
        mulliganOutfit: f.get("mulliganOutfit"),
        autoDress: f.get("autoDress") === "on",
        hashtags: f.get("hashtags"),
        review: f.get("review") === "on",
      },
    });
    e.target.reset();
    reviewBox.checked = localStorage.getItem("review") !== "off";
    jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
    renderJobs();
    schedule();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Make it";
  }
});
$("signout").addEventListener("click", signOut);

// Remember "preview before posting" between visits.
const reviewBox = document.querySelector('input[name="review"]');
reviewBox.checked = localStorage.getItem("review") !== "off";
reviewBox.addEventListener("change", () => localStorage.setItem("review", reviewBox.checked ? "on" : "off"));

// ---- boot -----------------------------------------------------------------
(async () => {
  try {
    await handleRedirect();
    await accessToken();
    $("status").hidden = true;
    $("app").hidden = false;
    $("signout").hidden = false;
    await refresh();
  } catch (e) {
    $("status").textContent = `Couldn't sign in: ${e.message}`;
    $("status").append(" ", el("button", { class: "link", onclick: signIn }, "Try again"));
  }
})();
