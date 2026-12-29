import { Phone } from "./pages/Pairing";
import { Invitation, Signup } from "./pages/Enrollment";
import { Publisher } from "./Publisher";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  Box,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  ClipboardList,
  Command,
  ContactRound,
  ExternalLink,
  FileSliders,
  Grid2X2,
  House,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Plus,
  ReceiptText,
  ScanBarcode,
  ScanLine,
  Search,
  Settings2,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Sun,
  Ticket,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import {
  access,
  setCurrency,
  roleLabels,
  type Data,
  type Page,
} from "../shared/model";
import {
  action,
  api,
  forget,
  loadApi,
  pending,
  recalled,
  remember,
  scope,
  sync,
} from "./offline";
import { Workspace, initial, Loading, Mark, Modal, Thumb, useWS } from "./ui";
import { Dashboard, Reports } from "./pages/Dashboard";
import { POS } from "./pages/POS";
import { PublicView, ReceiptStudio, ReceiptView } from "./pages/Receipts";
import { Inventory, Customers, Orders, Events } from "./pages/Operations";
import { Presence } from "./pages/RegisterTools";
import { Scanner } from "./pages/Scanner";
import { Agency, Settings } from "./pages/Settings";
import "@fontsource-variable/dm-sans";
import "./style.css";
import { Programme } from "./pages/Programme";
import { DigitalBill, Billing, BookingOffice } from "./pages/Billing";
import "./workspace-print.css";
import "./windows-scrollbars.css";
if (navigator.userAgent.includes("Windows NT"))
  document.documentElement.classList.add("windows");
const Owner = React.lazy(() => import("./pages/Owner"));
const Security = React.lazy(() => import("./pages/Security"));
const Website = React.lazy(() => import("./pages/Website"));
const ownerPath = location.pathname.split("/")[1] === "owner";
// The branding editor can open store tools, so it needs the full snapshot.
const startupPath =
  ownerPath && location.pathname.split("/")[2] !== "branding"
    ? "/data?view=owner"
    : "/data";
