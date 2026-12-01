/**
 * Shared public-site chrome (header + footer). Single source of truth for every
 * public surface: the React SPA (via PublicLayout) and the server-rendered blog
 * (via publicChrome.ts SSR + entry.tsx client mount). Do not fork this markup.
 */
import { Link, useLocation } from "wouter";
import {
  Menu, X, ChevronDown, Star,
  CalendarCheck, Wrench, Zap, FileText,
  Users, Receipt, ClipboardCheck,
  ArrowRight, LayoutGrid, LogOut,
} from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { SiFacebook, SiInstagram, SiTiktok, SiYoutube, SiX } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";

type SolutionItem = { label: string; href: string; icon: React.ElementType };

// Each item deep-links to its section on the dedicated /features page.
const featuresCol1: SolutionItem[] = [
  { label: "Bookings",      href: "/features#bookings",     icon: CalendarCheck },
  { label: "Digital Check-in", href: "/features#digital-check-in", icon: ClipboardCheck },
  { label: "Job Cards",  href: "/features#service-jobs", icon: Wrench },
  { label: "Express",  href: "/features#quick-repair", icon: Zap },
  { label: "Quotations",    href: "/features#quotations",   icon: FileText },
];

const featuresCol2: SolutionItem[] = [
  { label: "Customers",   href: "/features#customers",   icon: Users },
  { label: "Invoices",    href: "/features#invoices",    icon: Receipt },
  { label: "Inspections", href: "/features#inspections", icon: ClipboardCheck },
];


function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link
      href="/"
      onClick={() => window.scrollTo({ top: 0, left: 0, behavior: "auto" })}
      className="flex items-center hover:opacity-80 transition-opacity shrink-0"
    >
      <span
        className={`inline-flex items-baseline leading-none font-bold text-[18px] md:text-[28px] ${light ? "text-white" : "text-[#0a0a0a]"}`}
        style={{ fontFamily: "'Dubai', sans-serif", lineHeight: 1 }}
      >
        ceeda<span style={{ fontSize: "1.25em", marginLeft: "0.05em", position: "relative", top: "0.06em" }}>»</span>
      </span>
    </Link>
  );
}

export { Logo };

function FeaturesMegaMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  function ColumnList({ items }: { items: SolutionItem[] }) {
    return (
      <div className="rounded-xl border border-border bg-white p-2 min-w-[180px]">
        {items.map((it) => {
          const Icon = it.icon;
          return (
            <a
              key={it.href}
              href={it.href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-foreground hover:bg-muted/60 transition-colors"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-white">
                <Icon className="h-3.5 w-3.5 text-foreground" />
              </span>
              {it.label}
            </a>
          );
        })}
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="features-megamenu"
        className={cn(
          "flex items-center gap-1 px-3 py-1.5 text-sm rounded-md transition-colors",
          open
            ? "text-foreground bg-muted border border-border"
            : "text-foreground hover:bg-muted/60"
        )}
      >
        Features
        <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div id="features-megamenu" role="region" aria-label="Features menu" className="absolute top-full left-0 mt-2 z-50">
          <div className="rounded-2xl border border-border bg-white shadow-xl p-3 flex gap-3">
            <ColumnList items={featuresCol1} />
            <ColumnList items={featuresCol2} />
            <div className="rounded-xl border border-border bg-white p-3 flex flex-col gap-2 min-w-[180px] justify-start">
              <Button asChild
                  size="sm"
                  className="w-full bg-[#161aff] hover:bg-[#0e12cc] text-white border-0 font-medium"
                >
                <Link href="/register" onClick={() => setOpen(false)}>
                  Start free trial
                </Link>
              </Button>
              <Button asChild
                  size="sm"
                  variant="outline"
                  className="w-full border-border bg-white text-foreground hover:bg-muted/60"
                >
                <Link href="/features" onClick={() => setOpen(false)}>
                  Browse all features
                </Link>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PublicNav() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [location] = useLocation();
  const { user } = useAuth();

  const isAuthPage = location === "/auth" || location === "/register" || location.startsWith("/auth/");

  if (isAuthPage) return null;

  const dashboardHref = user ? `/dashboard?tenant=${user.tenantSlug}` : "/auth";
  const logoutHref    = user ? `/${user.tenantSlug}/logout`           : "/logout";

  const navLinkClass = (active: boolean) =>
    cn(
      "px-3 py-1.5 text-sm rounded-md transition-colors",
      active
        ? "text-foreground bg-muted"
        : "text-foreground/80 hover:text-foreground hover:bg-muted/60"
    );

  return (
    <header className="sticky top-0 z-50 w-full bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 border-b border-border">
      <div className="max-w-6xl mx-auto px-6 h-[64px] flex items-center justify-between gap-4">
        {/* Left: logo + primary nav */}
        <div className="flex items-center gap-3">
          <Logo />
          <nav className="hidden md:flex items-center gap-1 ml-2">
            <FeaturesMegaMenu />
            <Link href="/solutions" className={navLinkClass(location === "/solutions")}>
              Solutions
            </Link>
            <Link href="/pricing" className={navLinkClass(location === "/pricing")}>
              Pricing
            </Link>
            <a href="/blog" className={navLinkClass(location === "/blog" || location.startsWith("/blog/"))} data-testid="link-nav-blog">
              Blog
            </a>
            <Link href="/demo" className={navLinkClass(location === "/demo")} data-testid="link-nav-demo">
              Book a demo
            </Link>
          </nav>
        </div>

        {/* Right: social proof + auth actions */}
        <div className="hidden md:flex items-center gap-2">
          {!user && (
            <a
              href="/#features"
              className="flex items-center gap-1.5 rounded-full border border-border bg-white px-2.5 py-1 text-xs text-foreground/80 hover:bg-muted/60 transition-colors"
              aria-label="Trusted by workshops"
            >
              <Star className="h-3.5 w-3.5" strokeWidth={2} />
              <span className="font-medium tabular-nums">200+ shops</span>
            </a>
          )}
          {user ? (
            <>
              <Button asChild
                  variant="outline"
                  size="sm"
                  className="border-border bg-white text-foreground hover:bg-muted/60 font-medium gap-1.5"
                >
                <Link href={dashboardHref}>
                  <LayoutGrid className="h-3.5 w-3.5" />
                  Dashboard
                </Link>
              </Button>
              <Button asChild
                  size="sm"
                  className="bg-[#161aff] hover:bg-[#0e12cc] text-white border-0 gap-1.5"
                >
                <Link href={logoutHref}>
                  <LogOut className="h-3.5 w-3.5" />
                  Log out
                </Link>
              </Button>
            </>
          ) : (
            <>
              <Button asChild
                  variant="outline"
                  size="sm"
                  className="border-border bg-white text-foreground hover:bg-muted/60 font-medium"
                >
                <Link href="/auth">
                  Sign in
                </Link>
              </Button>
              <Button asChild
                  size="sm"
                  className="bg-[#161aff] hover:bg-[#0e12cc] text-white border-0"
                >
                <Link href="/register">
                  Create your shop
                </Link>
              </Button>
            </>
          )}
        </div>

        <div className="md:hidden flex items-center gap-2">
          {!user && (
            <Button asChild size="sm" className="bg-[#161aff] hover:bg-[#0e12cc] text-white border-0 text-[11px] px-2 h-6 min-h-0 rounded">
              <Link href="/register">
                Sign up
              </Link>
            </Button>
          )}
          <button
            className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-md"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
            aria-controls="public-mobile-navigation"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div id="public-mobile-navigation" className="md:hidden border-t border-border bg-white px-6 py-4 space-y-1 shadow-lg">
          <div>
            <button
              className="flex items-center justify-between w-full px-3 py-2.5 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted"
              onClick={() => setFeaturesOpen((v) => !v)}
              aria-expanded={featuresOpen}
              aria-controls="public-mobile-features"
            >
              Features
              <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", featuresOpen && "rotate-180")} />
            </button>
            {featuresOpen && (
              <div id="public-mobile-features" className="pl-4 space-y-0.5 py-1">
                {[...featuresCol1, ...featuresCol2].map((link) => {
                  const Icon = link.icon;
                  return (
                    <a
                      key={link.href}
                      href={link.href}
                      className="flex items-center gap-2 px-3 py-2 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted"
                      onClick={() => { setMenuOpen(false); setFeaturesOpen(false); }}
                    >
                      <Icon className="h-4 w-4" />
                      {link.label}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
          <Link
            href="/solutions"
            className="block px-3 py-2.5 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted"
            onClick={() => setMenuOpen(false)}
          >
            Solutions
          </Link>
          <Link
            href="/pricing"
            className="block px-3 py-2.5 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted"
            onClick={() => setMenuOpen(false)}
          >
            Pricing
          </Link>
          <a href="/blog" className="block px-3 py-2.5 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted" onClick={() => setMenuOpen(false)} data-testid="link-mobile-blog">
            Blog
          </a>
          <Link href="/demo" className="block px-3 py-2.5 text-sm rounded-md text-foreground/80 hover:text-foreground hover:bg-muted" onClick={() => setMenuOpen(false)} data-testid="link-mobile-demo">
            Book a demo
          </Link>
          <div className="pt-3 space-y-2 border-t border-border mt-3">
            {user ? (
              <>
                <Button asChild variant="outline" size="sm" className="w-full gap-1.5">
                  <Link href={dashboardHref} onClick={() => setMenuOpen(false)}>
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Dashboard
                  </Link>
                </Button>
                <Button asChild size="sm" className="w-full bg-[#161aff] hover:bg-[#0e12cc] text-white border-0 gap-1.5">
                  <Link href={logoutHref} onClick={() => setMenuOpen(false)}>
                    <LogOut className="h-3.5 w-3.5" />
                    Log out
                  </Link>
                </Button>
              </>
            ) : (
              <>
                <Button asChild variant="outline" size="sm" className="w-full">
                  <Link href="/auth" onClick={() => setMenuOpen(false)}>Sign in</Link>
                </Button>
                <Button asChild size="sm" className="w-full bg-[#161aff] hover:bg-[#0e12cc] text-white border-0">
                  <Link href="/register" onClick={() => setMenuOpen(false)}>Create your shop</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

export function PublicFooter() {
  const [location] = useLocation();
  const [email, setEmail] = useState("");
  const isAuthPage = location === "/auth" || location === "/register" || location.startsWith("/auth/");
  if (isAuthPage) return null;

  const productLinks: [string, string][] = [
    ["Home",      "/"],
    ["Features",  "/features"],
    ["Solutions", "/solutions"],
    ["Pricing",   "/pricing"],
    ["Documentation", "/docs"],
    ["Blog",      "/blog"],
    ["Book a demo", "/demo"],
    ["About",     "/about"],
    ["Contact Us", "/contact"],
  ];

  const solutionsLinks: [string, string][] = [
    ["Car Maintenance", "/solutions#car-maintenance"],
    ["Body Shops",      "/solutions#bodyshops"],
    ["Auto Detailing",  "/solutions#auto-detailing"],
    ["Tyre & Wheel",    "/solutions#tyre-shops"],
    ["Quick Lubes",     "/solutions#quick-lube"],
    ["Multi-branch",    "/solutions#multi-branch"],
  ];

  const socials: { label: string; icon: React.ElementType; href: string }[] = [
    { label: "Facebook", icon: SiFacebook, href: "https://www.facebook.com/getceeda" },
    { label: "Instagram", icon: SiInstagram, href: "https://www.instagram.com/getceeda/" },
    { label: "TikTok", icon: SiTiktok, href: "https://www.tiktok.com/@getceeda" },
    { label: "YouTube", icon: SiYoutube, href: "https://www.youtube.com/@getceeda" },
    { label: "X", icon: SiX, href: "https://x.com/getceeda" },
  ];

  return (
    <footer className="relative bg-[#0a0a0a] mt-16 border-t border-white/5">
      <div className="max-w-6xl mx-auto px-6 py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8">
          {/* Brand + subscribe */}
          <div className="lg:col-span-4 space-y-5">
            <Logo light />
            <p className="text-sm text-slate-400 leading-relaxed">
              Get product updates and news from ceeda.
            </p>
            <form
              onSubmit={(e) => { e.preventDefault(); }}
              className="space-y-3 max-w-sm"
            >
              <label htmlFor="footer-newsletter-email" className="sr-only">
                Email address for newsletter
              </label>
              <input
                id="footer-newsletter-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Your email"
                className="w-full rounded-md bg-[#141414] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-white/20 focus:bg-[#181818] transition-colors"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#161aff] hover:bg-[#0e12cc] text-white px-4 py-2 text-sm font-medium transition-colors"
              >
                Subscribe
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>
            <nav aria-label="Follow Ceeda on social media" className="flex items-center gap-2">
              {socials.map(({ label, icon: Icon, href }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Ceeda on ${label} (opens in a new tab)`}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-md text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition-colors"
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </a>
              ))}
            </nav>
          </div>

          {/* Product column */}
          <div className="lg:col-span-2 lg:col-start-6">
            <h2 className="text-sm font-semibold text-white mb-5">Product</h2>
            <ul className="space-y-3">
              {productLinks.map(([label, href]) => (
                <li key={label}>
                  {href === "/blog" ? <a href={href} className="text-sm text-slate-400 hover:text-white transition-colors">{label}</a> : <Link
                    href={href}
                    onClick={() => window.scrollTo({ top: 0, left: 0, behavior: "auto" })}
                    className="text-sm text-slate-400 hover:text-white transition-colors"
                  >
                    {label}
                  </Link>}
                </li>
              ))}
            </ul>
          </div>

          {/* Solutions column */}
          <div className="lg:col-span-2">
            <h2 className="text-sm font-semibold text-white mb-5">Solutions</h2>
            <ul className="space-y-3">
              {solutionsLinks.map(([label, href]) => (
                <li key={label}>
                  <Link
                    href={href}
                    className="text-sm text-slate-400 hover:text-white transition-colors"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal column */}
          <div className="lg:col-span-2">
            <h2 className="text-sm font-semibold text-white mb-5">Legal</h2>
            <ul className="space-y-3">
              <li>
                <Link
                  href="/legal#terms"
                  className="text-sm text-slate-400 hover:text-white transition-colors"
                >
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link
                  href="/legal#privacy"
                  className="text-sm text-slate-400 hover:text-white transition-colors"
                >
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <p className="text-xs text-slate-500 mt-10 border-t border-white/5 pt-6">
          © {new Date().getFullYear()} ceeda{" "}
          <span className="text-[10px]">*a OneShift Technologies Company</span>
        </p>
      </div>
    </footer>
  );
}

