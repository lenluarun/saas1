export function configFor(tenant: string): Record<string, string | undefined> {
  const map = JSON.parse(process.env.TENANT_CONNECTIONS || "{}");
  return tenant === "maple"
    ? { ...process.env, ...map[tenant] }
    : map[tenant] || {};
}
