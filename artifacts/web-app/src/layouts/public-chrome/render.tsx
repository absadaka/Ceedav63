import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { PublicNav, PublicFooter } from "./PublicChrome";

/** Server render of the shared chrome for non-SPA public pages (blog). Signed-out state;
 * entry.tsx re-mounts on the client so auth-aware actions and menus behave exactly like the SPA. */
export function renderPublicChromeMarkup(path: string) {
  return {
    header: renderToStaticMarkup(<Router ssrPath={path}><PublicNav /></Router>),
    footer: renderToStaticMarkup(<Router ssrPath={path}><PublicFooter /></Router>),
  };
}
