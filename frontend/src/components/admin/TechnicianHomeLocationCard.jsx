import { useState } from "react";
import { apiFetch, safeJson } from "../../api";

// Users > Technician home location (admin only): see and set a technician's saved home location,
// for someone who cannot set it from the app themselves. The home is the start point of every shift
// (see the technician app's Shift screen). A change applies from the technician's next shift.
// API: GET/PUT /api/shifts/home-location/:technicianId.

// Pulls "lat, lng" out of what admin pastes: a plain "12.93, 77.57", a Google Maps URL with @lat,lng
// or q=lat,lng, etc. Returns null when nothing usable is found.
function parseLatLng(text) {
  const s = String(text || "").trim();
  if (!s) return null;
  const at = s.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  const q = s.match(/[?&](?:q|query|ll)=(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/);
  const plain = s.match(/^\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
  const m = at || q || plain;
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export default function TechnicianHomeLocationCard({ technicians = [] }) {
  const [techId, setTechId] = useState("");
  const [home, setHome] = useState(null); // current saved home, or null
  const [loading, setLoading] = useState(false);
  const [paste, setPaste] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function loadHome(id) {
    setHome(null);
    setLat(""); setLng(""); setAddress(""); setPaste("");
    setError(""); setSaved(false);
    if (!id) return;
    setLoading(true);
    try {
      const res = await apiFetch(`/api/shifts/home-location/${id}`);
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load the home location");
      if (data.homeLocation) {
        setHome(data.homeLocation);
        setLat(String(data.homeLocation.latitude));
        setLng(String(data.homeLocation.longitude));
        setAddress(data.homeLocation.address || "");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function onPick(id) {
    setTechId(id);
    loadHome(id);
  }

  function applyPaste() {
    const p = parseLatLng(paste);
    if (!p) { setError("Could not read a location from that. Paste a Google Maps link or \"lat, lng\"."); return; }
    setLat(String(p.lat));
    setLng(String(p.lng));
    setError("");
  }

  async function save() {
    setError(""); setSaved(false);
    const latN = Number(lat);
    const lngN = Number(lng);
    if (!Number.isFinite(latN) || Math.abs(latN) > 90 || !Number.isFinite(lngN) || Math.abs(lngN) > 180) {
      setError("Enter valid coordinates (latitude -90..90, longitude -180..180), or paste a Maps link above.");
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch(`/api/shifts/home-location/${techId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: latN, longitude: lngN, address: address.trim() || null }),
      });
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not save the home location");
      setHome(data.homeLocation);
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const coords = lat && lng ? `${lat}, ${lng}` : "";

  return (
    <div className="team-card">
      <div className="team-card-header">
        <div>
          <div className="team-card-title">Technician Home Location</div>
          <div className="team-card-subtitle">
            Set a technician&apos;s home — the start point of every shift. The change applies from their next shift.
          </div>
        </div>
      </div>

      <div className="team-form">
        <label className="team-field">
          <span>Technician *</span>
          <select value={techId} onChange={(e) => onPick(e.target.value)}>
            <option value="">Select technician</option>
            {technicians.map((t) => (
              <option key={t.id} value={t.id}>{t.name || `ID ${t.id}`}</option>
            ))}
          </select>
        </label>

        {techId && (
          <>
            <div className="team-field">
              <span>Current home</span>
              <div>
                {loading ? "Loading…" : home ? (
                  <>
                    {home.address ? <div>{home.address}</div> : null}
                    <div>
                      {Number(home.latitude).toFixed(6)}, {Number(home.longitude).toFixed(6)}{" "}
                      <a href={`https://www.google.com/maps/search/?api=1&query=${home.latitude},${home.longitude}`} target="_blank" rel="noreferrer">View on map</a>
                    </div>
                  </>
                ) : "Not set yet"}
              </div>
            </div>

            <label className="team-field">
              <span>Paste a Google Maps link or &quot;lat, lng&quot;</span>
              <input
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                onBlur={applyPaste}
                placeholder="https://maps.google.com/…  or  12.930579, 77.578374"
              />
            </label>

            <label className="team-field">
              <span>Latitude *</span>
              <input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value.replace(/[^\d.-]/g, ""))} placeholder="12.930579" />
            </label>
            <label className="team-field">
              <span>Longitude *</span>
              <input inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value.replace(/[^\d.-]/g, ""))} placeholder="77.578374" />
            </label>
            <label className="team-field">
              <span>Address (optional)</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="For display only" maxLength={500} />
            </label>

            {coords && (
              <div className="team-field">
                <span>Preview</span>
                <div>
                  <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords)}`} target="_blank" rel="noreferrer">
                    Check {coords} on the map
                  </a>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {error && <div className="team-error" role="alert">{error}</div>}
      {saved && <div className="team-error" style={{ color: "#166534", background: "#dcfce7", borderColor: "#86efac" }}>Home location saved. It applies from the technician&apos;s next shift.</div>}

      {techId && (
        <div className="team-form-actions">
          <button onClick={save} disabled={saving}>
            {saving ? "Saving…" : home ? "Update Home Location" : "Set Home Location"}
          </button>
        </div>
      )}
    </div>
  );
}
