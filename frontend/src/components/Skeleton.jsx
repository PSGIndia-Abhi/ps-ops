import "./BrandLoader.css";

/**
 * Shimmer skeletons in the shape of the content, for lists and detail pages while their data loads
 * (the BestServe loader, components/BrandLoader, is for whole-page / panel waits).
 */

/** One grey shimmering bar. */
export function Sk({ w = "100%", h = 12, r, style }) {
  return <span className="bs-sk" style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden="true" />;
}

/** A stack of list cards (title, two lines, a footer row). */
export function SkeletonCards({ count = 4, label = "Loading" }) {
  return (
    <div className="bs-sk-stack" role="status" aria-label={label}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bs-sk-card">
          <div className="bs-sk-row" style={{ justifyContent: "space-between" }}>
            <Sk w="38%" h={16} />
            <Sk w={96} h={22} r={11} />
          </div>
          <Sk w="26%" />
          <Sk w="44%" h={14} />
          <div className="bs-sk-row" style={{ justifyContent: "space-between", paddingTop: 6 }}>
            <Sk w="30%" />
            <Sk w="22%" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A detail page: header card plus a grid of field tiles, then a couple of section cards. */
export function SkeletonDetail({ label = "Loading" }) {
  return (
    <div className="bs-sk-stack" role="status" aria-label={label}>
      <div className="bs-sk-card">
        <Sk w={90} h={11} />
        <Sk w="34%" h={22} />
        <div className="bs-sk-row">
          <Sk w={110} h={28} r={14} />
          <Sk w={150} h={28} r={14} />
        </div>
        <div className="bs-sk-grid" style={{ marginTop: 8 }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bs-sk-tile">
              <Sk w="45%" h={11} />
              <Sk w="70%" h={15} />
            </div>
          ))}
        </div>
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="bs-sk-card">
          <Sk w="22%" h={16} />
          <Sk w="90%" />
          <Sk w="75%" />
        </div>
      ))}
    </div>
  );
}
