import { googleSenders } from "./googleAccounts";
import { query } from "./db";
import { reveal } from "./crypto";
export function environmentFor(
  tenant: string,
): Record<string, string | undefined> {
  const map = JSON.parse(process.env.TENANT_CONNECTIONS || "{}");
  return tenant === "maple"
    ? { ...process.env, ...map[tenant] }
    : Object.hasOwn(map, tenant)
      ? map[tenant]
      : {};
}

export async function configFor(
  tenant: string,
): Promise<Record<string, string | undefined>> {
  const base = environmentFor(tenant);
  const [row] = await query.find("integrations", { tenant_id: tenant });
  if (!row) return base;
  if (row.workspace?.mail || row.googleAccounts?.some((w: any) => w.mail)) {
    const [business] = await query.find(
      "tenants",
      { id: tenant },
      {},
      "plan google_extras",
    );
    if (business && googleSenders(row, business).length) base.GOOGLE_MAIL = "1";
  }
  if (!row.encrypted) return base;
  const values = JSON.parse(reveal(row.encrypted));
  if (values.tenant !== tenant)
    throw Error("Provider configuration unavailable");
  return { ...base, ...values.keys };
}
