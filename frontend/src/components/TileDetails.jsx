import { useEffect, useMemo, useState } from "react";
import { FiSearch, FiX } from "react-icons/fi";
import "./TileDetails.css";

/**
 * The details behind a dashboard's top tile: a pop-up listing the rows its number counts.
 * Used on dashboards whose rows are already loaded on the page, so the list always matches
 * the number on the tile.
 *
 *   title    heading, e.g. "Overdue invoices"
 *   summary  short line under it, e.g. "₹2.4L pending · 12 invoices"
 *   columns  [{ key, label, align?: "right" | "center", render?: (row) => node, text?: (row) => string }]
 *            `text` (or the row's value) is what the search box looks in.
 *   rows     the rows
 *   rowKey   (row) => unique key
 *   onRow    optional (row) => void: the row opens its own page
 *   empty    text when there are no rows
 *   tone     accent colour for the header bar (CSS colour)
 */
export default function TileDetails({ title, summary, columns, rows, rowKey, onRow, empty = "Nothing to show.", tone = "#2563eb", onClose }) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      columns.some((c) => String((c.text ? c.text(row) : row[c.key]) ?? "").toLowerCase().includes(q))
    );
  }, [rows, columns, query]);

  return (
    <div className="tdx-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tdx-panel" role="dialog" aria-modal="true" aria-label={title} style={{ "--tdx-tone": tone }}>
        <header className="tdx-head">
          <div className="tdx-head-text">
            <h2>{title}</h2>
            <p>
              {rows.length} {rows.length === 1 ? "item" : "items"}
              {summary ? ` · ${summary}` : ""}
            </p>
          </div>
          <button type="button" className="tdx-close" onClick={onClose} aria-label="Close">
            <FiX />
          </button>
        </header>

        {rows.length > 6 && (
          <label className="tdx-search">
            <FiSearch aria-hidden="true" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" autoFocus />
          </label>
        )}

        <div className="tdx-body">
          {shown.length === 0 ? (
            <div className="tdx-empty">{rows.length ? "No match for this search." : empty}</div>
          ) : (
            <table className="tdx-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} className={c.align ? `tdx-${c.align}` : undefined}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr
                    key={rowKey(row)}
                    className={onRow ? "tdx-row-link" : undefined}
                    onClick={onRow ? () => onRow(row) : undefined}
                    tabIndex={onRow ? 0 : undefined}
                    onKeyDown={onRow ? (e) => e.key === "Enter" && onRow(row) : undefined}
                  >
                    {columns.map((c) => (
                      <td key={c.key} data-label={c.label} className={c.align ? `tdx-${c.align}` : undefined}>
                        {c.render ? c.render(row) : (row[c.key] ?? "—")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
