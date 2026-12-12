import logo from "../assets/logo.png";
import "./BrandLoader.css";

/**
 * The BestServe loader for the web panels: the logo, still, with a thin brand-red ring turning
 * around it (same as the Android apps' BrandLoader). Never a bare "Loading…" text.
 *
 * variant:
 *   "page"    - a whole page is loading (fills the content area)
 *   "section" - a card / panel / list inside a page (default)
 *   "compact" - a small area: a dialog body, a dropdown list, a side panel
 *   "inline"  - one line next to a form field ("Loading contacts…")
 *
 * For lists and detail pages prefer a skeleton in the shape of the content (components/Skeleton).
 */
export default function BrandLoader({ label = "Loading", variant = "section", className = "" }) {
  if (variant === "inline") {
    return (
      <span className={`bs-loader-inline ${className}`} role="status" aria-live="polite">
        <span className="bs-loader-inline-ring" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <div className={`bs-loader bs-loader--${variant} ${className}`} role="status" aria-live="polite">
      <div className="bs-loader-mark">
        <span className="bs-loader-track" aria-hidden="true" />
        <span className="bs-loader-ring" aria-hidden="true" />
        <img src={logo} alt="" />
      </div>
      {label && <span className="bs-loader-text">{label}</span>}
    </div>
  );
}
