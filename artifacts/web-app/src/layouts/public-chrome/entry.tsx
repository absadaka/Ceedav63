import "./public-chrome.css";
import { createRoot } from "react-dom/client";
import { Router, type BaseLocationHook } from "wouter";
import { PublicNav, PublicFooter } from "./PublicChrome";

// Pages outside the SPA (the blog) have no client router: every navigation is a real
// page load so the server routes /blog, /features, /auth etc. exactly as typed.
const useDocumentLocation: BaseLocationHook = () => [
  window.location.pathname,
  (to: string) => window.location.assign(to),
];

function mount(id: string, node: React.ReactNode) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = "";
  createRoot(el).render(<Router hook={useDocumentLocation}>{node}</Router>);
}

mount("ceeda-public-header", <PublicNav />);
mount("ceeda-public-footer", <PublicFooter />);
