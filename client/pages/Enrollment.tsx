import { useEffect, useState } from "react";
import { Building2, Copy, UserPlus } from "lucide-react";
import { api, pending } from "../offline";
import { Mark, useWS } from "../ui";
import { roleLabels } from "../../shared/model";

function AccountFields({ join = false, branch = false }) {
  return (
    <>
      {!join && (
        <label>
          {branch ? "Branch" : "Business"} name
          <input
            required
            name="name"
            maxLength={80}
            autoComplete="organization"
          />
        </label>
      )}
      {branch && (
        <label>
          Branch address
          <input name="address" maxLength={180} />
        </label>
      )}
      <label>
        {join ? "Your name" : "Owner name"}
        <input required name="owner" maxLength={80} autoComplete="name" />
      </label>
      <label>
        {branch ? "Branch owner email" : "Email"}
        <input required type="email" name="email" autoComplete="username" />
      </label>
      <label>
        Password (12+ characters)
        <input
          required
          type="password"
          name="password"
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
        />
      </label>
      {!join && (
        <>
          <label className="check">
            <input name="starter" type="checkbox" />
            Start with 50 grocery products
          </label>
          <small>
            Example prices, 24 units per product and 0% tax. Check these before
            selling.{" "}
            <a href="/catalog.html" target="_blank" rel="noreferrer">
              View products &amp; sources ↗
            </a>
          </small>
        </>
      )}
    </>
  );
}
function payload(form: HTMLFormElement) {
  const data = new FormData(form);
  return { ...Object.fromEntries(data), starter: data.has("starter") };
}
export function Signup({ join, privateJoin = false }: { join: boolean; privateJoin?: boolean }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [invite] = useState(() => location.hash.slice(1));
  // Only the invitation determines access. The edition selects setup instructions.
  const [edition] = useState(() => {
    const hint = privateJoin && new URLSearchParams(location.search).get("edition");
    return hint === "cloud" ? "BM Cloud" : hint === "local" ? "BM Local" : "Private Sheets";
  });
  const hasInvite = privateJoin && /^[a-f0-9]{48}$/.test(invite);
  const [created, setCreated] = useState(false);
  useEffect(() => {
    if (privateJoin && location.hash) history.replaceState(null, "", location.pathname);
  }, [privateJoin]);
  if (created) return <main className="login"><section className="card">
    <h1>{edition} account created</h1>
    <p>On Windows, open <strong>{edition === "Private Sheets" ? "your owner's edition of Lenlu BM from Start" : "Start → Lenlu " + edition}</strong>.</p>
    <p>Sign in with your invitation email and the BM password you just chose.</p>
    <p className="muted">{edition === "BM Local" ? "Use the device your owner assigned to you. Local keeps business records on that device."
      : edition === "BM Cloud" ? "Cloud syncs the shared business records. Connect to the internet for your first sign-in."
      : "For an older Private Sheets workspace, open Lenlu BM (Private Sheets)."}</p>
  </section></main>;
  return (
    <main className="login">
      <section className="card">
        <a className="wordmark" href="/">
          <Mark />
          Lenlu BM
        </a>
        <h1>{privateJoin ? (edition === "Private Sheets" ? "Join Private Sheets" : "Join Lenlu " + edition) : join ? "Join your team" : "Create a business"}</h1>
        <p className="muted">
          {privateJoin ? "Enter the email your owner invited and choose your own BM password. This account is separate from the website and your OGD installer account." : join
            ? "Use the invitation and email provided by your owner."
            : "Open your own register, manage stock and invite staff."}
        </p>
        {!privateJoin && <div className="tabs mt">
          <a className={"btn " + (!join ? "primary" : "")} href="/signup">
            <Building2 size={15} />
            Business
          </a>
          <a className={"btn " + (join ? "primary" : "")} href="/join">
            <UserPlus size={15} />
            Staff
          </a>
        </div>}
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            try {
              if (privateJoin) {
                const response = await fetch("/api/native/join", {
                  method:"POST", credentials:"omit", redirect:"error", cache:"no-store",
                  headers:{"Content-Type":"application/json","X-BM-Client":"native"},
                  body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))
                });
                const result = await response.json();
                if (response.status !== 201 || result.ok !== true)
                  throw Error(result.error || "Check the email and ask your owner for a new invitation.");
                setCreated(true);
                return;
              }
              await api("/signup", payload(e.currentTarget));
              sessionStorage.removeItem("tm.logout");
              location.replace(join ? "/staff" : "/pos");
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {hasInvite ? <input type="hidden" name="invite" value={invite} /> : join && (
            <label>
              Invitation code
              <input
                required
                name="invite"
                minLength={48}
                maxLength={48}
                defaultValue={invite}
                autoComplete="off"
              />
            </label>
          )}
          <AccountFields join={join} />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary" disabled={busy}>
            {busy
              ? "Creating…"
              : join
                ? "Create staff account"
                : "Create business account"}
          </button>
          {!privateJoin && <a href="/staff" className="textbtn">
            Already registered? Sign in
          </a>}
        </form>
      </section>
    </main>
  );
}
export function Invitation() {
  const { d, notice } = useWS(),
    [link, setLink] = useState(""),
    [error, setError] = useState(""),
    [role, setRole] = useState("cashier");
  return (
    <>
      <h2>Invite staff</h2>
      {link ? (
        <div className="form">
          <p>
            Send this private link to the invited employee. It works once and
            expires in 24 hours. They choose their own password, then open Lenlu BM
            from Windows Start or use Staff sign-in at bm.lenlu.me/staff.
          </p>
          <label>
            Invitation link
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <button
            className="btn primary"
            onClick={() =>
              navigator.clipboard
                .writeText(link)
                .then(() => notice("Link copied"))
                .catch(() => notice("Select and copy the link"))
            }
          >
            <Copy size={14} /> Copy link
          </button>
          <button type="button" className="btn" onClick={() => {setLink("");setError("");}}>Invite another person</button>
        </div>
      ) : (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await api(
                "/team/invite",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              setLink(location.origin + "/join#" + r.token);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <label>
            Employee email
            <input required type="email" name="email" />
          </label>
          <label>
            Role
            <select
              name="role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              {Object.entries(roleLabels)
                .filter(([k]) => k !== "owner")
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </label>
          {role === "gate" && (
            <label>
              Event access
              <select name="event_id">
                <option value="">All business events</option>
                {d.events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {role === "manager" && (
            <label>
              Department
              <select name="department">
                {["all", "grocery", "events", "business"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <button className="btn primary">Create invitation</button>
        </form>
      )}
    </>
  );
}
export function Branches() {
  const { notice } = useWS(),
    [branches, setBranches] = useState<any[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const load = () =>
    api("/team/branches")
      .then(setBranches)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="card compact pad">
      <h2>Branches</h2>
      <p>
        Each new branch has its own owner login, staff, stock, events, billing
        and customers. Use a different email for each owner.
      </p>
      {branches.map((b) => (
        <div key={b.id} className="listrow">
          <b>{b.name}</b>
          {b.address}
          <small>{b.workspace ? "Separate workspace" : "Directory only"}</small>
        </div>
      ))}
      <form
        className="form mt"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          setBusy(true);
          setError("");
          try {
            await api("/team/branches", payload(form));
            form.reset();
            await load();
            notice("Branch created");
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>New branch</h2>
        <AccountFields branch />
        {error && <p className="error">{error}</p>}
        <button disabled={busy} className="btn primary">
          Create branch
        </button>
      </form>
    </section>
  );
}
export function ReplaceCatalog() {
  const { d, act, close, notice } = useWS(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if ((await pending(d)).length) throw Error("Sync this device first");
          await act("starter", { confirm: d.tenant.id });
          close();
          notice("50 products installed");
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <h2>Replace inventory</h2>
      <p>
        Archive {d.products.length} current products at <b>{d.tenant.name}</b>{" "}
        and install 50 Indian groceries. Receipts and stock history stay on
        file. Finish sales and sync every register first.
      </p>
      <p>
        Each product starts with 24 units, example pre-tax prices and 0% tax.
        Verify before selling.
      </p>
      <a
        className="textbtn"
        target="_blank"
        rel="noreferrer"
        href="/catalog.html"
      >
        Preview products and photo sources ↗
      </a>
      <label className="check">
        <input type="checkbox" required />
        Replace this store’s active inventory
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy} className="btn primary">
        Install 50 products
      </button>
    </form>
  );
}
