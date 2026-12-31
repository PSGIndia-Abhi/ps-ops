// Technicians in one line: the first two names, the rest as "+N" (every name on hover). Never wraps,
// so a row with many technicians keeps its height. technicians: [{ id, name }]
export default function TechNames({ technicians, max = 2, empty = "—", emptyTitle }) {
  const list = technicians || [];
  if (!list.length) return <span className="ac-sub" title={emptyTitle}>{empty}</span>;
  const names = list.map((t) => t.name).join(", ");
  return (
    <span className="sos-techs" title={names}>
      <span className="sos-techs-names">{list.slice(0, max).map((t) => t.name).join(", ")}</span>
      {list.length > max && <span className="sos-techs-more">+{list.length - max}</span>}
    </span>
  );
}
