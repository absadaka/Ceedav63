import { Router } from "express";

const router = Router();
const POSTHOG_HOST = process.env.POSTHOG_HOST || "https://eu.posthog.com";

function getConfig(): { apiKey: string; projectId: string } | null {
  const apiKey  = process.env.POSTHOG_PERSONAL_API_KEY;
  const projectId = process.env.POSTHOG_PROJECT_ID;
  return apiKey && projectId ? { apiKey, projectId } : null;
}

async function hogql(
  query: string,
  config: { apiKey: string; projectId: string },
): Promise<{ columns: string[]; results: unknown[][] }> {
  const res = await fetch(
    `${POSTHOG_HOST}/api/projects/${config.projectId}/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
    },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PostHog ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { columns?: string[]; results?: unknown[][] };
  return { columns: data.columns ?? [], results: data.results ?? [] };
}

function num(v: unknown): number {
  return Number(v) || 0;
}
function str(v: unknown): string {
  return v == null ? "" : String(v);
}

// ─── Summary ────────────────────────────────────────────────────────────────
router.get("/admin/analytics/summary", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const [main, prev, activeRes, newVsRet, sessions] = await Promise.all([
      hogql(
        `SELECT count() AS pageviews, count(distinct person_id) AS visitors, count(distinct session_id) AS sessions
         FROM events
         WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})`,
        config,
      ),
      hogql(
        `SELECT count() AS pageviews, count(distinct person_id) AS visitors, count(distinct session_id) AS sessions
         FROM events
         WHERE event = '$pageview'
           AND timestamp >= now() - toIntervalDay(${days * 2})
           AND timestamp <  now() - toIntervalDay(${days})`,
        config,
      ),
      hogql(
        `SELECT count(distinct person_id) FROM events WHERE timestamp >= now() - toIntervalDay(1)`,
        config,
      ),
      hogql(
        `SELECT
           countIf(first_seen >= now() - toIntervalDay(${days})) AS new_users,
           countIf(first_seen <  now() - toIntervalDay(${days})) AS returning_users
         FROM (
           SELECT person_id, min(timestamp) AS first_seen
           FROM events
           WHERE event = '$pageview'
           GROUP BY person_id
           HAVING max(timestamp) >= now() - toIntervalDay(${days})
         )`,
        config,
      ),
      hogql(
        `SELECT avg(session_duration) AS avg_secs
         FROM sessions
         WHERE session_duration > 5
           AND session_duration < 7200
           AND $start_timestamp >= now() - toIntervalDay(${days})`,
        config,
      ).catch(() => ({ columns: [], results: [[0]] })),
    ]);

    const [pageviews, visitors, sessionCount] = main.results[0] ?? [0, 0, 0];
    const [prevPv, prevVis, prevSess]         = prev.results[0] ?? [0, 0, 0];
    const active24h                           = activeRes.results[0]?.[0] ?? 0;
    const [newUsers, retUsers]                = newVsRet.results[0] ?? [0, 0];
    const avgSessionSecs                      = sessions.results[0]?.[0] ?? 0;

    res.json({
      configured: true,
      period: days,
      pageviews: num(pageviews),
      visitors: num(visitors),
      sessions: num(sessionCount),
      active24h: num(active24h),
      newUsers: num(newUsers),
      returningUsers: num(retUsers),
      avgSessionSecs: Math.round(num(avgSessionSecs)),
      prev: {
        pageviews: num(prevPv),
        visitors: num(prevVis),
        sessions: num(prevSess),
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/summary]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Trend ──────────────────────────────────────────────────────────────────
router.get("/admin/analytics/trend", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false, data: [] });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const result = await hogql(
      `SELECT
         toDate(timestamp) AS date,
         count()                          AS pageviews,
         count(distinct person_id)        AS visitors
       FROM events
       WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
       GROUP BY date
       ORDER BY date ASC`,
      config,
    );

    res.json({
      configured: true,
      data: result.results.map(([date, pv, vis]) => ({
        date: str(date),
        pageviews: num(pv),
        visitors: num(vis),
      })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/trend]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Geo ────────────────────────────────────────────────────────────────────
router.get("/admin/analytics/geo", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const [countries, cities] = await Promise.all([
      hogql(
        `SELECT
           properties.$geoip_country_name AS country,
           count()                         AS pageviews,
           count(distinct person_id)       AS visitors
         FROM events
         WHERE event = '$pageview'
           AND timestamp >= now() - toIntervalDay(${days})
           AND isNotNull(properties.$geoip_country_name)
           AND properties.$geoip_country_name != ''
         GROUP BY country
         ORDER BY visitors DESC
         LIMIT 25`,
        config,
      ),
      hogql(
        `SELECT
           properties.$geoip_city_name    AS city,
           properties.$geoip_country_name AS country,
           count()                         AS pageviews,
           count(distinct person_id)       AS visitors
         FROM events
         WHERE event = '$pageview'
           AND timestamp >= now() - toIntervalDay(${days})
           AND isNotNull(properties.$geoip_city_name)
           AND properties.$geoip_city_name != ''
         GROUP BY city, country
         ORDER BY visitors DESC
         LIMIT 25`,
        config,
      ),
    ]);

    res.json({
      configured: true,
      countries: countries.results.map(([c, pv, vis]) => ({
        country: str(c), pageviews: num(pv), visitors: num(vis),
      })),
      cities: cities.results.map(([city, country, pv, vis]) => ({
        city: str(city), country: str(country), pageviews: num(pv), visitors: num(vis),
      })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/geo]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Tech ────────────────────────────────────────────────────────────────────
router.get("/admin/analytics/tech", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const [devices, browsers, oss] = await Promise.all([
      hogql(
        `SELECT
           coalesce(nullIf(properties.$device_type, ''), 'Desktop') AS device,
           count()                   AS pageviews,
           count(distinct person_id) AS visitors
         FROM events
         WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
         GROUP BY device ORDER BY visitors DESC`,
        config,
      ),
      hogql(
        `SELECT
           coalesce(nullIf(properties.$browser, ''), 'Unknown') AS browser,
           count()                   AS pageviews,
           count(distinct person_id) AS visitors
         FROM events
         WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
         GROUP BY browser ORDER BY visitors DESC LIMIT 10`,
        config,
      ),
      hogql(
        `SELECT
           coalesce(nullIf(properties.$os, ''), 'Unknown') AS os,
           count()                   AS pageviews,
           count(distinct person_id) AS visitors
         FROM events
         WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
         GROUP BY os ORDER BY visitors DESC LIMIT 10`,
        config,
      ),
    ]);

    res.json({
      configured: true,
      devices:  devices.results.map(([d, pv, vis]) => ({ device: str(d), pageviews: num(pv), visitors: num(vis) })),
      browsers: browsers.results.map(([b, pv, vis]) => ({ browser: str(b), pageviews: num(pv), visitors: num(vis) })),
      os:       oss.results.map(([o, pv, vis]) => ({ os: str(o), pageviews: num(pv), visitors: num(vis) })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/tech]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Traffic Sources ─────────────────────────────────────────────────────────
router.get("/admin/analytics/sources", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false, data: [] });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const result = await hogql(
      `SELECT
         CASE
           WHEN properties.$referring_domain = '' OR properties.$referring_domain IS NULL THEN 'Direct'
           WHEN properties.$referring_domain ILIKE '%google%'    THEN 'Google'
           WHEN properties.$referring_domain ILIKE '%bing%'      THEN 'Bing'
           WHEN properties.$referring_domain ILIKE '%facebook%'
             OR properties.$referring_domain ILIKE '%fb.com%'    THEN 'Facebook'
           WHEN properties.$referring_domain ILIKE '%instagram%' THEN 'Instagram'
           WHEN properties.$referring_domain ILIKE '%twitter%'
             OR properties.$referring_domain ILIKE '%t.co%'      THEN 'Twitter / X'
           WHEN properties.$referring_domain ILIKE '%linkedin%'  THEN 'LinkedIn'
           WHEN properties.$referring_domain ILIKE '%tiktok%'    THEN 'TikTok'
           WHEN properties.$referring_domain ILIKE '%youtube%'   THEN 'YouTube'
           ELSE properties.$referring_domain
         END AS source,
         count()                   AS pageviews,
         count(distinct person_id) AS visitors
       FROM events
       WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
       GROUP BY source
       ORDER BY visitors DESC
       LIMIT 20`,
      config,
    );

    res.json({
      configured: true,
      data: result.results.map(([s, pv, vis]) => ({
        source: str(s), pageviews: num(pv), visitors: num(vis),
      })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/sources]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Top Pages ───────────────────────────────────────────────────────────────
router.get("/admin/analytics/pages", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false, data: [] });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const result = await hogql(
      `SELECT
         coalesce(nullIf(properties.$pathname, ''), '/') AS path,
         count()                   AS pageviews,
         count(distinct person_id) AS visitors,
         count(distinct session_id) AS sessions
       FROM events
       WHERE event = '$pageview' AND timestamp >= now() - toIntervalDay(${days})
       GROUP BY path
       ORDER BY pageviews DESC
       LIMIT 25`,
      config,
    );

    res.json({
      configured: true,
      data: result.results.map(([path, pv, vis, sess]) => ({
        path: str(path), pageviews: num(pv), visitors: num(vis), sessions: num(sess),
      })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/pages]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

// ─── Custom Events ────────────────────────────────────────────────────────────
router.get("/admin/analytics/events", async (req, res) => {
  const config = getConfig();
  if (!config) return res.json({ configured: false, data: [] });

  const days = Math.min(Number(req.query.days) || 7, 365);

  try {
    const result = await hogql(
      `SELECT
         event,
         count()                   AS total,
         count(distinct person_id) AS unique_users
       FROM events
       WHERE event NOT LIKE '$%'
         AND event NOT LIKE 'posthog_%'
         AND timestamp >= now() - toIntervalDay(${days})
       GROUP BY event
       ORDER BY total DESC
       LIMIT 50`,
      config,
    );

    res.json({
      configured: true,
      data: result.results.map(([evt, total, uniq]) => ({
        event: str(evt), total: num(total), uniqueUsers: num(uniq),
      })),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[analytics/events]", msg);
    res.status(502).json({ error: "PostHog query failed", detail: msg });
  }
});

export default router;
