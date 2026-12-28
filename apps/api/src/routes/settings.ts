import { Hono } from "hono";
import { z } from "zod";

import { PAYMENT_METHODS } from "@washpro/contracts";
import { validateCurrencyCode } from "@washpro/domain";
import { ApiError } from "../http/errors";
import { requireAdmin, requirePermission } from "../middleware/auth";
import { auditStatement } from "../services/audit";
import { getR2StorageSummary } from "../services/r2-storage";
import type { AppBindings } from "../types";

const settingGroups = {
  business: new Set([
    "business.name",
    "business.legal_name",
    "business.logo_asset_id",
    "business.address",
    "business.phone",
    "business.whatsapp",
    "business.email",
    "business.tax_number",
    "business.currency",
    "business.working_hours",
    "business.timezone",
    "business.date_format",
    "business.number_format",
    "payment.allow_refunds",
    "payment.default_method",
    "payment.manual_discount_enabled",
  ]),
  invoice: new Set([
    "invoice.prefix",
    "invoice.footer",
    "invoice.thank_you_message",
    "invoice.terms",
  ]),
  tax: new Set([
    "tax.enabled",
    "tax.rate_basis_points",
    "billing.rounding_mode",
  ]),
  referral: new Set([
    "referral.enabled",
    "referral.friend_discount_type",
    "referral.friend_discount_value",
    "referral.reward_type",
    "referral.reward_value",
    "referral.minimum_bill_minor",
    "referral.maximum_discount_minor",
    "referral.reward_maximum_minor",
    "referral.reward_expiry_days",
    "referral.new_customers_only",
    "referral.eligible_service_ids",
    "referral.eligible_vehicle_type_ids",
  ]),
  wash_card: new Set([
    "wash_card.enabled",
    "wash_card.stamps_required",
    "wash_card.validity_days",
    "wash_card.reward_service_id",
    "wash_card.allow_stacking",
  ]),
  security: new Set([
    "security.session_timeout_minutes",
    "privacy.photo_retention_days",
    "privacy.location_retention_days",
    "privacy.temporary_file_retention_days",
    "privacy.audit_retention_days",
    "privacy.login_attempt_retention_days",
  ]),
} as const;

const valueSchema = z.union([
  z.string().max(5000),
  z.number().safe(),
  z.boolean(),
  z.array(z.string().max(64)).max(100),
  z.record(z.string(), z.unknown()),
]);
const patchSchema = z.object({
  settings: z.record(z.string(), valueSchema),
});

function settingValue(value: z.infer<typeof valueSchema>): {
  readonly text: string;
  readonly type: "STRING" | "INTEGER" | "BOOLEAN" | "JSON";
} {
  if (typeof value === "boolean")
    return { text: String(value), type: "BOOLEAN" };
  if (typeof value === "number") {
    if (!Number.isInteger(value))
      return { text: JSON.stringify(value), type: "JSON" };
    return { text: String(value), type: "INTEGER" };
  }
  if (typeof value === "string") return { text: value, type: "STRING" };
  return { text: JSON.stringify(value), type: "JSON" };
}

export const settingRoutes = new Hono<AppBindings>();

settingRoutes.use("*", requireAdmin);

settingRoutes.get("/", requirePermission("settings.manage"), async (c) => {
  const auth = c.get("auth");
  const [settings, organization, branch] = await Promise.all([
    c.env.DB.prepare(
      "SELECT setting_key, value_type, value_text, updated_at, version FROM business_settings WHERE organization_id = ? AND (branch_id IS NULL OR branch_id = ?) ORDER BY setting_key",
    )
      .bind(auth.organizationId, auth.branchId)
      .all(),
    c.env.DB.prepare(
      "SELECT id, legal_name, display_name, default_currency, default_timezone, version FROM organizations WHERE id = ?",
    )
      .bind(auth.organizationId)
      .first(),
    c.env.DB.prepare(
      "SELECT * FROM branches WHERE id = ? AND organization_id = ?",
    )
      .bind(auth.branchId, auth.organizationId)
      .first(),
  ]);
  return c.json({
    data: { branch, organization, settings: settings.results },
    success: true,
  });
});

