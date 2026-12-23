import { netPayments, netTotal, remaining } from "../../shared/returns";
import { hsnReport } from "../../shared/gst";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  ContactRound,
  CreditCard,
  DollarSign,
  Download,
  Hash,
  Layers3,
  ListFilter,
  Monitor,
  ReceiptText,
  ShoppingBag,
  ShoppingBasket,
  ShoppingCart,
  Store,
  Ticket,
  TrendingUp,
  Users,
  Wallet,
  ScanLine,
} from "lucide-react";
import {
  CardHead,
  channelClass,
  channelIcon,
  csv,
  dateLabel,
  Empty,
  Head,
  LinkButton,
  Status,
  Thumb,
  timeLabel,
  useWS,
} from "../ui";
import { money, type Sale } from "../../shared/model";
const day = 86400000,
  colors = ["#df7049", "#494d4d", "#c8bea9"];
const channels = ["Retail POS", "E-commerce", "Events"];
const today = () => {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
};
function linePath(v: number[][]) {
  return v
    .map(([x, y], i) => {
      if (!i) return "M" + x + " " + y;
      const a = v[i - 1],
        prev = v[Math.max(0, i - 2)],
        next = v[Math.min(v.length - 1, i + 1)];
      return (
        "C" +
        (a[0] + (x - prev[0]) / 6) +
        " " +
        (a[1] + (y - prev[1]) / 6) +
        " " +
        (x - (next[0] - a[0]) / 6) +
        " " +
        (y - (next[1] - a[1]) / 6) +
        " " +
        x +
        " " +
        y
      );
    })
    .join(" ");
}
const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
function SeriesChart({
  a,
  b,
  start,
  days,
  group,
}: {
  a: number[];
  b: number[];
  start: number;
  days: number;
  group: string;
}) {
  const [hover, H] = useState<number | null>(null),
    [width, W] = useState(600),
    container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const ob = new ResizeObserver(() => W(Math.max(230, el.clientWidth)));
    ob.observe(el);
    return () => ob.disconnect();
  }, []);
  const bucket = (v: number[]) =>
    group === "Daily"
      ? v
      : v.reduce((arr: number[], val, i) => {
          const n = Math.floor(i / 3);
          arr[n] = (arr[n] || 0) + val;
          return arr;
        }, []);
  const curr = bucket(a),
    prev = bucket(b);
  const hi = Math.max(...curr, ...prev, 10000) / 100;
  const step = Math.pow(10, Math.floor(Math.log10(hi / 4))),
    cap = Math.ceil(hi / (4 * step)) * 4 * step * 100;
  const left = 45,
    right = width - 13,
    top = 15,
    bottom = 176;
  const pt = (s: number[]) =>
    s.map((n, i) => [
      left + (i * (right - left)) / Math.max(1, s.length - 1),
      bottom - ((bottom - top) * n) / cap,
    ]);
  const points = pt(curr),
    p = linePath(points),
    index = hover !== null && hover < curr.length ? hover : null;
  return (
    <div ref={container} className="chartwrap" onMouseLeave={() => H(null)}>
      <svg
        viewBox={"0 0 " + width + " 211"}
        preserveAspectRatio="none"
        role="img"
        aria-label={
          "Revenue for the last " +
          days +
          " days compared with the previous period"
        }
      >
        <defs>
          <linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#e88961" stopOpacity=".28" />
            <stop offset="98%" stopColor="#eda878" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {Array.from({ length: 5 }, (_, i) => {
          const y = top + ((bottom - top) * i) / 4,
            v = (cap * (1 - i / 4)) / 100;
          return (
            <g key={i}>
              <line x1={left} x2={right} y1={y} y2={y} className="gridline" />
              <text x={left - 12} y={y + 4} textAnchor="end">
                {v >= 1000
                  ? money(v / 10, v % 1000 ? 1 : 0) + "k"
                  : money(v * 100, 0)}
              </text>
            </g>
          );
        })}
        <path
          d={p + " L" + right + " " + bottom + " L" + left + " " + bottom + "Z"}
          fill="url(#revenue-fill)"
        />
        <path
          d={linePath(pt(prev))}
          stroke="#abb0a9"
          strokeDasharray="5 6"
          strokeWidth="2"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={p}
          stroke="#dc6b43"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
        {points.map(([x, y], i) => (
          <g key={i}>
            {(i === 0 ||
              i === points.length - 1 ||
              (i % Math.ceil(points.length / 8) === 0 &&
                points.length - i > Math.ceil(points.length / 12))) && (
              <text
                x={x}
                y={202}
                textAnchor={
                  i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"
                }
              >
                {dateLabel(
                  new Date(
                    start + i * (group === "Daily" ? 1 : 3) * day,
                  ).toISOString(),
                )}
              </text>
            )}
            <rect
              x={x - (right - left) / (Math.max(1, points.length - 1) * 2)}
              y={0}
              width={(right - left) / Math.max(1, points.length - 1)}
              height={bottom + 6}
              fill="transparent"
              onMouseEnter={() => H(i)}
              onTouchStart={() => H(i)}
            />
          </g>
        ))}
        {index !== null && (
          <g pointerEvents="none">
            <line
              x1={points[index][0]}
              x2={points[index][0]}
              y1={top}
              y2={bottom}
              stroke="#de805f"
              strokeDasharray="3 4"
            />
            <circle
              cx={points[index][0]}
              cy={points[index][1]}
              r={4.5}
              fill="#dc6b43"
              stroke="white"
              strokeWidth="2"
            />
            <rect
              x={Math.max(left, Math.min(right - 70, points[index][0] - 34))}
              y={Math.max(0, points[index][1] - 30)}
              width="70"
              height="22"
              rx="5"
              fill="#333832"
            />
            <text
              x={
                Math.max(left, Math.min(right - 70, points[index][0] - 34)) + 35
              }
              y={Math.max(0, points[index][1] - 30) + 15}
              textAnchor="middle"
              style={{ fill: "white" }}
            >
              {money(curr[index], 0)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
function Spark({
  values,
  color,
  id,
}: {
  values: number[];
  color: string;
  id: number;
}) {
  const hi = Math.max(...values, 1),
    lo = Math.min(...values),
    p = linePath(
      values.map((v, i) => [
        (i * 68) / (values.length - 1),
        28 - ((v - lo) / Math.max(1, hi - lo)) * 23,
      ]),
    );
  return (
    <svg viewBox="0 0 70 33" className="spark" aria-hidden="true">
      <defs>
        <linearGradient id={"sp" + id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".19" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={p + "L68 33H0Z"} fill={"url(#sp" + id + ")"} />
      <path
        d={p}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
function metrics(rows: Sale[]) {
  const rev = sum(rows.map(netTotal));
  return [
    rev,
    rows.length,
    rows.length ? rev / rows.length : 0,
    new Set(rows.map((x) => x.customer_id).filter(Boolean)).size,
  ];
}
export function Transactions({
  rows,
  full = false,
}: {
  rows: Sale[];
  full?: boolean;
}) {
  const { inspect } = useWS();
  return rows.length ? (
    <div className="scrolltable">
      <table className={"tx-table " + (full ? "full" : "")}>
        <thead>
          <tr>
            <th>Transaction</th>
            {full && <th>Customer</th>}
            <th>Channel</th>
            <th>Status</th>
            <th className="right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const Ic = channelIcon(s.channel);
            return (
              <tr
                key={s.id}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") inspect(s.id);
                }}
                onClick={() => inspect(s.id)}
              >
                <td>
                  <div className="idcell">
                    <span className={"channelicon " + channelClass(s.channel)}>
                      <Ic size={16} />
                    </span>
                    <div>
                      <b>#{s.reference}</b>
                      <small>
                        {full ? dateLabel(s.created_at) + " · " : ""}
                        {timeLabel(s.created_at)}
                      </small>
                    </div>
                  </div>
                </td>
                {full && <td>{s.customer}</td>}
                <td>{s.channel}</td>
                <td>
                  <Status s={s.status} />
                </td>
                <td className="right num">
                  {money(s.total)}
                  {s.status !== "Refunded" && !!s.refundTotal && (
                    <small>Net {money(netTotal(s))}</small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>No transactions in this period.</Empty>
  );
}
function Period({ days, set }: { days: number; set: (d: number) => void }) {
  return (
    <label className="selectbtn">
      <CalendarDays size={15} />
      <select
        aria-label="Date range"
        value={days}
        onChange={(e) => set(Number(e.target.value))}
      >
        {[7, 14, 30].map((d) => (
          <option key={d} value={d}>
            Last {d} days
          </option>
        ))}
      </select>
      <ChevronDown size={13} />
    </label>
  );
}
export function Dashboard() {
  const { d, go } = useWS(),
    [days, D] = useState(7),
    [group, G] = useState("Daily"),
    [channel, C] = useState("All channels");
  const start = today() - (days - 1) * day;
  const rows = d.sales.filter(
    (s) =>
      s.status !== "Refunded" &&
      (channel === "All channels" || s.channel === channel),
  );
  const cur = rows.filter((s) => +new Date(s.created_at) >= start),
    prev = rows.filter(
      (s) =>
        +new Date(s.created_at) < start &&
        +new Date(s.created_at) >= start - days * day,
    );
  function series(r: Sale[], at: number) {
    const buckets = Array.from({ length: days }, () => [] as Sale[]);
    for (const s of r)
      buckets[
        Math.min(
          days - 1,
          Math.max(0, Math.floor((+new Date(s.created_at) - at) / day)),
        )
      ].push(s);
    return buckets.map(metrics);
  }
  const now = metrics(cur),
    prior = metrics(prev),
    daily = series(cur, start),
    previous = series(prev, start - days * day);
  const titles = [
      "Total revenue",
      "Transactions",
      "Avg. order value",
      "Active customers",
    ],
    icons = [Wallet, ReceiptText, ShoppingBag, Users],
    tints = ["peach", "purple", "sage", "blue"],
    ink = ["#da764d", "#9c86b9", "#6e9c7a", "#7998b8"];
  const salesByChannel = channels.map((c) =>
    sum(cur.filter((s) => s.channel === c).map(netTotal)),
  );
  const products = d.products
    .map((p) => ({
      p,
      qty: sum(
        cur.flatMap((s) =>
          remaining(s)
            .filter((l) => l.product_id === p.id)
            .map((l) => l.qty),
        ),
      ),
    }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 4);
  let offset = 0;
  return (
    <>
      <Head
        title="Business overview"
        sub="A real-time snapshot of your commerce operations."
        live={navigator.onLine}
      >
        <Period days={days} set={D} />
        <button
          className="btn primary"
          onClick={() => go("Point of sale")}
          disabled={!d.tenant.features.retail}
        >
          <ScanLine size={16} />
          Open POS
        </button>
      </Head>
      <div className="kpis">
        {titles.map((s, i) => {
          const I = icons[i],
            delta = prior[i] ? ((now[i] - prior[i]) / prior[i]) * 100 : 0;
          return (
            <section className="kpicard" key={s}>
              <div className="kpih">
                <span className={"metricicon " + tints[i]}>
                  <I size={16} />
                </span>
                <span>{s}</span>
              </div>
              <div className="kpiv">
                <strong>
                  {i === 0 || i === 2 ? money(now[i]) : now[i].toLocaleString()}
                </strong>
                <Spark id={i} color={ink[i]} values={daily.map((m) => m[i])} />
              </div>
              <div className="kpif">
                <span className={"delta " + (delta < 0 ? "down" : "")}>
                  {delta < 0 ? (
                    <ArrowDownRight size={12} />
                  ) : (
                    <ArrowUpRight size={12} />
                  )}{" "}
                  {Math.abs(delta).toFixed(1)}%
                </span>
                <span>vs. prior period</span>
              </div>
            </section>
          );
        })}
      </div>
      <div className="dashgrid">
        <section className="card revenue">
          <CardHead title="Revenue overview" sub="Sales performance over time">
            <label className="selectbtn mini">
              <select
                aria-label="Chart interval"
                value={group}
                onChange={(e) => G(e.target.value)}
              >
                <option>Daily</option>
                <option>3-day</option>
              </select>
              <ChevronDown size={12} />
            </label>
          </CardHead>
          <div className="chartlegend">
            <span>
              <i className="solidline" />
              This period
            </span>
            <span>
              <i className="dashline" />
              Previous period
            </span>
          </div>
          <SeriesChart
            a={daily.map((v) => v[0])}
            b={previous.map((v) => v[0])}
            start={start}
            days={days}
            group={group}
          />
        </section>
        <section className="card channels">
          <CardHead title="Sales by channel" sub="Revenue distribution" />
          <div className="donutwhole">
            <div className="donut">
              <svg
                viewBox="0 0 156 156"
                role="img"
                aria-label="Revenue breakdown by sales channel"
              >
                <circle
                  cx={78}
                  cy={78}
                  r={64}
                  fill="none"
                  stroke="var(--thin)"
                  strokeWidth={18}
                />
                {salesByChannel.map((n, i) => {
                  const part = now[0] ? (n / now[0]) * 100 : 0,
                    from = offset;
                  offset += part;
                  return (
                    <circle
                      key={i}
                      cx={78}
                      cy={78}
                      r={64}
                      fill="none"
                      pathLength="100"
                      stroke={colors[i]}
                      strokeWidth={18}
                      strokeDasharray={
                        Math.max(0, part - 1) +
                        " " +
                        (100 - Math.max(0, part - 1))
                      }
                      strokeDashoffset={-from}
                      transform="rotate(-90 78 78)"
                    />
                  );
                })}
              </svg>
              <div>
                <small>Total sales</small>
                <b>
                  {now[0] >= 100000
                    ? money(now[0] / 1000, 1) + "k"
                    : money(now[0], 0)}
                </b>
              </div>
            </div>
          </div>
          <div className="channellist">
            {channels.map((s, i) => (
              <button
                className={channel === s ? "selected" : ""}
                key={s}
                title={"Filter " + s}
                onClick={() => C(channel === s ? "All channels" : s)}
              >
                <i style={{ background: colors[i] }} />
                <span>{s}</span>
                <b>
                  {now[0] ? ((salesByChannel[i] / now[0]) * 100).toFixed(1) : 0}
                  %
                </b>
              </button>
            ))}
          </div>
        </section>
        <section className="card recent">
          <CardHead
            title="Recent transactions"
            sub="Latest activity across your channels"
          >
            <LinkButton onClick={() => go("Reports")}>View all</LinkButton>
          </CardHead>
          <Transactions rows={cur.slice(0, 5)} />
        </section>
        <section className="card top">
          <CardHead title="Top products" sub="Best sellers by units sold">
            <button
              className="squarelink"
              aria-label="View inventory"
              onClick={() => go("Inventory")}
            >
              <ArrowUpRight size={16} />
            </button>
          </CardHead>
          <div className="toplist">
            {products.map(({ p, qty }, i) => (
              <div key={p.id}>
                <span className="rank">{String(i + 1).padStart(2, "0")}</span>
                <Thumb p={p} />
                <div>
                  <b>{p.name}</b>
                  <small>{p.category}</small>
                </div>
                <span className="sold">
                  {qty.toLocaleString()}
                  <small>sold</small>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
export function Reports() {
  const { d } = useWS(),
    [days, D] = useState(7),
    [filter, F] = useState(""),
    [pg, P] = useState(0),
    [tab, T] = useState("Transactions");
  const rows = d.sales.filter(
      (s) => +new Date(s.created_at) >= today() - (days - 1) * day,
    ),
    found = rows.filter((s) =>
      (s.reference + s.customer + s.channel + s.status)
        .toLowerCase()
        .includes(filter.toLowerCase()),
    );
  const clean = rows.filter((r) => r.status !== "Refunded"),
    total = metrics(clean),
    daily = d.sales.filter(
      (s) => +new Date(s.created_at) >= today() && s.status !== "Refunded",
    );
  const totalBy = (key: (s: Sale) => string) =>
    Object.entries(
      clean.reduce((m: Record<string, number>, r) => {
        m[key(r)] = (m[key(r)] || 0) + netTotal(r);
        return m;
      }, {}),
    ).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <Head
        title="Reports"
        sub="Sales, cashier performance and register reconciliation."
      >
        <Period days={days} set={D} />
        <button
          className="btn"
          onClick={() =>
            csv("sales-report.csv", [
              [
                "Transaction",
                "Date",
                "Channel",
                "Customer",
                "Status",
                "Original (INR)",
                "Returned (INR)",
                "Net (INR)",
              ],
              ...found.map((s) => [
                s.reference,
                s.created_at,
                s.channel,
                s.customer,
                s.status,
                s.total / 100,
                (s.total - netTotal(s)) / 100,
                netTotal(s) / 100,
              ]),
            ])
          }
        >
          <Download size={15} />
          Export CSV
        </button>
        <button
          className="btn"
          disabled={!clean.length}
          title="Completed sales for this period, grouped by HSN or SAC and tax rate"
          onClick={() =>
            csv("hsn-summary.csv", [
              [
                "HSN / SAC",
                "Tax rate (%)",
                "Taxable (INR)",
                "Tax (INR)",
                "Total (INR)",
              ],
              ...hsnReport(clean).map((r) => [
                r.code,
                (r.rate / 100).toFixed(2),
                (r.taxable / 100).toFixed(2),
                (r.tax / 100).toFixed(2),
                (r.total / 100).toFixed(2),
              ]),
            ])
          }
        >
          <Download size={15} />
          HSN summary CSV
        </button>
        {d.itemReturns && (
          <button
            className="btn"
            disabled={!rows.some((s) => s.credits?.length || s.debits?.length)}
            onClick={() =>
              csv("invoice-notes.csv", [
                [
                  "Invoice",
                  "Type",
                  "Note",
                  "Issued (UTC)",
                  "Taxable (INR)",
                  "Tax (INR)",
                  "Total (INR)",
                  "Replacement invoice",
                  "Reason",
                ],
                ...rows.flatMap((s) => [
                  ...(s.credits || []).map((c) => [
                    s.reference,
                    "Credit",
                    c.reference,
                    c.created_at,
                    ((c.total - c.tax) / 100).toFixed(2),
                    (c.tax / 100).toFixed(2),
                    (c.total / 100).toFixed(2),
                    c.replacement || "",
                    "",
                  ]),
                  ...(s.debits || []).map((c) => [
                    s.reference,
                    "Debit",
                    c.reference,
                    c.created_at,
                    (c.taxable / 100).toFixed(2),
                    (c.tax / 100).toFixed(2),
                    (c.total / 100).toFixed(2),
                    "",
                    c.reason,
                  ]),
                ]),
              ])
            }
          >
            <Download size={15} />
            Invoice notes CSV
          </button>
        )}
      </Head>
      <div className="tabs">
        {["Transactions", "Performance", "Z-report"].map((s) => (
          <button
            key={s}
            className={s === tab ? "on" : ""}
            onClick={() => T(s)}
          >
            {s}
          </button>
        ))}
      </div>
      {tab === "Transactions" ? (
        <section className="card">
          <CardHead
            title="Transaction history"
            sub={found.length + " transactions"}
          >
            <input
              placeholder="Search transactions…"
              value={filter}
              onChange={(e) => {
                F(e.target.value);
                P(0);
              }}
            />
          </CardHead>
          <Transactions rows={found.slice(pg * 25, pg * 25 + 25)} full />
          <div className="pager">
            <button className="btn" disabled={!pg} onClick={() => P(pg - 1)}>
              <ChevronLeft size={14} />
              Previous
            </button>
            <span>
              Page {pg + 1} of {Math.max(1, Math.ceil(found.length / 25))}
            </span>
            <button
              className="btn"
              disabled={(pg + 1) * 25 >= found.length}
              onClick={() => P(pg + 1)}
            >
              Next
              <ChevronRight size={14} />
            </button>
          </div>
        </section>
      ) : tab === "Performance" ? (
        <div className="twocol">
          <section className="card">
            <CardHead
              title="Cashier performance"
              sub="Revenue in the selected period"
            />
            {totalBy((s) => s.cashier).map(([k, n]) => (
              <div className="listrow" key={k}>
                <b>{k}</b>
                <span>{money(n)}</span>
              </div>
            ))}
          </section>
          <section className="card">
            <CardHead
              title="Revenue by store hour"
              sub="Local time · darker cells indicate higher sales"
            />
            <div className="heatmap">
              {Array.from({ length: 24 }, (_, h) => {
                const n = sum(
                  clean
                    .filter((s) => new Date(s.created_at).getHours() === h)
                    .map(netTotal),
                );
                return (
                  <div
                    key={h}
                    style={{
                      background:
                        "rgba(223,112,73," +
                        Math.min(0.9, 0.07 + (n / Math.max(total[0], 1)) * 6) +
                        ")",
                    }}
                    title={money(n)}
                  >
                    {h}:00<small>{money(n, 0)}</small>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        <ZReport rows={daily} />
      )}
    </>
  );
}
function ZReport({ rows }: { rows: Sale[] }) {
  const { d } = useWS();
  const [count, C] = useState("");
  const expected = sum(
    rows.flatMap((s) =>
      netPayments(s)
        .filter((p) => p.method === "Cash")
        .map((p) => p.amount),
    ),
  );
  return (
    <section className="card compact">
      <CardHead
        title="End-of-day reconciliation"
        sub={new Date().toLocaleDateString("en-US", { dateStyle: "long" })}
      />
      {["Cash", "Card", "UPI", "Wallet", "Store credit"].map((k) => (
        <div className="listrow" key={k}>
          <span>{k}</span>
          <b>
            {money(
              sum(
                rows.flatMap((s) =>
                  netPayments(s)
                    .filter((p) => p.method === k)
                    .map((p) => p.amount),
                ),
              ),
            )}
          </b>
        </div>
      ))}
      <div className="form pad">
        <label>
          Counted cash ({d.tenant.brand.currency || "INR"})
          <input
            type="number"
            min="0"
            step=".01"
            value={count}
            onChange={(e) => C(e.target.value)}
          />
        </label>
        {count && (
          <div>
            Register variance{" "}
            <b>{money(Math.round(Number(count) * 100) - expected)}</b>
          </div>
        )}
        <button
          className="btn"
          onClick={() =>
            csv("z-report.csv", [
              [
                "Business date",
                "Transactions",
                "Expected cash",
                "Counted cash",
                "Variance",
              ],
              [
                new Date().toLocaleDateString(),
                rows.length,
                expected / 100,
                count,
                count ? Number(count) - expected / 100 : "",
              ],
            ])
          }
        >
          <Download size={15} />
          Download reconciliation
        </button>
      </div>
    </section>
  );
}
