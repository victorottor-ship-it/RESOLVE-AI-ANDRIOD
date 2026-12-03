const FIREBASE_PROJECT_ID = "resolve-ai-3c57e";
const imageUsage = new Map();
const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
let cachedKeys;
let keysFetchedAt = 0;

function cors(request) {
  const origin = request.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(request), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

// Retrieve concise public-web context for time-sensitive questions. Search and API
// failures are non-fatal: the assistant still answers with a clear limitation.
function decodeHtml(value) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#([0-9]+);/g, (_, n) => String.fromCharCode(Number(n)));
}
async function getLiveContext(question) {
  const q = String(question || "");
  const context = [];
  const wantsCurrent = /\b(current|currently|latest|today|right now|this week|recent|live|exchange rate|currency rate|price today|news|weather|202[6-9])\b/i.test(q);
  if (!wantsCurrent) return "";
  if (/\b(exchange rate|currency|USD|dollar|naira|NGN)\b/i.test(q)) {
    try {
      const response = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(6500) });
      if (response.ok) {
        const data = await response.json();
        const rate = data?.rates?.NGN;
        if (Number.isFinite(rate)) context.push("LIVE USD/NGN exchange-rate feed (open.er-api.com): 1 USD = " + rate + " NGN. Last updated: " + (data.time_last_update_utc || "timestamp not supplied") + ". This is a reference rate, not necessarily a bank/parallel-market quote.");
      }
    } catch (e) { console.warn("Live currency lookup unavailable:", e?.message); }
  }
  try {
    const searchUrl = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q.slice(0, 450));
    const response = await fetch(searchUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; RESOLVE-AI/1.0)", "Accept": "text/html" },
      signal: AbortSignal.timeout(7500)
    });
    if (response.ok) {
      const html = await response.text();
      const matches = [...html.matchAll(/<a[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<td[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/td>)/gi)].slice(0, 4);
      const items = matches.map(m => {
        const title = decodeHtml(m[1].replace(/<[^>]+>/g, "")).trim();
        const snippet = decodeHtml((m[2] || m[3] || "").replace(/<[^>]+>/g, "")).trim();
        return title && snippet ? "- " + title + ": " + snippet.slice(0, 650) : "";
      }).filter(Boolean);
      if (items.length) context.push("Public web search results (verify dates and source reliability):\n" + items.join("\n"));
    }
  } catch (e) { console.warn("Web search lookup unavailable:", e?.message); }
  return context.length ? "\n\nLIVE / WEB RETRIEVED CONTEXT (use it, cite source names/URLs in prose; distinguish retrieved facts from estimates):\n" + context.join("\n") : "";
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return atob(padded);
}
function decodeJsonPart(value) {
  const bytes = Uint8Array.from(decodeBase64Url(value), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function verifyFirebaseToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  let header, claims;
  try { header = decodeJsonPart(parts[0]); claims = decodeJsonPart(parts[1]); }
  catch { return false; }
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || !header.kid ||
      claims.aud !== FIREBASE_PROJECT_ID ||
      claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128 ||
      !Number.isFinite(claims.exp) || claims.exp <= now ||
      !Number.isFinite(claims.iat) || claims.iat > now + 60) return false;

  if (!cachedKeys || Date.now() - keysFetchedAt > 3600000) {
    const response = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
    if (!response.ok) throw new Error("Firebase verification keys are temporarily unavailable.");
    cachedKeys = (await response.json()).keys;
    keysFetchedAt = Date.now();
  }
  const jwk = cachedKeys.find(key => key.kid === header.kid);
  if (!jwk) { cachedKeys = null; return false; }
  const publicKey = await crypto.subtle.importKey("jwk", jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(decodeBase64Url(parts[2]), c => c.charCodeAt(0));
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, signature,
    new TextEncoder().encode(parts[0] + "." + parts[1]));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request) });
    if (url.pathname === "/health" && request.method === "GET")
      return json(request, { status: "ok", service: "RESOLVE AI", aiConfigured: Boolean(env.AI) });
    if (url.pathname === "/ota/latest" && request.method === "GET") {
      try {
        // Find the newest actual OTA package, not merely GitHub's latest release
        // (APK/notes releases may not contain the web bundle).
        const releaseResponse = await fetch("https://api.github.com/repos/victorottor-ship-it/RESOLVE-AI-ANDRIOD/releases?per_page=50", {
          headers: {
            "Accept": "application/vnd.github+json",
            "User-Agent": "RESOLVE-AI-OTA",
            "X-GitHub-Api-Version": "2022-11-28"
          }
        });
        if (!releaseResponse.ok) return json(request, { error: "OTA release feed is temporarily unavailable." }, 503);
        const releases = await releaseResponse.json();
        const release = (Array.isArray(releases) ? releases : [])
          .filter(item => !item.draft && !item.prerelease && item.tag_name &&
            (item.assets || []).some(asset => asset.name === "resolve-ai-bundle.zip"))
          // GitHub Actions releases can finish out of order. Select the highest
          // workflow run number so a slower, older run cannot replace a newer bundle.
          .sort((a, b) => {
            const runA = Number(/^ota-(\\d+)-/.exec(a.tag_name || "")?.[1] || 0);
            const runB = Number(/^ota-(\\d+)-/.exec(b.tag_name || "")?.[1] || 0);
            return runB - runA ||
              Date.parse(b.published_at || b.created_at || 0) - Date.parse(a.published_at || a.created_at || 0);
          })[0];
        const asset = release?.assets?.find(item => item.name === "resolve-ai-bundle.zip");
        if (!asset || !release.tag_name || !asset.browser_download_url) return json(request, { error: "No published OTA bundle is available yet." }, 404);
        return new Response(JSON.stringify({
          bundleId: release.tag_name,
          url: asset.browser_download_url,
          publishedAt: release.published_at || release.created_at
        }), {
          headers: {
            ...cors(request),
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store, no-cache, must-revalidate"
          }
        });
      } catch (error) {
        console.error("RESOLVE AI OTA manifest error:", error);
        return json(request, { error: "Unable to check for an app update right now." }, 503);
      }
    }
    if (url.pathname !== "/api/investigate" && url.pathname !== "/api/image") return json(request, { error: "Endpoint not found." }, 404);
    if (request.method !== "POST") return json(request, { error: "POST method required." }, 405);

    try {
      const authorization = request.headers.get("Authorization") || "";
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
      if (!token) return json(request, { error: "Please sign in again. Authentication is required." }, 401);
      if (!await verifyFirebaseToken(token)) return json(request, { error: "Your login has expired or is invalid. Please sign in again." }, 401);
      if (!env.AI) return json(request, { error: "AI service binding is missing. The Worker needs its AI binding enabled." }, 503);

      const body = await request.json();

      if (url.pathname === "/api/image") {
        const prompt = String(body.prompt || "").trim();
        const mode = body.mode === "edit" ? "edit" : "create";
        const image = typeof body.image === "string" ? body.image : "";
        if (!prompt) return json(request, { error: "Describe the image or changes you want." }, 400);
        if (mode === "edit" && !image) return json(request, { error: "Attach a picture first, then describe how you want it changed." }, 400);
        if (image && (image.length > 1700000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(image))) {
          return json(request, { error: "The reference picture is too large or unsupported. Please select it again." }, 413);
        }
        const claims = decodeJsonPart(token.split(".")[1]);
        const now = Date.now();
        const bucketKey = String(claims.sub || "signed-in-user");
        const bucket = imageUsage.get(bucketKey);
        if (!bucket || now - bucket.startedAt > 3600000) imageUsage.set(bucketKey, { startedAt: now, count: 1 });
        else if (bucket.count >= 5) return json(request, { error: "Image tools are temporarily rate-limited. Please wait before creating another picture." }, 429);
        else bucket.count++;
        const form = new FormData();
        form.append("prompt", mode === "edit"
          ? "Edit the reference image according to this instruction. Keep the key subject recognizable and preserve details not asked to change. User instruction: " + prompt
          : "Create a polished, visually clear image from this description. User description: " + prompt);
        form.append("width", "768");
        form.append("height", "768");
        if (image) {
          const encoded = image.slice(image.indexOf(",") + 1);
          const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
          form.append("input_image_0", new Blob([bytes], { type: "image/jpeg" }), "reference.jpg");
        }
        const multipart = new Response(form);
        const generated = await env.AI.run("@cf/black-forest-labs/flux-2-klein-4b", {
          multipart: { body: multipart.body, contentType: multipart.headers.get("content-type") }
        });
        const imageOutput = generated?.image || generated?.result?.image;
        if (typeof imageOutput !== "string" || !imageOutput) {
          console.error("RESOLVE AI image model returned an unexpected payload.");
          return json(request, { error: "The image model did not return a picture. Please try a simpler prompt." }, 502);
        }
        const imageData = imageOutput.startsWith("data:image/") ? imageOutput : "data:image/png;base64," + imageOutput;
        return json(request, { result: mode === "edit" ? "Your picture has been redesigned." : "Your picture has been created.", image: imageData, mode, provider: "Cloudflare Workers AI" });
      }

      const problem = String(body.problem || "").trim();
      if (!problem) return json(request, { error: "Enter your request." }, 400);

      const category = String(body.category || "General").slice(0, 80);
      const priority = String(body.priority || "Normal").slice(0, 30);
      const liveContext = await getLiveContext(problem);
      const prompt = `You are RESOLVE AI, a helpful, accurate problem-solving assistant with live public-web retrieval when available. Use retrieved information for current questions, check timestamps, identify source names and links when provided, and never claim retrieval succeeded if context is empty. State the exact current date as ${new Date().toISOString().slice(0, 10)}; do not assume a future date. Respond clearly with headings appropriate to the question. Be specific, explain uncertainty, and do not invent facts.

Category: ${category}
Priority: ${priority}

User's problem:
${problem}${liveContext}`;

      const image = typeof body.image === "string" ? body.image : "";
      let generated;
      if (image) {
        // Accept only compressed inline raster images; never fetch arbitrary image URLs.
        if (image.length > 1900000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(image)) {
          return json(request, { error: "Picture upload is too large or uses an unsupported format. Choose a smaller JPG, PNG, or WebP image." }, 413);
        }
        generated = await env.AI.run("@cf/moondream/moondream3.1-9B-A2B", {
          task: "query",
          image,
          question: prompt,
          reasoning: true,
          max_tokens: 3000,
          stream: false,
          temperature: 0.2
        });
      } else {
        generated = await env.AI.run(MODEL, {
          messages: [
            { role: "system", content: "You are RESOLVE AI. Give useful, safe, evidence-aware answers. Do not claim to have performed actions you have not performed." },
            { role: "user", content: prompt }
          ],
          max_tokens: 3000,
          temperature: 0.55
        });
      }
      const result = String(generated?.response || generated?.result || generated?.answer || "").trim();
      if (!result) return json(request, { error: "The AI model returned an empty answer. Please try again." }, 502);
      return json(request, { result, provider: "Cloudflare Workers AI", imageAnalyzed: Boolean(image) });
    } catch (error) {
      console.error("RESOLVE AI investigate error:", error);
      return json(request, { error: error?.message || "The AI service encountered an unexpected error." }, 500);
    }
  }
};
