import { Hono } from "hono";
import { z } from "zod";

import { ApiError } from "../http/errors";
import { clientIp } from "../http/request";
import { requirePermission } from "../middleware/auth";
import { sha256 } from "../security/tokens";
import {
  readPlateWithWorkersAi,
  type WorkersAiRunner,
} from "../services/anpr";
import { checkRateLimit } from "../services/rate-limit";
import type { AppBindings } from "../types";

const MAX_DATA_URL_LENGTH = 560_000;
const IMAGE_DATA_URL_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/u;

const anprReadSchema = z
  .object({
    imageDataUrl: z
      .string()
      .min(64)
      .max(MAX_DATA_URL_LENGTH)
      .regex(IMAGE_DATA_URL_PATTERN),
  })
  .strict();

export function createAnprRoutes(runnerOverride?: WorkersAiRunner) {
  const routes = new Hono<AppBindings>();

  routes.post("/read", requirePermission("wash_jobs.create"), async (c) => {
    const auth = c.get("auth");
    const ip = clientIp(c);
    const rateKey = `anpr:v1:rate:${await sha256(`${auth.userId}\u0000${ip ?? "unknown"}`)}`;
    const { allowed } = await checkRateLimit(c.env, rateKey, 60, 3600, 10);
    if (!allowed) {
      throw new ApiError(
        429,
        "RATE_LIMITED",
        "Too many plate scan requests. Try again later.",
      );
    }

    const raw: unknown = await c.req.json().catch(() => null);
    const parsed = anprReadSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ApiError(
        422,
        "VALIDATION_ERROR",
        "Provide a valid cropped plate image.",
      );
    }

    const runner: WorkersAiRunner | null =
      runnerOverride ??
      (c.env.AI !== undefined
        ? (model, input) =>
            c.env.AI!.run(model as keyof AiModels, input as never)
        : null);
    if (runner === null) {
      throw new ApiError(
        503,
        "ANPR_UNAVAILABLE",
        "Number plate reading is not configured.",
      );
    }

    const result = await readPlateWithWorkersAi(
      runner,
      parsed.data.imageDataUrl,
    );
    return c.json({ data: result, success: true });
  });

  return routes;
}

export const anprRoutes = createAnprRoutes();
