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
