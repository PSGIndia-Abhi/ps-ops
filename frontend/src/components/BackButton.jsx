import { useNavigate } from "react-router-dom";
import { FiArrowLeft } from "react-icons/fi";

/**
 * "Back" for pages opened from a list (a job, a task, a lead). It goes to the page the user came
 * from; a page opened straight from a link or a refresh has no such page, so it opens `fallback`.
 */
export default function BackButton({ fallback, label = "Back", className = "" }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={`page-back ${className}`.trim()}
      onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate(fallback))}
    >
      <FiArrowLeft aria-hidden="true" />
      {label}
    </button>
  );
}
