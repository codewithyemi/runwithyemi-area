export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/races") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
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
    const dateProp = env.PROP_DATE || "Tahun";
    const cityProp = env.PROP_CITY || "City";
    const startLocationProp = env.PROP_START_LOCATION || "Start Location";
    const distanceProp = env.PROP_DISTANCE || "Distance";
    const statusProp = env.PROP_STATUS || "Status";
    const finishTimeProp = env.PROP_FINISH_TIME || "Finish Time";
    const resultTypeProp = env.PROP_RESULT_TYPE || "Result Type";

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
        resultType: readSelectOrText(p[resultTypeProp])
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
