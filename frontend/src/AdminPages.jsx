import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Clock3,
  Database,
  KeyRound,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  Sprout,
  Users,
} from "lucide-react";
import { api } from "./api.js";
import { cropCatalog } from "./cropCatalog.js";
import { AnimatedNumber } from "./Motion.jsx";
import "./admin-pages.css";

const SoilHealthFertilizerPanel = lazy(() => import("./SoilHealthFertilizerPanel.jsx"));

function requestError(error) {
  const detail = error.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter(Boolean).join(" ");
  return "The request failed. Please try again.";
}

function PageIntro({ eyebrow, title, description, icon: Icon }) {
  return (
    <header className="admin-page-intro">
      {Icon ? (
        <div className="admin-page-intro-row">
          <div className="admin-page-intro-copy">
            <span>{eyebrow}</span>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
          <span className="admin-page-intro-icon"><Icon size={24} /></span>
        </div>
      ) : (
        <>
          <span>{eyebrow}</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </>
      )}
    </header>
  );
}

function AdminPageShell({ children }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.section
      className="admin-page admin-page--premium"
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.34, ease: "easeOut" }}
    >
      {children}
    </motion.section>
  );
}

function useAdminAnalyticsData() {
  const [analytics, setAnalytics] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.get("/admin/analytics")
      .then(({ data }) => {
        if (!active) return;
        setAnalytics(data);
        setLastUpdated(new Date());
      })
      .catch((requestErrorValue) => {
        if (active) setError(requestError(requestErrorValue));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshVersion]);

  return {
    analytics,
    error,
    loading,
    lastUpdated,
    refresh: () => setRefreshVersion((version) => version + 1),
  };
}

