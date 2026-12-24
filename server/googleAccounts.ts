import { googleAllowance } from "../shared/workspacePlans";

export type GoogleAccount = {
  id: string;
  label: string;
  path: string;
  active: boolean;
  pending: boolean;
  allowed: boolean;
  mail: boolean;
  owner: string;
  hash?: string;
  setup?: string;
  expires?: Date;
  until?: Date;
  book?: string;
  folder?: string;
  synced?: Date;
  counts?: Record<string, number>;
  lastFailure?: Date;
  lastSeen?: Date;
  mailPausedUntil?: Date;
  connectedAt?: Date;
};

// Keep the original single-connection field and credential intact. Only that
// already paired connection may finish its current term on a Free business.
export function googleAccounts(
  row: any,
  tenant: any,
  now = new Date(),
): GoogleAccount[] {
  const limit = googleAllowance(tenant.plan, tenant.google_extras);
  const accounts: GoogleAccount[] = [];
  function include(value: any, path: string) {
    if (!value) return;
    const active = !!value.active && value.expires > now;
    const pending = !!value.setup && value.until > now;
    if (!active && !pending) return;
    const legacy = path === "workspace" && !value.id && active;
    accounts.push({
      ...value,
      path,
      active,
      pending,
      id: value.id || "original",
      label: value.label || "Original MCP account",
      allowed: legacy || limit == null || accounts.length < limit,
    });
  }
  include(row?.workspace, "workspace");
  row?.googleAccounts?.forEach((value: any, i: number) =>
    include(value, "googleAccounts." + i),
  );
  return accounts;
}

export function googleSenders(row: any, tenant: any) {
  return googleAccounts(row, tenant).filter(
    (w) => w.active && w.allowed && w.mail,
  );
}
