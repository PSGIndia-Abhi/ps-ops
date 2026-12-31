import { useNavigate } from "react-router-dom";
import { useAreaSwitches } from "./areaSwitch";

/**
 * The other areas this login can open, for the sidebars built on the shared `.sidebar .nav-btn`
 * styles (Supervisor, Technician). It sits at the sidebar bottom under a divider.
 * `menu` renders plain buttons for the mobile menu panel instead. `onPick` runs before navigating
 * (to close a panel).
 */
export default function AreaSwitchNav({ current, menu = false, onPick }) {
  const navigate = useNavigate();
  const switches = useAreaSwitches(current);
  if (!switches.length) return null;

  function open(area) {
    onPick?.();
    navigate(area.path);
  }

  if (menu) {
    return switches.map((area) => (
      <button key={area.key} type="button" onClick={() => open(area)}>
        {area.label}
      </button>
    ));
  }

  return (
    <nav className="nav nav-iconed nav-switch" aria-label="Switch area">
      {switches.map((area) => {
        const Icon = area.Icon;
        return (
          <button key={area.key} type="button" className="nav-btn" onClick={() => open(area)}>
            <span className="nav-ico"><Icon aria-hidden="true" /></span>
            {area.label}
          </button>
        );
      })}
    </nav>
  );
}
