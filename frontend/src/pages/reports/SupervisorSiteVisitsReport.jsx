import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertCircle, FiArrowLeft, FiClock, FiMapPin, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import { PeriodPicker, PersonPicker, Pill, Table } from "./reportParts";
import { usePeriod } from "./reportUtils";
import BrandLoader from "../../components/BrandLoader";
import "./ReportsHub.css";
import "./SupervisorReport.css";

// Reports > Supervisor site visits (/admin/reports/supervisor-site-visits): every site visit a
// supervisor made in the staff app - punch in / out, distance from the site, notes, photos and the
// GPS points saved every 15 minutes. Filter by period and supervisor; click a row for the detail.
// API: GET /api/supervisor-site-visits?from=&to=[&supervisor_id=], GET /api/supervisor-site-visits/:id
// (VIEW_SUPERVISOR_SITE_VISIT; admin has it).

const STATUS = { OPEN: ["Open", "info"], CLOSED: ["Closed", "ok"], AUTO_CLOSED: ["Auto closed", "warn"] };
const POINT = { PUNCH_IN: "Punch in", TRACK: "Location", PUNCH_OUT: "Punch out" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The server's IST wall-clock "YYYY-MM-DD HH:MM:SS", shown as written.
function istParts(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v || "");
  return m ? { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5] } : null;
}
const time = (v) => {
  const p = istParts(v);
  if (!p) return "—";
  return `${p.h % 12 || 12}:${String(p.mi).padStart(2, "0")} ${p.h < 12 ? "AM" : "PM"}`;
};
const date = (v) => {
  const p = istParts(v);
  return p ? `${String(p.d).padStart(2, "0")} ${MONTHS[p.mo - 1]} ${p.y}` : "—";
};
const minutes = (a, b) => {
  const pa = istParts(a);
  const pb = istParts(b);
  if (!pa || !pb) return null;
  return Math.max(0, Math.round((Date.UTC(pb.y, pb.mo - 1, pb.d, pb.h, pb.mi) - Date.UTC(pa.y, pa.mo - 1, pa.d, pa.h, pa.mi)) / 60000));
};
const duration = (a, b) => {
  const m = minutes(a, b);
  if (m === null) return "—";
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
const distance = (v) => (v.distance_m === null ? "No site location" : v.distance_m >= 1000 ? `${(v.distance_m / 1000).toFixed(1)} km` : `${v.distance_m} m`);
const mapLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

// A photo streamed from the API with the login token.
function AuthPhoto({ path, onOpen }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true;
    let made = null;
    apiFetch(path)
      .then(async (res) => {
        if (!res?.ok) return;
        made = URL.createObjectURL(await res.blob());
        if (alive) setUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path]);
  if (!url) return <span className="ssv-photo ssv-photo-loading" />;
  return <img src={url} alt="Site visit" className="ssv-photo" onClick={() => onOpen(url)} />;
}

function VisitDetail({ id, onClose }) {
  const [visit, setVisit] = useState(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(null);
  useEffect(() => {
    let alive = true;
    apiFetch(`/api/supervisor-site-visits/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!alive) return;
        if (!res?.ok) setError(body?.error || "Could not load the site visit");
        else setVisit(body.visit);
      })
      .catch(() => alive && setError("Could not load the site visit"));
    return () => { alive = false; };
  }, [id]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && (zoom ? setZoom(null) : onClose());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom, onClose]);

  const team = visit ? [...(visit.team_present_names || []).map((t) => t.name), ...(visit.team_other ? [visit.team_other] : [])].join(", ") : "";
  return (
    <div className="ssv-overlay" onClick={onClose}>
      <aside className="ssv-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Site visit">
        <button type="button" className="ssv-close" onClick={onClose} aria-label="Close"><FiX /></button>
        {error && <div className="rp-error">{error}</div>}
        {!visit && !error && <BrandLoader label="Loading" />}
        {visit && (
          <>
            <h3>{visit.site_name || visit.company_name}</h3>
            <p className="rh-sub">{visit.company_name}{visit.city ? ` · ${visit.city}` : ""}{visit.job_code ? ` · ${visit.job_code}` : ""}</p>
            <dl className="ssv-dl">
              <dt>Supervisor</dt><dd>{visit.supervisor.name}</dd>
              <dt>Date</dt><dd>{date(visit.punch_in_at)}</dd>
              <dt>Time</dt><dd>{time(visit.punch_in_at)} – {visit.punch_out_at ? time(visit.punch_out_at) : "open"} ({duration(visit.punch_in_at, visit.punch_out_at)})</dd>
              <dt>Status</dt><dd><Pill map={STATUS} value={visit.status} /></dd>
              <dt>Distance</dt><dd>{distance(visit)}{visit.away_from_site ? " · Away from site" : ""}</dd>
              <dt>Quality check</dt><dd>{visit.quality_check || "—"}</dd>
              <dt>Customer concern</dt><dd>{visit.customer_concern || "—"}</dd>
              <dt>Team present</dt><dd>{team || "—"}</dd>
              <dt>Note</dt><dd>{visit.note || "—"}</dd>
            </dl>
            <h4>Photos ({visit.photos.length})</h4>
            {visit.photos.length ? (
              <div className="ssv-photos">{visit.photos.map((p) => <AuthPhoto key={p.id} path={p.path} onOpen={setZoom} />)}</div>
            ) : <div className="rp-empty">No photos</div>}
            <h4>Route ({visit.points.length} points)</h4>
            <Table
              head={["Time", "Point", "Accuracy", "Map"]}
              rows={visit.points.map((p) => [
                time(p.captured_at),
                POINT[p.type] || p.type,
                p.accuracy_m ? `±${Math.round(p.accuracy_m)} m` : "—",
                <a key="m" href={mapLink(p.latitude, p.longitude)} target="_blank" rel="noreferrer">Open map</a>,
              ])}
              empty="No GPS points"
            />
          </>
        )}
      </aside>
      {zoom && (
        <div className="ssv-zoom" onClick={(e) => { e.stopPropagation(); setZoom(null); }}>
          <img src={zoom} alt="Site visit" />
        </div>
      )}
    </div>
  );
}

export default function SupervisorSiteVisitsReport() {
  const navigate = useNavigate();
  const period = usePeriod();
  const { from, to } = period;
  const [person, setPerson] = useState(null);
  const [people, setPeople] = useState([]);
  // The last answer, with the query it answered: loading while it is not this query's.
  const [result, setResult] = useState({ query: null, visits: null, error: "" });
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    apiFetch("/api/supervisor-site-visits/supervisors")
      .then(async (res) => res?.ok && setPeople((await safeJson(res))?.supervisors || []))
      .catch(() => {});
  }, []);

  const query = `?from=${from}&to=${to}${person ? `&supervisor_id=${encodeURIComponent(person)}` : ""}`;
  useEffect(() => {
    let live = true;
    apiFetch(`/api/supervisor-site-visits${query}`)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!live) return;
        if (!res?.ok) setResult((r) => ({ query, visits: r.visits, error: body?.error || "Could not load the site visits" }));
        else setResult({ query, visits: body.visits || [], error: "" });
      })
      .catch(() => live && setResult((r) => ({ query, visits: r.visits, error: "Could not load the site visits" })));
    return () => { live = false; };
  }, [query]);
  const { visits, error } = result;
  const loading = result.query !== query;

  const q = search.trim().toLowerCase();
  const shown = (visits || []).filter((v) => !q || [v.site_name, v.company_name, v.city, v.supervisor?.name, v.job_code].some((x) => String(x || "").toLowerCase().includes(q)));
  const totalMin = shown.reduce((s, v) => s + (minutes(v.punch_in_at, v.punch_out_at) || 0), 0);
  const strip = [
    [FiMapPin, "#4f46e5", shown.length, "site visits"],
    [FiUsers, "#0d9488", new Set(shown.map((v) => v.supervisor.id)).size, "supervisors"],
    [FiClock, "#16a34a", `${Math.floor(totalMin / 60)} h ${totalMin % 60} min`, "time on site"],
    [FiAlertCircle, "#e11d48", shown.filter((v) => v.away_from_site).length, "away from site (over 500 m)"],
  ];

  return (
    <div className="rh-page rp-page sv-page">
      <div className="rh-head rp-head">
        <div>
          <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
            <FiArrowLeft aria-hidden="true" /> All reports
          </button>
          <h2>Supervisor site visits</h2>
          <p className="rh-sub">{period.label} · punch in / out, distance from the site, notes, photos and GPS route</p>
        </div>
      </div>

      <div className="rp-toolbar">
        <PeriodPicker period={period} />
        <PersonPicker people={people} value={person} allLabel="All supervisors" onChange={(id) => setPerson(id)} />
        <label className="rp-search">
          <FiSearch aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search site, customer, supervisor…" aria-label="Search" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
        </label>
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !visits ? (
        <BrandLoader label="Loading report" />
      ) : visits ? (
        <>
          <div className="sv-strip">
            {strip.map(([Icon, color, value, label]) => (
              <div key={label} className="sv-strip-item" style={{ "--c": color }}>
                <span className="sv-strip-ico">{Icon && <Icon />}</span>
                <span><b>{value}</b><small>{label}</small></span>
              </div>
            ))}
          </div>
          <Table
            head={["Date", "Supervisor", "Site", "Punch in", "Punch out", "Time on site", "Distance", "Photos", "GPS points", "Status", ""]}
            num={[7, 8]}
            rows={shown.map((v) => [
              date(v.punch_in_at),
              v.supervisor.name,
              <span key="s"><b>{v.site_name || v.company_name}</b><br /><small>{v.company_name}{v.city ? ` · ${v.city}` : ""}</small></span>,
              time(v.punch_in_at),
              v.punch_out_at ? time(v.punch_out_at) : "—",
              duration(v.punch_in_at, v.punch_out_at),
              <span key="d" className={v.away_from_site ? "ssv-away" : ""}>{distance(v)}</span>,
              v.photo_count,
              v.point_count,
              <Pill key="p" map={STATUS} value={v.status} />,
              <button key="o" type="button" className="ssv-open" onClick={() => setOpenId(v.id)}>View</button>,
            ])}
            empty="No site visits in this period"
          />
        </>
      ) : null}

      {openId && <VisitDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
