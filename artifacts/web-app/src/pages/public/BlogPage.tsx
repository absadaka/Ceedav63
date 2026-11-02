import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowRight, BookOpen, CalendarCheck, FileText, Wrench } from "lucide-react";

function setMeta(name: string, content: string, attribute: "name" | "property" = "name") {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`);
  const previous = tag?.content;
  const created = !tag;
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, name);
    document.head.appendChild(tag);
  }
  tag.content = content;
  return () => {
    if (created) tag?.remove();
    else if (tag) tag.content = previous ?? "";
  };
}

const topics = [
  { icon: Wrench, title: "Running the workshop floor", body: "Job cards, technician workflow and keeping bays moving." },
  { icon: CalendarCheck, title: "Bookings and customers", body: "Scheduling, reminders and building repeat business." },
  { icon: FileText, title: "Quotes and invoicing", body: "Clear estimates, approvals and getting paid on time." },
];

export default function BlogPage() {
  useEffect(() => {
    const title = document.title;
    document.title = "Blog | Ceeda";
    const cleanups = [
      setMeta("description", "The Ceeda blog: practical writing for independent automotive workshops on bookings, job cards, quotes and invoicing. First articles coming soon."),
      setMeta("og:title", "Blog | Ceeda", "property"),
      setMeta("og:description", "Practical writing for independent automotive workshops. First articles coming soon.", "property"),
      setMeta("og:type", "website", "property"),
    ];
    return () => { document.title = title; cleanups.forEach((cleanup) => cleanup()); };
  }, []);

  return (
    <div className="bg-white">
      <section className="max-w-6xl mx-auto px-6 pt-16 md:pt-24 pb-12">
        <p className="text-sm font-semibold text-primary uppercase tracking-wider mb-4">The ceeda blog</p>
        <h1 className="font-bold text-gray-950 tracking-tight leading-[1.05] max-w-3xl" style={{ fontSize: "clamp(2.25rem, 5vw, 4.25rem)" }}>
          Notes from the workshop floor.
        </h1>
        <p className="mt-6 text-lg text-muted-foreground max-w-2xl leading-relaxed">
          A home for practical writing on running an automotive shop: from the first booking to the final invoice.
        </p>
      </section>

      <section className="max-w-6xl mx-auto px-6">
        <div className="relative overflow-hidden rounded-2xl border border-border bg-muted/30 p-8 md:p-12">
          <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#161aff]/10" aria-hidden />
          <div className="relative flex flex-col md:flex-row md:items-center gap-8">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-border bg-white">
              <BookOpen className="h-6 w-6 text-[#161aff]" />
            </div>
            <div className="flex-1">
              <span className="inline-flex items-center rounded-full border border-border bg-white px-2.5 py-1 text-xs font-medium text-foreground/80">
                Coming soon
              </span>
              <h2 className="mt-3 text-2xl sm:text-3xl font-bold text-foreground tracking-tight">No articles published yet</h2>
              <p className="mt-2 text-muted-foreground max-w-xl leading-relaxed">
                We are preparing our first pieces. Until then, the best way to see how ceeda fits your workshop is a live walkthrough.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <Link href="/demo" className="inline-flex items-center justify-center gap-2 rounded-full bg-[#161aff] hover:bg-[#0e12cc] text-white px-6 py-3 text-sm font-medium transition-colors" data-testid="link-blog-demo">
                Book a demo <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link href="/features" className="inline-flex items-center justify-center gap-2 rounded-full border-2 border-gray-900 text-gray-900 hover:bg-gray-900 hover:text-white px-6 py-2.5 text-sm font-medium transition-colors">
                Explore features
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 py-16 md:py-20">
        <h2 className="text-sm font-semibold text-foreground mb-6">What we plan to write about</h2>
        <ul className="divide-y divide-border border-y border-border">
          {topics.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex items-start gap-4 py-5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-white">
                <Icon className="h-4 w-4 text-foreground" />
              </span>
              <div className="md:flex md:flex-1 md:items-baseline md:justify-between md:gap-8">
                <p className="font-semibold text-foreground">{title}</p>
                <p className="text-sm text-muted-foreground mt-1 md:mt-0">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
