import { TicketFields } from "../TicketForm";
import { ticketNumber, type Question } from "../../shared/tickets";
import { Publisher } from "../Publisher";
import { useEffect, useState, useRef } from "react";
import {
  ArrowUpRight,
  ArrowDown,
  ArrowRight,
  ArrowLeft,
  Asterisk,
  Globe2,
  MapPin,
  Ticket,
  CalendarDays,
  Check,
  Search,
  Building2,
  UserRound,
  LogOut,
  ScanLine,
  Menu,
} from "lucide-react";
import { api, loadApi } from "../offline";
import { QR } from "./Receipts";
import "@fontsource/barlow-condensed/latin-800.css";
import "@fontsource/barlow-condensed/latin-900.css";
import "../programme.css";
import { Landing } from "./Landing";
type Tier = {
  available?: number;
  remaining?: number;
  name: string;
  price: number;
  capacity: number;
  group: number;
};
import { eventCover, eventMetadata, salesPhase, type PageOptions } from "../../shared/eventPage";
import { EventExtras } from "./EventExtras";
type Show = PageOptions & {
  slug?: string;
  banner?: string;
  theme?: string;
  acceptsUpi?: boolean;
  id: string;
  tenant_id: string;
  name: string;
  venue: string;
  organizer: string;
  currency: string;
  category: string;
  description: string;
  cover: string;
  starts_at: string;
  ends_at: string;
  tiers: Tier[];
  questions?: Question[];
};
type Buyer = {
  id: string;
  name: string;
  email: string;
  company: string;
  role: "business" | "attendee";
};
type Booking = {
  upi_uri?: string;
  upi_ref?: string;
  review_note?: string;
  id: string;
  tenant_id: string;
  event_id: string;
  name: string;
  tier: string;
  quantity: number;
  currency: string;
  unit_price: number;
  state: string;
  provider: string;
  venue: string;
  starts_at: string;
  expires_at: string;
  passes: {
    code?: string;
    id: string;
    token: string;
    admit: number;
    holder?: string;
    assigned?: boolean;
    voided?: boolean;
  }[];
  receipt: string;
  checkout_url?: string;
  received?: boolean;
};
const cash = (c: number, cur: string) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: cur,
    maximumFractionDigits: c % 100 ? 2 : 0,
    minimumFractionDigits: c % 100 ? 2 : 0,
  }).format(c / 100);
const date = (s: string, opts: Intl.DateTimeFormatOptions) =>
  s ? new Date(s).toLocaleDateString("en-GB", opts) : "—";
const eventLink = (e: Show) =>
  e.slug
    ? "/e/" + e.slug
    : "/event/" +
      encodeURIComponent(e.tenant_id) +
      "/" +
      encodeURIComponent(e.id);
const buyerHome = (a: Buyer) =>
  a.role === "business" ? "/business" : "/tickets";