function AdminMetricCard({ icon: Icon, label, value, note, ratio, index }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.article
      className="admin-metric-card"
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.38, delay: reduceMotion ? 0 : index * 0.06 }}
      whileHover={reduceMotion ? undefined : { y: -4 }}
    >
      <div className="admin-metric-card-top">
        <span>{label}</span>
        <span className="admin-metric-icon"><Icon size={19} /></span>
      </div>
      <strong><AnimatedNumber value={value} /></strong>
      <small>{note}</small>
      {ratio !== undefined && (
        <div className="admin-metric-progress" role="progressbar" aria-valuenow={ratio} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${ratio}%` }} />
        </div>
      )}
    </motion.article>
  );
}

const ADMIN_ACTIVITY_SERIES = [
  { key: "user_registrations", label: "Accounts", color: "#527653" },
  { key: "predictions", label: "Predictions", color: "#b58b43" },
];

function ActivityTrendChart({ monthlyActivity, loading, onRefresh }) {
  const reduceMotion = useReducedMotion();
  const [visibleSeries, setVisibleSeries] = useState(() => new Set(ADMIN_ACTIVITY_SERIES.map(({ key }) => key)));
  const width = 720;
  const height = 270;
  const plot = { left: 48, right: 16, top: 20, bottom: 46 };
  const plotWidth = width - plot.left - plot.right;
  const plotHeight = height - plot.top - plot.bottom;
  const maximum = Math.max(
    1,
    ...monthlyActivity.flatMap((month) =>
      ADMIN_ACTIVITY_SERIES.map(({ key }) => month[key] || 0)
    )
  );
  const pointFor = (index, value) => ({
    x: plot.left + (monthlyActivity.length > 1 ? (plotWidth * index) / (monthlyActivity.length - 1) : plotWidth / 2),
    y: plot.top + plotHeight - (value / maximum) * plotHeight,
  });
  const toggleSeries = (key) => {
    setVisibleSeries((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const formatMonth = (value) => new Intl.DateTimeFormat(undefined, {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  }).format(new Date(`${value}-01T00:00:00Z`));
  const hasActivity = monthlyActivity.some((month) =>
    ADMIN_ACTIVITY_SERIES.some(({ key }) => month[key] > 0)
  );

  return (
    <section className="admin-panel admin-chart-panel">
      <div className="admin-panel-heading">
        <div>
          <span className="admin-eyebrow">DATABASE ACTIVITY · LAST 12 MONTHS</span>
          <h2>Accounts and predictions</h2>
          <p>Monthly totals from saved account and recommendation records.</p>
        </div>
        <button className="admin-icon-button" type="button" onClick={onRefresh} disabled={loading} aria-label="Refresh analytics">
          <RefreshCw size={17} className={loading ? "admin-spinner" : ""} />
        </button>
      </div>
      <div className="admin-chart-legend" aria-label="Toggle chart series">
        {ADMIN_ACTIVITY_SERIES.map((series) => (
          <button
            type="button"
            key={series.key}
            className={visibleSeries.has(series.key) ? "is-visible" : ""}
            aria-pressed={visibleSeries.has(series.key)}
            onClick={() => toggleSeries(series.key)}
          >
            <i style={{ backgroundColor: series.color }} />
            {series.label}
          </button>
        ))}
      </div>
      {hasActivity ? (
        <div className="admin-chart-scroll">
          <svg
            className="admin-activity-chart"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Monthly account registrations and crop prediction totals"
          >
            {[0, 0.5, 1].map((fraction) => {
              const y = plot.top + plotHeight * fraction;
              return (
                <g key={fraction}>
                  <line x1={plot.left} y1={y} x2={width - plot.right} y2={y} className="admin-chart-grid-line" />
                  <text x={plot.left - 10} y={y + 4} textAnchor="end" className="admin-chart-axis-label">
                    {Math.round(maximum * (1 - fraction))}
                  </text>
                </g>
              );
            })}
            {ADMIN_ACTIVITY_SERIES.filter(({ key }) => visibleSeries.has(key)).map((series) => {
              const points = monthlyActivity.map((month, index) => pointFor(index, month[series.key] || 0));
              return (
                <g key={series.key}>
                  <motion.polyline
                    points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
                    fill="none"
                    stroke={series.color}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={reduceMotion ? false : { pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: reduceMotion ? 0 : 0.8, ease: "easeOut" }}
                  />
                  {points.map(({ x, y }, index) => (
                    <circle
                      key={monthlyActivity[index].month}
                      cx={x}
                      cy={y}
                      r="4"
                      fill={series.color}
                      tabIndex="0"
                    >
                      <title>{`${formatMonth(monthlyActivity[index].month)} · ${series.label}: ${monthlyActivity[index][series.key]}`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}
            {monthlyActivity.map((month, index) => {
              const point = pointFor(index, 0);
              return (
                <text
                  key={month.month}
                  x={point.x}
                  y={height - 13}
                  textAnchor="middle"
                  className="admin-chart-axis-label"
                >
                  {formatMonth(month.month)}
                </text>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="admin-chart-empty">
          <BarChart3 size={23} />
          <span>No registrations or predictions were recorded in this period.</span>
        </div>
      )}
    </section>
  );
}

function RecentAccountsWidget({ accounts }) {
  return (
    <section className="admin-panel admin-widget">
      <div className="admin-panel-heading">
        <div>
          <span className="admin-eyebrow">ACCOUNT ACTIVITY</span>
          <h2>Recent registrations</h2>
        </div>
        <Users size={20} className="admin-widget-heading-icon" />
      </div>
      {accounts.length ? (
        <ul className="admin-recent-list">
          {accounts.map((account) => (
            <li key={account.id}>
              <span className={`admin-account-avatar ${account.is_active ? "" : "is-inactive"}`}>
                {(account.full_name || account.email).slice(0, 1).toUpperCase()}
              </span>
              <span className="admin-recent-account-details">
                <strong>{account.full_name || account.email}</strong>
                <small>{account.email}</small>
                <small className="admin-account-created"><Clock3 size={12} />{new Date(account.created_at).toLocaleDateString()}</small>
              </span>
              <span className={`admin-role-badge role-${account.role.toLowerCase()}`}>{account.role}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="admin-widget-empty">No registered accounts yet.</p>
      )}
    </section>
  );
}

function TopCropsWidget({ crops }) {
  const maximum = Math.max(1, ...crops.map(({ count }) => count));
  return (
    <section className="admin-panel admin-widget">
      <div className="admin-panel-heading">
        <div>
          <span className="admin-eyebrow">SAVED RECOMMENDATIONS</span>
          <h2>Top recommended crops</h2>
        </div>
        <Sprout size={20} className="admin-widget-heading-icon" />
      </div>
      {crops.length ? (
        <ol className="admin-crop-ranking">
          {crops.map((item, index) => (
            <li key={item.crop}>
              <span className="admin-crop-rank">{String(index + 1).padStart(2, "0")}</span>
              <span className="admin-crop-rank-main">
                <span><strong>{item.crop}</strong><b>{item.count.toLocaleString()}</b></span>
                <i><span style={{ width: `${(item.count / maximum) * 100}%` }} /></i>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="admin-widget-empty">No saved crop predictions yet.</p>
      )}
    </section>
  );
}

function SystemStatusWidget({ status, lastUpdated }) {
  return (
    <section className="admin-panel admin-system-status">
      <div className="admin-system-status-icon"><Database size={19} /></div>
      <div>
        <span className="admin-eyebrow">SYSTEM STATUS</span>
        <strong><i />Database {status}</strong>
        <small>
          {lastUpdated
            ? `Verified ${lastUpdated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
            : "Status returned by the live analytics query"}
        </small>
      </div>
    </section>
  );
}

