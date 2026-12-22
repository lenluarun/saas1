import "./owner.css";
import { useState, useEffect } from "react";
import QRCode from "qrcode";
import { api, forget } from "../offline";
export default function Security() {
  const [data, set] = useState<any>(),
    [qr, Q] = useState(""),
    [codes, C] = useState<string[]>([]),
    [err, E] = useState("");
  const load = () =>
    api("/security")
      .then(set)
      .catch((e) => E(e.message));
  useEffect(() => {
    if (!["/forgot", "/reset"].includes(location.pathname)) void load();
  }, []);
  const reset = location.pathname === "/reset",
    forgot = location.pathname === "/forgot";
  const [sent, S] = useState(false);
  async function run(path: string, body: any) {
    E("");
    try {
      const result = await api(path, body);
      if (path === "/auth/forgot") S(true);
      else if (path === "/security/enroll")
        Q(await QRCode.toDataURL(result.uri));
      else if (path === "/security/verify") {
        Q("");
        C(result.codes);
        await forget();
      } else if (path === "/security/revoke" && body.device !== "all") {
        await load();
      } else {
        await forget();
        location.assign("/login");
      }
    } catch (e: any) {
      E(e.message);
    }
  }
  const form = (path: string, label: string, inputs: string[]) => (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(path, Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      {inputs.map((k) => (
        <label key={k}>
          {
            (
              {
                email: "Sign-in email",
                current: "Current password",
                password: "New password · 12 or more characters",
                code: "Six-digit code",
              } as any
            )[k]
          }
          <input
            type={k === "email" ? "email" : k === "code" ? "text" : "password"}
            name={k}
            minLength={k === "password" ? 12 : undefined}
            required
          />
        </label>
      ))}
      {reset && (
        <input type="hidden" name="token" value={location.hash.slice(1)} />
      )}
      <button className="btn primary">{label}</button>
    </form>
  );
  return (
    <div className="bm-security">
      {!location.pathname.startsWith("/owner") && (
        <a href={forgot || reset ? "/login" : "/staff"}>← Lenlu BM</a>
      )}
      <h2>{reset || forgot ? "Reset password" : "Account security"}</h2>
      {err && (
        <p role="alert" className="error">
          {err}
        </p>
      )}
      {sent ? (
        <p>
          If your address is registered, check your inbox for a 15-minute reset
          link.
        </p>
      ) : forgot ? (
        form("/auth/forgot", "Send reset link", ["email"])
      ) : reset ? (
        form("/auth/reset", "Reset password", ["password"])
      ) : codes.length ? (
        <section>
          <h3>Save these single-use recovery codes privately</h3>
          <pre>{codes.join("\n")}</pre>
          <a href="/login">Sign in again</a>
        </section>
      ) : !data ? (
        <a href="/login">Sign in</a>
      ) : (
        <>
          <p>{data.email}</p>
          <section>
            <h3>Two-factor authentication</h3>
            {data.enabled ? (
              <p>Authenticator enabled</p>
            ) : qr ? (
              <>
                <img
                  width="200"
                  src={qr}
                  alt="Scan with your private authenticator app"
                />
                {form("/security/verify", "Enable and sign out all devices", [
                  "current",
                  "code",
                ])}
              </>
            ) : (
              form("/security/enroll", "Set up authenticator", ["current"])
            )}
          </section>
          <section>
            <h3>Change password</h3>
            {form("/security/password", "Save and sign out everywhere", [
              "current",
              "password",
            ])}
          </section>
          <section>
            <h3>Active sessions</h3>
            {data.devices.map((d: any) => (
              <p key={d.device}>
                Last seen {new Date(d.seen).toLocaleString()}{" "}
                <button
                  className="btn"
                  onClick={() => run("/security/revoke", { device: d.device })}
                >
                  Revoke
                </button>
              </p>
            ))}
            <button
              className="btn"
              onClick={() => run("/security/revoke", { device: "all" })}
            >
              Sign out everywhere
            </button>
          </section>
          <section>
            <h3>Recent sign-ins</h3>
            {data.history.map((r: any, i: number) => (
              <p key={i}>
                {new Date(r.created_at).toLocaleString()} ·{" "}
                {r.success ? "Signed in" : "Failed"}{" "}
                {r.unusual ? "· New network or browser" : ""}
                <br />
                <small>{r.agent}</small>
              </p>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