const cover = (e:Show)=>eventCover(e.cover);
export function Nav() {
  const [open, O] = useState(false);
  return (
    <header className="pressnav">
      <a className="presslogo" href="/" aria-label="Lenlu BM home">
        Lenlu BM<span>.</span>
      </a>
      <span className="navdescriptor">
        Bill
        <br />
        Mark
      </span>
      <button
        className="pressmenubtn"
        aria-expanded={open}
        aria-label="Toggle navigation"
        onClick={() => O(!open)}
      >
        <Menu />
      </button>
      <nav className={open ? "open" : ""}>
        <a href="/events">Events</a>
        <a href="/pricing">Pricing</a>
        <a href="/business">Business desk</a>
        <a href="/tickets">My tickets</a>
        <a href="/staff">Sign in</a>
        <a href="/signup" className="landing-start">Get started</a>
      </nav>
    </header>
  );
}
const bookable = (e: Show) => salesPhase(e.sales)==="open" && e.tiers.some((t) => t.available !== 0);
function startingPrice(e: Show) {
  const available = e.tiers.filter((t) => t.available !== 0);
  return Math.min(
    ...(available.length ? available : e.tiers).map((t) => t.price),
  );
}
function EventList({ events }: { events: Show[] }) {
  const [filter, F] = useState("All"),
    [term, T] = useState(""),
    [openOnly, availableOnly] = useState(false);
  const list = events.filter(
    (e) =>
      (filter === "All" || e.category === filter) &&
      (!openOnly || bookable(e)) &&
      [e.name, e.venue, e.organizer, e.category]
        .join(" ")
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  return (
    <section id="programme" className="programme-section">
      <div className="programheading">
        <div className="programtitle">
          <i /> <h2>{events.length ? "The programme" : "Upcoming events"}</h2>
          <sup aria-live="polite">
            ({list.length.toString().padStart(2, "0")})
          </sup>
        </div>
        <label className="presssearch">
          <Search size={16} />
          <input
            placeholder="Find an event"
            aria-label="Find an event"
            value={term}
            onChange={(e) => T(e.target.value)}
          />
        </label>
      </div>
      <div className="pressfilters" aria-label="Event categories">
        {["All", ...new Set(events.map((e) => e.category))].map((c) => (
          <button
            key={c}
            className={filter === c ? "on" : ""}
            aria-pressed={filter === c}
            onClick={() => F(c)}
          >
            {c === "All" ? "All events" : c}
          </button>
        ))}
        <label className="available-filter">
          <input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => availableOnly(e.target.checked)}
          />
          Tickets available
        </label>
      </div>
      <div className="eventrows">
        {list.map((e) => (
          <a
            className="eventrow"
            data-theme={e.theme || "classic"}
            key={e.tenant_id + e.id}
            href={eventLink(e)}
          >
            <div className="eventdate">
              <strong>{date(e.starts_at, { day: "2-digit" })}</strong>
              <span>{date(e.starts_at, { month: "short" })}</span>
            </div>
            <div className="eventname">
              <small>{e.category}</small>
              <h3>{e.name}</h3>
              {e.description && <p className="show-intro">{e.description}</p>}
              <small>
                {e.organizer} ·{" "}
                {date(e.starts_at, { hour: "numeric", minute: "2-digit" })}
              </small>
              <span>
                <MapPin size={13} />
                {e.venue}
              </span>
            </div>
            <div className="eventprice">
              <small>
                {!e.tiers.length
                  ? "Booking closed"
                  : salesPhase(e.sales)==="scheduled" ? "Sales open soon"
                  : salesPhase(e.sales)==="closed" ? "Sales closed"
                  : e.tiers.every((t) => t.available === 0)
                    ? "Sold out"
                    : e.tiers.every((t) => t.available != null)
                      ? e.tiers.reduce((n, t) => n + (t.available ?? 0), 0) +
                        " left · from"
                      : "From"}
              </small>
              {e.tiers.length > 0 && (
                <b>{cash(startingPrice(e), e.currency)}</b>
              )}
            </div>
            <img src={cover(e)} loading="lazy" alt="" />
            <span className="rowarrow">
              <ArrowUpRight />
            </span>
          </a>
        ))}
        {!events.length && !term.trim() && !openOnly && (
          <div className="programme-empty">
            <div>
              <h3>No events are scheduled yet.</h3>
              <p>
                Already booked? Your passes and payment updates are in My
                tickets.
              </p>
            </div>
            <div className="empty-actions">
              <a className="pressbtn" href="/tickets">
                View my tickets <Ticket size={16} />
              </a>
              <a className="pressbtn black" href="/signup">
                Register a business <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
        )}
        {(!!events.length || !!term.trim() || openOnly) && !list.length && (
          <p className="press-empty">
            No events match this selection.{" "}
            <button
              type="button"
              className="presslink"
              onClick={() => {
                F("All");
                T("");
                availableOnly(false);
              }}
            >
              Clear filters
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
type Homepage = {
  content: {
    title?: string;
    intro?: string;
    label?: string;
    hero?: string;
    accent?: string;
    featured?: string;
    notice?: string;
    noticeHref?: string;
    cta?: string;
    defaultService?: string;
  };
  promotions: {
    id: string;
    title: string;
    href: string;
    placement: string;
    mime: string;
    endsAt?: string | null;
    version: number;
  }[];
};
function Promotions({
  items,
  placement,
}: {
  items: Homepage["promotions"];
  placement: string;
}) {
  return (
    <>
      {items
        .filter((ad) => ad.placement === placement)
        .map((ad) => {
          const src = "/api/public/promotions/" + ad.id + "?v=" + ad.version;
          return (
            <figure key={ad.id} className="promotion">
              {ad.mime.startsWith("video/") ? (
                <video
                  aria-label={ad.title}
                  src={src}
                  controls
                  playsInline
                  preload="metadata"
                />
              ) : (
                <img loading="lazy" src={src} alt={ad.title} />
              )}
              <figcaption>
                <small>Sponsored</small>
                {ad.href ? (
                  <a href={ad.href} rel="sponsored noopener noreferrer">
                    {ad.title} ↗
                  </a>
                ) : (
                  ad.title
                )}
              </figcaption>
            </figure>
          );
        })}
    </>
  );
}
function Home({
  events,
  loading,
  retry,
}: {
  events: Show[];
  loading: boolean;
  retry?: () => void;
}) {
  const [page, setPage] = useState<Homepage>({ content: {}, promotions: [] });
  useEffect(() => {
    let live = true, seq = 0;
    const refresh = () => {
      const id=++seq;
      if (!document.hidden)
        loadApi("/public/homepage")
          .then((p) => {
            if (live && id === seq) setPage(p);
          })
          .catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange",refresh);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange",refresh);
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    const deadlines = page.promotions.flatMap(p => p.endsAt ? [Date.parse(p.endsAt)] : []);
    if (!deadlines.length) return;
    const timer=setTimeout(() => {
      setPage(current=>({...current, promotions:current.promotions.filter(p=>!p.endsAt||Date.parse(p.endsAt)>Date.now())}));
    },Math.min(2147483647, Math.max(0, Math.min(...deadlines)-Date.now()+20)));
    return () => clearTimeout(timer);
  }, [page.promotions]);
  const { content, promotions } = page;
  const feature =
    events.find((e) => content.featured && e.slug === content.featured) ||
    events.find(bookable) ||
    events[0];
  return (
    <>
      <Promotions items={promotions} placement="top" />
      {location.pathname === "/" ? (
        <Landing content={content} feature={feature ? {
          name:feature.name, href:eventLink(feature), image:cover(feature)
        } : undefined}/>
      ) : (
      <section
        className="posterhero"
        data-theme={feature?.theme || "classic"}
        style={{ "--yellow": content.accent } as React.CSSProperties}
      >
        <div className="postertext">
          <div className="edition">
            <span />
            {content.label || "Public programme"} <i />{" "}
            {new Date().getFullYear()}
          </div>
          <h1>
            {content.title ? (
              <strong className="customheadline">{content.title}</strong>
            ) : (
              <>
                {events.length ? "THE EVENT" : "LENLU BM"}
                <br />
                {events.length ? "INDEX" : "BILL MARK"}
              </>
            )}
            {!content.title && <span>.</span>}
          </h1>
          {events.length ? (
            <>
              <p>
                {content.intro ||
                  "Live events, independent markets and ideas worth showing up for."}
              </p>
              <a className="pressbtn black" href="#programme">
                Explore events <ArrowDown size={17} />
              </a>
            </>
          ) : (
            <>
              <p>
                {content.intro ||
                  "Run your business, create invoices and publish events from one workspace."}
              </p>
              <div className="hero-links">
                <a
                  className="pressbtn black"
                  href={retry ? "/features" : "/events/manage"}
                >
                  {retry ? "Explore features" : "Manage events"}{" "}
                  <ArrowUpRight size={17} />
                </a>
                <a className="pressbtn" href="/staff">
                  Staff sign-in <ArrowUpRight size={17} />
                </a>
              </div>
            </>
          )}
        </div>
        <div className="posterart">
          <img
            src={
              content.hero ||
              (feature ? cover(feature) : "/programme/design.jpg")
            }
            alt={
              content.hero
                ? ""
                : feature?.name || "Angular architecture in black and white"
            }
          />
          <div className="globetile" aria-hidden="true">
            <Globe2 />
          </div>
          {feature && (
            <a className="featurecard" href={eventLink(feature)}>
              <div>
                <small>Featured event</small>
                <strong>{feature.name}</strong>
              </div>
              <ArrowUpRight size={31} />
            </a>
          )}
        </div>
      </section>
      )}
      {loading ? (
        <section className="businessstrip" role="status" id="programme">
          <div className="stripstar">
            <Asterisk size={32} />
          </div>
          <p>Loading programme…</p>
        </section>
      ) : retry ? (
        <section className="businessstrip" role="status" id="programme">
          <div className="stripstar">
            <Asterisk size={32} />
          </div>
          <p>The event programme is temporarily unavailable.</p>
          <button type="button" className="pressbtn" onClick={retry}>
            Try again <ArrowRight size={17} />
          </button>
        </section>
      ) : (
        <>
          <div className="businessstrip">
            <div className="stripstar">
              <Asterisk size={32} />
            </div>
            <p>Booking for a team?</p>
            <a href="/business">
              Visit the business desk <ArrowRight size={17} />
            </a>
          </div>
          <Promotions items={promotions} placement="programme" />
          <EventList events={events} />
          <Promotions items={promotions} placement="bottom" />
        </>
      )}
    </>
  );
}
function Auth({
  role,
  demo,
  complete,
}: {
  role: Buyer["role"];
  demo: boolean;
  complete: () => void;
}) {
  const [mode, M] = useState(
      location.pathname === "/register" ? "register" : "login",
    ),
    [busy, B] = useState(false),
    [error, E] = useState("");
  async function submit(v: any) {
    B(true);
    E("");
    try {
      await api("/portal/auth", { ...v, role });
      complete();
    } catch (e) {
      E((e as Error).message);
    } finally {
      B(false);
    }
  }
  return (
    <div className="authpanel">
      <div className="presssectiontag">
        {role === "business" ? <Building2 size={16} /> : <Ticket size={16} />}{" "}
        {role === "business" ? "Business account" : "Attendee account"}
      </div>
      <h2>{mode === "login" ? "Sign in" : "Create account"}</h2>
      <p>
        <a className="presslink" href="/signup">
          Open a store
        </a>{" "}
        ·{" "}
        <a className="presslink" href="/join">
          Join as staff
        </a>
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit({
            ...Object.fromEntries(new FormData(e.currentTarget)),
            mode,
          });
        }}
      >
        {mode === "register" && (
          <>
            <label>
              Full name
              <input required name="name" autoComplete="name" />
            </label>
            {role === "business" && (
              <label>
                Company
                <input required name="company" autoComplete="organization" />
              </label>
            )}
          </>
        )}
        <label>
          Email
          <input required type="email" name="email" autoComplete="email" />
        </label>
        <label>
          Password
          <input
            required
            type="password"
            minLength={mode === "register" ? 12 : 1}
            name="password"
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
          />
        </label>
        {mode === "register" && <small>Use at least 12 characters.</small>}
        {error && (
          <p role="alert" className="presserror">
            {error}
          </p>
        )}
        <button className="pressbtn black" disabled={busy}>
          {mode === "login" ? "Sign in" : "Create account"}{" "}
          <ArrowRight size={16} />
        </button>
      </form>
      <button
        className="presslink"
        onClick={() => {
          M(mode === "login" ? "register" : "login");
          E("");
        }}
      >
        {mode === "login" ? "Create an account" : "Use an existing account"}
      </button>
      {demo && (
        <button
          className="pressbtn demo"
          disabled={busy}
          onClick={() => submit({ mode: "demo" })}
        >
          Try a demo account <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  );
}
// Some browsers permit the session cookie but block Web Storage. Reuse the
// same request ID in memory as well, including after a lost payment response.
const reservationIds = new Map<string, string>();
function reservationId(key: string) {
  let id = reservationIds.get(key);
  try {
    id ||= sessionStorage.getItem(key) || undefined;
  } catch {}
  id ||= crypto.randomUUID();
  reservationIds.set(key, id);
  try {
    sessionStorage.setItem(key, id);
  } catch {}
  return id;
}
function clearReservation(key: string) {
  reservationIds.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {}
}
function Detail({
  event: e,
  account,
  onAuth,
  demo,
}: {
  event: Show;
  account: Buyer | null;
  onAuth: () => void;
  demo: boolean;
}) {
  const [name, T] = useState(
      (e.tiers.find((t) => t.available !== 0) || e.tiers[0]).name,
    ),
    [method, Method] = useState(e.acceptsUpi ? "upi" : "gateway"),
    [gateway, Gateway] = useState<boolean>(),
    [qty, Q] = useState(1),
    [answers, Answers] = useState<string[][]>([]),
    [names, Names] = useState<string[]>([]),
    [role, R] = useState<Buyer["role"]>("attendee"),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    tier = e.tiers.find((t) => t.name === name) || e.tiers[0];
  useEffect(() => {
    if (e.tiers.some((t) => t.price > 0))
      loadApi(
        "/portal/methods/" +
          encodeURIComponent(e.tenant_id) +
          "/" +
          encodeURIComponent(e.id),
      )
        .then((x) => Gateway(x.gateway))
        .catch(() => {});
  }, [e.tenant_id, e.id, e.acceptsUpi, e.tiers.some((t) => t.price > 0)]);
  useEffect(() => {
    document.querySelectorAll("[data-event-head]").forEach(node=>node.remove());
    const previousTitle = document.title;
    document.title = e.name + " · " + e.organizer + " | Lenlu BM";
    const link = document.createElement("link");
    link.rel = "canonical";
    link.href = location.origin + eventLink(e);
    document.head.append(link);
    const original = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const meta = original || document.createElement("meta");
    const previousDescription = meta.content;
    meta.name = "description";
    meta.content = (e.description || e.name + " at " + e.venue).slice(0, 160);
    if (!original) document.head.append(meta);
    const eventData = document.createElement("script");
    eventData.type = "application/ld+json";
    eventData.textContent = eventMetadata(e,link.href).json;
    document.head.append(eventData);
    return () => {
      link.remove();
      eventData.remove();
      document.title = previousTitle;
      if (original) meta.content = previousDescription;
      else meta.remove();
    };
  }, [e]);
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    setNow(Date.now());
    if(!e.sales?.opens&&!e.sales?.closes)return;
    const timer=setInterval(()=>setNow(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[e.sales?.opens,e.sales?.closes]);
  const phase=salesPhase(e.sales,now);
  const limit=Math.min(e.sales?.limit??20,tier.available??20);
  async function book() {
    if (!account || busy || phase!=="open" || qty > limit) return;
    B(true);
    E("");
    const key = ["reserve", account.id, e.tenant_id, e.id, tier.name, qty].join(
        "/",
      ),
      id = reservationId(key);
    try {
      const v = await api("/portal/bookings", {
        id,
        account: account.id,
        tenant: e.tenant_id,
        event: e.id,
        tier: tier.name,
        quantity: qty,
        method: tier.price && e.acceptsUpi ? method : "gateway",
        quotedPrice: tier.price,
        quotedGroup: tier.group,
        quotedCurrency: e.currency,
        answers: Array.from({ length: qty }, (_, i) => answers[i] || []),
        names: Array.from(
          { length: qty },
          (_, i) => names[i] ?? (i === 0 ? account.name : ""),
        ),
      });
      clearReservation(key);
      location.assign(
        v.state === "paid"
          ? buyerHome(account) + "?booking=" + v.id
          : v.url || buyerHome(account) + "?booking=" + v.id,
      );
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 410) clearReservation(key);
      if (status === 401) onAuth();
      E(
        status
          ? (err as Error).message
          : "Connection interrupted. Check your wallet before paying again.",
      );
      B(false);
    }
  }
  return (
    <>
      <div className="pressback">
        <a href="/#programme">
          <ArrowLeft size={14} />
          Programme
        </a>
      </div>
      {e.banner && <img className="showbanner" src={e.banner} alt="" />}
      <section className="detailgrid" data-theme={e.theme || "classic"}>
        <div>
          <span className="presssectiontag">{e.category}</span>
          <h1>{e.name}</h1>
          <p className="eventdesc">{e.description}</p>
          <div className="eventfacts">
            <span>
              <MapPin size={16} />
              {e.venue}
            </span>
            <span>
              <CalendarDays size={16} />
              {date(e.starts_at, {
                day: "numeric",
                month: "long",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })}
            </span>
            <span>Hosted by {e.organizer}</span>
          </div>
          <EventExtras event={e} href={eventLink(e)}/>
          <img
            className="detailphoto"
            src={cover(e)}
            alt="Event programme photograph"
          />
        </div>
        <div className="bookingpanel">
          <h2>Book your pass</h2>
          <div className="availability" aria-live="polite">
            {e.tiers.map((t) => (
              <div key={t.name}>
                <span>
                  {t.name} · {cash(t.price, e.currency)}
                  {t.group > 1 ? " / " + t.group + " people" : ""}
                </span>
                <b>
                  {t.available == null
                    ? ""
                    : t.available
                      ? t.available + " left"
                      : "Sold out"}
                </b>
              </div>
            ))}
          </div>
          {phase==="scheduled"?<p role="status">Sales open {new Date(e.sales!.opens!).toLocaleString()}</p>:
            phase==="closed"?<p role="status">Ticket sales have closed.</p>:
            !bookable(e)?<p role="status">All passes are currently held or sold. Availability updates automatically.</p>:
            account ? (
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!busy) void book();
              }}
            >
              <p>
                {account.company || account.name} ·{" "}
                {account.role === "business"
                  ? "Business booking"
                  : "Personal booking"}
              </p>
              <label>
                Pass type
                <select value={tier.name} onChange={(v) => T(v.target.value)}>
                  {e.tiers.map((t) => (
                    <option
                      key={t.name}
                      value={t.name}
                      disabled={t.available === 0}
                    >
                      {t.name} — {cash(t.price, e.currency)}
                    </option>
                  ))}
                </select>
              </label>
              {
                <label>
                  Number of passes
                  <input
                    type="number"
                    min={1}
                    max={limit}
                    value={qty}
                    onChange={(v) => Q(Number(v.target.value))}
                  />
                </label>
              }
              {e.sales && <small>Up to {e.sales.limit} passes per booking{e.sales.closes?" · Sales close "+new Date(e.sales.closes).toLocaleString():""}</small>}
              {Array.from(
                { length: Math.min(20, Math.max(0, qty)) },
                (_, i) => (
                  <div className="ticket-group" key={i}>
                    <label>
                      Ticket holder {i + 1}
                      <input
                        required
                        maxLength={100}
                        value={names[i] ?? (i === 0 ? account.name : "")}
                        onChange={(e) =>
                          Names((old) => {
                            const n = [...old];
                            n[i] = e.target.value;
                            return n;
                          })
                        }
                      />
                    </label>
                    <TicketFields
                      fields={e.questions}
                      values={answers[i] || []}
                      onChange={(values) =>
                        Answers((old) => {
                          const n = [...old];
                          n[i] = values;
                          return n;
                        })
                      }
                    />
                  </div>
                ),
              )}
              {tier.price > 0 && !e.acceptsUpi && gateway === false && (
                <p role="status">
                  Online payment is unavailable. Contact the organizer.
                </p>
              )}
              {e.acceptsUpi && tier.price > 0 && (
                <label>
                  Payment method
                  <select
                    value={method}
                    onChange={(e) => Method(e.target.value)}
                  >
                    <option value="upi">
                      Direct UPI · verified by organizer
                    </option>
                    {gateway && (
                      <option value="gateway">Card via Stripe</option>
                    )}
                  </select>
                </label>
              )}
              <div className="booktotal">
                <span>
                  {qty * tier.group}{" "}
                  {qty * tier.group === 1 ? "admission" : "admissions"}
                </span>
                <b>{cash(qty * tier.price, e.currency)}</b>
              </div>
              <button
                className="pressbtn yellow"
                disabled={
                  busy ||
                  (tier.price > 0 && !e.acceptsUpi && gateway === false) ||
                  qty < 1 ||
                  qty > limit ||
                  !Number.isInteger(qty)
                }
                type="submit"
              >
                {busy
                  ? "Opening checkout…"
                  : tier.price
                    ? "Continue to payment"
                    : "Reserve free pass"}{" "}
                <ArrowUpRight size={18} />
              </button>
              {error && (
                <p className="presserror" role="alert">
                  {error}{" "}
                  <a className="presslink" href={buyerHome(account)}>
                    Check my bookings
                  </a>
                </p>
              )}
            </form>
          ) : (
            <>
              <div className="pressfilters">
                {(["attendee", "business"] as const).map((v) => (
                  <button
                    className={role === v ? "on" : ""}
                    key={v}
                    onClick={() => R(v)}
                  >
                    {v === "attendee" ? "For myself" : "For a team"}
                  </button>
                ))}
              </div>
              <Auth key={role} role={role} demo={demo} complete={onAuth} />
            </>
          )}
        </div>
      </section>
    </>
  );
}
function UpiTransfer({
  row: r,
  refresh,
}: {
  row: Booking;
  refresh: () => Promise<void>;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  if (r.state !== "reserved")
    return (
      <p>
        {r.review_note || "The payment window has closed."} If debited, contact
        the organizer with booking {r.id}. Do not pay again.
      </p>
    );
  if (r.upi_ref)
    return (
      <p>
        Reference {r.upi_ref} is awaiting bank verification. Do not pay again.
        Keep booking number {r.id}.
      </p>
    );
  if (!r.upi_uri) return <p>Contact the organizer for payment support.</p>;
  return (
    <div className="banktransfer">
      <QR value={r.upi_uri} size={212} />
      <div>
        <h3>Pay {cash(r.quantity * r.unit_price, r.currency)} once</h3>
        <p>
          Check {new URL(r.upi_uri).searchParams.get("pa")} in your UPI app.
          Submit the bank reference by {new Date(r.expires_at).toLocaleString()}
          . Tickets are issued after the organizer checks the credit.
        </p>
        <a className="presslink" href={r.upi_uri}>
          Open UPI app ↗
        </a>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api("/portal/upi-reference", {
                id: r.id,
                reference: new FormData(e.currentTarget).get("reference"),
              });
              await refresh();
            } catch (err: any) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            12-digit UPI bank reference
            <input
              required
              pattern="[0-9]{12}"
              inputMode="numeric"
              name="reference"
            />
          </label>
          <button disabled={busy} className="pressbtn yellow">
            Submit for verification
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
function Wallet({
  role,
  account,
  demo,
  reload,
  events,
}: {
  role: Buyer["role"];
  account: Buyer | null;
  demo: boolean;
  reload: () => void;
  events: Show[];
}) {
  const [rows, V] = useState<Booking[]>([]),
    [error, E] = useState(""),
    [busy, B] = useState(""),
    [active, A] = useState(
      new URLSearchParams(location.search).get("booking") || "",
    ),
    [loading, L] = useState(true),
    [share, Share] = useState({ ticket: "", url: "" });
  const requestId = useRef(0), [sessionNotice, message] = useState("");
  const refresh = async () => {
    if (!account || document.hidden) return;
    const current = ++requestId.current;
    try {
      const next = await api("/portal/bookings?account=" + encodeURIComponent(account.id));
      if (current !== requestId.current) return;
      V(next);
      E("");
    } catch (e) {
      if (current !== requestId.current) return;
      if ((e as { status?: number }).status === 401) {
        V([]);
        Share({ ticket: "", url: "" });
        reload();
      }
      E((e as Error).message);
    } finally {
      if (current === requestId.current) L(false);
    }
  };
  useEffect(() => {
    V([]); Share({ticket:"",url:""}); message("");
    if (!account || account.role !== role) return;
    refresh();
    const timer = setInterval(refresh, 7000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      requestId.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [account?.id, role]);
  const business = role === "business",
    title = business ? "BUSINESS DESK" : "MY TICKETS";
  if (!account || account.role !== role)
    return (
      <section className="signingrid">
        <div>
          <span className="presssectiontag">
            {business ? <Building2 size={17} /> : <UserRound size={17} />}{" "}
            {business ? "For organisations" : "For attendees"}
          </span>
          <h1>
            {title}
            <em>.</em>
          </h1>
          <p>
            {business
              ? "Book event passes for your team, manage payments and download company invoices."
              : "Book events and keep your entry passes in one place."}
          </p>
        </div>
        <Auth key={role} role={role} demo={demo} complete={reload} />
      </section>
    );
  const paid = rows.filter((r) => r.state === "paid");
  return (
    <section className="walletpage">
      <div className="walletmast">
        <div>
          <span className="presssectiontag">
            {account.company || account.name}
          </span>
          <h1>
            {title}
            <em>.</em>
          </h1>
        </div>
        <button
          className="presslink"
          onClick={async () => {
            try {
              await api("/portal/logout", {});
              requestId.current++;
              V([]); Share({ticket:"",url:""}); reload();
            } catch (err: any) { message(err.message); }
          }}
        >
          Sign out <LogOut size={14} />
        </button>
      </div>
      <button className="presslink" onClick={async () => {
        if (!confirm("Sign out of this ticket account on all other devices?")) return;
        try {
          const result = await api("/portal/logout-others", {account:account.id});
          message("Other sessions ended · " + result.count);
        } catch (err: any) { message(err.message); }
      }}>End other sessions</button>
      {sessionNotice && <p role="status">{sessionNotice}</p>}
      <div className="walletstats">
        <div>
          <small>{business ? "Team bookings" : "Bookings"}</small>
          <b>{rows.length}</b>
        </div>
        <div>
          <small>Issued passes</small>
          <b>{paid.reduce((n, r) => n + r.passes.length, 0)}</b>
        </div>
        <a className="pressbtn yellow" href="/#programme">
          Book an event <ArrowUpRight size={18} />
        </a>
      </div>
      <h2>{business ? "Team bookings & invoices" : "Ticket wallet"}</h2>
      {error && <p className="presserror">{error}</p>}
      {loading ? (
        <p>Loading bookings…</p>
      ) : !rows.length ? (
        <div className="walletblank">
          <Ticket size={28} />
          <p>Your booked events will appear here.</p>
          <a className="presslink" href="/#programme">
            Browse the programme <ArrowRight size={14} />
          </a>
        </div>
      ) : (
        rows.map((r) => (
          <article className="bookrow" key={r.id}>
            <button
              className="booksummary"
              onClick={() => A(active === r.id ? "" : r.id)}
              aria-expanded={active === r.id}
            >
              <div>
                <small>
                  {r.state === "paid"
                    ? "Payment confirmed"
                    : r.state === "expired"
                      ? "Expired"
                      : r.state === "rejected"
                        ? "Payment declined"
                        : r.upi_ref
                          ? "Awaiting bank review"
                          : "Awaiting payment"}
                </small>
                <h3>{r.name}</h3>
                <span>
                  {r.quantity} × {r.tier} · {r.venue}
                </span>
              </div>
              <b>
                {r.received
                  ? "Team pass"
                  : cash(r.unit_price * r.quantity, r.currency)}
              </b>
              <ArrowDown size={18} />
            </button>
            {active === r.id && (
              <div className="bookingbody">
                {r.state === "paid" ? (
                  <>
                    <div className="passgrid">
                      {r.passes.map((p, i) => (
                        <div className="passholder" key={p.id}>
                          {p.voided ? (
                            <p>Pass withdrawn</p>
                          ) : p.assigned ? (
                            <div className="passtile">
                              <Check size={22} />
                              <b>Pass {i + 1}</b>
                              <small>Claimed by attendee</small>
                            </div>
                          ) : (
                            <>
                              <a href={"/pass/" + p.token} className="passtile">
                                <QR value={p.code || p.token} size={105} />
                                <b>
                                  Pass {i + 1} <ArrowUpRight size={14} />
                                </b>
                                <small>
                                  {p.holder} · Admit {p.admit} ·{" "}
                                  {p.code || ticketNumber(p.id)}
                                </small>
                              </a>
                              <a
                                className="presslink"
                                href={"/api/public/ticket/" + p.token + "/pdf"}
                                download
                              >
                                Download ticket PDF
                              </a>
                              {["Email", "WhatsApp"].map((channel) => (
                                <button
                                  key={channel}
                                  className="presslink"
                                  onClick={async () => {
                                    if (
                                      !confirm(
                                        "Send the ticket PDF to your registered " +
                                          (channel === "Email"
                                            ? "email"
                                            : "mobile") +
                                          "?",
                                      )
                                    )
                                      return;
                                    try {
                                      await api("/portal/deliver", {
                                        id: r.id,
                                        ticket: p.id,
                                        channel,
                                        confirmed: true,
                                      });
                                      alert("Ticket PDF queued for " + channel);
                                    } catch (e: any) {
                                      E(e.message);
                                    }
                                  }}
                                >
                                  {channel} PDF
                                </button>
                              ))}
                              {business && (
                                <button
                                  className="presslink"
                                  onClick={async () => {
                                    try {
                                      const q = await api("/portal/share", {
                                        id: r.id,
                                        ticket: p.id,
                                      });
                                      Share({
                                        ticket: p.id,
                                        url: location.origin + q.path,
                                      });
                                    } catch (e) {
                                      E((e as Error).message);
                                    }
                                  }}
                                >
                                  Invite attendee
                                </button>
                              )}
                              {share.ticket === p.id && (
                                <label className="sharefield">
                                  <a
                                    className="presslink"
                                    href={
                                      "mailto:?subject=Claim%20ticket&body=" +
                                      encodeURIComponent(
                                        "Claim your ticket: " + share.url,
                                      )
                                    }
                                  >
                                    Email invitation
                                  </a>{" "}
                                  Share this private link
                                  <input
                                    value={share.url}
                                    readOnly
                                    onFocus={(e) => e.target.select()}
                                  />
                                </label>
                              )}
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                    {r.receipt && (
                      <a className="presslink" href={"/r/" + r.receipt}>
                        Open invoice <ArrowUpRight size={15} />
                      </a>
                    )}
                  </>
                ) : r.provider === "upi" ? (
                  <UpiTransfer row={r} refresh={refresh} />
                ) : r.provider === "demo" && r.state === "reserved" ? (
                  <>
                    <p>
                      Demo checkout simulates a successful payment. No money is
                      charged.
                    </p>
                    <button
                      className="pressbtn yellow"
                      disabled={!!busy}
                      onClick={async () => {
                        B(r.id);
                        try {
                          await api("/portal/demo-payment", { id: r.id });
                          await refresh();
                        } catch (e) {
                          E((e as Error).message);
                        } finally {
                          B("");
                        }
                      }}
                    >
                      Confirm demo payment <Check size={16} />
                    </button>
                  </>
                ) : r.state === "reserved" ? (
                  <>
                    <p>
                      {+new Date(r.expires_at) <= Date.now()
                        ? "Checkout time has passed. Check payment status and contact the organizer if debited. Do not pay again."
                        : "Your passes appear here when the payment provider confirms payment."}
                    </p>
                    {r.provider === "stripe" && (
                      <button
                        disabled={!!busy}
                        className="pressbtn"
                        onClick={async () => {
                          B(r.id);
                          try {
                            await api("/portal/reconcile", { id: r.id });
                            await refresh();
                          } catch (err: any) {
                            E(err.message);
                          } finally {
                            B("");
                          }
                        }}
                      >
                        Check payment status
                      </button>
                    )}
                    {r.checkout_url && +new Date(r.expires_at) > Date.now() && (
                      <a className="pressbtn yellow" href={r.checkout_url}>
                        Open payment checkout <ArrowUpRight size={16} />
                      </a>
                    )}
                  </>
                ) : (
                  <a className="presslink" href="/#programme">
                    Book another pass
                  </a>
                )}
              </div>
            )}
          </article>
        ))
      )}
    </section>
  );
}
function Claim({
  token,
  account,
  demo,
  reload,
}: {
  token: string;
  account: Buyer | null;
  demo: boolean;
  reload: () => void;
}) {
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  const [fields, Fields] = useState<Question[]>(),
    [answers, Answers] = useState<string[]>([]);
  useEffect(() => {
    if (account?.role === "attendee")
      api("/portal/claim-form", { token })
        .then((v) => Fields(v.questions))
        .catch((e) => E(e.message));
  }, [account, token]);
  return (
    <section className="signingrid">
      <div>
        <span className="presssectiontag">
          <Ticket size={16} />
          Team invitation
        </span>
        <h1>
          CLAIM YOUR PASS<em>.</em>
        </h1>
        <p>Add the event pass from your team to your attendee wallet.</p>
      </div>
      {account?.role === "attendee" ? (
        <div className="authpanel">
          <h2>{account.name}</h2>
          <p>
            {account.email.endsWith("@demo.invalid")
              ? "Demo attendee"
              : account.email}
          </p>
          <TicketFields fields={fields} values={answers} onChange={Answers} />
          {error && <p className="presserror">{error}</p>}
          <button
            className="pressbtn yellow"
            disabled={busy || !fields}
            onClick={async () => {
              B(true);
              try {
                await api("/portal/claim", { token, answers });
                location.assign("/tickets");
              } catch (e) {
                E((e as Error).message);
                B(false);
              }
            }}
          >
            Claim pass <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <Auth role="attendee" demo={demo} complete={reload} />
      )}
    </section>
  );
}
export function Programme() {
  const [, route, tenant, id] = location.pathname.split("/");
  const home = !route || route === "events";
  const [events, V] = useState<Show[]>([]),
    [account, A] = useState<Buyer | null>(null),
    [demo, D] = useState(false),
    [loaded, L] = useState(false),
    [error, E] = useState("");
  const load = async () => {
    E("");
    try {
      const [programme, profile] = await Promise.all([
        loadApi("/portal/programme"),
        home ? null : loadApi("/portal/account"),
      ]);
      V(programme.events);
      A(profile?.account ?? null);
      D(programme.demo);
      L(true);
      E("");
    } catch (err) {
      E((err as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if ((!home && route !== "event" && route !== "e") || !loaded) return;
    let version = 0;
    const refresh = () => {
      if (document.hidden || !navigator.onLine) return;
      const current = ++version;
      loadApi("/portal/programme")
        .then((p) => {
          if (current === version) V(p.events);
        })
        .catch(() => {
          /* Keep the last successful programme during an outage. */
        });
    };
    const syncAvailability = () => {
      if (document.hidden || !navigator.onLine) return;
      const current = ++version;
      loadApi("/portal/availability")
        .then((rows: Show[]) => {
          if (current !== version) return;
          const index = new Map(
            rows.map((r) => [r.tenant_id + "/" + r.id, r.tiers]),
          );
          V((old) =>
            old
              .filter((e) => index.has(e.tenant_id + "/" + e.id))
              .map((e) => ({
                ...e,
                tiers: index.get(e.tenant_id + "/" + e.id)!,
              })),
          );
        })
        .catch(() => {});
    };
    // Poll as a fallback for missed events, time-based expiry and multiple Node processes.
    let polls = 0;
    const timer = setInterval(() => {
      // Lightweight inventory updates cannot add a newly published page or
      // refresh its images after the event stream reconnects.
      if (++polls % 4 === 0) refresh();
      else syncAvailability();
    }, 15000);
    const source =
      typeof EventSource === "function"
        ? new EventSource("/api/portal/live")
        : null;
    let scheduled: number | undefined,
      full = false;
    if (source)
      source.onmessage = (event) => {
        full ||= event.data === "programme";
        if (scheduled !== undefined) return;
        scheduled = window.setTimeout(() => {
          scheduled = undefined;
          const reload = full;
          full = false;
          if (reload) refresh();
          else syncAvailability();
          full = false;
        }, 350);
      };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      version++;
      clearInterval(timer);
      clearTimeout(scheduled);
      source?.close();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [home, loaded]);
  useEffect(() => {
    if (loaded && ["#programme","#custom-pricing"].includes(location.hash))
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [loaded]);
  useEffect(() => {
    if (!account) return;
    const beat = () =>
      navigator.onLine &&
      api("/portal/presence", {}).catch((error) => {
        if (error.status === 401) A(null);
      });
    beat();
    const t = setInterval(beat, 20000);
    return () => clearInterval(t);
  }, [account?.id]);
  const event = events.find((e) =>
    route === "e" ? e.slug === tenant : e.tenant_id === tenant && e.id === id,
  );
  return (
    <main className="press">
      <div className="pressframe">
        <Nav />
        {home ? (
          <Home
            events={events}
            loading={!loaded && !error}
            retry={error ? load : undefined}
          />
        ) : error ? (
          <div className="press-empty">
            <p>{error}</p>
            <button className="pressbtn" onClick={load}>
              Try again
            </button>
          </div>
        ) : !loaded ? (
          <div className="press-empty">Loading programme…</div>
        ) : route === "claim" ? (
          <Claim token={tenant} account={account} demo={demo} reload={load} />
        ) : route === "business" ||
          route === "tickets" ||
          route === "register" ? (
          <Wallet
            key={account?.id}
            role={route === "business" ? "business" : "attendee"}
            account={account}
            demo={demo}
            reload={load}
            events={events}
          />
        ) : route === "event" || route === "e" ? (
          event && !event.tiers.length ? (
            <section className="press-empty">
              <h2>{event.name}</h2>
              <p>{event.description}</p>
              <p>Booking is closed.</p>
              <a href="/#programme">Return to the programme</a>
            </section>
          ) : event ? (
            <Detail key={event.id+"/"+(account?.id||"")} event={event} account={account} onAuth={load} demo={demo} />
          ) : (
            <div className="press-empty">
              <h2>Event unavailable</h2>
              <a href="/">Return to the programme</a>
            </div>
          )
        ) : (
          <Home events={events} loading={false} />
        )}
        <PublicFooter />
      </div>
    </main>
  );
}

export function PublicFooter() {
  return (
    <footer className="pressfoot">
      <a href="/" className="footlogo">
        Lenlu BM.
      </a>
      <div>
        <a href="/features">Features</a>
        <a href="/pricing/custom">Custom pricing</a>
        <a href="/join">Join as staff</a>
        <a href="/pricing">Pricing</a>
        <a href="/help">Help</a>
        <a href="/business">Business desk</a>
        <a href="/tickets">My tickets</a>
        <a href="/staff">
          Staff sign-in <ArrowUpRight size={13} />
        </a>
      </div>
      <Publisher />
    </footer>
  );
}
