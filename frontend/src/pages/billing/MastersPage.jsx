import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowUpRight, FiDownload, FiFileText, FiLayers, FiRepeat, FiUsers } from "react-icons/fi";
import { LuReceiptIndianRupee } from "react-icons/lu";
import { downloadFile, useBilling } from "./billingApi";
import { BILLING_HOME } from "./access";
import { CountUp, Msg } from "./ui";

// Masters: the lists billing is set up from, as one page of cards (no expanding menu).

export default function MastersPage() {
  const navigate = useNavigate();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const { data: contracts } = useBilling("/contracts");
  const { data: pos } = useBilling("/pos");
  const { data: descriptions } = useBilling("/descriptions");
  const { data: frequencies } = useBilling("/frequencies");

  const activeOf = (list) => (Array.isArray(list) ? list.filter((x) => x.is_active !== false).length : null);
  const contractList = Array.isArray(contracts) ? contracts : contracts?.rows;
  const cards = [
    { key: "contracts", icon: FiLayers, color: "blue", title: "Contracts & Price Lists", text: "Per customer: Bill To, services and rates, print copies and email", stat: contractList ? contractList.filter((c) => c.status === "ACTIVE").length : null, statLabel: "Active" },
    { key: "pos", icon: LuReceiptIndianRupee, color: "green", title: "Purchase Orders", text: "Validity, amount and advance POs", stat: pos?.summary?.active ?? null, statLabel: "Active" },
    { key: "descriptions", icon: FiFileText, color: "purple", title: "Invoice Descriptions", text: "Wording printed on invoices", stat: activeOf(descriptions), statLabel: "In use" },
    { key: "frequencies", icon: FiRepeat, color: "orange", title: "Billing Frequencies", text: "Monthly, quarterly, half-yearly…", stat: activeOf(frequencies), statLabel: "In use" },
  ];

  // Customer Names: one click downloads group, company, billing and display name of every active company.
  async function downloadNames() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError("");
    try {
      await downloadFile("/customer-names.xlsx", "Customer names.xlsx");
    } catch (err) {
      setDownloadError(err.message || "Could not download the file");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="ac-page">
      <div className="ac-head">
        <div>
          <h1 className="ac-title">Masters</h1>
        </div>
      </div>
      <div className="bl-mcards">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <button key={c.key} type="button" className={`bl-mcard ${c.color}`} onClick={() => navigate(`${BILLING_HOME}/${c.key}`)}>
              <span className="bl-mcard-top">
                <span className="bl-mcard-icon"><Icon /></span>
                <span className="bl-mcard-go"><FiArrowUpRight /></span>
              </span>
              <span className="bl-mcard-stat">
                <b>{c.stat === null ? "…" : <CountUp value={c.stat} />}</b>
                <small>{c.statLabel}</small>
              </span>
              <span className="bl-mcard-title">{c.title}</span>
              <span className="bl-mcard-text">{c.text}</span>
            </button>
          );
        })}
        <button type="button" className="bl-mcard teal" onClick={downloadNames} disabled={downloading} aria-busy={downloading}>
          <span className="bl-mcard-top">
            <span className="bl-mcard-icon"><FiUsers /></span>
            <span className="bl-mcard-go"><FiDownload /></span>
          </span>
          <span className="bl-mcard-stat">
            <b>{downloading ? "…" : "Excel"}</b>
            <small>{downloading ? "Preparing" : "One click"}</small>
          </span>
          <span className="bl-mcard-title">Customer Names</span>
          <span className="bl-mcard-text">Group, company, billing and display name of every customer</span>
        </button>
      </div>
      {downloadError && <Msg error={downloadError} />}
    </div>
  );
}
