import type { Permission, UserRole } from "@washpro/contracts";

export type LoginLocationStatus =
  | "NOT_REQUIRED"
  | "PENDING"
  | "CAPTURED"
  | "DENIED"
  | "UNAVAILABLE";

export interface AuthContext {
  readonly branchId: string | null;
  readonly loginLocationPlace?: string | null;
  readonly loginLocationStatus?: LoginLocationStatus;
  readonly organizationId: string;
  readonly permissions: readonly Permission[];
  readonly role: UserRole;
  readonly sessionId: string;
  readonly userId: string;
  readonly userName: string;
  readonly username?: string;
}

export interface AppBindings {
  Bindings: Env;
  Variables: {
    auth: AuthContext;
    rawSessionToken: string;
    requestId: string;
  };
}
