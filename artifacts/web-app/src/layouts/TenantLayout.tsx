import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { SupportDialog } from "@/components/SupportDialog";
import TrialExpiredDialog, { TrialExpiredBanner } from "@/components/TrialExpiredNotice";
import { LifeBuoy } from "lucide-react";
import { Link, useLocation } from "wouter";
import {
  LayoutDashboard, Users, CalendarCheck, FileText, Wrench, Receipt,
  UsersRound, Building2, ShieldCheck, Monitor, Laptop2,
  Menu, X, Search, Sun, Moon, ClipboardCheck, Zap, Star,
  Settings, LogOut, ChevronDown, ChevronLeft, ChevronRight,
} from "lucide-react";

import { FeedbackNotifications } from "@/components/delivery/FeedbackNotifications";
import { TechnicianNotifications } from "@/components/technician/TechnicianNotifications";

function useSidebarTheme() {
  const [dark, setDark] = useState(() =>
    typeof window === "undefined" || localStorage.getItem("workspace-sidebar") !== "light"
  );
  const toggle = () => setDark((v) => {
    const next = !v;
    localStorage.setItem("workspace-sidebar", next ? "dark" : "light");
    return next;
  });
  return { dark, toggle };
}
import { cn } from "@/lib/utils";
import { Logo } from "@/layouts/PublicLayout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import CommandPalette, { useCommandPalette } from "@/components/CommandPalette";
import { useAuth, getSession } from "@/hooks/useAuth";
const getSessionRole = () => getSession()?.role;
import { ROLE_LABELS } from "@/lib/auth";
import { ROLE_COLORS } from "@/lib/permissions";
import { resolveTenant } from "@/lib/tenant";
import type { TenantInfo } from "@/lib/tenant";

/* ─── Nav definition ─────────────────────────────────────────────────────── */

interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
}

import type { ModuleKey } from "@/lib/permissions";

interface RestrictedNavItem extends NavItem {
  module?: ModuleKey;
}

function buildNav(tenantSlug?: string): {
  main: RestrictedNavItem[];
  workspace: RestrictedNavItem[];
  admin: RestrictedNavItem[];
} {
  // Main + workspace pages live at flat paths with ?tenant= query param
  const q = tenantSlug ? `?tenant=${tenantSlug}` : "";
  return {
    main: [
      { label: "Dashboard",    href: `/dashboard${q}`,    icon: LayoutDashboard, module: "dashboard" },
      { label: "Customers",    href: `/customers${q}`,    icon: Users,            module: "customers" },
      { label: "Bookings",     href: `/bookings${q}`,     icon: CalendarCheck,    module: "bookings" },
      { label: "Job Cards", href: `/jobs${q}`,         icon: Wrench,           module: "jobs" },
      { label: "Express", href: `/express-jobs${q}`, icon: Zap,          module: "jobs" },
      { label: "Quotations",   href: `/quotations${q}`,   icon: FileText,         module: "quotations" },
      { label: "Invoices",     href: `/invoices${q}`,     icon: Receipt,          module: "invoices" },
    ],
    workspace: [
      { label: "Satisfaction", href: `/customer-satisfaction${q}`, icon: Star, module: "customer_satisfaction" },
      { label: "Team",     href: `/team${q}`,     icon: UsersRound, module: "team" },
      { label: "Settings", href: `/settings${q}`, icon: Settings,   module: "settings" },
      { label: "Support",  href: `/settings/support${q}`, icon: LifeBuoy, module: "settings" },
    ],
    admin: [],
  };
}

/* ─── Sidebar link ───────────────────────────────────────────────────────── */

function SidebarLink({
  item,
  collapsed,
  active,
  onClick,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
  onClick?: () => void;
}) {
  const Icon = item.icon;

  const inner = (
    <Link href={item.href}>
      <span
        onClick={onClick}
        className={cn(
          "flex items-center gap-3 rounded-lg text-[15px] font-normal transition-colors cursor-pointer select-none",
          collapsed ? "px-2 py-2.5 justify-center" : "px-3 py-2.5",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
            : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
        )}
      >
        <Icon className="w-[18px] h-[18px] shrink-0" />
        {!collapsed && <span className="truncate leading-none">{item.label}</span>}
      </span>
    </Link>
  );

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{inner}</TooltipTrigger>
        <TooltipContent side="right" className="text-xs">{item.label}</TooltipContent>
      </Tooltip>
    );
  }

  return inner;
}

/* ─── Sidebar ────────────────────────────────────────────────────────────── */