function AnalyticsMetricCards({ analytics }) {
  const activeRate = analytics.total_users
    ? Math.round((analytics.active_users / analytics.total_users) * 100)
    : 0;
  const inactiveAccounts = Math.max(0, analytics.total_users - analytics.active_users);
  const metrics = [
    { label: "Registered accounts", value: analytics.total_users, note: `${inactiveAccounts} inactive`, icon: Users },
    { label: "Active accounts", value: analytics.active_users, note: `${activeRate}% of registered accounts`, icon: Activity, ratio: activeRate },
    { label: "Administrators", value: analytics.total_admins, note: "Privileged accounts", icon: Shield },
    { label: "Crop predictions", value: analytics.total_predictions, note: "Saved across all accounts", icon: BarChart3 },
  ];
  return (
    <div className="admin-metric-grid">
      {metrics.map((metric, index) => <AdminMetricCard key={metric.label} {...metric} index={index} />)}
    </div>
  );
}

export function AdminDashboardPage({ onNavigate }) {
  const { analytics, error, loading, lastUpdated, refresh } = useAdminAnalyticsData();
  return (
    <AdminPageShell>
      <PageIntro
        eyebrow="FIELDWISE ADMINISTRATION"
        title="Admin dashboard"
        description="Manage Fieldwise accounts and review system-wide activity."
        icon={Shield}
      />
      {error && <p className="admin-notice is-error" role="alert">{error}</p>}
      {!analytics && loading && <p className="admin-loading" role="status">Loading administration analytics…</p>}
      {analytics && (
        <>
          <AnalyticsMetricCards analytics={analytics} />
          <div className="admin-dashboard-grid">
            <ActivityTrendChart
              monthlyActivity={analytics.monthly_activity}
              loading={loading}
              onRefresh={refresh}
            />
            <div className="admin-widget-column">
              <SystemStatusWidget status={analytics.database_status} lastUpdated={lastUpdated} />
              <RecentAccountsWidget accounts={analytics.recent_accounts} />
            </div>
            <TopCropsWidget crops={analytics.top_crops} />
          </div>
        </>
      )}
      <div className="admin-quick-actions">
        <button className="button button-dark" type="button" onClick={() => onNavigate("adminUsers")}>
          <Users size={17} />Manage users<ArrowRight size={16} />
        </button>
        <button className="button button-outline" type="button" onClick={() => onNavigate("adminAdmins")}>
          <Shield size={17} />Manage administrators
        </button>
        <button className="button button-outline" type="button" onClick={() => onNavigate("adminAnalytics")}>
          <BarChart3 size={17} />View analytics
        </button>
      </div>
      <p className="admin-security-note">
        Public registration creates USER accounts only. Administrators are assigned from this protected area.
      </p>
    </AdminPageShell>
  );
}

const blankAccount = {
  full_name: "",
  email: "",
  phone_number: "",
  state: "",
  district: "",
  password: "",
  confirm_password: "",
  role: "USER",
};

