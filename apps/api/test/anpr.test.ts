import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";

import { app } from "../src/app";
import { createAnprRoutes } from "../src/routes/anpr";
import {
  ANPR_FALLBACK_MODEL,
  ANPR_PRIMARY_MODEL,
  extractPlateCandidatesFromText,
  readPlateWithWorkersAi,
} from "../src/services/anpr";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";
import { ApiError } from "../src/http/errors";
import type { AppBindings } from "../src/types";

const timestamp = "2026-12-27T00:00:00.000Z";
const STAFF_TOKEN = "anpr-staff-token";
const NO_PERM_TOKEN = "anpr-noperm-token";
const VALID_JPEG = `data:image/jpeg;base64,${"A".repeat(128)}`;

beforeEach(async () => {
  const staffHash = await hashSessionToken(STAFF_TOKEN, env.SESSION_PEPPER);
  const noPermHash = await hashSessionToken(NO_PERM_TOKEN, env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-anpr', 'WashPro ANPR', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-anpr', 'org-anpr', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, created_at, updated_at
      ) VALUES ('staff-anpr', 'org-anpr', 'branch-anpr', 'Staff ANPR', 'staff-anpr',
        'staff-anpr', 'not-used', 'STAFF', 'ACTIVE', '["wash_jobs.create"]', ?, ?)`,
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, created_at, updated_at
      ) VALUES ('staff-anpr-noperm', 'org-anpr', 'branch-anpr', 'Staff NoPerm', 'staff-anpr-np',
        'staff-anpr-np', 'not-used', 'STAFF', 'ACTIVE', '[]', ?, ?)`,
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO user_sessions (
        id, organization_id, user_id, token_hash, status, created_at,
        last_seen_at, expires_at
      ) VALUES ('session-anpr', 'org-anpr', 'staff-anpr', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')`,
    ).bind(staffHash, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO user_sessions (
        id, organization_id, user_id, token_hash, status, created_at,
        last_seen_at, expires_at
      ) VALUES ('session-anpr-np', 'org-anpr', 'staff-anpr-noperm', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')`,
    ).bind(noPermHash, timestamp, timestamp),
  ]);
});

async function authHeaders(token = STAFF_TOKEN): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

describe("ANPR service parsing and fallback", () => {
  it("parses JSON plate output and strips IND prefix", () => {
    const candidates = extractPlateCandidatesFromText(
      '{"plate":"IND KL 01 AB 1234","confidence":93}',
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.search).toBe("KL01AB1234");
    expect(candidates[0]?.confidence).toBe(93);
  });

  it("parses markdown-fenced JSON and Bharat series plates", () => {
    const candidates = extractPlateCandidatesFromText(
      '```json\n{"plate":"22 BH 1234 AA","confidence":0.88}\n```',
    );
    expect(candidates[0]?.search).toBe("22BH1234AA");
    expect(candidates[0]?.confidence).toBe(88);
  });

  it("combines two-line Indian two-wheeler plates", () => {
    const candidates = extractPlateCandidatesFromText("KL 07\nCD 4321");
    expect(candidates.some((c) => c.search === "KL07CD4321")).toBe(true);
  });

  it("returns empty array when plate is null or unreadable", () => {
    expect(
      extractPlateCandidatesFromText('{"plate":null,"confidence":0}'),
    ).toEqual([]);
    expect(extractPlateCandidatesFromText("")).toEqual([]);
  });

  it("uses primary Llama 4 Scout model when it returns a valid plate", async () => {
    const called: string[] = [];
    const result = await readPlateWithWorkersAi(async (model) => {
      called.push(model);
      return { response: '{"plate":"KL01AB1234","confidence":91}' };
    }, VALID_JPEG);

    expect(called).toEqual([ANPR_PRIMARY_MODEL]);
    expect(result.source).toBe("workers_ai");
    expect(result.model).toBe(ANPR_PRIMARY_MODEL);
    expect(result.candidates[0]?.search).toBe("KL01AB1234");
  });

  it("falls back to Mistral Small 3.1 when Llama 4 Scout fails", async () => {
    const called: string[] = [];
    const result = await readPlateWithWorkersAi(async (model) => {
      called.push(model);
      if (model === ANPR_PRIMARY_MODEL) throw new Error("model error");
      return { response: '{"plate":"MH12DE1433","confidence":84}' };
    }, VALID_JPEG);

    expect(called).toEqual([ANPR_PRIMARY_MODEL, ANPR_FALLBACK_MODEL]);
    expect(result.model).toBe(ANPR_FALLBACK_MODEL);
    expect(result.candidates[0]?.search).toBe("MH12DE1433");
  });

  it("parses auto-parsed JSON object on response from Llama 4 Scout", async () => {
    const called: string[] = [];
    const result = await readPlateWithWorkersAi(async (model) => {
      called.push(model);
      return {
        choices: [
          {
            message: {
              content: '{"plate":"KL01AB1234","confidence":100}',
            },
          },
        ],
        response: { confidence: 100, plate: "KL01AB1234" },
      };
    }, VALID_JPEG);

    expect(called).toEqual([ANPR_PRIMARY_MODEL]);
    expect(result.model).toBe(ANPR_PRIMARY_MODEL);
    expect(result.candidates[0]?.search).toBe("KL01AB1234");
    expect(result.candidates[0]?.confidence).toBe(100);
  });

  it("parses OpenAI-style choices message content without response field", async () => {
    const result = await readPlateWithWorkersAi(async () => ({
      choices: [
        {
          message: {
            content: '{"plate":"KA05MN9988","confidence":91}',
          },
        },
      ],
    }), VALID_JPEG);

    expect(result.candidates[0]?.search).toBe("KA05MN9988");
    expect(result.candidates[0]?.confidence).toBe(91);
  });

  it("falls through to fallback model when primary returns null plate object", async () => {
    const called: string[] = [];
    const result = await readPlateWithWorkersAi(async (model) => {
      called.push(model);
      if (model === ANPR_PRIMARY_MODEL) {
        return {
          choices: [{ message: { content: '{"plate":null,"confidence":0}' } }],
          response: { confidence: 0, plate: null },
        };
      }
      return {
        response: '```json\n{"plate":"TN09AB1234","confidence":88}\n```',
      };
    }, VALID_JPEG);

    expect(called).toEqual([ANPR_PRIMARY_MODEL, ANPR_FALLBACK_MODEL]);
    expect(result.model).toBe(ANPR_FALLBACK_MODEL);
    expect(result.candidates[0]?.search).toBe("TN09AB1234");
  });

  it("throws 502 ANPR_UNAVAILABLE when both models fail", async () => {
    await expect(
      readPlateWithWorkersAi(async () => {
        throw new Error("provider down");
      }, VALID_JPEG),
    ).rejects.toMatchObject({
      code: "ANPR_UNAVAILABLE",
      status: 502,
    });
  });
});

