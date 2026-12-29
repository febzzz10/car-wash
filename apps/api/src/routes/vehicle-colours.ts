import { Hono } from "hono";

import { ApiError } from "../http/errors";
import { requirePermission } from "../middleware/auth";
import type { AppBindings } from "../types";
import { buildPrefixRange } from "./vehicle-attributes";

const MAX_QUERY_LENGTH = 80;

export const vehicleColourRoutes = new Hono<AppBindings>();

vehicleColourRoutes.get("/", requirePermission("vehicles.read"), async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (q.length === 0) {
    return c.json({ data: [], success: true });
  }
  if (q.length > MAX_QUERY_LENGTH) {
    throw new ApiError(422, "VALIDATION_ERROR", "Query is too long.");
  }
  const limit = Math.min(
    Math.max(parseInt(c.req.query("limit") ?? "10", 10) || 10, 1),
    20,
  );
  const auth = c.get("auth");
  const normalizedQuery = q.toLowerCase();
  const prefix = buildPrefixRange(normalizedQuery);
  const rows = await c.env.DB.prepare(
    `SELECT MIN(TRIM(colour)) AS name
     FROM vehicles
     WHERE organization_id = ?
       AND colour IS NOT NULL
       AND TRIM(colour) <> ''
       AND LOWER(TRIM(colour)) >= ?
       AND LOWER(TRIM(colour)) < ?
     GROUP BY LOWER(TRIM(colour))
     ORDER BY
       CASE WHEN LOWER(TRIM(colour)) = ? THEN 0 ELSE 1 END,
       LOWER(TRIM(colour)) ASC
     LIMIT ?`,
  )
    .bind(
      auth.organizationId,
      prefix.lower,
      prefix.upper,
      normalizedQuery,
      limit,
    )
    .all<{ name: string }>();
  return c.json({ data: rows.results, success: true });
});