export function AdminUserManagementPage({ listRole, currentUserId }) {
  const [accounts, setAccounts] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [accountForm, setAccountForm] = useState(blankAccount);
  const [editing, setEditing] = useState(null);
  const [resetDetails, setResetDetails] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.get("/admin/users", {
      params: {
        limit: pageSize,
        offset,
        ...(query ? { q: query } : {}),
        ...(listRole ? { role: listRole } : {}),
      },
    })
      .then(({ data }) => {
        if (active) {
          setAccounts(data.users);
          setTotal(data.total);
        }
      })
      .catch((requestErrorValue) => {
        if (active) setError(requestError(requestErrorValue));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [listRole, offset, query, refreshVersion]);

  const pageTitle = listRole === "ADMIN" ? "Admin management" : "User management";
  const pageDescription = listRole === "ADMIN"
    ? "Review and manage administrator accounts. Keep at least one active administrator."
    : "Create and manage USER accounts. Role and account status changes revoke existing sessions.";

  async function createAccount(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (accountForm.password !== accountForm.confirm_password) {
      setError("Passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      const { confirm_password: _confirmPassword, ...payload } = accountForm;
      await api.post("/admin/users", payload);
      setAccountForm(blankAccount);
      setNotice("Account created successfully.");
      setOffset(0);
      setQuery("");
      setQueryInput("");
      setRefreshVersion((version) => version + 1);
    } catch (requestErrorValue) {
      setError(requestError(requestErrorValue));
    } finally {
      setSaving(false);
    }
  }

  async function saveAccount(event) {
    event.preventDefault();
    if (!editing) return;
    setError("");
    setNotice("");
    setSaving(true);
    const payload = {
      email: editing.email,
      full_name: editing.full_name,
      phone_number: editing.phone_number,
      state: editing.state,
      district: editing.district,
      role: editing.role,
      is_active: editing.is_active,
    };
    try {
      await api.patch(`/admin/users/${editing.id}`, payload);
      setEditing(null);
      setNotice("Account updated. Changed roles and account status require the account holder to sign in again.");
      setRefreshVersion((version) => version + 1);
    } catch (requestErrorValue) {
      setError(requestError(requestErrorValue));
    } finally {
      setSaving(false);
    }
  }

  async function initiatePasswordReset(user) {
    setError("");
    setNotice("");
    try {
      const { data } = await api.post(`/admin/users/${user.id}/password-reset`);
      setResetDetails({
        ...data,
        email: user.email,
        link: `${window.location.origin}/reset-password?token=${encodeURIComponent(data.token)}`,
      });
    } catch (requestErrorValue) {
      setError(requestError(requestErrorValue));
    }
  }

  const pageNumber = Math.floor(offset / pageSize) + 1;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <AdminPageShell>
      <PageIntro
        eyebrow="SECURE ACCOUNT CONTROL"
        title={pageTitle}
        description={pageDescription}
        icon={listRole === "ADMIN" ? Shield : Users}
      />
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {error && <p className="admin-notice is-error" role="alert">{error}</p>}

      <section className="admin-panel" aria-labelledby="create-account-title">
        <h2 id="create-account-title">Create an account</h2>
        <p>Passwords are hashed by the server. New accounts are active; role is assigned by an admin.</p>
        <form className="admin-account-form" onSubmit={createAccount}>
          <label>Full name<input required maxLength={120} value={accountForm.full_name} onChange={(event) => setAccountForm({ ...accountForm, full_name: event.target.value })} /></label>
          <label>Email address<input required type="email" maxLength={254} autoComplete="email" value={accountForm.email} onChange={(event) => setAccountForm({ ...accountForm, email: event.target.value })} /></label>
          <label>Mobile number<input required type="tel" maxLength={32} autoComplete="tel" value={accountForm.phone_number} onChange={(event) => setAccountForm({ ...accountForm, phone_number: event.target.value })} /></label>
          <label>State<input required maxLength={100} value={accountForm.state} onChange={(event) => setAccountForm({ ...accountForm, state: event.target.value })} /></label>
          <label>District<input required maxLength={100} value={accountForm.district} onChange={(event) => setAccountForm({ ...accountForm, district: event.target.value })} /></label>
          <label>Role<select value={accountForm.role} onChange={(event) => setAccountForm({ ...accountForm, role: event.target.value })}><option value="USER">USER</option><option value="ADMIN">ADMIN</option></select></label>
          <label>Password<input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={accountForm.password} onChange={(event) => setAccountForm({ ...accountForm, password: event.target.value })} /></label>
          <label>Confirm password<input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={accountForm.confirm_password} onChange={(event) => setAccountForm({ ...accountForm, confirm_password: event.target.value })} /></label>
          <button className="button button-dark admin-submit" type="submit" disabled={saving}>
            {saving ? <LoaderCircle className="admin-spinner" size={17} /> : <Users size={17} />}
            {saving ? "Creating…" : "Create account"}
          </button>
        </form>
      </section>

      <section className="admin-panel admin-list-panel" aria-labelledby="accounts-title">
        <div className="admin-list-heading">
          <div><h2 id="accounts-title">Registered accounts</h2><p>{total} account{total === 1 ? "" : "s"}</p></div>
          <form className="admin-search" onSubmit={(event) => { event.preventDefault(); setOffset(0); setQuery(queryInput.trim()); }}>
            <Search size={17} />
            <input aria-label="Search users by name or email" placeholder="Search name or email" value={queryInput} onChange={(event) => setQueryInput(event.target.value)} />
            <button type="submit">Search</button>
          </form>
        </div>
        {loading && <p className="admin-loading" role="status">Loading accounts…</p>}
        {!loading && accounts.length === 0 && <p className="admin-empty">No accounts match this search.</p>}
        {!loading && accounts.length > 0 && (
          <div className="admin-table-wrap">
            <table className="admin-account-table">
              <thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.id}>
                    <td><strong>{account.full_name || "Name not provided"}</strong><small>{account.email}</small><small>{account.phone_number || "No mobile number"} · {[account.district, account.state].filter(Boolean).join(", ")}</small></td>
                    <td><span className={`admin-role-badge role-${account.role.toLowerCase()}`}>{account.role}</span></td>
                    <td><span className={`admin-status ${account.is_active ? "is-active" : "is-inactive"}`}>{account.is_active ? "Active" : "Inactive"}</span></td>
                    <td>{new Date(account.created_at).toLocaleDateString()}</td>
                    <td className="admin-row-actions">
                      <button type="button" aria-label={`Edit ${account.email}`} onClick={() => { setError(""); setEditing({ ...account }); }}><Pencil size={13} />Edit</button>
                      <button type="button" aria-label={`Reset password for ${account.email}`} onClick={() => initiatePasswordReset(account)}><KeyRound size={13} />Reset password</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > pageSize && (
          <div className="admin-pagination">
            <span>Page {pageNumber} of {lastPage}</span>
            <div>
              <button type="button" aria-label="Previous page" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - pageSize))}><ChevronLeft size={17} /></button>
              <button type="button" aria-label="Next page" disabled={offset + pageSize >= total || loading} onClick={() => setOffset(offset + pageSize)}><ChevronRight size={17} /></button>
            </div>
          </div>
        )}
      </section>

      {editing && (
        <div className="admin-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(null); }}>
          <form className="admin-modal admin-edit-form" role="dialog" aria-modal="true" aria-labelledby="edit-account-title" onSubmit={saveAccount}>
            <h2 id="edit-account-title">Edit account</h2>
            <p>{editing.email}{editing.id === currentUserId ? " · Your own role and status cannot be changed." : ""}</p>
            <label>Full name<input maxLength={120} value={editing.full_name || ""} onChange={(event) => setEditing({ ...editing, full_name: event.target.value })} /></label>
            <label>Email address<input required type="email" maxLength={254} value={editing.email} onChange={(event) => setEditing({ ...editing, email: event.target.value })} /></label>
            <label>Mobile number<input required type="tel" maxLength={32} value={editing.phone_number || ""} onChange={(event) => setEditing({ ...editing, phone_number: event.target.value })} /></label>
            <label>State<input maxLength={100} value={editing.state || ""} onChange={(event) => setEditing({ ...editing, state: event.target.value })} /></label>
            <label>District<input maxLength={100} value={editing.district || ""} onChange={(event) => setEditing({ ...editing, district: event.target.value })} /></label>
            <label>Role<select disabled={editing.id === currentUserId} value={editing.role} onChange={(event) => setEditing({ ...editing, role: event.target.value })}><option value="USER">USER</option><option value="ADMIN">ADMIN</option></select></label>
            <label className="admin-active-toggle"><input type="checkbox" disabled={editing.id === currentUserId} checked={editing.is_active} onChange={(event) => setEditing({ ...editing, is_active: event.target.checked })} />Account active</label>
            <div className="admin-modal-actions">
              <button className="button button-outline" type="button" onClick={() => setEditing(null)}>Cancel</button>
              <button className="button button-dark" type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        </div>
      )}

      {resetDetails && (
        <div className="admin-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setResetDetails(null); }}>
          <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="reset-token-title">
            <h2 id="reset-token-title">One-time password reset</h2>
            <p>Share this link with <strong>{resetDetails.email}</strong> through a trusted channel. It expires at {new Date(resetDetails.expires_at).toLocaleString()} and can be used once.</p>
            <label>Reset link<input readOnly value={resetDetails.link} onFocus={(event) => event.target.select()} /></label>
            <div className="admin-modal-actions">
              <button className="button button-outline" type="button" onClick={() => setResetDetails(null)}>Close</button>
              <button className="button button-dark" type="button" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(resetDetails.link);
                  setNotice("Password reset link copied.");
                } catch {
                  setError("Could not copy the reset link. Select and copy it manually.");
                }
              }}><Clipboard size={16} />Copy link</button>
            </div>
          </div>
        </div>
      )}
    </AdminPageShell>
  );
}

