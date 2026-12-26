import { Hono } from "hono";

import { ApiError } from "../http/errors";
import { requirePermission } from "../middleware/auth";
import { maskPhoneSnapshotRow } from "../services/phone-masking";
import { loadSettings, stringSetting } from "../services/settings";
import {
  buildWashCardWhatsAppMessage,
  getLiveWashCardForVehicle,
  loadWashCardConfig,
  toWashCardProgress,
  type WashCardRow,
} from "../services/wash-cards";
import { buildWhatsAppUrl } from "../services/whatsapp";
import type { AppBindings } from "../types";

export const washCardRoutes = new Hono<AppBindings>();

washCardRoutes.get(
  "/vehicle/:vehicleId",
  requirePermission("vehicles.read"),
  async (c) => {
    const auth = c.get("auth");
    const vehicleId = c.req.param("vehicleId");
    const vehicle = await c.env.DB.prepare(
      "SELECT id, registration_number, customer_id FROM vehicles WHERE id = ? AND organization_id = ?",
    )
      .bind(vehicleId, auth.organizationId)
      .first<{
        id: string;
        registration_number: string;
        customer_id: string;
      }>();
    if (vehicle === null) {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Vehicle not found.");
    }

    const [config, liveCard, history] = await Promise.all([
      loadWashCardConfig(c.env, auth.organizationId, auth.branchId),
      getLiveWashCardForVehicle(c.env, auth.organizationId, vehicleId),
      c.env.DB.prepare(
        `SELECT * FROM wash_cards
         WHERE organization_id = ? AND vehicle_id = ?
         ORDER BY created_at DESC LIMIT 10`,
      )
        .bind(auth.organizationId, vehicleId)
        .all<WashCardRow>(),
    ]);

    const now = new Date().toISOString();
    const progress =
      liveCard !== null ? toWashCardProgress(liveCard, now) : null;

    return c.json({
      data: {
        config,
        card: liveCard,
        progress,
        vehicleRegistration: vehicle.registration_number,
        history: history.results.map((row) => ({
          ...row,
          progress: toWashCardProgress(row, now),
        })),
      },
      success: true,
    });
  },
);

washCardRoutes.get(
  "/customer/:customerId",
  requirePermission("customers.read"),
  async (c) => {
    const auth = c.get("auth");
    const customerId = c.req.param("customerId");
    const customer = await c.env.DB.prepare(
      "SELECT id FROM customers WHERE id = ? AND organization_id = ?",
    )
      .bind(customerId, auth.organizationId)
      .first<{ id: string }>();
    if (customer === null) {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Customer not found.");
    }

    const [config, rows] = await Promise.all([
      loadWashCardConfig(c.env, auth.organizationId, auth.branchId),
      c.env.DB.prepare(
        `SELECT wc.*, v.registration_number, v.make, v.model
         FROM wash_cards wc
         INNER JOIN vehicles v ON v.id = wc.vehicle_id AND v.organization_id = wc.organization_id
         WHERE wc.organization_id = ? AND wc.customer_id = ?
           AND wc.status IN ('ACTIVE', 'REWARD_READY')
         ORDER BY wc.updated_at DESC`,
      )
        .bind(auth.organizationId, customerId)
        .all<
          WashCardRow & {
            readonly registration_number: string;
            readonly make: string | null;
            readonly model: string | null;
          }
        >(),
    ]);

    const now = new Date().toISOString();
    const cards = rows.results.map((row) => ({
      ...row,
      progress: toWashCardProgress(row, now),
    }));

    return c.json({
      data: {
        config,
        cards,
      },
      success: true,
    });
  },
);

washCardRoutes.get(
  "/follow-ups",
  requirePermission("customers.read"),
  async (c) => {
    const auth = c.get("auth");
    const now = new Date().toISOString();
    const [config, rows] = await Promise.all([
      loadWashCardConfig(c.env, auth.organizationId, auth.branchId),
      c.env.DB.prepare(
        `SELECT wc.*,
          c.full_name AS customer_name,
          c.phone AS customer_phone_snapshot,
          v.registration_number,
          v.make,
          v.model
         FROM wash_cards wc
         INNER JOIN customers c ON c.id = wc.customer_id AND c.organization_id = wc.organization_id
         INNER JOIN vehicles v ON v.id = wc.vehicle_id AND v.organization_id = wc.organization_id
         WHERE wc.organization_id = ?
           AND wc.expires_at >= ?
           AND (
             wc.status = 'REWARD_READY'
             OR (wc.status = 'ACTIVE' AND wc.stamps_required - wc.stamps_earned = 1)
           )
         ORDER BY CASE WHEN wc.status = 'REWARD_READY' THEN 0 ELSE 1 END, wc.expires_at ASC
         LIMIT 100`,
      )
        .bind(auth.organizationId, now)
        .all<
          WashCardRow & {
            readonly customer_name: string;
            readonly customer_phone_snapshot: string;
            readonly registration_number: string;
            readonly make: string | null;
            readonly model: string | null;
          }
        >(),
    ]);

    const items = rows.results.map((row) => {
      const masked = maskPhoneSnapshotRow(row, auth.role);
      return {
        ...masked,
        progress: toWashCardProgress(row, now),
      };
    });

    return c.json({
      data: {
        config,
        ready: items.filter((item) => item.progress.isReady),
        oneAway: items.filter((item) => item.progress.isOneAway),
      },
      success: true,
    });
  },
);

washCardRoutes.get(
  "/:id/whatsapp-action",
  requirePermission("customers.read"),
  async (c) => {
    const auth = c.get("auth");
    const row = await c.env.DB.prepare(
      `SELECT wc.*,
        c.full_name AS customer_name,
        c.phone AS customer_phone,
        v.registration_number
       FROM wash_cards wc
       INNER JOIN customers c ON c.id = wc.customer_id AND c.organization_id = wc.organization_id
       INNER JOIN vehicles v ON v.id = wc.vehicle_id AND v.organization_id = wc.organization_id
       WHERE wc.id = ? AND wc.organization_id = ?`,
    )
      .bind(c.req.param("id"), auth.organizationId)
      .first<
        WashCardRow & {
          readonly customer_name: string;
          readonly customer_phone: string;
          readonly registration_number: string;
        }
      >();

    if (row === null) {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Wash card not found.");
    }

    const settings = await loadSettings(
      c.env,
      auth.organizationId,
      auth.branchId,
    );
    const businessName = stringSetting(settings, "business.name", "WashPro");
    const progress = toWashCardProgress(row);
    const message = buildWashCardWhatsAppMessage({
      customerName: row.customer_name,
      vehicleRegistration: row.registration_number,
      progress,
      businessName,
    });
    const whatsappUrl = buildWhatsAppUrl(row.customer_phone, message);

    return c.json({
      data: {
        whatsappUrl,
      },
      success: true,
    });
  },
);