describe("POST /api/v1/anpr/read", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await app.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({ imageDataUrl: VALID_JPEG }),
        headers: {
          "content-type": "application/json",
          origin: "https://washpro.test",
        },
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects staff without wash_jobs.create permission", async () => {
    const res = await app.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({ imageDataUrl: VALID_JPEG }),
        headers: await authHeaders(NO_PERM_TOKEN),
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it("rejects missing CSRF token", async () => {
    const res = await app.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({ imageDataUrl: VALID_JPEG }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${STAFF_TOKEN}`,
          origin: "https://washpro.test",
        },
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it("rejects invalid mime type and oversized images without echoing base64", async () => {
    const headers = await authHeaders();
    const badMime = await app.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({
          imageDataUrl: `data:text/plain;base64,${"SECRETB64".repeat(12)}`,
        }),
        headers,
        method: "POST",
      },
      env,
    );
    expect(badMime.status).toBe(422);
    expect(await badMime.text()).not.toContain("SECRETB64");

    const oversized = await app.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({
          imageDataUrl: `data:image/jpeg;base64,${"A".repeat(570_000)}`,
        }),
        headers,
        method: "POST",
      },
      env,
    );
    expect(oversized.status).toBe(422);
  });

  it("returns candidates through injectable runner without touching R2 or D1", async () => {
    const testApp = new Hono<AppBindings>();
    testApp.onError((error, c) => {
      if (error instanceof ApiError) {
        return c.json(
          { error: { code: error.code, message: error.message }, success: false },
          error.status as 400,
        );
      }
      throw error;
    });
    testApp.use("*", async (c, next) => {
      c.set("auth", {
        branchId: "branch-anpr",
        organizationId: "org-anpr",
        permissions: ["wash_jobs.create"],
        role: "STAFF",
        sessionId: "session-anpr",
        userId: "staff-anpr-injected",
        userName: "Staff ANPR",
      });
      await next();
    });
    testApp.route(
      "/api/v1/anpr",
      createAnprRoutes(async () => ({
        response: '{"plate":"KL 04 AB 9999","confidence":95}',
      })),
    );

    const res = await testApp.request(
      "/api/v1/anpr/read",
      {
        body: JSON.stringify({ imageDataUrl: VALID_JPEG }),
        headers: { "content-type": "application/json" },
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      data: {
        candidates: Array<{ display: string; search: string }>;
        source: string;
      };
    }>();
    expect(body.data.source).toBe("workers_ai");
    expect(body.data.candidates[0]?.search).toBe("KL04AB9999");
  });
});
