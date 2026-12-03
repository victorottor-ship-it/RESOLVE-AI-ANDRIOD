const FIREBASE_PROJECT_ID = "resolve-ai-3c57e";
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
        const releaseResponse = await fetch("https://api.github.com/repos/victorottor-ship-it/RESOLVE-AI-ANDRIOD/releases/latest", {
          headers: {
            "Accept": "application/vnd.github+json",
            "User-Agent": "RESOLVE-AI-OTA",
            "X-GitHub-Api-Version": "2022-11-28"
          }
        });
        if (!releaseResponse.ok) return json(request, { error: "OTA release feed is temporarily unavailable." }, 503);
        const release = await releaseResponse.json();
        const asset = (release.assets || []).find(item => item.name === "resolve-ai-bundle.zip");
        if (!asset || !release.tag_name) return json(request, { error: "No published OTA bundle is available yet." }, 404);
        return new Response(JSON.stringify({
          bundleId: release.tag_name,
          url: asset.browser_download_url,
          publishedAt: release.published_at || release.created_at
        }), {
          headers: {
            ...cors(request),
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=60"
          }
        });
      } catch (error) {
        console.error("RESOLVE AI OTA manifest error:", error);
        return json(request, { error: "Unable to check for an app update right now." }, 503);
      }
    }
    if (url.pathname !== "/api/investigate") return json(request, { error: "Endpoint not found." }, 404);
    if (request.method !== "POST") return json(request, { error: "POST method required." }, 405);

    try {
      const authorization = request.headers.get("Authorization") || "";
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
      if (!token) return json(request, { error: "Please sign in again. Authentication is required." }, 401);
      if (!await verifyFirebaseToken(token)) return json(request, { error: "Your login has expired or is invalid. Please sign in again." }, 401);
      if (!env.AI) return json(request, { error: "AI service binding is missing. The Worker needs its AI binding enabled." }, 503);

      const body = await request.json();
      const problem = String(body.problem || "").trim();
      if (problem.length < 20) return json(request, { error: "Please provide a more detailed problem (at least 20 characters)." }, 400);
      if (problem.length > 15000) return json(request, { error: "Problem is too long. Please shorten it." }, 400);

      const category = String(body.category || "General").slice(0, 80);
      const priority = String(body.priority || "Normal").slice(0, 30);
      const prompt = \`You are RESOLVE AI, a helpful, accurate problem-solving assistant. Respond in a clear, structured format with headings: Understanding, Analysis, Recommended approach, Action plan, and What to check next. Be specific, explain uncertainty, and do not invent facts.

Category: \${category}
Priority: \${priority}

User's problem:
\${problem}\`;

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
          max_tokens: 1400,
          stream: false,
          temperature: 0.2
        });
      } else {
        generated = await env.AI.run(MODEL, {
          messages: [
            { role: "system", content: "You are RESOLVE AI. Give useful, safe, evidence-aware answers. Do not claim to have performed actions you have not performed." },
            { role: "user", content: prompt }
          ],
          max_tokens: 1400,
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
