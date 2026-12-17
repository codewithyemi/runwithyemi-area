# RunWithYemi — 2027 Race Schedule

A dark, minimal public race schedule powered by a Notion database and Cloudflare Pages Functions.

## 1. Notion setup
1. Create an internal integration at https://www.notion.so/profile/integrations and give it **Read content** access only.
2. Copy the integration secret. Keep it private; never commit it to GitHub.
3. Open your race database in Notion, use **••• → Connections** to connect the integration.
4. Copy the actual database ID from the database URL. If the page URL is a linked view, open the source database first.
5. Confirm the property names in the code defaults: Race Name (Title), Date (Date), City (Text), Distance (Select or Text), Status (Select with option Confirmed).

## 2. Cloudflare Pages
1. In Cloudflare, open **Workers & Pages → Create → Pages → Connect to Git**.
2. Select the GitHub repository \`codewithyemi/runwithyemi-area\`.
3. Framework preset: **None**. Build command: leave blank. Build output directory: \`public\`.
4. Deploy the project.
5. Open the Pages project → **Settings → Variables and Secrets**. Add:
   - \`NOTION_TOKEN\` (Secret): your Notion integration secret
   - \`NOTION_DATABASE_ID\` (Variable): the database ID
6. Redeploy after adding variables.

Optional property-name overrides: \`PROP_TITLE\`, \`PROP_DATE\`, \`PROP_CITY\`, \`PROP_DISTANCE\`, \`PROP_STATUS\`.

## 3. Important
- Only rows whose Status is **Confirmed** are returned.
- The Notion token stays server-side in Cloudflare; it is not sent to visitors.
- The public page displays race name, date, city, and distance only.
- The site is view-only for visitors.