export function AdminAnalyticsPage() {
  const { analytics, error, loading, lastUpdated, refresh } = useAdminAnalyticsData();
  return (
    <AdminPageShell>
      <PageIntro
        eyebrow="SYSTEM OVERVIEW"
        title="Analytics"
        description="Review account growth, saved recommendations, and system status using live Fieldwise records."
        icon={BarChart3}
      />
      {error && <p className="admin-notice is-error" role="alert">{error}</p>}
      {!analytics && loading && <p className="admin-loading" role="status">Loading system analytics…</p>}
      {analytics && (
        <>
          <AnalyticsMetricCards analytics={analytics} />
          <ActivityTrendChart
            monthlyActivity={analytics.monthly_activity}
            loading={loading}
            onRefresh={refresh}
          />
          <div className="admin-analytics-widgets">
            <TopCropsWidget crops={analytics.top_crops} />
            <RecentAccountsWidget accounts={analytics.recent_accounts} />
            <SystemStatusWidget status={analytics.database_status} lastUpdated={lastUpdated} />
          </div>
          <p className="admin-security-note">
            Analytics aggregate database records. Individual soil measurements remain protected by user-scoped APIs.
          </p>
        </>
      )}
    </AdminPageShell>
  );
}

export function AdminCropManagementPage() {
  return <CropCatalogPage adminMode title="Crop management" eyebrow="MODEL CATALOG" description="Review the crops currently represented in the recommendation catalog. Crop classes are bundled with the prediction model and are not editable as account records." />;
}

