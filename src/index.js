export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/races") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return getRaces(env);
    }

    if (url.pathname === "/api/strava/photo") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return getStravaActivityPhoto(env, url);
    }

    if (url.pathname === "/api/strava/connect") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return startStravaAuth(env, url);
    }

    if (url.pathname === "/api/strava/callback") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return finishStravaAuth(env, url);
    }

    return env.ASSETS.fetch(request);
  }
};


async function getStravaActivityPhoto(env, url) {
  const missing = [];
  if (!env.STRAVA_CLIENT_ID) missing.push("STRAVA_CLIENT_ID");
  if (!env.STRAVA_CLIENT_SECRET) missing.push("STRAVA_CLIENT_SECRET");
  if (!env.STRAVA_REFRESH_TOKEN) missing.push("STRAVA_REFRESH_TOKEN");
  if (missing.length) {
    return json({ error: "Missing Strava runtime configuration", missing }, 500);
  }

  const activityId = url.searchParams.get("id");
  if (!activityId || !/^\d+$/.test(activityId)) {
    return json({ error: "A valid activity id is required" }, 400);
  }

  try {
    const tokenResponse = await fetch("https://www.strava.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: env.STRAVA_CLIENT_ID,
        client_secret: env.STRAVA_CLIENT_SECRET,
        refresh_token: env.STRAVA_REFRESH_TOKEN,
        grant_type: "refresh_token"
      })
    });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) {
      return json({ error: "Could not refresh Strava access token", detail: tokenData.message || tokenResponse.statusText }, tokenResponse.status);
    }

    const activityResponse = await fetch("https://www.strava.com/api/v3/activities/" + activityId, {
      headers: { "Authorization": "Bearer " + tokenData.access_token }
    });
    const activity = await activityResponse.json();
    if (!activityResponse.ok) {
      return json({ error: "Could not load Strava activity", detail: activity.message || activityResponse.statusText }, activityResponse.status);
    }

    const urls = activity.photos?.primary?.urls || {};
    const photoUrl = urls["600"] || urls["100"] || Object.values(urls)[0] || null;
    return json({ photoUrl }, 200, { "Cache-Control": "public, max-age=3600" });
  } catch (err) {
    return json({ error: "Unexpected Strava photo error", detail: err.message }, 500);
  }
}

async function startStravaAuth(env, url) {
  if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
    return json({
      error: "Strava runtime bindings are not fully available.",
      configured: {
        STRAVA_CLIENT_ID: Boolean(env.STRAVA_CLIENT_ID),
        STRAVA_CLIENT_SECRET: Boolean(env.STRAVA_CLIENT_SECRET)
      }
    }, 500);
  }
  const callback = url.origin + "/api/strava/callback";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signState(timestamp, env.STRAVA_CLIENT_SECRET);
  const state = timestamp + "." + signature;
  const authorize = new URL("https://www.strava.com/oauth/authorize");
  authorize.search = new URLSearchParams({
    client_id: env.STRAVA_CLIENT_ID,
    response_type: "code",
    redirect_uri: callback,
    approval_prompt: "auto",
    scope: "activity:read",
    state
  }).toString();
  return Response.redirect(authorize.toString(), 302);
}

async function finishStravaAuth(env, url) {
  if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
    return json({ error: "Missing Strava client configuration." }, 500);
  }
  const error = url.searchParams.get("error");
  if (error) return new Response("Strava authorization was not completed: " + escapeHtml(error), { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } });

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";
  const [timestamp, signature] = state.split(".");
  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (!code || !timestamp || !signature || !Number.isFinite(age) || age < 0 || age > 600 ||
      !(await verifyState(timestamp, signature, env.STRAVA_CLIENT_SECRET))) {
    return new Response("Invalid or expired authorization request. Please start again from the RunWithYemi website.", { status: 400 });
  }

  const response = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: env.STRAVA_CLIENT_ID,
      client_secret: env.STRAVA_CLIENT_SECRET,
      code,
      grant_type: "authorization_code"
    })
  });
  const data = await response.json();
  if (!response.ok) return json({ error: "Strava token exchange failed", detail: data.message || response.statusText }, response.status);

  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RunWithYemi · Strava Connected</title><style>body{margin:0;padding:40px 20px;background:#080808;color:#f4f1eb;font:15px Arial;line-height:1.6}main{max-width:640px;margin:8vh auto}h1{font-size:32px}p{color:#aaa}code,textarea{display:block;width:100%;box-sizing:border-box;background:#171717;color:#d8ff63;border:1px solid #333;padding:14px;overflow-wrap:anywhere}textarea{min-height:100px}button{margin-top:12px;padding:10px 16px;background:#d8ff63;border:0;font-weight:bold;cursor:pointer}</style></head><body><main><h1>Strava authorized!</h1><p>Copy the refresh token below and save it in Cloudflare as a Secret named <strong>STRAVA_REFRESH_TOKEN</strong>. Do not share it or publish it.</p><textarea id="token" readonly>${escapeHtml(data.refresh_token || "")}</textarea><button onclick="navigator.clipboard.writeText(document.getElementById('token').value)">COPY REFRESH TOKEN</button><p>After saving the secret, return to RunWithYemi and tell ChatGPT “done”. You can close this page after copying.</p></main></body></html>`;
  return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

async function signState(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(signature))).split("+").join("-").split("/").join("_").replace(/=+$/g, "");
}

