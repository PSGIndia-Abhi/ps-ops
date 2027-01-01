import { useAuthImage } from "./referralApi";

/** The referral's photo, or the person's initials while it loads. */
export default function ReferralPhoto({ path, name, size = 44 }) {
  const url = useAuthImage(path);
  const initials = String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return url ? (
    <img className="rf-photo" src={url} alt={name} style={{ width: size, height: size }} />
  ) : (
    <span className="rf-photo rf-photo-empty" style={{ width: size, height: size, fontSize: size / 2.6 }} aria-hidden="true">
      {initials}
    </span>
  );
}
