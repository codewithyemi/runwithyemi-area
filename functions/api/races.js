export async function onRequestGet({ env }) {
  const token = env.NOTION_TOKEN;
  const databaseId = env.NOTION_DATABASE_ID;
  if (!token || !databaseId) return json({ error: "Missing Notion configuration" }, 500);

  const headers = {
    "Authorization": "Bearer " + token,
    "Notion-Version": "2025-09-03",
    "Content-Type": "application/json"
  };

  try {
    const dbResponse = await fetch("https://api.notion.com/v1/databases/" + databaseId, { headers });
    if (!dbResponse.ok) throw new Error("Unable to access Notion database");
    const database = await dbResponse.json();
    const dataSourceId = database.data_sources && database.data_sources[0] && database.data_sources[0].id;
    if (!dataSourceId) throw new Error("No data source found. Check the database ID.");

    const titleProp = env.PROP_TITLE || "Race Name";
    const dateProp = env.PROP_DATE || "Date";
    const cityProp = env.PROP_CITY || "City";
    const distanceProp = env.PROP_DISTANCE || "Distance";
    const statusProp = env.PROP_STATUS || "Status";

    const queryResponse = await fetch("https://api.notion.com/v1/data_sources/" + dataSourceId + "/query", {
      method: "POST",
      headers,
      body: JSON.stringify({
        filter: { property: statusProp, select: { equals: "Confirmed" } },
        sorts: [{ property: dateProp, direction: "ascending" }],
        page_size: 100
      })
    });
    if (!queryResponse.ok) throw new Error("Unable to query Notion database");
    const result = await queryResponse.json();

    const races = (result.results || []).map(page => {
      const p = page.properties || {};
      const title = p[titleProp];
      const date = p[dateProp];
      const city = p[cityProp];
      const distance = p[distanceProp];
      return {
        name: title && title.title ? title.title.map(x => x.plain_text).join("") : "",
        date: date && date.date ? date.date.start : "",
        city: city && city.rich_text ? city.rich_text.map(x => x.plain_text).join("") : "",
        distance: distance && distance.select ? distance.select.name :
          distance && distance.rich_text ? distance.rich_text.map(x => x.plain_text).join("") : ""
      };
    }).filter(r => r.name && r.date);

    return json(races, 200, { "Cache-Control": "public, max-age=300" });
  } catch (error) {
    return json({ error: error.message }, 500);
  }
}

function json(data, status, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders }
  });
}