function Sidebar({
  collapsed,
  onToggle,
  tenantSlug,
  showAdmin,
  onNavClick,
  dark,
  onThemeToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
  tenantSlug?: string;
  showAdmin?: boolean;
  onNavClick?: () => void;
  dark: boolean;
  onThemeToggle: () => void;
}) {
  const [location] = useLocation();
  const { can, user } = useAuth();
  const rawNav = buildNav(tenantSlug);
  const filterByRole = (items: RestrictedNavItem[]) =>
    items.filter((item) => !item.module || can(item.module));
  const nav = {
    main: filterByRole(rawNav.main),
    workspace: filterByRole(rawNav.workspace),
    admin: filterByRole(rawNav.admin),
  };

  function isActive(href: string) {
    // Strip query string from both sides for comparison
    const hrefPath = href.split("?")[0];
    if (hrefPath === "/dashboard") return location === hrefPath;
    if (hrefPath === "/settings") {
      // Don't highlight Settings for the Support pages (separate nav item)
      return (location === hrefPath || location.startsWith(hrefPath + "/")) && !location.startsWith("/settings/support");
    }
    return location === hrefPath || location.startsWith(hrefPath + "/");
  }

  return (
    <aside
      className={cn(
        "flex flex-col h-full bg-sidebar border-r border-sidebar-border transition-[width] duration-200 shrink-0 overflow-hidden",
        collapsed ? "w-14" : "w-[220px]",
        dark && "sidebar-dark",
      )}
    >
      {/* Logo */}
      <div
        className={cn(
          "flex items-center h-[52px] shrink-0 border-b border-sidebar-border",
          collapsed ? "justify-center" : "px-4 gap-2.5"
        )}
      >
        {collapsed ? (
          <span style={{ fontFamily: "'Dubai', sans-serif", fontSize: 18, fontWeight: 700, lineHeight: 1, color: dark ? "#ffffff" : "#0a0a0a" }}>c<span style={{ fontSize: "1.25em", marginLeft: "0.05em", position: "relative", top: "0.06em" }}>»</span></span>
        ) : (
          <Logo size="sm" light={dark} />
        )}
      </div>

      {/* Nav */}
      {user?.role === "technician" && !collapsed && <div className="tp-role-chip" data-testid="text-technician-portal"><Wrench className="w-3.5 h-3.5" />Technician Portal</div>}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3 px-2 space-y-0.5">
        {/* Main */}
        {nav.main.map((item) => (
          <SidebarLink
            key={item.href}
            item={item}
            collapsed={collapsed}
            active={isActive(item.href)}
            onClick={onNavClick}
          />
        ))}

        {/* Workspace divider */}
        <div className={cn("pt-4 pb-1")}>
          {collapsed
            ? <div className="border-t border-sidebar-border mx-1" />
            : <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50">Workspace</p>
          }
        </div>
        {nav.workspace.map((item) => (
          <SidebarLink
            key={item.href}
            item={item}
            collapsed={collapsed}
            active={isActive(item.href)}
            onClick={onNavClick}
          />
        ))}

        {/* Admin */}
        {showAdmin && nav.admin.length > 0 && (
          <>
            <div className={cn("pt-4 pb-1")}>
              {collapsed
                ? <div className="border-t border-sidebar-border mx-1" />
                : <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50">Admin</p>
              }
            </div>
            {nav.admin.map((item) => (
              <SidebarLink
                key={item.href}
                item={item}
                collapsed={collapsed}
                active={isActive(item.href)}
                onClick={onNavClick}
              />
            ))}
          </>
        )}
      </nav>

      {/* Sign out */}
      <div className="shrink-0 px-2 pb-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link href={`${tenantSlug ? `/${tenantSlug}` : ""}/logout`}>
              <span
                className={cn(
                  "flex items-center gap-3 rounded-lg text-[15px] font-normal transition-colors cursor-pointer select-none w-full",
                  collapsed ? "px-2 py-2.5 justify-center" : "px-3 py-2.5",
                  "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <LogOut className="w-[18px] h-[18px] shrink-0" />
                {!collapsed && <span className="truncate leading-6">Sign out</span>}
              </span>
            </Link>
          </TooltipTrigger>
          {collapsed && <TooltipContent side="right">Sign out</TooltipContent>}
        </Tooltip>
      </div>

      {/* Desktop bottom strip — theme toggle + collapse */}
      <div className={cn("shrink-0 p-2 border-t border-sidebar-border hidden md:flex items-center gap-1", collapsed && "flex-col gap-2")}>
        {/* Theme toggle */}
        <button
          onClick={onThemeToggle}
          className="flex items-center justify-center w-7 h-7 rounded-md text-sidebar-foreground/40 hover:text-sidebar-foreground/80 hover:bg-sidebar-accent/40 transition-colors shrink-0"
          aria-label={dark ? "Switch to light sidebar" : "Switch to dark sidebar"}
        >
          {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        {/* Collapse toggle */}
        <button
          onClick={onToggle}
          className={cn(
            "flex items-center gap-2 rounded-md text-sidebar-foreground hover:bg-sidebar-accent transition-colors text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
            collapsed ? "justify-center w-9 h-9 shrink-0 border border-sidebar-border bg-sidebar-accent" : "h-8 px-2 flex-1"
          )}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed
            ? <ChevronRight className="w-5 h-5 shrink-0" strokeWidth={2.5} />
            : <><ChevronLeft className="w-4 h-4 shrink-0" /><span>Collapse</span></>
          }
        </button>
      </div>
    </aside>
  );
}

/* ─── Top bar ────────────────────────────────────────────────────────────── */

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function TopBar({
  tenantName,
  tenantLogoUrl,
  tenantSlug,
  onMobileMenuToggle,
  onSearchOpen,
}: {
  tenantName?: string;
  tenantLogoUrl?: string;
  tenantSlug?: string;
  onMobileMenuToggle: () => void;
  onSearchOpen: () => void;
}) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const shopName = tenantName ?? user?.tenantName ?? "My Workshop";
  const shopInitials = initials(shopName);
  const logoUrl = user ? user.tenantLogoUrl : tenantLogoUrl;
  const userName = user?.name ?? "User";
  const userEmail = user?.email ?? "";
  const userInitials = initials(userName);
  const prefix = tenantSlug ? `/${tenantSlug}` : "";
  const [supportOpen, setSupportOpen] = useState(false);

  // Unread support replies — visible to all authenticated tenant users.
  const API = import.meta.env.BASE_URL.replace(/\/$/, "");
  const { data: notif } = useQuery<{ unread: number }>({
    queryKey: ["tenant-support-notifications", tenantSlug],
    queryFn: async () => {
      const r = await fetch(`${API}/api/support/notifications?tenant=${tenantSlug}`);
      if (!r.ok) return { unread: 0 };
      return r.json();
    },
    enabled: !!user && !!tenantSlug,
    refetchInterval: 15_000,
  });
  const unread = notif?.unread ?? 0;

  return (
    <header className="h-[52px] flex items-center justify-between px-4 bg-background border-b border-border shrink-0 gap-3">
      {/* Left: mobile hamburger */}
      <button
        onClick={onMobileMenuToggle}
        className="md:hidden flex items-center justify-center w-8 h-8 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
        aria-label="Open menu"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Center: command search trigger */}
      <button
        onClick={onSearchOpen}
        className="flex items-center gap-2 h-8 px-3 rounded-md border border-border bg-muted/50 text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors flex-1 max-w-xs min-w-0"
        aria-label="Open search"
      >
        <Search className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate hidden sm:block">Search…</span>
        <span className="ml-auto shrink-0 hidden sm:flex items-center gap-0.5">
          <kbd className="inline-flex h-5 items-center rounded border border-border bg-background px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            ⌘K
          </kbd>
        </span>
      </button>

      {/* Right: shop logo, notifications, user menu */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Shop avatar */}
        <div className="flex items-center gap-2 mr-1">
          <Avatar className="w-7 h-7 rounded-md">
            {logoUrl && <img src={logoUrl} alt={shopName} className="w-full h-full object-cover rounded-md" />}
            <AvatarFallback className="rounded-md text-[10px] font-bold bg-muted text-muted-foreground tracking-tight">
              {shopInitials}
            </AvatarFallback>
          </Avatar>
          <span className="text-sm font-medium text-foreground truncate max-w-[140px]">
            {shopName}
          </span>
        </div>

        {/* Get help */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-xs hidden sm:inline-flex"
          onClick={() => setSupportOpen(true)}
          aria-label="Get help from support"
        >
          <LifeBuoy className="w-3.5 h-3.5" />
          Get help
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="w-8 h-8 sm:hidden text-muted-foreground"
          onClick={() => setSupportOpen(true)}
          aria-label="Get help from support"
        >
          <LifeBuoy className="w-[17px] h-[17px]" />
        </Button>

        {/* Notifications */}
        {user?.role === "technician"
          ? <TechnicianNotifications tenant={tenantSlug} userId={user?.userId ?? user?.email} />
          : <FeedbackNotifications tenantSlug={tenantSlug} userId={user?.userId ?? user?.email}
            manager={user?.role === "owner" || user?.role === "admin"} supportUnread={unread} />}

        <SupportDialog open={supportOpen} onOpenChange={setSupportOpen} />

        {/* User menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-md hover:bg-muted transition-colors">
              <Avatar className="w-7 h-7">
                <AvatarFallback className="text-[11px] font-semibold bg-primary/10 text-primary">
                  {userInitials}
                </AvatarFallback>
              </Avatar>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground hidden sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="font-normal py-2">
              <p className="text-sm font-semibold text-foreground">{userName}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{userEmail}</p>
              {user?.role && (
                <span className={`inline-flex items-center mt-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${ROLE_COLORS[user.role] ?? "bg-muted text-muted-foreground border-border"}`}>
                  {ROLE_LABELS[user.role] ?? user.role}
                </span>
              )}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={`${prefix}/account/security`}>
                <ShieldCheck className="w-3.5 h-3.5 mr-2" />Security
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`${prefix}/account/sessions`}>
                <Monitor className="w-3.5 h-3.5 mr-2" />Sessions
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`${prefix}/account/devices`}>
                <Laptop2 className="w-3.5 h-3.5 mr-2" />Devices
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="text-destructive focus:text-destructive">
              <Link href={`${prefix}/logout`}>
                <LogOut className="w-3.5 h-3.5 mr-2" />Sign out
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

/* ─── Layout ─────────────────────────────────────────────────────────────── */

import { WorkshopCategoryProvider } from "@/components/WorkshopCategoryProvider";

interface TenantLayoutProps {
  children: React.ReactNode;
  tenantSlug?: string;
  tenantName?: string;
  tenantLogoUrl?: string;
  showAdmin?: boolean;
}

export default function TenantLayout({
  children,
  tenantSlug,
  tenantName,
  tenantLogoUrl,
  showAdmin,
}: TenantLayoutProps) {
  const [pageLocation] = useLocation();
  const isTechnician = getSessionRole() === "technician";
  const expressTheme = !isTechnician && pageLocation.split("/").some(segment => segment === "express-jobs" || segment === "quick-repairs");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { open: cmdOpen, setOpen: setCmdOpen } = useCommandPalette();
  const { user, isManager } = useAuth();
  const adminVisible = showAdmin !== undefined ? showAdmin : isManager;
  const { dark: sidebarDark, toggle: toggleSidebar } = useSidebarTheme();

  const [resolvedTenant, setResolvedTenant] = useState<TenantInfo | null>(null);

  useEffect(() => {
    const nameKnown = tenantName || user?.tenantName;
    if (!nameKnown && tenantSlug) {
      resolveTenant(tenantSlug).then((info) => {
        if (info) setResolvedTenant(info);
      });
    }
  }, [tenantSlug, tenantName, user?.tenantName]);

  const effectiveTenantName = tenantName ?? user?.tenantName ?? resolvedTenant?.name;
  const effectiveTenantLogoUrl = tenantLogoUrl ?? user?.tenantLogoUrl ?? resolvedTenant?.logoUrl;

  /* Close mobile drawer on resize to desktop */
  useEffect(() => {
    function onResize() {
      if (window.innerWidth >= 768) setMobileOpen(false);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <div className={cn("flex h-screen overflow-hidden bg-muted/20", isTechnician && "technician-shell")}>
      {/* Desktop sidebar */}
      <div className="hidden md:flex flex-col h-full shrink-0">
        <Sidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
          tenantSlug={tenantSlug}
          showAdmin={adminVisible}
          dark={sidebarDark}
          onThemeToggle={toggleSidebar}
        />
      </div>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          {/* Drawer */}
          <div className="absolute left-0 top-0 h-full w-[220px] shadow-2xl flex flex-col">
            {/* Close button row */}
            <div className="flex items-center justify-between h-[52px] px-4 bg-sidebar border-b border-sidebar-border">
              <div className="flex items-center">
                <Logo size="sm" />
              </div>
              <button
                onClick={() => setMobileOpen(false)}
                className="w-7 h-7 flex items-center justify-center rounded-md text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/40 transition-colors"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Sidebar
              collapsed={false}
              onToggle={() => {}}
              tenantSlug={tenantSlug}
              showAdmin={adminVisible}
              onNavClick={() => setMobileOpen(false)}
              dark={sidebarDark}
              onThemeToggle={toggleSidebar}
            />
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <TopBar
          tenantName={effectiveTenantName}
          tenantLogoUrl={effectiveTenantLogoUrl}
          tenantSlug={tenantSlug}
          onMobileMenuToggle={() => setMobileOpen((v) => !v)}
          onSearchOpen={() => setCmdOpen(true)}
        />
        <TrialExpiredBanner />
        <TrialExpiredDialog />
        <main className={cn("flex-1 overflow-y-auto", expressTheme && "express-theme")}>
          <WorkshopCategoryProvider slug={tenantSlug ?? user?.tenantSlug}>
            <div className="max-w-[1440px] mx-auto p-6">{children}</div>
          </WorkshopCategoryProvider>
        </main>
      </div>

      {/* Command palette */}
      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        tenantSlug={tenantSlug}
      />
    </div>
  );
}
