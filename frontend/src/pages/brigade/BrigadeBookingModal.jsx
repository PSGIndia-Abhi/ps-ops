import { useEffect, useMemo, useState } from "react";
import { FiEdit2, FiRotateCcw } from "react-icons/fi";
import CreateContactModal from "../../components/CreateContactModal";
import AssignWorkOrderModal from "../../components/AssignWorkOrderModal";
import StatusAlertModal from "../../components/StatusAlertModal";
import {
  brigadeRequest,
  flatNumberError,
  formatDate,
  formatInr,
  isValidFlatNumber,
  statusLabel,
  rankFlatPos,
  uploadPoFile,
} from "./brigadeShared";
import PoFiles from "./PoFiles";
import FilterSelect from "../../components/FilterSelect";
import "./brigade.css";
import BrandLoader from "../../components/BrandLoader";

// Brigade booking, in two steps.
//  Booking (no forFlat, or a booked flat to prefill): Property, flat number + BHK, the
//    services Brigade asked for, Requested by, Client PO (+ files), Notes. Prices come
//    from the price master (GST, PO amounts and balances are handled in the PO section).
//    "Save to Pending" (POST /api/brigade/flat-requests) - no visit date or team.
//  Schedule & assign (forFlat = a pending flat, with request_id): the flat and its
//    services are fixed at the top; visit dates + team -> "Create jobs"
//    (POST /api/brigade/bookings), at the prices saved when it was booked.
// Right: live summary and what is still missing.
// presetPo: a PO number - the form was opened from that PO ("+ Book flat" in the PO section);
// the Client PO is fixed to it.
export default function BrigadeBookingModal({ isOpen, onClose, onCreated, forFlat = null, presetPo = null }) {
  const isServicesStep = Boolean(forFlat?.request_id); // scheduling a pending flat
  // The prices saved with the pending flat (Brigade's order), used instead of today's master.
  const requestPrices = useMemo(
    () => Object.fromEntries((forFlat?.services || []).filter((x) => x.price !== null && x.price !== undefined).map((x) => [x.sub_service, Number(x.price)])),
    [forFlat]
  );
  const [properties, setProperties] = useState([]);
  const [subServicesAll, setSubServicesAll] = useState([]);
  const [bhkTypes, setBhkTypes] = useState([]); // names from the BHK types master
  const [loadingSetup, setLoadingSetup] = useState(true);
  const [setupError, setSetupError] = useState("");

  const [propertyKey, setPropertyKey] = useState(""); // `${companyId}|${siteId}`
  const [flatInput, setFlatInput] = useState(""); // typed flat number
  const [bhk, setBhk] = useState("");
  const [bhkFromHistory, setBhkFromHistory] = useState(false);
  const [history, setHistory] = useState(null); // GET /api/brigade/flat-history
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [flat, setFlat] = useState(null); // { flat_number, bhk } once priced
  const [flatLookupError, setFlatLookupError] = useState("");
  const [lookingUpFlat, setLookingUpFlat] = useState(false);
  const [prices, setPrices] = useState({}); // sub_service -> price master price | null
  // A price typed for this booking only (the price master is not changed): sub_service -> text.
  const [customPrices, setCustomPrices] = useState({});
  const [editingPrice, setEditingPrice] = useState(null); // the service whose price box is open
  const [servicesReady, setServicesReady] = useState(false); // scheduling: requested services ticked
  const [showUnpriced, setShowUnpriced] = useState(false);

  const [selectedServices, setSelectedServices] = useState([]);
  const [schedules, setSchedules] = useState({}); // sub_service -> { start_date, time }

  const [contacts, setContacts] = useState([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [contactId, setContactId] = useState("");
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [address, setAddress] = useState("");

  const [showAssignModal, setShowAssignModal] = useState(false);
  // New request: schedule + assign the team now (creates the jobs), or save to Pending for later.
  const [planNow, setPlanNow] = useState(true);
  const [team, setTeam] = useState({ supervisorId: null, technicianIds: [] });
  const [people, setPeople] = useState({ supervisors: [], technicians: [] });

  const [po, setPo] = useState({ number: "", source: "", date: "", amount: "" });
  // Client PO: "new" = type a new PO number, "existing" = pick one already in Billing.
  const [poMode, setPoMode] = useState("new");
  const [existingPos, setExistingPos] = useState([]); // GET /api/brigade/pos (every service, any status)
  const [lockedPo, setLockedPo] = useState({}); // details that came from the chosen existing PO
  const [flatPos, setFlatPos] = useState([]); // PO numbers this flat's work is already on, latest first
  const [poTouched, setPoTouched] = useState(false); // the user chose / typed the PO: never replaced
  const [poFiles, setPoFiles] = useState([]); // picked files, uploaded once the booking is saved
  const [notes, setNotes] = useState("");

  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  const today = new Date().toISOString().split("T")[0];
  // A Brigade Executive may book a visit on a past date (work already done or entered late);
  // everyone else books from today on.
  const minVisitDate = localStorage.getItem("role") === "brigade_executive" ? undefined : today;

  /* ---------- setup: services + properties + people for names ---------- */
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    async function load() {
      setLoadingSetup(true);
      setSetupError("");
      try {
        const [meta, props] = await Promise.all([
          brigadeRequest("/api/brigade/meta"),
          brigadeRequest("/api/brigade/properties"),
        ]);
        if (cancelled) return;
        setSubServicesAll(meta?.sub_services || []);
        setBhkTypes(meta?.bhk_types || []);
        setProperties(Array.isArray(props) ? props : []);
        if (forFlat) setPropertyKey(`${forFlat.company_id}|${forFlat.site_id}`);
      } catch (err) {
        if (!cancelled) setSetupError(err.message || "Failed to load Brigade properties");
      } finally {
        if (!cancelled) setLoadingSetup(false);
      }
      // Existing POs for the Client PO dropdown, with what is already on each (all services + pending flats).
      brigadeRequest("/api/brigade/pos")
        .then((rows) => !cancelled && setExistingPos(Array.isArray(rows) ? rows.filter((p) => p.po_number) : []))
        .catch(() => !cancelled && setExistingPos([]));
      // Names for the summary; the team picker loads its own lists.
      try {
        const [sups, techs] = await Promise.all([
          brigadeRequest("/api/users?role=supervisor"),
          brigadeRequest("/api/users?role=technician"),
        ]);
        if (!cancelled) {
          setPeople({
            supervisors: Array.isArray(sups) ? sups : [],
            technicians: Array.isArray(techs) ? techs : [],
          });
        }
      } catch {
        /* names fall back to "#id" */
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const propertyOptions = useMemo(() => {
    const options = [];
    for (const p of properties) {
      if (!p.sites.length) {
        options.push({ key: `${p.id}|`, label: `${p.name} (no site — add one in Companies)`, disabled: true });
        continue;
      }
      for (const s of p.sites) {
        options.push({
          key: `${p.id}|${s.id}`,
          label: p.sites.length > 1 ? `${p.name} – ${s.name}` : p.name,
          property: p,
          site: s,
        });
      }
    }
    return options;
  }, [properties]);

  const selectedOption = propertyOptions.find((o) => o.key === propertyKey) || null;
  const companyId = selectedOption?.property?.id || "";
  const site = selectedOption?.site || null;

  /* ---------- property change: reset flat, load contacts, address ---------- */
  useEffect(() => {
    // Step 2 keeps the flat it was opened for.
    const keep = forFlat && propertyKey === `${forFlat.company_id}|${forFlat.site_id}` ? forFlat : null;
    setFlatInput(keep ? keep.flat_number : "");
    setBhk(keep ? keep.bhk : "");
    setBhkFromHistory(false);
    setHistory(null);
    setFlat(null);
    setFlatLookupError("");
    setPrices({});
    setCustomPrices({});
    setEditingPrice(null);
    setSelectedServices([]);
    setSchedules({});
    setContactId(keep ? keep.contact_id || "" : "");
    setContacts([]);
    if (!site) {
      setAddress("");
      return;
    }
    setAddress(keep?.address || [site.address, site.city, site.state].filter(Boolean).join(", "));

    let cancelled = false;
    setLoadingContacts(true);
    brigadeRequest(`/api/contacts?site_id=${encodeURIComponent(site.id)}`)
      .then((rows) => {
        if (!cancelled) setContacts(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setContacts([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingContacts(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyKey]);

  // Opened from a PO: choose that PO as soon as the PO list is in.
  useEffect(() => {
    if (!presetPo || po.number) return;
    const found = existingPos.find((p) => p.po_number.toLowerCase() === presetPo.toLowerCase());
    if (found) {
      setPoMode("existing");
      pickExistingPo(found.po_number);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetPo, existingPos]);

  /* ---------- flat typed: its history (last BHK + what was done) ---------- */
  const flatNumber = flatInput.trim().toUpperCase();
  const flatValid = isValidFlatNumber(flatNumber);
  const flatError = flatInput ? flatNumberError(flatNumber) : "";

  useEffect(() => {
    setHistory(null);
    if (!companyId || !flatValid) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoadingHistory(true);
      const params = new URLSearchParams({ company_id: companyId, flat_number: flatNumber });
      brigadeRequest(`/api/brigade/flat-history?${params}`)
        .then((data) => {
          if (cancelled) return;
          setHistory(data);
          // Same flat booked before: start from its last BHK (she can change it).
          if (data.last_bhk) {
            setBhk((current) => {
              if (current) return current;
              setBhkFromHistory(true);
              return data.last_bhk;
            });
          }
        })
        .catch(() => {
          if (!cancelled) setHistory(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingHistory(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyId, flatNumber, flatValid]);

  /* ---------- the flat's own PO: chosen by default ---------- */
  const propertyName = selectedOption?.property?.name || "";
  const findsFlatPo = isOpen && !presetPo && !forFlat?.request_id;
  useEffect(() => {
    setFlatPos([]);
    if (!findsFlatPo || !companyId || !flatValid) return undefined;
    // The PO list has flats and properties apart, so each candidate is confirmed from its own services.
    const candidates = existingPos.filter((p) => (p.flats || []).includes(flatNumber) && (p.properties || []).includes(propertyName));
    if (!candidates.length) return undefined;
    let cancelled = false;
    Promise.all(
      candidates.map((p) => brigadeRequest(`/api/brigade/pos/detail?number=${encodeURIComponent(p.po_number)}`).catch(() => null))
    ).then((details) => {
      if (!cancelled) setFlatPos(rankFlatPos(candidates, details, { companyId, propertyName, flatNumber }));
    });
    return () => {
      cancelled = true;
    };
  }, [findsFlatPo, companyId, propertyName, flatNumber, flatValid, existingPos]);

  // Another flat (or none): its PO replaces the one filled in for the last flat.
  useEffect(() => {
    if (!findsFlatPo || poTouched) return;
    if (flatPos.length) {
      setPoMode("existing");
      pickExistingPo(flatPos[0]);
    } else {
      choosePoMode("new");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flatPos, findsFlatPo]);
  const poFromFlat = findsFlatPo && !poTouched && flatPos.length > 0 && po.number === flatPos[0];

  // The Client PO dropdown: this flat's own POs first.
  const poOptions = useMemo(() => {
    const own = new Set(flatPos);
    const row = (p) => ({
      value: p.po_number,
      label: [p.po_number, p.po_date && formatDate(p.po_date)].filter(Boolean).join(" · "),
      hint: [own.has(p.po_number) && "This flat's PO", (p.properties || []).join(", ")].filter(Boolean).join(" · "),
    });
    return [
      { value: "", label: existingPos.length ? "Select a PO" : "No POs yet - create a new one" },
      ...existingPos.filter((p) => own.has(p.po_number)).map(row),
      ...existingPos.filter((p) => !own.has(p.po_number)).map(row),
    ];
  }, [existingPos, flatPos]);

  // service -> { state: "none" | "completed" | "booked", job, last_completed }
  const serviceHistory = useMemo(
    () => Object.fromEntries((history?.services || []).map((s) => [s.sub_service, s])),
    [history]
  );
  const isBlocked = (s) => serviceHistory[s]?.state === "booked";

  // Already-booked services can never stay picked; completed ones start unticked.
  useEffect(() => {
    if (!history) return;
    const done = new Set(
      history.services.filter((s) => s.state !== "none").map((s) => s.sub_service)
    );
    setSelectedServices((prev) => prev.filter((s) => !done.has(s)));
    setSchedules((prev) => Object.fromEntries(Object.entries(prev).filter(([s]) => !done.has(s))));
  }, [history]);

  /* ---------- flat + BHK: every service's price ---------- */
  useEffect(() => {
    setFlat(null);
    setFlatLookupError("");
    setPrices({});
    setCustomPrices({}); // a new flat / BHK starts again from the master prices
    setEditingPrice(null);
    if (!companyId || !flatValid || !bhk || !subServicesAll.length) return;

    let cancelled = false;
    setLookingUpFlat(true);
    const params = new URLSearchParams({
      company_id: companyId,
      flat_number: flatNumber,
      bhk,
      sub_services: subServicesAll.join(","),
    });
    brigadeRequest(`/api/brigade/quote?${params}`)
      .then((data) => {
        if (cancelled) return;
        setFlat(data.flat);
        setPrices(Object.fromEntries(data.lines.map((l) => [l.sub_service, l.price])));
        // Drop any picked service that has no price for this flat.
        setSelectedServices((prev) => prev.filter((s) => data.lines.some((l) => l.sub_service === s && l.price !== null)));
      })
      .catch((err) => {
        if (!cancelled) setFlatLookupError(err.message || "Could not load prices for this flat");
      })
      .finally(() => {
        if (!cancelled) setLookingUpFlat(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, flatNumber, flatValid, bhk, subServicesAll]);

  // Prices come from the price master; a pending flat keeps the prices saved when it was booked.
  // A price typed here (pencil) is for this booking only and wins over both.
  const basePriceOf = (s) => (requestPrices[s] !== undefined ? requestPrices[s] : prices[s]);
  const typedPriceOf = (s) => {
    const v = customPrices[s];
    if (v === undefined || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; // null = not a valid price
  };
  const priceOf = (s) => {
    const typed = typedPriceOf(s);
    return typed === undefined || typed === null ? basePriceOf(s) : typed;
  };
  const isPriceEdited = (s) => {
    const typed = typedPriceOf(s);
    return typed !== undefined && typed !== null && typed !== basePriceOf(s);
  };
  const hasPrice = (s) => basePriceOf(s) !== null && basePriceOf(s) !== undefined;
  // Sent as custom_prices: only the picked services whose typed price differs from the base.
  const customPricesPayload = () => Object.fromEntries(selectedServices.filter(isPriceEdited).map((s) => [s, typedPriceOf(s)]));
  const finishPriceEdit = (s) => {
    setEditingPrice(null);
    // Back to the base price (or emptied): nothing typed any more.
    if (typedPriceOf(s) === undefined || (typedPriceOf(s) !== null && typedPriceOf(s) === basePriceOf(s))) resetPrice(s);
  };
  const resetPrice = (s) => {
    setEditingPrice(null);
    setCustomPrices((p) => {
      const next = { ...p };
      delete next[s];
      return next;
    });
  };
  const anyPriceEdited = selectedServices.some(isPriceEdited);
  const pricedServices = subServicesAll.filter(hasPrice);
  const unpricedServices = subServicesAll.filter((s) => !hasPrice(s));
  const total = selectedServices.reduce((sum, s) => sum + (priceOf(s) || 0), 0);

  // Scheduling a pending flat: tick the services Brigade asked for once the prices are in.
  useEffect(() => {
    if (!isServicesStep || servicesReady || !flat) return;
    const asked = (forFlat.services || []).map((x) => x.sub_service).filter((x) => subServicesAll.includes(x));
    setSelectedServices(asked);
    setSchedules(Object.fromEntries(asked.map((x) => [x, { start_date: "", time: "" }])));
    setServicesReady(true);
  }, [isServicesStep, servicesReady, flat, forFlat, subServicesAll]);

  function toggleService(service) {
    if (!hasPrice(service) || isBlocked(service)) return;
    setSelectedServices((prev) =>
      prev.includes(service) ? prev.filter((s) => s !== service) : [...prev, service]
    );
    setSchedules((prev) => {
      const next = { ...prev };
      if (next[service]) delete next[service];
      else next[service] = { start_date: "", time: "" };
      return next;
    });
  }

  function updateSchedule(service, patch) {
    setSchedules((prev) => ({ ...prev, [service]: { ...(prev[service] || {}), ...patch } }));
  }

  // Same date/time for every picked service.
  function applyFirstScheduleToAll() {
    const first = schedules[selectedServices[0]];
    if (!first) return;
    setSchedules((prev) => {
      const next = { ...prev };
      for (const s of selectedServices) next[s] = { ...first };
      return next;
    });
  }

  const supervisorName = team.supervisorId
    ? people.supervisors.find((u) => String(u.id) === String(team.supervisorId))?.name || `Supervisor #${team.supervisorId}`
    : "";
  const technicianNames = team.technicianIds.map(
    (id) => people.technicians.find((u) => String(u.id) === String(id))?.name || `#${id}`
  );
  const contact = contacts.find((c) => c.id === contactId) || null;

  /* ---------- what is still missing (drives the summary + submit) ---------- */
  const missing = [];
  if (!site) missing.push("Choose the property");
  else if (!flatValid) missing.push("Enter the flat number");
  else if (!bhk) missing.push("Choose the BHK");
  if (!contactId) missing.push("Choose who is requesting");
  const badPrice = selectedServices.find((s) => typedPriceOf(s) === null);
  if (badPrice) missing.push(`Enter a valid price for ${badPrice}`);
  const undated = selectedServices.filter((s) => !schedules[s]?.start_date);
  // Jobs are made when a pending flat is scheduled, or when a new request is scheduled +
  // assigned right away ("Schedule & assign now"); otherwise the request goes to Pending.
  const makesJobs = isServicesStep || planNow;
  if (makesJobs && flat && !selectedServices.length) missing.push("Pick at least one service");
  if (makesJobs) {
    if (undated.length) missing.push(`Set the visit date for ${undated.length === 1 ? undated[0] : `${undated.length} services`}`);
    if (!team.supervisorId) missing.push("Assign a supervisor");
    if (!team.technicianIds.length) missing.push("Assign at least one technician");
  }
  const showPo = !forFlat?.request_id; // a pending flat already carries its PO
  const poAmountInvalid = po.amount !== "" && (!Number.isFinite(Number(po.amount)) || Number(po.amount) < 0);
  if (poAmountInvalid) missing.push("Fix the PO amount");
  // The PO is optional; once a PO number is chosen or typed, its source and amount are required.
  const hasPoNumber = showPo && Boolean(po.number.trim());
  const poMissing = {
    source: hasPoNumber && !po.source.trim(),
    amount: hasPoNumber && po.amount === "",
  };
  if (poMissing.source) missing.push("Enter where the PO comes from");
  if (poMissing.amount) missing.push("Enter the PO amount");
  // Files are kept with the PO, so attaching any needs a PO number by the time the booking is saved.
  if (showPo && poFiles.length && !hasPoNumber) missing.push("Choose or create the Client PO for the attached files");
  // A typed number that is already a PO: point to the dropdown instead of making a second one.
  const typedPoExists =
    poMode === "new" && hasPoNumber && existingPos.some((p) => p.po_number.toLowerCase() === po.number.trim().toLowerCase());

  function choosePoMode(mode) {
    setPoMode(mode);
    setPo({ number: "", source: "", date: "", amount: "" });
    setLockedPo({});
  }

  /** Picks an existing PO: its saved details are filled in and locked; any it lacks must be filled. */
  function pickExistingPo(number) {
    const found = existingPos.find((p) => p.po_number === number);
    if (!found) {
      setPo({ number: "", source: "", date: "", amount: "" });
      setLockedPo({});
      return;
    }
    const amount = found.totals?.po_amount;
    const next = {
      number: found.po_number,
      source: found.po_source || "",
      date: found.po_date || "",
      amount: amount === null || amount === undefined ? "" : String(amount),
    };
    setPo(next);
    setLockedPo({ source: Boolean(next.source), date: Boolean(next.date), amount: next.amount !== "" });
  }

  const stepDone = {
    property: isServicesStep ? Boolean(flat) : Boolean(flatValid && bhk),
    services: selectedServices.length > 0,
    contact: Boolean(contactId),
    schedule: selectedServices.length > 0 && undated.length === 0,
    team: Boolean(team.supervisorId && team.technicianIds.length),
  };

  const clientPo = () => ({
    number: po.number.trim(),
    source: po.source.trim(),
    date: po.date,
    amount: po.amount === "" ? null : Number(po.amount),
  });

  // The picked PO files go up once the booking is saved, against the PO number it was saved with.
  // Returns " · 2 files attached", or a note naming any that failed (the booking itself is saved).
  async function uploadPickedFiles() {
    const number = po.number.trim();
    if (!showPo || !number || !poFiles.length) return "";
    const failed = [];
    for (const file of poFiles) {
      try {
        await uploadPoFile(number, file);
      } catch (err) {
        failed.push(`${file.name} (${err.message})`);
      }
    }
    setPoFiles([]);
    const done = poFiles.length - failed.length;
    if (!failed.length) return ` · ${done} file${done === 1 ? "" : "s"} attached to PO ${number}`;
    return `. ${done ? `${done} file${done === 1 ? "" : "s"} attached, but ` : ""}${failed.length} could not be uploaded: ${failed.join(", ")}. Add ${failed.length === 1 ? "it" : "them"} from Billing → PO ${number}.`;
  }

  // Booking: the flat + the services Brigade asked for go to Pending - no dates or team yet.
  async function saveFlatRequest() {
    setSaving(true);
    try {
      const data = await brigadeRequest("/api/brigade/flat-requests", {
        method: "POST",
        body: JSON.stringify({
          company_id: companyId,
          site_id: site.id,
          flat_number: flatNumber,
          bhk,
          subServices: selectedServices,
          custom_prices: customPricesPayload(),
          contact_id: contactId,
          address: address.trim(),
          client_po: clientPo(),
          notes: notes.trim(),
        }),
      });
      onCreated?.(data);
      const filesNote = await uploadPickedFiles();
      const n = data.services?.length || 0;
      setStatus({
        type: "success",
        message: `Flat ${data.flat_number} saved to Pending${n ? ` with ${n} service${n === 1 ? "" : "s"}` : ""}. Schedule the visit and assign the team from Pending${filesNote}`,
      });
    } catch (err) {
      setStatus({ type: "error", message: err.message || "Failed to save the flat" });
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit() {
    if (missing.length) {
      setStatus({ type: "error", message: `${missing[0]}.` });
      return;
    }
    if (!makesJobs) {
      saveFlatRequest();
      return;
    }
    if (!flat) {
      setStatus({ type: "error", message: flatLookupError || "Prices for this flat are still loading" });
      return;
    }

    const serviceSchedules = {};
    let earliest = "";
    for (const s of selectedServices) {
      const { start_date, time } = schedules[s];
      serviceSchedules[s] = { scheduleType: "single", start_date, end_date: null, time: time || null };
      if (!earliest || start_date < earliest) earliest = start_date;
    }

    setSaving(true);
    try {
      const data = await brigadeRequest("/api/brigade/bookings", {
        method: "POST",
        body: JSON.stringify({
          request_id: forFlat?.request_id || undefined,
          company_id: companyId,
          site_id: site.id,
          flat_number: flat.flat_number,
          bhk: flat.bhk,
          subServices: selectedServices,
          custom_prices: customPricesPayload(),
          contact_id: contactId,
          address: address.trim(),
          start_date: earliest,
          serviceSchedules,
          supervisor_id: team.supervisorId,
          technician_ids: team.technicianIds,
          client_po: showPo ? clientPo() : undefined,
          notes: notes.trim(),
        }),
      });
      onCreated?.(data);
      const filesNote = await uploadPickedFiles();
      setStatus({
        type: "success",
        message: `${data.jobs?.length || selectedServices.length} job${(data.jobs?.length || selectedServices.length) === 1 ? "" : "s"} created for flat ${flat.flat_number}${filesNote}`,
      });
    } catch (err) {
      setStatus({ type: "error", message: err.message || "Failed to create booking" });
    } finally {
      setSaving(false);
    }
  }

  if (!isOpen) return null;

  const historyCounts = history
    ? {
        completed: history.services.filter((s) => s.state === "completed").length,
        booked: history.services.filter((s) => s.state === "booked").length,
      }
    : null;

  // Section numbers for the step being shown.
  const order = isServicesStep
    ? ["services", "schedule", "team", "notes"]
    : planNow
      ? ["property", "services", "contact", "schedule", "team", "po", "notes"]
      : ["property", "services", "contact", "po", "notes"];
  const num = (key) => order.indexOf(key) + 1;

  /* ---------- render ---------- */
  return (
    <div className="bgm-overlay">
      <div className="bgm-modal" role="dialog" aria-modal="true" aria-labelledby="bgm-title">
        <div className="bgm-header">
          <div>
            <h3 id="bgm-title">
              {isServicesStep ? `Schedule & assign · Flat ${forFlat.flat_number}` : presetPo ? `Book a flat on PO ${presetPo}` : "New Request"}
            </h3>
            <p>
              {isServicesStep
                ? "Set the visit date and team for the services Brigade asked for — this creates the jobs"
                : planNow
                  ? "Flat, services, visit date, team and the PO - this creates the jobs."
                  : "Flat, the services Brigade asked for and the PO. It goes to Pending; the visit date and team are set later."}
            </p>
          </div>
          <button type="button" className="bgm-close" onClick={onClose} aria-label="Close" disabled={saving}>
            ×
          </button>
        </div>

        <div className="bgm-content">
          <div className="bgm-main">
            {!isServicesStep && (
              <div className="bgm-plan" role="radiogroup" aria-label="When to schedule">
                <button type="button" role="radio" aria-checked={planNow} className={planNow ? "on" : ""} onClick={() => setPlanNow(true)}>
                  <b>Schedule &amp; assign now</b>
                  <small>Pick visit dates and the team · creates the jobs</small>
                </button>
                <button type="button" role="radio" aria-checked={!planNow} className={!planNow ? "on" : ""} onClick={() => setPlanNow(false)}>
                  <b>Save to Pending</b>
                  <small>Set the date and team later</small>
                </button>
              </div>
            )}
            {setupError && <div className="bg-error">{setupError}</div>}

            {isServicesStep && (
              <section className="bgm-section bgm-fixed-flat" aria-label="Flat">
                <div className="bgm-fixed-main">
                  <span className="bgm-fixed-label">Flat</span>
                  <strong>{forFlat.flat_number}</strong>
                  <span className="bg-chip accent">{forFlat.bhk}</span>
                  <span className="bgm-fixed-prop">{selectedOption?.label || forFlat.property || "—"}</span>
                </div>
                <div className="bgm-fixed-meta">
                  <span>Requested by <strong>{contact?.name || forFlat.contact_name || "—"}</strong></span>
                  {forFlat.po_number && <span>PO <strong>{forFlat.po_number}</strong></span>}
                  {loadingHistory ? (
                    <span>Checking this flat…</span>
                  ) : historyCounts ? (
                    <span>
                      {historyCounts.completed || historyCounts.booked
                        ? `${historyCounts.completed} completed · ${historyCounts.booked} booked before`
                        : "No jobs yet for this flat"}
                    </span>
                  ) : null}
                  {lookingUpFlat && <BrandLoader variant="inline" label="Loading prices" />}
                </div>
                {flatLookupError && <span className="bg-field-error">{flatLookupError}</span>}
              </section>
            )}

            {/* PROPERTY & FLAT (step 1) */}
            {!isServicesStep && (
            <section className="bgm-section">
              <SectionHead step={num("property")} title="Property & flat" done={stepDone.property} />
              <div>
                <div className="bg-field">
                  <label htmlFor="bg-property">Property</label>
                  <FilterSelect
                    id="bg-property"
                    floating
                    block
                    searchable
                    searchPlaceholder="Search property…"
                    value={propertyKey}
                    onChange={setPropertyKey}
                    disabled={loadingSetup}
                    options={[
                      { value: "", label: loadingSetup ? "Loading properties…" : "Select property" },
                      ...propertyOptions.map((o) => ({ value: o.key, label: o.label, disabled: o.disabled })),
                    ]}
                  />
                  {!loadingSetup && !propertyOptions.length && (
                    <span className="bg-field-hint">No properties yet. Add a company under Brigade Group first.</span>
                  )}
                </div>
              </div>
              <div className="bg-grid-2" style={{ marginTop: 12 }}>
                <div className="bg-field">
                  <label htmlFor="bg-flat-number">Flat number</label>
                  <input
                    id="bg-flat-number"
                    value={flatInput}
                    maxLength={6}
                    placeholder={site ? "e.g. L-0123" : "Choose the property first"}
                    disabled={!site}
                    autoComplete="off"
                    className={flatError ? "invalid" : undefined}
                    onChange={(e) => {
                      setFlatInput(e.target.value.toUpperCase());
                      if (bhkFromHistory) {
                        setBhk("");
                        setBhkFromHistory(false);
                      }
                    }}
                  />
                  {flatError ? (
                    <span className="bg-field-error">{flatError}</span>
                  ) : (
                    <span className="bg-field-hint">One capital letter, hyphen, 4 digits</span>
                  )}
                </div>
                <div className="bg-field">
                  <label htmlFor="bg-bhk">BHK</label>
                  <FilterSelect
                    id="bg-bhk"
                    floating
                    block
                    searchable
                    searchPlaceholder="Search BHK…"
                    value={bhk}
                    disabled={!site}
                    onChange={(v) => {
                      setBhk(v);
                      setBhkFromHistory(false);
                    }}
                    options={[
                      { value: "", label: bhkTypes.length ? "Select BHK" : "No BHK types — add them in the master" },
                      ...bhkTypes.map((name) => ({ value: name, label: name })),
                    ]}
                  />
                  {flatLookupError ? (
                    <span className="bg-field-error">{flatLookupError}</span>
                  ) : bhkFromHistory ? (
                    <span className="bg-field-hint">From this flat&apos;s last booking — change if needed</span>
                  ) : null}
                </div>
              </div>

              {flatValid && site && (
                <div className="bgm-flat-strip">
                  <strong>{flatNumber}</strong>
                  {bhk && <span className="bg-chip accent">{bhk}</span>}
                  <span>{selectedOption.label}</span>
                  {loadingHistory ? (
                    <span className="bg-field-hint">· checking this flat…</span>
                  ) : historyCounts ? (
                    <span className="bgm-flat-history">
                      {historyCounts.completed || historyCounts.booked
                        ? `· ${historyCounts.completed} service${historyCounts.completed === 1 ? "" : "s"} completed, ${historyCounts.booked} booked`
                        : "· First booking for this flat"}
                    </span>
                  ) : null}
                </div>
              )}
            </section>
            )}

            {/* SERVICES (optional on a new booking) */}
            <section className="bgm-section">
              <SectionHead
                step={num("services")}
                title={isServicesStep ? "Services" : "Services Brigade asked for"}
                done={stepDone.services}
                hint={flat ? `Price master · ${flat.bhk} · excl. GST` : null}
              />
              {!flat ? (
                <div className="bg-field-hint">
                  {isServicesStep
                    ? "Loading the services for this flat…"
                    : "Enter the flat number and BHK to see the services and their prices."}
                </div>
              ) : (
                <>
                  {pricedServices.length === 0 ? (
                    <div className="bg-empty-state">
                      <strong>No prices set for {flat.bhk}</strong>
                      Add {flat.bhk} prices for this property in Prices &amp; BHK.
                    </div>
                  ) : (
                    <div className="bgm-svc-list">
                      {pricedServices.map((s) => {
                        const h = serviceHistory[s];
                        const blocked = isBlocked(s);
                        const picked = selectedServices.includes(s);
                        return (
                          <label
                            key={s}
                            className={`bgm-svc ${picked ? "active" : ""} ${blocked ? "blocked" : ""}`}
                            title={blocked ? "Already booked for this flat" : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={picked}
                              disabled={blocked}
                              onChange={() => toggleService(s)}
                            />
                            <span className="bgm-svc-name">
                              {s}
                              <ServiceHistoryNote history={h} picked={picked} />
                            </span>
                            {picked && editingPrice === s ? (
                              <input
                                className={`bgm-price-input${typedPriceOf(s) === null ? " invalid" : ""}`}
                                type="number"
                                min="0"
                                step="0.01"
                                autoFocus
                                value={customPrices[s] ?? String(basePriceOf(s) ?? "")}
                                onChange={(e) => setCustomPrices((p) => ({ ...p, [s]: e.target.value }))}
                                onBlur={() => finishPriceEdit(s)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    finishPriceEdit(s);
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    resetPrice(s);
                                  }
                                }}
                                aria-label={`Price for ${s} (this booking only)`}
                              />
                            ) : (
                              <span className="bgm-price-cell">
                                {picked && isPriceEdited(s) && (
                                  <span className="bgm-price-was" title="Price master">{formatInr(basePriceOf(s))}</span>
                                )}
                                <span className={`bgm-svc-price${picked && isPriceEdited(s) ? " edited" : ""}`}>{formatInr(priceOf(s))}</span>
                                {picked && typedPriceOf(s) === null && <span className="bgm-price-bad">Enter a valid price</span>}
                                {picked && (
                                  <button
                                    type="button"
                                    className="bgm-price-btn"
                                    title="Change the price for this booking only - the price master is not changed"
                                    aria-label={`Change the price of ${s} for this booking`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setEditingPrice(s);
                                    }}
                                  >
                                    <FiEdit2 />
                                    <span>Edit</span>
                                  </button>
                                )}
                                {picked && (isPriceEdited(s) || typedPriceOf(s) === null) && (
                                  <button
                                    type="button"
                                    className="bgm-price-btn bgm-price-undo"
                                    title="Back to the price master price"
                                    aria-label={`Use the price master price for ${s}`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      resetPrice(s);
                                    }}
                                  >
                                    <FiRotateCcw />
                                  </button>
                                )}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {unpricedServices.length > 0 && (
                    <div className="bgm-more">
                      <button type="button" className="bg-link-btn" onClick={() => setShowUnpriced((v) => !v)}>
                        {showUnpriced ? "Hide" : "Show"} {unpricedServices.length} service{unpricedServices.length === 1 ? "" : "s"} without a price
                      </button>
                      {showUnpriced && (
                        <div className="bgm-svc-list" style={{ marginTop: 6 }}>
                          {unpricedServices.map((s) => (
                            <div key={s} className="bgm-svc disabled">
                              <input type="checkbox" disabled aria-label={s} />
                              <span className="bgm-svc-name">{s}</span>
                              <span className="bgm-svc-price">No price set</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* REQUESTED BY + ADDRESS (new booking) */}
            {!isServicesStep && (
            <section className="bgm-section">
              <SectionHead step={num("contact")} title="Requested by" done={stepDone.contact} />
              {!site ? (
                <div className="bg-field-hint">Choose the property first.</div>
              ) : loadingContacts ? (
                <div className="bg-field-hint"><BrandLoader variant="inline" label="Loading contacts" /></div>
              ) : contacts.length === 0 ? (
                <div className="bg-field-hint">No contacts for this property yet — create one below.</div>
              ) : (
                <div className="bg-field">
                  <FilterSelect
                    id="bg-contact"
                    floating
                    block
                    searchable
                    searchPlaceholder="Search name or phone…"
                    ariaLabel="Requested by"
                    value={contactId}
                    onChange={setContactId}
                    options={[
                      { value: "", label: "Select who requested it" },
                      ...contacts.map((c) => ({ value: c.id, label: [c.name, c.phone].filter(Boolean).join(" · ") })),
                    ]}
                  />
                  {/* The chosen contact's details, so the right person is easy to confirm. */}
                  {contact && (
                    <span className="bg-field-hint">{[contact.phone, contact.email].filter(Boolean).join(" · ") || "No phone or email saved"}</span>
                  )}
                </div>
              )}
              {site && (
                <button type="button" className="bg-link-btn" style={{ marginTop: 8, paddingLeft: 0 }} onClick={() => setIsContactModalOpen(true)}>
                  + Create contact
                </button>
              )}

              <div className="bg-field" style={{ marginTop: 14 }}>
                <label htmlFor="bg-address">Service address</label>
                <input
                  id="bg-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Filled from the property site"
                  disabled={!site}
                />
                <span className="bg-field-hint">The technician&apos;s location check uses the property site on the map.</span>
              </div>
            </section>
            )}

            {/* SCHEDULE (when services are picked) */}
            {makesJobs && (
            <section className="bgm-section">
              <SectionHead
                step={num("schedule")}
                title="Schedule"
                done={stepDone.schedule}
                hint={
                  selectedServices.length > 1 && schedules[selectedServices[0]]?.start_date ? (
                    <button type="button" className="bg-link-btn" onClick={applyFirstScheduleToAll}>
                      Use first date for all
                    </button>
                  ) : null
                }
              />
              {selectedServices.length === 0 ? (
                <div className="bg-field-hint">Pick services to set their visit dates.</div>
              ) : (
                <div>
                  {selectedServices.map((s) => (
                    <div key={s} className="bgm-schedule-row">
                      <div className="bgm-schedule-name">{s}</div>
                      <div className="bg-field">
                        <input
                          type="date"
                          min={minVisitDate}
                          value={schedules[s]?.start_date || ""}
                          onChange={(e) => updateSchedule(s, { start_date: e.target.value })}
                          aria-label={`Visit date for ${s}`}
                        />
                      </div>
                      <div className="bg-field">
                        <input
                          type="time"
                          value={schedules[s]?.time || ""}
                          onChange={(e) => updateSchedule(s, { time: e.target.value })}
                          aria-label={`Visit time for ${s}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}

            {/* TEAM (when services are picked) */}
            {makesJobs && (
            <section className="bgm-section">
              <SectionHead step={num("team")} title="Team" done={stepDone.team} />
              <div className="bgm-team">
                <button type="button" className="secondary" onClick={() => setShowAssignModal(true)}>
                  {team.supervisorId ? "Change team" : "Assign team"}
                </button>
                {team.supervisorId ? (
                  <div className="bgm-team-chips">
                    <span className="bg-chip accent">Supervisor: {supervisorName}</span>
                    {technicianNames.map((n) => (
                      <span key={n} className="bg-chip muted">{n}</span>
                    ))}
                  </div>
                ) : (
                  <span className="bg-field-hint">A supervisor and at least one technician from your branch.</span>
                )}
              </div>
            </section>
            )}

            {/* CLIENT PO */}
            {showPo && (
            <section className="bgm-section">
              <SectionHead step={num("po")} title="Client PO" hint={presetPo ? "From the PO" : hasPoNumber ? "PO date is optional" : "Optional"} />
              {!presetPo && (
              <div className="bg-po-mode" role="radiogroup" aria-label="Client PO">
                <button type="button" role="radio" aria-checked={poMode === "existing"} className={poMode === "existing" ? "on" : ""} onClick={() => { setPoTouched(true); choosePoMode("existing"); }}>
                  Choose existing PO
                </button>
                <button type="button" role="radio" aria-checked={poMode === "new"} className={poMode === "new" ? "on" : ""} onClick={() => { setPoTouched(true); choosePoMode("new"); }}>
                  Create new PO
                </button>
              </div>
              )}
              <div className="bg-grid-2">
                <div className="bg-field">
                  <label htmlFor="bg-po-number">Client PO number</label>
                  {poMode === "existing" ? (
                    <FilterSelect
                      id="bg-po-number"
                      floating
                      block
                      searchable
                      searchPlaceholder="Search PO number or property…"
                      value={po.number}
                      disabled={Boolean(presetPo)}
                      onChange={(number) => {
                        setPoTouched(true);
                        pickExistingPo(number);
                      }}
                      options={poOptions}
                    />
                  ) : (
                    <input
                      id="bg-po-number"
                      value={po.number}
                      maxLength={100}
                      placeholder="Type the new PO number"
                      onChange={(e) => { setPoTouched(true); setPo((p) => ({ ...p, number: e.target.value })); }}
                    />
                  )}
                  {poFromFlat && (
                    <span className="bg-field-hint">
                      {flatPos.length > 1
                        ? `Flat ${flatNumber} is on ${flatPos.length} POs (${flatPos.join(", ")}). The latest is chosen - change it if needed.`
                        : `Flat ${flatNumber} is already on this PO. Change it if this work is on another one.`}
                    </span>
                  )}
                  {typedPoExists && (
                    <span className="bg-field-hint">
                      This PO already exists.{" "}
                      <button type="button" className="bg-link-btn" style={{ padding: 0 }} onClick={() => { const n = po.number.trim(); setPoTouched(true); setPoMode("existing"); pickExistingPo(existingPos.find((p) => p.po_number.toLowerCase() === n.toLowerCase()).po_number); }}>
                        Use the existing PO
                      </button>
                    </span>
                  )}
                </div>
                <div className="bg-field">
                  <label htmlFor="bg-po-source">Where it comes from{hasPoNumber && " *"}</label>
                  <input
                    id="bg-po-source"
                    value={po.source}
                    maxLength={255}
                    placeholder="e.g. Email from facility manager"
                    className={poMissing.source ? "invalid" : ""}
                    readOnly={lockedPo.source}
                    onChange={(e) => setPo((p) => ({ ...p, source: e.target.value }))}
                  />
                </div>
                <div className="bg-field">
                  <label htmlFor="bg-po-date">PO date (optional)</label>
                  <input
                    id="bg-po-date"
                    type="date"
                    value={po.date}
                    readOnly={lockedPo.date}
                    onChange={(e) => setPo((p) => ({ ...p, date: e.target.value }))}
                  />
                </div>
                <div className="bg-field">
                  <label htmlFor="bg-po-amount">PO amount (₹, incl. GST){hasPoNumber && " *"}</label>
                  <input
                    id="bg-po-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    className={poAmountInvalid || poMissing.amount ? "invalid" : ""}
                    readOnly={lockedPo.amount}
                    value={po.amount}
                    onChange={(e) => setPo((p) => ({ ...p, amount: e.target.value }))}
                  />
                  {poAmountInvalid && <span className="bg-field-error">Enter a number of 0 or more</span>}
                </div>
              </div>
              {poMode === "existing" && hasPoNumber && (
                <span className="bg-field-hint">
                  {lockedPo.source && lockedPo.amount
                    ? "Details come from the existing PO. Change them in the PO section."
                    : "Details saved on this PO are filled in; fill in the ones it is missing."}
                </span>
              )}

              {/* Upload files - inside the Client PO card; files are kept with the PO number above */}
              <div className="bgm-po-files">
                <span className="bgm-po-files-label">Upload files <small>Optional</small></span>
                <PoFiles pending={poFiles} onPendingChange={setPoFiles} />
                {poFiles.length > 0 && !hasPoNumber && (
                  <span className="bg-field-error">Choose or create the Client PO above - the files are saved with that PO.</span>
                )}
              </div>
            </section>
            )}

            {/* NOTES */}
            <section className="bgm-section">
              <SectionHead step={num("notes")} title="Notes" hint="Optional" />
              <div className="bg-field">
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Anything the team should know"
                  aria-label="Notes"
                />
              </div>
            </section>
          </div>

          {/* SUMMARY RAIL */}
          <aside className="bgm-summary" aria-label="Booking summary">
            <div className="bgm-summary-body">
              <div>
                <h4>{makesJobs ? "Schedule summary" : "Booking summary"}</h4>
              </div>

              <div className="bgm-sum-rows">
                <div className="bgm-sum-row"><span>Property</span><span>{selectedOption?.label || "—"}</span></div>
                <div className="bgm-sum-row"><span>Flat</span><span>{flat ? `${flat.flat_number} · ${flat.bhk}` : flatValid ? (bhk ? `${flatNumber} · ${bhk}` : flatNumber) : "—"}</span></div>
                <div className="bgm-sum-row"><span>Requested by</span><span>{contact?.name || "—"}</span></div>
                {(showPo ? po.number : forFlat?.po_number) && (
                  <div className="bgm-sum-row"><span>Client PO</span><span>{showPo ? po.number : forFlat.po_number}</span></div>
                )}
              </div>

              {(makesJobs || selectedServices.length > 0) && (
              <>
              <div>
                <h4 style={{ marginBottom: 10 }}>Services</h4>
                {selectedServices.length === 0 ? (
                  <div className="bg-field-hint">No services picked yet.</div>
                ) : (
                  <div className="bgm-sum-lines">
                    {selectedServices.map((s) => (
                      <div key={s} className="bgm-sum-line">
                        <span>
                          {s}
                          {schedules[s]?.start_date && (
                            <div className="bg-field-hint">
                              {formatDate(schedules[s].start_date)}{schedules[s].time ? ` · ${schedules[s].time}` : ""}
                            </div>
                          )}
                        </span>
                        <span>
                          {formatInr(priceOf(s))}
                          {isPriceEdited(s) && <div className="bg-field-hint">edited · master {formatInr(basePriceOf(s))}</div>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bgm-total">
                <span>
                  <strong>Total</strong>
                  <div className="bg-field-hint">{anyPriceEdited ? "includes prices changed for this booking · excl. GST" : "price master · excl. GST"}</div>
                </span>
                <span className="bgm-total-value">{formatInr(total)}</span>
              </div>
              </>
              )}

              {missing.length ? (
                <div>
                  <h4 style={{ marginBottom: 8 }}>Still needed</h4>
                  <ul className="bgm-todo">
                    {missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="bgm-ready">
                  {makesJobs
                    ? "Everything is filled in — ready to create the jobs."
                    : "Ready to save to Pending. The visit date and team are set later from Pending."}
                </div>
              )}
            </div>

            <div className="bgm-summary-foot">
              <button type="button" className="primary" onClick={handleSubmit} disabled={saving}>
                {saving ? "Saving…" : makesJobs ? "Create jobs" : "Save to Pending"}
              </button>
              <button type="button" onClick={onClose} disabled={saving}>Cancel</button>
            </div>
          </aside>
        </div>
      </div>

      {isContactModalOpen && site && (
        <CreateContactModal
          companies={[{ ...site, company_name: selectedOption.property.name }]}
          onClose={() => setIsContactModalOpen(false)}
          onCreated={(newContact) => {
            if (newContact?.id && String(newContact.company_id) === String(site.id)) {
              setContacts((prev) => [newContact, ...prev.filter((c) => c.id !== newContact.id)]);
              setContactId(newContact.id);
            }
            setIsContactModalOpen(false);
          }}
        />
      )}

      <AssignWorkOrderModal
        isOpen={showAssignModal}
        jobCount={1}
        hideScope
        onClose={() => setShowAssignModal(false)}
        onAssign={({ supervisorId, technicianIds }) => {
          setTeam({ supervisorId, technicianIds: technicianIds || [] });
          setShowAssignModal(false);
        }}
      />

      <StatusAlertModal
        status={status}
        onClose={() => {
          const wasSuccess = status?.type === "success";
          setStatus(null);
          if (wasSuccess) onClose();
        }}
      />
    </div>
  );
}

function SectionHead({ step, title, done, hint }) {
  return (
    <div className="bgm-section-head">
      <span className={`bgm-step ${done ? "done" : ""}`} aria-hidden="true">{done ? "✓" : step}</span>
      <h4>{title}</h4>
      {hint && <span className="bg-field-hint">{hint}</span>}
    </div>
  );
}

// What already happened to this service for the flat.
function ServiceHistoryNote({ history, picked }) {
  if (!history || history.state === "none") {
    return <span className="bgm-svc-note">Not done yet for this flat</span>;
  }
  if (history.state === "booked") {
    return (
      <span className="bgm-svc-note booked">
        Already booked · {statusLabel(history.job.status)} · {history.job.code}
        {history.job.date ? ` · ${formatDate(history.job.date)}` : ""}
      </span>
    );
  }
  return (
    <span className="bgm-svc-note done">
      ✓ Completed {history.job.date ? formatDate(history.job.date) : ""} · {history.job.code}
      {picked ? " — booking a repeat clean" : ""}
    </span>
  );
}
