import { mobile } from "../../shared/model";
import { api } from "../offline";

export function recipient(channel: string, input: string) {
  const value = input.trim();
  if (channel === "Email") {
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value))
      throw Error("Enter one email address.");
    return value;
  }
  const phone = mobile(value);
  if (!/^\+?[\d ()-]+$/.test(value) || !/^[1-9]\d{6,14}$/.test(phone))
    throw Error("Enter a mobile number with country code.");
  return "+" + phone;
}

export function confirmPdf(label: string, channel: string, to: string) {
  const via = channel === "WhatsApp" ? "WhatsApp Business" : "email";
  return confirm(
    "Send " +
      label +
      " PDF to " +
      to +
      " via " +
      via +
      "? Confirm the recipient has agreed to receive it.",
  );
}

// During a rolling release the old API can only stage tickets. Only release
// the exact waiting job matching the confirmed destination, never a batch.
export async function sendWaiting(
  path: string,
  id: string,
  channel: string,
  to: string,
) {
  const ticket = (await api(path)).find((r: any) => r.id === id);
  if (
    !ticket?.job ||
    ticket.state !== "waiting" ||
    ticket.channel !== channel ||
    ticket.to !== (channel === "WhatsApp" ? to.slice(1) : to)
  )
    throw Error("Delivery changed. Check View tickets before sending again.");
  await api(path, {
    action: "send",
    ids: [id],
    jobs: [ticket.job],
    confirmed: true,
  });
}
