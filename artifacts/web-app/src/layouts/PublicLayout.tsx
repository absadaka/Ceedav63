import { PublicNav, PublicFooter, Logo } from "@/layouts/public-chrome/PublicChrome";

// Logo is re-exported for existing importers (e.g. TenantLayout).
export { Logo };

interface PublicLayoutProps {
  children: React.ReactNode;
}

export default function PublicLayout({ children }: PublicLayoutProps) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PublicNav />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}
