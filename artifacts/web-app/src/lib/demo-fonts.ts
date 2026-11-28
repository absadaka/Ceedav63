const DEMO_FONTS_HREF = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap";

/** Called on demo mount, not module import: other marketing routes never request these fonts. */
export function loadDemoFonts(doc: Document = document) {
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = DEMO_FONTS_HREF;
  // Download without blocking screen rendering, then apply after the CSS arrives.
  link.media = "print";
  link.onload = () => { link.media = "all"; };
  doc.head.appendChild(link);

  return () => {
    link.onload = null;
    link.remove();
  };
}
