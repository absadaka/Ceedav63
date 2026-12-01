import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import PublicLayout from "./layouts/PublicLayout";
import LandingPage from "./pages/public/LandingPage";
import PricingPage from "./pages/public/PricingPage";
import FeaturesPage from "./pages/public/FeaturesPage";
import SolutionsPage from "./pages/public/SolutionsPage";
import AboutPage from "./pages/public/AboutPage";
import DocsPage from "./pages/public/DocsPage";
import ContactPage from "./pages/public/ContactPage";
import LegalPage from "./pages/public/LegalPage";
import DemoPage from "./pages/public/DemoPage";
import RegisterPage from "./pages/public/RegisterPage";
import AuthPage from "./pages/public/AuthPage";
import NotFoundPage from "./pages/NotFoundPage";
import type { PublicPricing } from "./lib/public-pricing";

const pages = {
  "/": LandingPage, "/pricing": PricingPage, "/features": FeaturesPage,
  "/solutions": SolutionsPage, "/about": AboutPage, "/docs": DocsPage,
  "/contact": ContactPage,
  "/legal": LegalPage, "/demo": DemoPage, "/register": RegisterPage, "/auth": AuthPage,
};

/** No duplicate content snapshots: render the exact components used by App.tsx.
 * A fresh query client per request prevents data leaking between requests. */
export function renderPublicPage(route: string, pricing?: PublicPricing) {
  const client = new QueryClient();
  if (pricing) {
    client.setQueryData(["public-plans"], pricing.plans);
    client.setQueryData(["public-pricing-content"], pricing.content);
  }
  const Page = pages[route as keyof typeof pages] ?? NotFoundPage;
  const page = <Page />;
  try {
    return renderToString(
      <QueryClientProvider client={client}>
        <Router ssrPath={route}>
          {route === "/auth" || route === "/register" ? page : <PublicLayout>{page}</PublicLayout>}
        </Router>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
}