async function verifyState(value, signature, secret) {
  return signature === await signState(value, secret);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function getRaces(env) {
  const missing = [];
  if (!env.NOTION_TOKEN) missing.push("NOTION_TOKEN");
  if (!env.NOTION_DATABASE_ID) missing.push("NOTION_DATABASE_ID");

  if (missing.length) {
    return json({
      error: "Missing Cloudflare configuration",
      missing,
      configured: {
        NOTION_TOKEN: Boolean(env.NOTION_TOKEN),
        NOTION_DATABASE_ID: Boolean(env.NOTION_DATABASE_ID)
      }
    }, 500);
  }

  const headers = {
    "Authorization": "Bearer " + env.NOTION_TOKEN,
    "Notion-Version": "2025-09-03",
    "Content-Type": "application/json"
  };

  try {
    const dbRes = await fetch(
      "https://api.notion.com/v1/databases/" + env.NOTION_DATABASE_ID,
      { headers }
    );
    const db = await dbRes.json();
    if (!dbRes.ok) {
      return json({ error: "Notion database request failed", detail: db.message || ("HTTP " + dbRes.status) }, dbRes.status);
    }

    const dataSourceId = db.data_sources?.[0]?.id;
    if (!dataSourceId) {
      return json({
        error: "No data source found",
        detail: "Check that NOTION_DATABASE_ID is the source database ID and that the integration is connected."
      }, 500);
    }

    const titleProp = env.PROP_TITLE || "Race Name";
    const dateProp = env.PROP_DATE || "Date";
    const cityProp = env.PROP_CITY || "City";
    const startLocationProp = env.PROP_START_LOCATION || "Venue";
    const distanceProp = env.PROP_DISTANCE || "Distance";
    const statusProp = env.PROP_STATUS || "Status";
    const finishTimeProp = env.PROP_FINISH_TIME || "Finish Time";
    const resultTypeProp = env.PROP_RESULT_TYPE || "Result Type";
    const stravaActivityIdProp = env.PROP_STRAVA_ACTIVITY_ID || "Strava Activity ID";
    const stravaEmbedTokenProp = env.PROP_STRAVA_EMBED_TOKEN || "Strava Embed Token";

    async function queryRaces(filter) {
      const response = await fetch(
        "https://api.notion.com/v1/data_sources/" + dataSourceId + "/query",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            filter,
            sorts: [{ property: dateProp, direction: "ascending" }],
            page_size: 100
          })
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || ("Notion query failed: HTTP " + response.status));
      return data.results || [];
    }

    function mapRace(page) {
      const p = page.properties || {};
      return {
        name: readTitle(p[titleProp]),
        date: p[dateProp]?.date?.start || "",
        city: readText(p[cityProp]),
        startLocation: readText(p[startLocationProp]),
        distance: readSelectOrText(p[distanceProp]),
        finishTime: readText(p[finishTimeProp]),
        resultType: readSelectOrText(p[resultTypeProp]),
        stravaActivityId: readText(p[stravaActivityIdProp]),
        stravaEmbedToken: readText(p[stravaEmbedTokenProp])
      };
    }

    const [upcomingPages, historyPages] = await Promise.all([
      queryRaces({ property: statusProp, status: { equals: "Confirmed" } }),
      queryRaces({
        and: [
          { property: statusProp, status: { equals: "Done" } },
          { property: distanceProp, multi_select: { contains: "HM" } }
        ]
      })
    ]);

    const upcoming = upcomingPages.map(mapRace).filter(r => r.name && r.date);
    const completedHms = historyPages.map(mapRace).filter(r => r.name && r.date);

    return json({ upcoming, completedHms }, 200, {
      "Cache-Control": "no-store, no-cache, must-revalidate"
    });
  } catch (err) {
    return json({ error: "Unexpected server error", detail: err.message }, 500);
  }
}

function readTitle(prop) {
  if (!prop) return "";
  const items = prop.title || prop.rich_text || [];
  return items.map(item => item.plain_text || item.text?.content || "").join("");
}

function readText(prop) {
  if (!prop) return "";
  const items = prop.rich_text || prop.title || [];
  return items.map(item => item.plain_text || item.text?.content || "").join("");
}

function readSelectOrText(prop) {
  if (!prop) return "";
  if (prop.select?.name) return prop.select.name;
  if (prop.multi_select?.length) return prop.multi_select.map(item => item.name).join(", ");
  if (prop.status?.name) return prop.status.name;
  return readText(prop);
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      ...extraHeaders
    }
  });
}
