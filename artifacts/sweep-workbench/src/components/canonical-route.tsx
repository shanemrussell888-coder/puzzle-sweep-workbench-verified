import { useEffect } from "react";
import { useLocation } from "wouter";
import { canonicalPuzzlePath } from "../seo/routes";

/** Normalize valid puzzle aliases; shared metadata handles canonical tags. */
export function CanonicalRoute() {
  const [location, navigate] = useLocation();
  useEffect(() => {
    const normalized = canonicalPuzzlePath(location);
    if (normalized && normalized !== location) {
      navigate(normalized, { replace: true });
      return;
    }
  }, [location, navigate]);
  return null;
}
