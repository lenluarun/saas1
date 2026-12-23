export const fieldTypes = {
  text: "Short answer",
  textarea: "Paragraph",
  email: "Email",
  tel: "Phone",
  number: "Number",
  date: "Date",
  select: "Dropdown",
} as const;
export type Question = {
  label: string;
  type: keyof typeof fieldTypes;
  required: boolean;
  options?: string[];
};

// The signed entry token already contains this UUID. Keep old passes scannable.
export function ticketNumber(id: string) {
  return "BM-" + id.replaceAll("-", "").slice(-16).toUpperCase();
}

// Match printed passes and the gate view regardless of device time zone.
export function passDate(startsAt: string) {
  const when = new Date(startsAt),
    timeZone = "Asia/Kolkata";
  return {
    day: when.toLocaleDateString("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
    }),
    time:
      when.toLocaleTimeString("en-IN", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }) +
      " IST · " +
      when.toLocaleDateString("en-GB", { timeZone, year: "numeric" }),
  };
}

// Give short codes the same proportions as the original pass while retaining
// four clear modules on each side. Long signed passes choose their own size.
export const passQR = (value: string) =>
  value.length <= 20
    ? { version: 8, errorCorrectionLevel: "H" as const }
    : { errorCorrectionLevel: "M" as const };