settingRoutes.get(
  "/storage",
  requirePermission("settings.manage"),
  async (c) => {
    const auth = c.get("auth");
    return c.json({
      data: await getR2StorageSummary(c.env, auth.organizationId),
      success: true,
    });
  },
);

for (const group of Object.keys(
  settingGroups,
) as (keyof typeof settingGroups)[]) {
  settingRoutes.patch(
    `/${group}`,
    requirePermission("settings.manage"),
    async (c) => {
      const parsed = patchSchema.safeParse(
        await c.req.json().catch(() => null),
      );
      if (!parsed.success)
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "Check the setting values.",
        );
      const invalid = Object.keys(parsed.data.settings).filter(
        (key) => !settingGroups[group].has(key as never),
      );
      if (invalid.length > 0)
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          `Unsupported ${group} setting: ${invalid[0] ?? "unknown"}.`,
        );
      const auth = c.get("auth");
      if (auth.branchId === null)
        throw new ApiError(422, "VALIDATION_ERROR", "Select a branch first.");

      const rawCurrency = parsed.data.settings["business.currency"];
      if (rawCurrency !== undefined) {
        const result = validateCurrencyCode(String(rawCurrency));
        if (!result.valid)
          throw new ApiError(422, "VALIDATION_ERROR", result.reason, { "currency": result.reason });
        parsed.data.settings["business.currency"] = result.currency;
      }

      const rawDefaultMethod = parsed.data.settings["payment.default_method"];
      if (rawDefaultMethod !== undefined) {
        const method = String(rawDefaultMethod).toUpperCase();
        if (!(PAYMENT_METHODS as readonly string[]).includes(method))
          throw new ApiError(
            422,
            "VALIDATION_ERROR",
            `Unsupported default payment method: ${method}.`,
            { "payment.default_method": `Unsupported default payment method: ${method}.` },
          );
        parsed.data.settings["payment.default_method"] = method;
      }

      const rawManualDiscountEnabled =
        parsed.data.settings["payment.manual_discount_enabled"];
      if (rawManualDiscountEnabled !== undefined) {
        if (typeof rawManualDiscountEnabled !== "boolean")
          throw new ApiError(
            422,
            "VALIDATION_ERROR",
            "payment.manual_discount_enabled must be a boolean.",
            { "payment.manual_discount_enabled": "Must be true or false." },
          );
      }

      const rawWashCardEnabled = parsed.data.settings["wash_card.enabled"];
      if (
        rawWashCardEnabled !== undefined &&
        typeof rawWashCardEnabled !== "boolean"
      ) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "wash_card.enabled must be a boolean.",
          { "wash_card.enabled": "Must be true or false." },
        );
      }
      const rawWashCardStacking =
        parsed.data.settings["wash_card.allow_stacking"];
      if (
        rawWashCardStacking !== undefined &&
        typeof rawWashCardStacking !== "boolean"
      ) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "wash_card.allow_stacking must be a boolean.",
          { "wash_card.allow_stacking": "Must be true or false." },
        );
      }
      const rawStampsRequired =
        parsed.data.settings["wash_card.stamps_required"];
      if (rawStampsRequired !== undefined) {
        const n = Number(rawStampsRequired);
        if (!Number.isInteger(n) || n < 2 || n > 20) {
          throw new ApiError(
            422,
            "VALIDATION_ERROR",
            "Washes required must be an integer between 2 and 20.",
            {
              "wash_card.stamps_required":
                "Must be an integer between 2 and 20.",
            },
          );
        }
        parsed.data.settings["wash_card.stamps_required"] = n;
      }
      const rawValidityDays = parsed.data.settings["wash_card.validity_days"];
      if (rawValidityDays !== undefined) {
        const n = Number(rawValidityDays);
        if (!Number.isInteger(n) || n < 7 || n > 365) {
          throw new ApiError(
            422,
            "VALIDATION_ERROR",
            "Card validity days must be an integer between 7 and 365.",
            {
              "wash_card.validity_days":
                "Must be an integer between 7 and 365.",
            },
          );
        }
        parsed.data.settings["wash_card.validity_days"] = n;
      }

      const previousRows = await c.env.DB.prepare(
        "SELECT setting_key, value_type, value_text, version FROM business_settings WHERE organization_id = ? AND (branch_id IS NULL OR branch_id = ?)",
      )
        .bind(auth.organizationId, auth.branchId)
        .all<{
          setting_key: string;
          value_text: string;
          value_type: string;
          version: number;
        }>();
      const previous = new Map(
        previousRows.results.map((row) => [row.setting_key, row]),
      );
      const now = new Date().toISOString();
      const statements: D1PreparedStatement[] = [];
      for (const [key, rawValue] of Object.entries(parsed.data.settings)) {
        const value = settingValue(rawValue);
        const existing = previous.get(key);
        if (existing === undefined) {
          statements.push(
            c.env.DB.prepare(
              "INSERT INTO business_settings (id, organization_id, branch_id, setting_key, value_type, value_text, updated_by_user_id, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)",
            ).bind(
              crypto.randomUUID(),
              auth.organizationId,
              key,
              value.type,
              value.text,
              auth.userId,
              now,
            ),
          );
        } else {
          statements.push(
            c.env.DB.prepare(
              "UPDATE business_settings SET value_type = ?, value_text = ?, updated_by_user_id = ?, updated_at = ?, version = version + 1 WHERE organization_id = ? AND setting_key = ? AND (branch_id IS NULL OR branch_id = ?)",
            ).bind(
              value.type,
              value.text,
              auth.userId,
              now,
              auth.organizationId,
              key,
              auth.branchId,
            ),
          );
        }
      }
      if (group === "business") {
        const displayName = parsed.data.settings["business.name"];
        const legalName = parsed.data.settings["business.legal_name"];
        const currency = parsed.data.settings["business.currency"];
        const timezone = parsed.data.settings["business.timezone"];
        statements.push(
          c.env.DB.prepare(
            "UPDATE organizations SET display_name = COALESCE(?, display_name), legal_name = COALESCE(?, legal_name), default_currency = COALESCE(?, default_currency), default_timezone = COALESCE(?, default_timezone), updated_at = ?, version = version + 1 WHERE id = ?",
          ).bind(
            typeof displayName === "string" ? displayName : null,
            typeof legalName === "string" ? legalName : null,
            typeof currency === "string" ? currency : null,
            typeof timezone === "string" ? timezone : null,
            now,
            auth.organizationId,
          ),
        );
        const address = parsed.data.settings["business.address"];
        const phone = parsed.data.settings["business.phone"];
        const whatsapp = parsed.data.settings["business.whatsapp"];
        const email = parsed.data.settings["business.email"];
        statements.push(
          c.env.DB.prepare(
            "UPDATE branches SET address_line_1 = COALESCE(?, address_line_1), phone = COALESCE(?, phone), whatsapp_number = COALESCE(?, whatsapp_number), email = COALESCE(?, email), updated_at = ?, version = version + 1 WHERE id = ? AND organization_id = ?",
          ).bind(
            typeof address === "string" ? address : null,
            typeof phone === "string" ? phone : null,
            typeof whatsapp === "string" ? whatsapp : null,
            typeof email === "string" ? email : null,
            now,
            auth.branchId,
            auth.organizationId,
          ),
        );
      }
      statements.push(
        auditStatement(c.env, {
          action: "BUSINESS_SETTINGS_UPDATED",
          auth,
          next: parsed.data.settings,
          previous: Object.fromEntries(
            [...previous.entries()].filter(
              ([key]) => key in parsed.data.settings,
            ),
          ),
          recordType: "BUSINESS_SETTINGS",
          requestId: c.get("requestId"),
          severity:
            group === "security" || group === "tax" ? "WARNING" : "INFO",
        }),
      );
      await c.env.DB.batch(statements);
      return c.json({
        data: { group, settings: parsed.data.settings },
        success: true,
      });
    },
  );
}