const aliases: Record<string, Page> = {
  "/inventory": "Inventory",
  "/orders": "Orders",
  "/billing": "Bill generator",
  "/invoices": "Bill generator",
  "/customers": "Customers",
  "/reports": "Reports",
  "/settings": "Settings",
};
const icons: Record<Page, any> = {
  "Bill generator": ReceiptText,
  "Booking office": Ticket,
  Overview: LayoutDashboard,
  "Point of sale": ScanBarcode,
  Inventory: Box,
  Orders: ShoppingBag,
  Events: Ticket,
  Customers: Users,
  Reports: BarChart3,
  "Receipt studio": ReceiptText,
  Scanner: ScanLine,
  Settings: Settings2,
  Agency: Building2,
};
const pagePath = (s: Page) => s.toLowerCase().replaceAll(" ", "-");
const features: Partial<Record<Page, string>> = {
  "Point of sale": "retail",
  Inventory: "retail",
  Orders: "commerce",
  Events: "events",
  "Booking office": "events",
};
function ticketAccess(d: Data) {
  return (
    d.tenant.features.events &&
    ["owner", "manager", "gate"].includes(d.user.role)
  );
}
function scannerAccess(d: Data) {
  return (
    ticketAccess(d) ||
    (d.tenant.features.retail &&
      ["owner", "manager", "cashier", "floor"].includes(d.user.role)) ||
    (d.tenant.features.commerce &&
      ["owner", "manager", "packer"].includes(d.user.role))
  );
}
const routes: Partial<Record<Page, string>> = {
  "Point of sale": "/pos",
  Inventory: "/grocery/inventory",
  Events: "/events/manage",
  "Booking office": "/events/bookings",
  Orders: "/fulfilment/orders",
  "Bill generator": "/workspace/bills",
  Agency: "/owner",
};
function pageUrl(p: Page, d: Data) {
  if (p === "Scanner")
    return ticketAccess(d) &&
      (d.user.role === "gate" ||
        d.user.department === "events" ||
        sessionStorage.getItem("scan.mode") === "Event entry")
      ? "/ticket-scanner"
      : "/scanner";
  return routes[p] || "/staff/" + d.user.role + "#" + pagePath(p);
}
function pages(d: Data) {
  return access[d.user.role].filter(
    (p) =>
      (p !== "Agency" || d.user.agency) &&
      (p !== "Scanner" || scannerAccess(d)) &&
      (p !== "Customers" ||
        d.tenant.features.retail ||
        d.tenant.features.commerce) &&
      (!features[p] || d.tenant.features[features[p]!] !== false),
  );
}
function landing(d: Data): Page {
  const allowed = pages(d);
  if (location.pathname.split("/")[1] === "owner" && allowed.includes("Agency"))
    return "Agency";
  if (allowed.includes(aliases[location.pathname]))
    return aliases[location.pathname];
  if (location.pathname === "/ticket-scanner" && ticketAccess(d))
    return "Scanner";
  if (location.pathname === "/scanner" && scannerAccess(d)) return "Scanner";
  const direct = allowed.find(
    (p) =>
      routes[p] === location.pathname ||
      (location.pathname.startsWith("/staff") &&
        pagePath(p) === location.hash.slice(1)),
  );
  if (direct) return direct;
  const home: Page =
    d.user.role === "gate"
      ? "Scanner"
      : d.user.role === "cashier"
        ? "Point of sale"
        : d.user.department === "events"
          ? "Events"
          : d.user.department === "business"
            ? "Orders"
            : d.user.department === "grocery"
              ? "Inventory"
              : allowed[0];
  return allowed.includes(home) ? home : allowed[0];
}
function Login({
  setup,
  demo,
  onLogin,
  unavailable,
  checking,
  brand,
}: {
  setup: boolean;
  demo: boolean;
  onLogin: () => Promise<void>;
  unavailable?: boolean;
  checking?: boolean;
  brand?: any;
}) {
  const ownerPortal = ownerPath;
  const [demoRole, setDemoRole] = useState(
    location.pathname.split("/")[2] || "owner",
  );
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  return (
    <main className="login">
      <section className="card">
        <div className="wordmark">
          <Mark />
          Lenlu BM
        </div>
        <h1>
          {setup
            ? "Set up your workspace"
            : ownerPortal
              ? "Owner sign-in"
              : location.pathname === "/pos"
                ? "Point of sale sign-in"
                : location.pathname === "/ticket-scanner"
                  ? "Ticket scanner sign-in"
                  : "Staff sign-in"}
        </h1>
        <p className="muted">
          {setup
            ? "Use your private setup code to create the first owner account."
            : brand?.name || "Your commerce workspace"}
        </p>
        {unavailable && (
          <div role="status" className="login-outage">
            <p>
              Sign-in is temporarily unavailable. You don’t need to reset your
              password or create a new account.
            </p>
            <button className="btn" type="button" onClick={onLogin}>
              Check again
            </button>
            <a href="/">Back to homepage</a>
          </div>
        )}
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (unavailable || checking) return;
            const f = Object.fromEntries(new FormData(e.currentTarget));
            B(true);
            try {
              if (setup) await api("/setup", f);
              else await loadApi("/login", 20000, f);
              sessionStorage.removeItem("tm.logout");
              await onLogin();
            } catch (e) {
              E((e as Error).message);
            } finally {
              B(false);
            }
          }}
        >
          {setup && (
            <>
              <label>
                Setup code
                <input
                  name="code"
                  type="password"
                  autoComplete="one-time-code"
                  required
                  maxLength={256}
                />
              </label>
              <label>
                Business name
                <input
                  name="name"
                  autoComplete="organization"
                  required
                  maxLength={80}
                />
              </label>
              <label>
                Your name
                <input
                  name="owner"
                  autoComplete="name"
                  required
                  maxLength={80}
                />
              </label>
            </>
          )}
          <label>
            {ownerPortal ? "Email or username" : "Email"}
            <input
              name="email"
              disabled={unavailable}
              autoComplete="username"
              type={ownerPortal ? "text" : "email"}
              required
            />
          </label>
          <label>
            {setup ? "Password (12+ characters)" : "Password"}
            <input
              name="password"
              disabled={unavailable}
              minLength={setup ? 12 : undefined}
              maxLength={128}
              autoComplete={setup ? "new-password" : "current-password"}
              type="password"
              required
            />
          </label>
          {!setup && (
            <>
              <label>
                Authenticator or recovery code (if enabled)
                <input
                  autoComplete="one-time-code"
                  disabled={unavailable}
                  name="code"
                  maxLength={32}
                />
              </label>
              <div>
                <label>
                  <input
                    type="checkbox"
                    style={{ width: 16, height: 16 }}
                    name="remember"
                    disabled={unavailable}
                  />{" "}
                  Remember me for 30 days
                </label>{" "}
                {!unavailable && <a href="/forgot">Forgot password?</a>}
              </div>
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            className="btn primary"
            disabled={busy || unavailable || checking}
          >
            {busy
              ? "Please wait…"
              : checking
                ? "Checking connection…"
                : setup
                  ? "Create owner account"
                  : "Sign in"}{" "}
            <ArrowRight size={15} />
          </button>
          {demo && !ownerPortal && (
            <label>
              Demo role
              <select
                value={demoRole}
                onChange={(e) => setDemoRole(e.target.value)}
              >
                {Object.entries(roleLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {demo && (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  await api("/demo", {
                    role: ownerPortal ? "owner" : demoRole,
                  });
                  sessionStorage.removeItem("tm.logout");
                  await onLogin();
                } catch (e) {
                  E((e as Error).message);
                }
              }}
            >
              Open demo workspace
            </button>
          )}
        </form>
        {!setup && !unavailable && (
          <div className="actions wrap mt">
            <a href="/signup" className="textbtn">
              Create business account
            </a>
            <a href="/join" className="textbtn">
              Join as staff
            </a>
          </div>
        )}
        <Publisher />
        <a className="textbtn mt" href="/">
          Back to the public website <ArrowUpRight size={14} />
        </a>
      </section>
    </main>
  );
}
function Find() {
  const { d, go, close, inspect } = useWS(),
    [term, S] = useState("");
  const nav = pages(d).filter((s) =>
    s.toLowerCase().includes(term.toLowerCase()),
  );
  const prods =
      term && pages(d).includes("Inventory")
        ? d.products
            .filter((p) =>
              (p.name + p.sku + p.barcode)
                .toLowerCase()
                .includes(term.toLowerCase()),
            )
            .slice(0, 5)
        : [],
    sales = term
      ? d.sales
          .filter((s) => s.reference.toLowerCase().includes(term.toLowerCase()))
          .slice(0, 4)
      : [];
  return (
    <>
      <h2>Search workspace</h2>
      <div className="searchfield large mt">
        <Search size={17} />
        <input
          autoFocus
          placeholder="Search pages, products or transactions"
          value={term}
          onChange={(e) => S(e.target.value)}
        />
      </div>
      <div className="findrows">
        {nav.map((s) => {
          const I = icons[s];
          return (
            <button
              key={s}
              onClick={() => {
                close();
                go(s);
              }}
            >
              <I size={17} />
              {s}
              <ArrowRight size={14} />
            </button>
          );
        })}
        {prods.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              sessionStorage.setItem("inventory.search", p.sku);
              close();
              go("Inventory");
            }}
          >
            <Box size={17} />
            {p.name}
            <small>{p.sku}</small>
          </button>
        ))}
        {sales.map((s) => (
          <button key={s.id} onClick={() => inspect(s.id)}>
            <ReceiptText size={17} />
            {s.reference}
            <small>{s.customer}</small>
          </button>
        ))}
        {!nav.length && !prods.length && !sales.length && (
          <p className="muted">No matches for “{term}”.</p>
        )}
      </div>
    </>
  );
}
function App() {
  const [d, D] = useState<Data | null>(null),
    [platform, Platform] = useState<Data["user"] | null>(null),
    [page, P] = useState<Page>("Overview"),
    [loading, L] = useState(true),
    [mode, Mode] = useState<any>({ demo: false }),
    [error, E] = useState(""),
    [dialog, M] = useState<React.ReactNode>(null),
    [toast, T] = useState(""),
    [mobile, B] = useState(false),
    [workspace, W] = useState(false),
    [online, N] = useState(navigator.onLine),
    [count, Count] = useState(0),
    [theme, Theme] = useState(localStorage.getItem("tm.theme") || "light");
  const current = useRef<Data | null>(null),
    timer = useRef(0);
  const notice = useCallback((s: string) => {
    T(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => T(""), 3800);
  }, []);
  const install = useCallback(async (data: Data, initial = false) => {
    const old = current.current;
    if (initial) {
      const selected = landing(data);
      if (selected) {
        const home =
          selected === "Scanner" &&
          location.pathname === "/ticket-scanner" &&
          ticketAccess(data)
            ? "/ticket-scanner"
            : pageUrl(selected, data);
        if (
          !(selected === "Agency" && ownerPath) &&
          location.pathname + location.hash !== home
        )
          history.replaceState(null, "", home);
      }
    }
    if (
      old &&
      (old.tenant.id !== data.tenant.id ||
        old.user.id !== data.user.id ||
        old.user.role !== data.user.role ||
        old.user.department !== data.user.department)
    ) {
      location.reload();
      return;
    }
    setCurrency(data.tenant.brand.currency || "INR");
    current.current = data;
    D(data);
    if (
      initial ||
      !old ||
      old.user.id !== data.user.id ||
      old.tenant.id !== data.tenant.id
    )
      P(landing(data));
    if (!(data.user as any).support) await remember(data);
    Count((await pending(data)).length);
  }, []);
  const refresh = useCallback(async () => {
    if (!navigator.onLine) return;
    await install(await api("/data"));
  }, [install]);
  const boot = useCallback(
    async (auto: boolean) => {
      L(true);
      E("");
      try {
        if (!navigator.onLine) {
          const cache = await recalled();
          if (!cache)
            throw Error("Connect once to open this workspace offline");
          setCurrency(cache.tenant.brand.currency || "INR");
          current.current = cache;
          D(cache);
          P(landing(cache));
          Count((await pending(cache)).length);
          return;
        }
        let data;
        try {
          data = await loadApi(startupPath);
        } catch (err) {
          if ((err as any).status !== 401) throw err;
          // An expired or revoked login must not unlock an old offline
          // workspace after a subsequent reload. Retain pending sale records.
          current.current = null;
          Platform(null);
          await forget().catch(() => {});
          // Only signed-out visitors need setup, demo and login branding.
          // Display the form while checking the service, preserving typed input.
          D(null);
          Mode({ checking: true });
          L(false);
          const config = await loadApi("/mode").catch(() => ({
            available: false,
          }));
          Mode(config);
          if (config.available === false) return;
          if (
            auto &&
            location.pathname === "/owner" &&
            config.demo &&
            !sessionStorage.getItem("tm.logout")
          ) {
            await api("/demo", {});
            data = await loadApi(startupPath);
          } else {
            return;
          }
        }
        if (data.ownerOnly) {
          // Never replace the offline store snapshot with a partial response.
          sessionStorage.setItem("tm.scope", scope(data));
          Platform(data.user);
          void sync(data).catch(() =>
            notice("Could not sync offline changes."),
          );
          return;
        }
        if ((await pending(data)).length) {
          await sync(data);
          data = await loadApi("/data");
        }
        await install(data, true);
      } catch (err) {
        E((err as Error).message);
      } finally {
        L(false);
      }
    },
    [install, notice],
  );
  useEffect(() => {
    boot(true);
  }, [boot]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tm.theme", theme);
  }, [theme]);
  useEffect(() => {
    if (d) {
      document.documentElement.style.setProperty(
        "--brand",
        d.tenant.brand.primary,
      );
      document.documentElement.style.setProperty(
        "--secondary",
        d.tenant.brand.secondary,
      );
    }
  }, [d?.tenant.brand.primary, d?.tenant.brand.secondary]);
  useEffect(() => {
    const up = async () => {
        N(true);
        if (current.current)
          try {
            await sync(current.current);
            await refresh();
          } catch (err) {
            notice((err as Error).message);
          }
      },
      down = () => N(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const tick = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        current.current &&
        navigator.onLine
      ) {
        refresh().catch((e) => {
          if (e.status === 401 || e.status === 403) {
            current.current = null;
            D(null);
            forget();
          } else E(e.message);
        });
      }
    }, 45000);
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        M(<Find />);
      }
      if (e.key === "Escape") {
        B(false);
        W(false);
      }
    };
    const route = () => {
      if (current.current) {
        P(landing(current.current));
        B(false);
        W(false);
      }
    };
    window.addEventListener("hashchange", route);
    window.addEventListener("popstate", route);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("hashchange", route);
      window.removeEventListener("popstate", route);
      clearInterval(tick);
    };
  }, [refresh, notice]);
  useEffect(() => {
    if ((!d && !platform) || !online || (d?.user as any)?.support) return;
    const beat = () =>
      api("/presence", {}).catch((e) => {
        if (e.status === 401 || e.status === 403) {
          current.current = null;
          D(null);
          Platform(null);
          M(null);
          void forget().catch(() => {});
        }
      });
    void beat();
    const interval = window.setInterval(beat, 20000);
    if (platform) return () => clearInterval(interval);
    const source = new EventSource("/api/live");
    let timeout = 0;
    source.onmessage = () => {
      clearTimeout(timeout);
      timeout = window.setTimeout(() => refresh().catch(() => {}), 400);
    };
    return () => {
      clearInterval(interval);
      source.close();
      clearTimeout(timeout);
    };
  }, [d?.tenant.id, d?.user.id, platform, online, refresh]);
  useEffect(() => {
    if (d && !pages(d).includes(page)) P(landing(d));
  }, [d, page]);
  function go(p: Page) {
    if (d && !pages(d).includes(p)) return;
    if (p === "Agency") {
      location.assign("/owner");
      return;
    }
    P(p);
    if (d) history.pushState(null, "", pageUrl(p, d));
    B(false);
    W(false);
    M(null);
    window.scrollTo(0, 0);
  }
  async function act(kind: string, input: any, requestId?: string) {
    if (!current.current) throw Error("Sign in to continue");
    const r = await action(current.current, kind, input, requestId);
    if (r.offline) {
      Count((await pending(current.current)).length);
    } else {
      try {
        await refresh();
      } catch {
        notice("Saved. Refresh to load the latest data.");
      }
    }
    return r;
  }
  const logout = async () => {
    try {
      if (!navigator.onLine) throw Error("Connect before signing out");
      await api("/logout", {});
      sessionStorage.setItem("tm.logout", "1");
      await forget();
      Object.keys(sessionStorage)
        .filter((k) => k.startsWith("cart/"))
        .forEach((k) => sessionStorage.removeItem(k));
      location.hash = "";
      current.current = null;
      D(null);
      Platform(null);
      M(null);
      W(false);
    } catch (e) {
      notice((e as Error).message);
    }
  };
  if (ownerPath && !d && !platform && (loading || error))
    return (
      <main className="login">
        <section className="card">
          <div className="wordmark">
            <Mark />
            Lenlu BM
          </div>
          <h1>Owner workspace</h1>
          {loading ? (
            <p role="status">Checking your session…</p>
          ) : (
            <div className="login-outage" role="alert">
              <p>{error}</p>
              <button className="btn" onClick={() => boot(true)}>
                Try again
              </button>
            </div>
          )}
          <a className="textbtn mt" href="/">
            Back to the public website <ArrowUpRight size={14} />
          </a>
        </section>
      </main>
    );
  if (loading) return <Loading />;
  if (platform)
    return (
      <React.Suspense fallback={<Loading />}>
        <Owner
          user={platform}
          toggle={() => Theme(theme === "light" ? "dark" : "light")}
          logout={logout}
        />
      </React.Suspense>
    );
  if (!d)
    return error ? (
      <main className="public">
        <h2>Workspace unavailable</h2>
        <p>{error}</p>
        <button className="btn" onClick={() => boot(true)}>
          Try again
        </button>
      </main>
    ) : (
      <Login
        setup={mode.setup && location.pathname === "/owner"}
        demo={mode.demo}
        brand={mode.brand}
        unavailable={mode.available === false}
        checking={mode.checking}
        onLogin={() => boot(false)}
      />
    );
  if ((d.user as any).support)
    return (
      <main className="bm-security">
        <section style={{ background: "#ffda24", color: "#101114" }}>
          <h2>Read-only support · {d.tenant.name}</h2>Expires{" "}
          {new Date((d.user as any).support).toLocaleTimeString()}{" "}
          <button
            className="btn"
            onClick={async () => {
              await api("/support/exit", {});
              location.assign("/owner/businesses");
            }}
          >
            End support
          </button>
        </section>
        {Object.entries({
          Products: d.products,
          Events: d.events,
          Orders: d.orders,
          Staff: d.staff,
        }).map(([name, rows]) => (
          <section key={name}>
            <h3>
              {name} · {rows.length}
            </h3>
            {rows.map((r: any) => (
              <p key={r.id}>
                {r.name || r.reference} ·{" "}
                {r.status || r.sku || r.venue || r.role}
              </p>
            ))}
          </section>
        ))}
      </main>
    );
  const available = pages(d),
    inspect = (id: string) => {
      const s = d.sales.find((s) => s.id === id);
      if (s) M(<ReceiptView sale={s} />);
    },
    low = d.products.filter((p) => p.stock <= p.reorder),
    isOperational =
      page === "Scanner" && ["gate", "floor", "packer"].includes(d.user.role);
  const view: Record<Page, React.ReactNode> = {
    "Booking office": <BookingOffice />,
    "Bill generator": <Billing />,
    Overview: <Dashboard />,
    Inventory: <Inventory />,
    Orders: <Orders />,
    Events: <Events />,
    Customers: <Customers />,
    Reports: <Reports />,
    "Receipt studio": <ReceiptStudio />,
    Settings: <Settings />,
    Agency: <Agency />,
    "Point of sale": <POS />,
    Scanner: <Scanner key={location.pathname} />,
  };
  const nav = (s: Page) => {
    const I = icons[s];
    return (
      available.includes(s) && (
        <button
          key={s}
          className={"navitem " + (page === s ? "active" : "")}
          onClick={() => go(s)}
        >
          <I size={17} />
          <span>{s === "Agency" ? "Agency console" : s}</span>
          {s === "Orders" &&
            d.orders.filter((o) => o.status !== "Ready for dispatch").length >
              0 && (
              <em>
                {
                  d.orders.filter((o) => o.status !== "Ready for dispatch")
                    .length
                }
              </em>
            )}
        </button>
      )
    );
  };
  return (
    <Workspace.Provider
      value={{
        d,
        go,
        refresh,
        act,
        notice,
        modal: M,
        close: () => M(null),
        inspect,
      }}
    >
      {page === "Agency" && d.user.agency ? (
        <React.Suspense fallback={<Loading />}>
          <Owner
            user={d.user}
            toggle={() => Theme(theme === "light" ? "dark" : "light")}
            logout={logout}
            legacy={<Agency />}
          />
        </React.Suspense>
      ) : (
        <div className={"app " + (isOperational ? "mobilefocus" : "")}>
          {mobile && <div className="scrim" onClick={() => B(false)} />}
          <aside className={"sidebar " + (mobile ? "open" : "")}>
            <div className="wordmark">
              <Mark />
              <span>Lenlu BM</span>
            </div>
            <div className="workspacewrap">
              <button
                className="workspacebutton"
                onClick={() => W(!workspace)}
                aria-expanded={workspace}
              >
                {d.tenant.brand.logo ? (
                  <img
                    src={d.tenant.brand.logo}
                    className="workspaceimg"
                    alt=""
                  />
                ) : (
                  <span className="workspaceicon">
                    <Store size={17} />
                  </span>
                )}
                <div>
                  <b>{d.tenant.name}</b>
                  <small>
                    {location.pathname === "/owner"
                      ? "Agency workspace"
                      : roleLabels[d.user.role]}
                  </small>
                </div>
                <ChevronsUpDown size={13} />
              </button>
              {workspace && (
                <div className="workmenu">
                  <strong>{d.tenant.name}</strong>
                  <small>{d.tenant.plan} plan</small>
                  {available.includes("Settings") && (
                    <button onClick={() => go("Settings")}>
                      Workspace settings <ArrowRight size={13} />
                    </button>
                  )}
                  {d.user.agency && (
                    <button onClick={() => go("Agency")}>
                      Manage clients <ArrowRight size={13} />
                    </button>
                  )}
                  <button onClick={() => location.assign("/profile")}>
                    Account security
                  </button>
                  <button onClick={logout}>
                    Switch account <LogOut size={13} />
                  </button>
                </div>
              )}
            </div>
            <nav>
              <div className="navlabel">Workspace</div>
              {(
                [
                  "Overview",
                  "Point of sale",
                  "Inventory",
                  "Orders",
                  "Events",
                  "Customers",
                ] as Page[]
              ).map(nav)}
              <div className="navlabel">Tools</div>
              {(
                [
                  "Booking office",
                  "Bill generator",
                  "Reports",
                  "Receipt studio",
                  "Scanner",
                ] as Page[]
              ).map(nav)}
            </nav>
            <div className="sidebottom">
              {d.user.role === "owner" && (!d.user.department || d.user.department === "all") && (
                <button className="navitem" onClick={() => { B(false); W(false); M(<Invitation />); }}>
                  <Users size={16} /> Invite a teammate
                </button>
              )}
              <a className="navitem" href="/">
                <ArrowUpRight size={16} />
                Public website
              </a>
              {nav("Settings")}
              {nav("Agency")}
              <button
                className="account"
                onClick={() =>
                  M(
                    <>
                      <h2>{d.user.name}</h2>
                      <p>
                        {roleLabels[d.user.role]} · {d.tenant.name}
                      </p>
                      <button className="btn mt" onClick={logout}>
                        <LogOut size={15} />
                        Sign out
                      </button>
                    </>,
                  )
                }
              >
                <span className="avatar">{initial(d.user.name)}</span>
                <div>
                  <b>{d.user.name}</b>
                  <small>{roleLabels[d.user.role]}</small>
                </div>
                <MoreHorizontal size={16} />
              </button>
            </div>
          </aside>
          <div className="canvas">
            <header className="topbar">
              <button
                className="icon mobilemenu"
                aria-label="Open navigation"
                onClick={() => B(true)}
              >
                <Menu size={19} />
              </button>
              <div className="crumb">
                <PanelLeft size={15} />
                <span />
                Workspace
                <ChevronRight size={13} />
                <strong>{page}</strong>
              </div>
              <div className="headtools">
                <button className="globalsearch" onClick={() => M(<Find />)}>
                  <Search size={15} />
                  <span>Search anything...</span>
                  <kbd>⌘ K</kbd>
                </button>
                <i className="separator" />
                <button
                  className="icon theme"
                  aria-label="Toggle color theme"
                  onClick={() => Theme(theme === "light" ? "dark" : "light")}
                >
                  {theme === "light" ? <Sun size={17} /> : <Moon size={17} />}
                </button>
                <button
                  className="icon notifybell"
                  aria-label="Notifications"
                  onClick={() =>
                    M(
                      <>
                        <h2>Notifications</h2>
                        <p className="muted">Inventory alerts</p>
                        {low.length ? (
                          low.map((p) => (
                            <div className="listrow" key={p.id}>
                              <div className="idcell">
                                <Thumb p={p} />
                                <b>{p.name}</b>
                              </div>
                              <span className="status amber">
                                {p.stock} left
                              </span>
                            </div>
                          ))
                        ) : (
                          <p>Stock levels are healthy.</p>
                        )}
                      </>,
                    )
                  }
                >
                  <Bell size={17} />
                  {low.length > 0 && <i />}
                </button>
              </div>
            </header>
            <main className="content">
              {(!online || count > 0) && (
                <div className="offline">
                  <WifiOff size={15} />
                  {online ? "Connected" : "Offline mode"} · {count} pending
                  device changes
                </div>
              )}
              {available.length ? (
                view[page]
              ) : (
                <p>
                  Your account has no enabled workspace. Contact your
                  administrator.
                </p>
              )}
              {["owner", "manager"].includes(d.user.role) &&
                ["Overview", "Settings", "Agency"].includes(page) && (
                  <Presence />
                )}
            </main>
            <footer className="mainfooter">
              <span>
                <i className={online ? "" : "off"} />
                {online ? "System online" : "Working offline"}
              </span>
              <span>Lenlu BM workspace</span>
              <Publisher />
            </footer>
          </div>
        </div>
      )}
      {dialog && <Modal close={() => M(null)}>{dialog}</Modal>}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={16} />
          {toast}
          <button aria-label="Dismiss" onClick={() => T("")}>
            <X size={14} />
          </button>
        </div>
      )}
    </Workspace.Provider>
  );
}
const [, route, token] = location.pathname.split("/");
createRoot(document.getElementById("root")!).render(
  route === "phone" ? (
    <Phone />
  ) : route === "signup" || route === "join" ? (
    <Signup join={route === "join"} privateJoin={route === "join" && token === "private"} />
  ) : ["forgot", "reset", "profile"].includes(route) ? (
    <React.Suspense fallback={<Loading />}>
      <Security />
    </React.Suspense>
  ) : [
      "features",
      "pricing",
      "solutions",
      "contact",
      "help",
      "privacy",
      "terms",
      "refund-policy",
    ].includes(route) ? (
    <React.Suspense fallback={<Loading />}>
      <Website route={route} />
    </React.Suspense>
  ) : route === "register" || (route === "events" && !token) ? (
    <Programme />
  ) : route === "bill" && token ? (
    <DigitalBill token={token} />
  ) : ["r", "pass", "track"].includes(route) && token ? (
    <PublicView type={route} token={token} />
  ) : [
      "owner",
      "login",
      ...Object.keys(aliases).map((s) => s.slice(1)),
      "staff",
      "workspace",
      "pos",
      "ticket-scanner",
      "scanner",
      "grocery",
      "events",
      "fulfilment",
    ].includes(route) ||
    (!route && location.hash && !["#programme","#custom-pricing"].includes(location.hash)) ? (
    <App />
  ) : (
    <Programme />
  ),
);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(console.error);
