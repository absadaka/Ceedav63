import { useEffect } from "react";

// Fallback for programmatic SPA navigation. Normal blog links are full-page anchors.
// Express serves the Astro HTML on the resulting document request.
export default function BlogPage() {
  useEffect(() => { window.location.replace(window.location.href); }, []);
  return <p className="p-8">Opening the Ceeda blog…</p>;
}