export function CropLibraryPage() {
  return <CropCatalogPage title="Crop library" eyebrow="FIELDWISE CROP LIBRARY" description="Explore the crops represented in Fieldwise recommendations." />;
}

function CropCatalogPage({ title, eyebrow, description, adminMode = false }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("All");
  const types = useMemo(() => ["All", ...new Set(cropCatalog.map((crop) => crop.type))], []);
  const visibleCrops = cropCatalog.filter((crop) => {
    const matchesType = type === "All" || type === crop.type;
    const matchesQuery = !query || `${crop.name} ${crop.type} ${crop.description}`.toLowerCase().includes(query.toLowerCase());
    return matchesType && matchesQuery;
  });

  const content = (
    <>
      <PageIntro
        eyebrow={eyebrow}
        title={title}
        description={description}
        icon={adminMode ? Sprout : undefined}
      />
      <div className="crop-catalog-tools">
        <label><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search crops" aria-label="Search crops" /></label>
        <select value={type} onChange={(event) => setType(event.target.value)} aria-label="Filter by crop type">{types.map((item) => <option key={item}>{item}</option>)}</select>
      </div>
      <div className="crop-catalog-grid">
        {visibleCrops.map((crop) => <article className="crop-catalog-card" key={crop.id}>
          <span><Sprout size={17} />{crop.type}</span>
          <h2>{crop.name}</h2>
          <p>{crop.description}</p>
          <small>Typical season · {crop.season}</small>
        </article>)}
        {visibleCrops.length === 0 && <p className="admin-empty">No crops match this search.</p>}
      </div>
    </>
  );
  return adminMode
    ? <AdminPageShell>{content}</AdminPageShell>
    : <section className="admin-page">{content}</section>;
}

