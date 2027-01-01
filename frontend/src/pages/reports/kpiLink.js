/**
 * Props that make a headline figure (a `.sd-kpis > div`) open its details: a click or Enter runs
 * `open`. Spread onto the div: <div className="green sd-kpi-link" {...kpiLink(fn, "conversions")}>.
 */
export function kpiLink(open, what) {
  return {
    role: "button",
    tabIndex: 0,
    title: `View ${what}`,
    onClick: open,
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
  };
}
