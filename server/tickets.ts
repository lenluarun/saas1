import { z } from "zod";
import { fieldTypes, ticketNumber, type Question } from "../shared/tickets";
import { randomBytes } from "node:crypto";
import { digest, open, protect, reveal } from "./crypto";
import type { Query } from "./db";

const unique = (values: string[]) =>
  new Set(values.map((v) => v.toLowerCase())).size === values.length;
export const questions = z
  .array(
    z
      .object({
        label: z.string().trim().min(1).max(80),
        type: z.enum(
          Object.keys(fieldTypes) as [
            keyof typeof fieldTypes,
            ...(keyof typeof fieldTypes)[],
          ],
        ),
        required: z.boolean(),
        options: z
          .array(z.string().trim().min(1).max(80))
          .min(2)
          .max(30)
          .refine(unique)
          .optional(),
      })
      .refine(
        (q) => (q.type === "select") === !!q.options,
        "Add at least two distinct choices",
      ),
  )
  .max(15)
  .refine((q) => unique(q.map((f) => f.label)), "Use different question labels")
  .default([]);

export function validateAnswers(fields: Question[] = [], input: unknown) {
  const answers = z
    .array(z.string().trim().max(500))
    .max(15)
    .default([])
    .parse(input);
  if (answers.length > fields.length) throw Error("Unexpected ticket answers");
  return fields.map(({ label, type, required, options }, i) => {
    const value = answers[i] || "";
    if (!value && !required) return "";
    if (
      !value ||
      (type !== "textarea" && value.length > 150) ||
      (type === "select" && !options?.includes(value)) ||
      (type === "email" && !z.string().email().safeParse(value).success) ||
      (type === "tel" &&
        (!/^\+?[\d ()-]{6,25}$/.test(value) ||
          value.replace(/\D/g, "").length < 6)) ||
      (type === "date" && !z.string().date().safeParse(value).success) ||
      (type === "number" && !/^-?\d+(\.\d+)?$/.test(value))
    )
      throw Error("Check your answer for " + label);
    return value;
  });
}

// Only authenticated, tenant-scoped admission accepts the short code.
// Signed private links remain valid, and transfers rotate both credentials.
export function newCode() {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789_-!+";
  for (;;) {
    const code = Array.from(randomBytes(18))
      .filter((n) => n < 256 - (256 % alphabet.length))
      .slice(0, 10)
      .map((n) => alphabet[n % alphabet.length])
      .join("");
    if (
      code.length === 10 &&
      /[0-9]/.test(code) &&
      /[A-Za-z]/.test(code) &&
      /[_!+-]/.test(code)
    )
      return code;
  }
}
export const codeFields = (code: string) => ({
  shortHash: digest(code),
  encodedCode: protect(code),
});
export const numberOf = (row: any) =>
  row.encodedCode ? reveal(row.encodedCode) : ticketNumber(row.id);
export async function entryPass(q: Query, tenant: string, token: unknown) {
  if (typeof token !== "string" || token.length > 3000) return;
  if (/^[A-Za-z0-9_!+-]{10}$/.test(token)) {
    const found = await q.ticket({ shortHash: digest(token) });
    if (
      found.length === 1 &&
      found[0].tenant_id === tenant &&
      +new Date(found[0].ends_at) > Date.now()
    )
      return found[0];
    return;
  }
  let claim;
  try {
    claim = open(token, "entry");
  } catch {
    return;
  }
  if (claim.t !== tenant) return;
  const [pass] = await q.ticket({ id: claim.id, digest: digest(token) });
  if (pass && +new Date(pass.ends_at) > Date.now()) return pass;
}

export async function scanTicket(
  q: Query,
  tenant: string,
  assigned: string | undefined,
  input: any,
  confirm: boolean,
  actor?: { id: string; name: string },
) {
  const pass = await entryPass(q, tenant, input.token);
  if (
    !pass ||
    (assigned && assigned !== pass.event_id) ||
    (input.event_id && input.event_id !== pass.event_id) ||
    +new Date(pass.starts_at) > Date.now()
  )
    return { status: "invalid" };
  const number = numberOf(pass);
  if (pass.used_at)
    return { status: "duplicate", number, time: pass.used_at, gate: pass.gate };
  const info = {
    number,
    holder: pass.holder,
    tier: pass.tier,
    admit: pass.admit,
  };
  if (!confirm)
    return {
      ...info,
      status: "review",
      answers: (pass.questions || []).map((f: Question, i: number) => ({
        label: f.label,
        value: pass.answers?.[i] || "",
      })),
    };
  const gate = z.string().trim().min(1).max(250).parse(input.gate);
  const now = new Date(),
    offline = input.offlineAt ? new Date(input.offlineAt) : undefined;
  const reported =
    offline && +offline >= +new Date(pass.starts_at) && +offline <= +now
      ? offline
      : undefined;
  const updated = await q.change(
    "tickets",
    { id: pass.id, digest: pass.digest, used_at: null },
    {
      $set: {
        used_at: now,
        gate,
        scanner_id: actor?.id,
        scanner: actor?.name,
        reported_at: reported,
      },
    },
  );
  if (!updated.length) throw Error("Scan again to verify admission");
  return { ...info, status: "valid" };
}