export function WeatherPage({ onOpenRecommendation }) {
  return (
    <section className="admin-page">
      <PageIntro eyebrow="FIELD CONDITIONS" title="Weather inputs" description="Fieldwise uses location and optional current weather inputs as context for crop recommendations." />
      <div className="admin-panel">
        <h2>Use weather in a recommendation</h2>
        <p>Choose your field location, fetch current conditions, and review the values before submitting. Daily rainfall forecasts are kept separate from seasonal rainfall measurements.</p>
        <button className="button button-dark" type="button" onClick={onOpenRecommendation}>Open crop recommendation<ArrowRight size={16} /></button>
      </div>
    </section>
  );
}

export function FertilizerRecommendationsPage({ loadSoilHealth, onSaveArea, onOpenHistory }) {
  const [latestResult, setLatestResult] = useState(undefined);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api.get("/history", { params: { limit: 1, offset: 0 } })
      .then(({ data }) => { if (active) setLatestResult(data.items?.[0] || null); })
      .catch((requestErrorValue) => { if (active) setError(requestError(requestErrorValue)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <section className="admin-page">
      <PageIntro eyebrow="SOIL HEALTH" title="Fertilizer recommendations" description="Review evidence-limited soil guidance for your latest saved crop prediction." />
      {loading && <p className="admin-loading" role="status">Loading your latest prediction…</p>}
      {error && <p className="admin-notice is-error" role="alert">{error}</p>}
      {!loading && !error && latestResult === null && (
        <div className="admin-panel"><h2>No saved prediction yet</h2><p>Make a crop recommendation first. Soil health guidance is based on values saved with a prediction.</p><button className="button button-dark" type="button" onClick={onOpenHistory}>View prediction history<ArrowRight size={16} /></button></div>
      )}
      {latestResult && <Suspense fallback={<p className="admin-loading" role="status">Loading soil health recommendations…</p>}>
        <SoilHealthFertilizerPanel
          result={latestResult}
          onSaveArea={onSaveArea}
          loadSoilHealth={loadSoilHealth}
          formatError={requestError}
        />
      </Suspense>}
    </section>
  );
}

export function PasswordResetPage({ onNavigate, onResetSuccess }) {
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get("token") || "");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  async function resetPassword(event) {
    event.preventDefault();
    setError("");
    if (password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      await api.post("/auth/password-reset", { token, new_password: password });
      setSuccess(true);
    } catch (requestErrorValue) {
      setError(requestError(requestErrorValue));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="password-reset-page">
      <section className="password-reset-card">
        <span className="reset-logo"><Shield size={23} /></span>
        <p className="admin-eyebrow">FIELDWISE ACCOUNT SECURITY</p>
        <h1>Set a new password</h1>
        {success ? (
          <div className="password-reset-success" role="status"><Check size={18} /><p>Password updated. You can now sign in with your new password.</p><button className="button button-dark" type="button" onClick={onResetSuccess}>Go to login</button></div>
        ) : (
          <form onSubmit={resetPassword}>
            {error && <p className="admin-notice is-error" role="alert">{error}</p>}
            <label>One-time reset token<input required minLength={32} maxLength={128} value={token} onChange={(event) => setToken(event.target.value)} /></label>
            <label>New password<input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            <label>Confirm new password<input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
            <button className="button button-dark" type="submit" disabled={loading}>{loading ? <LoaderCircle className="admin-spinner" size={17} /> : null}{loading ? "Updating…" : "Update password"}</button>
            <button className="reset-login-link" type="button" onClick={() => onNavigate("login")}>Back to login</button>
          </form>
        )}
      </section>
    </main>
  );
}
