import { Pricing } from "./Pricing";
import { useState } from "react";
import { Publisher } from "../Publisher";
import { api } from "../offline";
import "./owner.css";
const pages: Record<string, [string, string[][]]> = {
  features: [
    "One workspace for sales and events",
    [
      [
        "Point of sale",
        "Scan a barcode, add a customer and split a bill across available payment methods. Held carts keep the counter moving.",
      ],
      [
        "Inventory",
        "Import your catalogue and receive stock by batch. The register uses the earliest unexpired batch first.",
      ],
      [
        "Invoicing",
        "Build an itemised GST invoice in rupees, print it or share a private digital bill.",
      ],
      [
        "Event entry",
        "Offer individual or group tickets and scan each QR pass at the gate.",
      ],
    ],
  ],
  solutions: [
    "Choose your workflow",
    [
      [
        "Retail & grocery",
        "Set a reorder level for each SKU, track expiry dates and check sales by payment method.",
        "/inventory",
      ],
      [
        "Events & venues",
        "Publish an event with tiered capacity, accept bookings and review gate attendance.",
        "/events",
      ],
      [
        "Business buyers",
        "Book passes in one order and share individual invitations with your team.",
        "/business",
      ],
      [
        "Online orders",
        "Check packed items against their barcodes before dispatch.",
        "/orders",
      ],
    ],
  ],
  pricing: ["Business plans", []],
  help: [
    "Help centre",
    [
      [
        "Find a ticket",
        "Sign in with the same attendee or business account used for the booking. Open the pass and show the QR code at the gate.",
        "/tickets",
      ],
      [
        "Sign in at work",
        "Use the credentials issued by your business owner. If a module is missing, ask the owner to check your role and plan.",
        "/staff",
      ],
      [
        "Recover access",
        "Request a password reset from the registered mailbox. For a lost authenticator use a single unused recovery code.",
        "/forgot",
      ],
      [
        "Work offline",
        "Open the register or gate manifest while connected first. Use one gate device offline to avoid duplicate admissions. Reconnect on that device to sync before signing out.",
      ],
    ],
  ],
  privacy: [
    "Privacy notice",
    [
      [
        "What we process",
        "Lenlu Groups operates Bill Mark. Account details, sign-in history, business records, bookings and payments support access, billing, fulfilment and fraud prevention.",
      ],
      [
        "Sharing and access",
        "Your business administrator and authorised operators can access records within their roles. Payment and delivery providers receive the data needed to process requests. Keep private receipt links and passes confidential.",
      ],
      [
        "Retention and requests",
        "Login history is marked for removal after 90 days. Financial records can remain after public bill links expire. To request access or corrections, identify the business and your account email.",
        "/contact",
      ],
    ],
  ],
  terms: [
    "Terms of use",
    [
      [
        "Your account",
        "Use an account assigned to you. Protect your credentials and report unexpected activity. Access depends on the permissions and subscription assigned to your business.",
      ],
      [
        "Transactions",
        "The seller or organiser is responsible for product information, tax settings, fulfilment and admission conditions. Check totals and event dates before confirming.",
      ],
      [
        "Acceptable use",
        "Do not share credentials, copy another customer’s pass or access a workspace without permission.",
      ],
    ],
  ],
  "refund-policy": [
    "Returns and refunds",
    [
      [
        "Retail purchases",
        "Open your private receipt to request a return. Include the reason and keep the original receipt. A request does not confirm a refund.",
      ],
      [
        "Tickets",
        "Contact the organiser with your booking reference and event date. Eligibility depends on the terms shown for your purchase. Never send the QR pass to support.",
      ],
      [
        "Payment disputes",
        "For a duplicate charge, provide the amount, date and provider reference. Do not send card numbers, passwords or OTPs.",
        "/contact",
      ],
    ],
  ],
  contact: ["Contact Lenlu Groups", []],
};
export default function Website({ route }: { route: string }) {
  const [title, sections] = pages[route],
    plan = new URLSearchParams(location.search).get("plan"),
    [msg, M] = useState("");
  if (route === "pricing") return <Pricing />;
  return (
    <main className="bm-security" style={{ width: "min(820px,92%)" }}>
      <a href="/">← Lenlu BM</a>
      <h1
        style={{
          fontSize: "clamp(32px,5vw,56px)",
          letterSpacing: "-.04em",
          fontWeight: 750,
          lineHeight: 1.05,
          margin: "32px 0",
        }}
      >
        {title}
      </h1>
      {sections.map(([name, body, path]) => (
        <section key={name}>
          <h3>{name}</h3>
          <p>{body}</p>
          {path && (
            <a className="btn" href={path}>
              Open {name.toLowerCase()} →
            </a>
          )}
        </section>
      ))}
      {route === "contact" && (
        <section>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = e.currentTarget;
              try {
                await api("/contact", Object.fromEntries(new FormData(f)));
                M("Your enquiry was saved for the platform owner.");
                f.reset();
              } catch (e: any) {
                M(e.message);
              }
            }}
          >
            <label>
              Reply email
              <input type="email" name="email" required />
            </label>
            <label>
              Message
              <textarea
                name="message"
                defaultValue={
                  new URLSearchParams(location.search).get("addon") === "google"
                    ? "I’d like to add a Google account to my Growth plan at ₹500 per month. Please send payment instructions."
                    : plan
                      ? "Please send me the details for the " +
                        plan.slice(0, 50) +
                        " plan" +
                        (location.search.includes("period=yearly")
                          ? " with yearly billing"
                          : "") +
                        "."
                      : ""
                }
                maxLength={1200}
                minLength={10}
                required
              />
            </label>
            <button className="btn primary">Send enquiry</button>
            <p role="status">{msg}</p>
          </form>
        </section>
      )}
      <nav
        style={{ display: "flex", flexWrap: "wrap", gap: 15, margin: "32px 0" }}
      >
        {Object.keys(pages).map((k) => (
          <a key={k} href={"/" + k}>
            {k.replace("-", " ")}
          </a>
        ))}
        <a href="/login">Business sign-in</a>
      </nav>
      <Publisher />
    </main>
  );
}
