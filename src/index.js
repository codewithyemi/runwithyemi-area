export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/races") {
      if (request.method !== "GET") {
        return json({ error: "Method not allowed" }, 405);
      }
      return getRaces(env);
    }

    return env.ASSETS.fetch(request);
  }
};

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
      return json({
        error: "Notion database request failed",
        detail: db.message || ("HTTP " + dbRes.status)
      }, dbRes.status);
    }

    const dataSourceId = db.data_sources?.[0]?.id;
    if (!dataSourceId) {
      return json({
        error: "No data source found",
        detail: "Check that NOTION_DATABASE_ID is the source database ID and that the integration is connected."
      }, 500);
    }

    const titleProp = env.PROP_TITLE || "Race Name";
    const dateProp = env.PROP_DATE || "Tahun";
    const cityProp = env.PROP_CITY || "City";
    const distanceProp = env.PROP_DISTANCE || "Distance";
    const statusProp = env.PROP_STATUS || "Status";

    const queryRes = await fetch(
      "https://api.notion.com/v1/data_sources/" + dataSourceId + "/query",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          filter: { property: statusProp, status: { equals: "Confirmed" } },
          sorts: [{ property: dateProp, direction: "ascending" }],
          page_size: 100
        })
      }
    );
    const query = await queryRes.json();
    if (!queryRes.ok) {
      return json({
        error: "Notion database query failed",
        detail: query.message || ("HTTP " + queryRes.status)
      }, queryRes.status);
    }

    const races = (query.results || []).map(page => {
      const p = page.properties || {};
      return {
        name: readTitle(p[titleProp]),
        date: p[dateProp]?.date?.start || "",
        city: readText(p[cityProp]),
        distance: readSelectOrText(p[distanceProp])
      };
    }).filter(r => r.name && r.date);

    return json(races, 200, { "Cache-Control": "no-store, no-cache, must-revalidate" });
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
