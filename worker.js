

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    };

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json"
        }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (new URL(request.url).pathname !== "/api/investigate") {
      return json({ error: "Endpoint not found." }, 404);
    }

    if (request.method !== "POST") {
      return json({ error: "POST method required." }, 405);
    }

    try {
      if (!env.GEMINI_API_KEY || !env.FIREBASE_PROJECT_ID) {
        return json({ error: "Worker configuration is incomplete." }, 500);
      }

      const auth = request.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ")
        ? auth.slice(7)
        : "";

      if (!token) {
        return json({ error: "Authentication required." }, 401);
      }

      const parts = token.split(".");
      if (parts.length !== 3) {
        return json({ error: "Invalid authentication token." }, 401);
      }

      const decode = (s) =>
        JSON.parse(
          atob(s.replace(/-/g, "+").replace(/_/g, "/"))
        );

      const header = decode(parts[0]);
      const claims = decode(parts[1]);

      if (
        header.alg !== "RS256" ||
        !header.kid ||
        claims.aud !== env.FIREBASE_PROJECT_ID ||
        claims.iss !==
          `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}` ||
        !claims.sub ||
        claims.sub.length > 128 ||
        claims.exp <= Date.now() / 1000 ||
        claims.iat > Date.now() / 1000
      ) {
        return json({ error: "Invalid or expired login." }, 401);
      }

      const keyResponse = await fetch(
        "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
      );

      if (!keyResponse.ok) {
        return json({ error: "Authentication verification unavailable." }, 503);
      }

      const keyData = await keyResponse.json();
      const jwk = keyData.keys.find((k) => k.kid === header.kid);

      if (!jwk) {
        return json({ error: "Signing key not found." }, 401);
      }

      const publicKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );

      const signature = Uint8Array.from(
        atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")),
        (c) => c.charCodeAt(0)
      );

      const signedData = new TextEncoder().encode(
        `${parts[0]}.${parts[1]}`
      );

      const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        signature,
        signedData
      );

      if (!valid) {
        return json({ error: "Authentication failed." }, 401);
      }

      const body = await request.json();
      const problem = String(body.problem || "").trim();

      if (problem.length < 20) {
        return json({ error: "Please provide a more detailed problem." }, 400);
      }

      if (problem.length > 15000) {
        return json({ error: "Problem is too long." }, 400);
      }

      const prompt = `
You are RESOLVE AI, an intelligent problem-solving assistant.

Analyze the user's problem carefully. Provide:
1. A clear understanding of the problem.
2. Relevant reasoning and important factors.
3. Practical possible solutions.
4. Risks or limitations.
5. A clear recommended next step.

Category: ${body.category || "General"}
Priority: ${body.priority || "Normal"}

User's problem:
${problem}
`;

      const geminiResponse = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 4096
            }
          })
        }
      );

      const data = await geminiResponse.json();

      if (!geminiResponse.ok) {
        return json({
          error: data.error?.message || "AI service request failed."
        }, 502);
      }

      const result =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("") || "";

      if (!result) {
        return json({ error: "AI returned an empty response." }, 502);
      }

      return json({ result });

    } catch (error) {
      return json({
        error: error.message || "Unexpected server error."
      }, 500);
    }
  }
};
