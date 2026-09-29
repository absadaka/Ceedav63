import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowRight, MapPin, Zap, Globe, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import alQuozRoadSign from "@/assets/al-quoz-road-sign.jpg";
import alQuozWorkshops from "@/assets/al-quoz-workshops.jpg";

export default function AboutPage() {
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
    document.title = "About — ceeda";
    return () => { document.title = "ceeda"; };
  }, []);

  return (
    <div className="bg-background text-foreground">

      {/* ── Hero ─────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden bg-[#0a0a0a] text-white">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(22,26,255,0.18),transparent)]" />
        <div className="relative max-w-4xl mx-auto px-6 py-24 md:py-32 text-center">
          <p className="text-xs font-semibold tracking-widest uppercase text-[#161aff] mb-4">Our story</p>
          <h1 className="text-5xl md:text-7xl font-black tracking-tight mb-6 leading-[1.05]">
            Ceeda» — building the future of automotive workshop management
          </h1>
          <p className="text-lg md:text-xl text-slate-300 max-w-2xl mx-auto leading-relaxed">
            Born in Dubai's workshops, built for the people who keep the region moving.
          </p>
        </div>
      </section>

      {/* ── Origin photos ────────────────────────────────────────────── */}
      <section className="relative bg-[#0a0a0a] pb-8 md:pb-12">
        <div className="max-w-6xl mx-auto px-4 md:px-6">
          <div className="relative grid grid-cols-1 md:grid-cols-[0.9fr_1.35fr] gap-3 md:gap-4">
            <figure className="relative h-64 md:h-[460px] overflow-hidden rounded-2xl">
              <img
                src={alQuozRoadSign}
                alt="Al Quoz 1 road sign in Dubai"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
            </figure>
            <figure className="relative h-72 md:h-[460px] overflow-hidden rounded-2xl">
              <img
                src={alQuozWorkshops}
                alt="Automotive workshops in Al Quoz, Dubai"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/5 to-transparent" />
              <figcaption className="absolute inset-x-0 bottom-0 p-6 md:p-8">
                <div className="flex items-end gap-3">
                  <MapPin className="w-5 h-5 text-[#5d60ff] shrink-0 mb-0.5" />
                  <div>
                    <p className="text-white font-semibold text-lg leading-tight">Al Quoz, Dubai</p>
                    <p className="text-slate-300 text-sm mt-1">Where ceeda was born — in the workshops, not the boardrooms.</p>
                  </div>
                </div>
              </figcaption>
            </figure>
            <div className="hidden md:block absolute -bottom-5 left-[34%] w-24 h-1 rounded-full bg-[#161aff]" />
          </div>
        </div>
      </section>

      {/* ── Origin story ─────────────────────────────────────────────── */}
      <section className="max-w-3xl mx-auto px-6 py-20 md:py-28">
        <div className="space-y-10">
          <div>
            <p className="text-xs font-semibold tracking-widest uppercase text-[#161aff] mb-3">Where it began</p>
            <h2 className="text-3xl md:text-4xl font-bold mb-5">Al Quoz made us.</h2>
            <p className="text-foreground/70 leading-relaxed text-lg">
              Al Quoz is Dubai's industrial heartbeat — a maze of warehouses, paint shops,
              tyre bays, and independent garages that keep the city's cars moving.
              Walk down any block and you'll find a mechanic with twenty years of expertise,
              a clipboard, and a phone held together with tape.
            </p>
          </div>
          <div>
            <p className="text-foreground/70 leading-relaxed text-lg">
              ceeda was founded there, inside a real workshop, watching how great technicians
              struggled with the parts of running a business that weren't their craft —
              follow-up calls they forgot to make, invoices scrawled on paper, customers
              who had no idea their car was ready. The work was excellent. The operations weren't.
            </p>
          </div>
          <div>
            <p className="text-foreground/70 leading-relaxed text-lg">
              We asked a simple question: <strong className="text-foreground">what if the tools matched the talent?</strong>
            </p>
          </div>
        </div>
      </section>

      {/* ── Divider stat band ─────────────────────────────────────────── */}
      <section className="border-y border-border bg-muted/30">
        <div className="max-w-4xl mx-auto px-6 py-12 grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
          {[
            { stat: "2023", label: "Founded" },
            { stat: "UAE", label: "Origin" },
            { stat: "200+", label: "Shops using ceeda" },
            { stat: "∞", label: "Invoices sent" },
          ].map(({ stat, label }) => (
            <div key={label}>
              <p className="text-3xl md:text-4xl font-black text-[#161aff]">{stat}</p>
              <p className="text-sm text-foreground/60 mt-1 font-medium">{label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Vision ───────────────────────────────────────────────────── */}
      <section className="max-w-3xl mx-auto px-6 py-20 md:py-28">
        <div className="space-y-10">
          <div>
            <p className="text-xs font-semibold tracking-widest uppercase text-[#161aff] mb-3">The vision</p>
            <h2 className="text-3xl md:text-4xl font-bold mb-5">
              A digital platform built for car services — not adapted from something else.
            </h2>
            <p className="text-foreground/70 leading-relaxed text-lg">
              Most workshop software was designed in the West, for Western workflows,
              and bolted onto the Gulf market as an afterthought. Businesses here deserve
              software that understands how they actually work — Arabic-speaking clients,
              WhatsApp-first communication, the way a booking flows from inspection to
              quotation to job to invoice in a single visit.
            </p>
          </div>
          <div>
            <p className="text-foreground/70 leading-relaxed text-lg">
              We're building the operating system for automotive service businesses
              across the Gulf and beyond. Every feature we ship — bookings, job tracking,
              live inspections, instant invoicing, customer comms via email and WhatsApp when configured and authorized —
              comes from watching real shops and listening to what they actually need.
            </p>
          </div>
        </div>
      </section>

      {/* ── Three pillars ─────────────────────────────────────────────── */}
      <section className="bg-[#0a0a0a] text-white py-20 md:py-28">
        <div className="max-w-4xl mx-auto px-6">
          <p className="text-xs font-semibold tracking-widest uppercase text-[#161aff] mb-3 text-center">What we stand for</p>
          <h2 className="text-3xl md:text-4xl font-bold text-center mb-14">Three things we never compromise on.</h2>
          <div className="grid md:grid-cols-3 gap-8">
            {[
              {
                icon: Wrench,
                title: "Built for the craft",
                body: "Every feature earns its place by making life easier for technicians and service advisors — the people doing the real work.",
              },
              {
                icon: Zap,
                title: "Fast, not fussy",
                body: "Shops are busy. ceeda is designed to be picked up in minutes, not trained for weeks. Speed is a feature.",
              },
              {
                icon: Globe,
                title: "Made for this region",
                body: "WhatsApp. Arabic. UAE data residency. Gulf VAT. We build for how business actually works here — not how a product roadmap in California imagines it.",
              },
            ].map(({ icon: Icon, title, body }) => (
              <div key={title} className="bg-white/5 border border-white/10 rounded-2xl p-7 space-y-4">
                <div className="w-10 h-10 rounded-xl bg-[#161aff]/20 flex items-center justify-center">
                  <Icon className="w-5 h-5 text-[#161aff]" />
                </div>
                <h3 className="font-semibold text-lg">{title}</h3>
                <p className="text-slate-400 text-sm leading-relaxed">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Mission statement ─────────────────────────────────────────── */}
      <section className="max-w-3xl mx-auto px-6 py-20 md:py-28 text-center">
        <p className="text-xs font-semibold tracking-widest uppercase text-[#161aff] mb-3">Our mission</p>
        <blockquote className="text-2xl md:text-3xl font-bold leading-snug mb-8 text-foreground">
          "Give every automotive workshop — from a one-bay garage in Al Quoz to a
          multi-branch group across the Gulf — the digital tools to run a great business,
          not just fix great cars."
        </blockquote>
        <p className="text-foreground/60 text-sm">— The ceeda team</p>
      </section>

      {/* ── CTA ──────────────────────────────────────────────────────── */}
      <section className="border-t border-border bg-muted/20 py-16 md:py-20 text-center px-6">
        <h2 className="text-2xl md:text-3xl font-bold mb-3">Ready to see it in action?</h2>
        <p className="text-foreground/60 mb-8 max-w-md mx-auto">
          Join 200+ shops across the UAE already running on ceeda
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button asChild size="lg" className="bg-[#161aff] hover:bg-[#0e12cc] text-white border-0 gap-2">
            <Link href="/register">
              Create your shop <ArrowRight className="w-4 h-4" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="gap-2">
            <Link href="/pricing">
              See pricing
            </Link>
          </Button>
        </div>
      </section>

    </div>
  );
}
