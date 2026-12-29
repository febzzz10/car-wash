import type { Permission, UserRole, UserStatus } from "@washpro/contracts";
import { PERMISSIONS } from "@washpro/contracts";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

import { ApiError } from "../http/errors";
import { assertAllowedOrigin, isUnsafeMethod } from "../http/request";
import {
  createCsrfToken,
  equalTokens,
  hashSessionToken,
} from "../security/tokens";
import type { AppBindings, AuthContext, LoginLocationStatus } from "../types";

export const sessionCookieName = "__Host-washpro_session";

interface SessionRow {
  readonly default_branch_id: string | null;
  readonly expires_at: string;
  readonly full_name: string;
  readonly login_location_place: string | null;
  readonly login_location_status: LoginLocationStatus;
  readonly organization_id: string;
  readonly permissions_json: string | null;
  readonly role: UserRole;
  readonly session_id: string;
  readonly session_status: string;
  readonly user_id: string;
  readonly user_status: UserStatus;
  readonly username: string;
}

const legacyPermissionAliases: Readonly<Record<string, Permission>> = {
  "invoices.share": "invoices.send",
};

export function parsePermissions(value: string | null): readonly Permission[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set<string>(PERMISSIONS);
    const normalized = new Set<Permission>();
    for (const permission of parsed) {
      if (typeof permission !== "string") continue;
      const canonical = legacyPermissionAliases[permission] ?? permission;
      if (allowed.has(canonical)) {
        normalized.add(canonical as Permission);
      }
    }
    return Array.from(normalized);
  } catch {
    return [];
  }
}

export const requireSession = createMiddleware<AppBindings>(async (c, next) => {
  const rawToken = getCookie(c, sessionCookieName);
  if (rawToken === undefined) {
    throw new ApiError(401, "AUTH_SESSION_EXPIRED", "Sign in to continue.");
  }
  const tokenHash = await hashSessionToken(rawToken, c.env.SESSION_PEPPER);
  const row = await c.env.DB.prepare(
    `SELECT
      s.id AS session_id, s.organization_id, s.status AS session_status,
      s.expires_at, s.login_location_status, s.login_location_place,
      u.id AS user_id, u.default_branch_id, u.full_name, u.username,
      u.role, u.status AS user_status, u.permissions_json
    FROM user_sessions s
    INNER JOIN users u ON u.id = s.user_id AND u.organization_id = s.organization_id
    WHERE s.token_hash = ?
    LIMIT 1`,
  )
    .bind(tokenHash)
    .first<SessionRow>();

  if (
    row === null ||
    row.session_status !== "ACTIVE" ||
    row.user_status !== "ACTIVE" ||
    Date.parse(row.expires_at) <= Date.now()
  ) {
    throw new ApiError(
      401,
      "AUTH_SESSION_EXPIRED",
      "Your session has expired.",
    );
  }

  const auth: AuthContext = {
    branchId: row.default_branch_id,
    loginLocationPlace: row.login_location_place,
    loginLocationStatus: row.login_location_status,
    organizationId: row.organization_id,
    permissions: parsePermissions(row.permissions_json),
    role: row.role,
    sessionId: row.session_id,
    userId: row.user_id,
    userName: row.full_name,
    username: row.username,
  };
  c.set("auth", auth);
  c.set("rawSessionToken", rawToken);

  if (isUnsafeMethod(c.req.method)) {
    assertAllowedOrigin(c);
    const supplied = c.req.header("x-csrf-token") ?? "";
    const expected = await createCsrfToken(rawToken, c.env.CSRF_SECRET);
    if (!equalTokens(supplied, expected)) {
      throw new ApiError(
        403,
        "CSRF_REJECTED",
        "The security token was rejected.",
      );
    }
  }

  await next();
});

export const requireAdmin = createMiddleware<AppBindings>(async (c, next) => {
  if (c.get("auth").role !== "ADMIN") {
    throw new ApiError(
      403,
      "AUTH_PERMISSION_DENIED",
      "You do not have permission to perform this action.",
    );
  }
  await next();
});

export function assertPermission(
  auth: { readonly permissions: readonly Permission[]; readonly role: string },
  permission: Permission,
): void {
  if (auth.role !== "ADMIN" && !auth.permissions.includes(permission)) {
    throw new ApiError(
      403,
      "AUTH_PERMISSION_DENIED",
      "You do not have permission to perform this action.",
    );
  }
}

export function requirePermission(permission: Permission) {
  return createMiddleware<AppBindings>(async (c, next) => {
    assertPermission(c.get("auth"), permission);
    await next();
  });
}
