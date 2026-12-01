import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, Loader2, Mail } from "lucide-react";
import { useSendContactEnquiry } from "@workspace/api-client-react";

export default function ContactPage() {
  const send = useSendContactEnquiry();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (send.isPending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    setError("");
    try {
      await send.mutateAsync({ data: {
        name: value("name"), email: value("email"), phone: value("phone"),
        workshop: value("workshop"), subject: value("subject"),
        message: value("message"), consent: fields.get("consent") === "on",
        website: value("website"),
      } });
      form.reset();
      setSent(true);
    } catch (err) {
      const apiError = err as { data?: { error?: string }; status?: number };
      setError(apiError.data?.error || (apiError.status === 429
        ? "Too many enquiries. Please try again later or email us directly."
        : "Your message could not be sent. Please try again or email info@ceeda.me directly."));
    }
  }

  const inputClass = "mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-950 outline-none focus:border-[#161aff] focus:ring-2 focus:ring-[#161aff]/15";
  return (
    <section className="bg-slate-50 py-16 sm:py-24">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <p className="mb-4 text-sm font-semibold uppercase tracking-wider text-[#161aff]">Contact us</p>
          <h1 className="text-4xl font-bold tracking-tight text-slate-950 sm:text-5xl">Let's talk about your workshop.</h1>
          <p className="mt-6 text-lg leading-relaxed text-slate-600">Have a question about Ceeda, our plans or getting started? Send us a message and our team will get back to you.</p>
          <a href="mailto:info@ceeda.me" className="mt-8 inline-flex items-center gap-3 font-semibold text-[#161aff] hover:underline"><Mail className="h-5 w-5" />info@ceeda.me</a>
          <div className="mt-10 border-t border-slate-200 pt-8">
            <h2 className="font-semibold text-slate-950">Want to see Ceeda in action?</h2>
            <Link href="/demo" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-[#161aff] hover:underline">Book a demo <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
          {sent ? (
            <div role="status" className="py-14 text-center">
              <CheckCircle2 className="mx-auto mb-5 h-12 w-12 text-[#161aff]" />
              <h2 className="text-2xl font-bold text-slate-950">Thanks for getting in touch.</h2>
              <p className="mt-3 text-slate-600">Your message has been sent to our team.</p>
              <button type="button" onClick={() => setSent(false)} className="mt-6 font-semibold text-[#161aff] hover:underline">Send another message</button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-5">
              <h2 className="text-2xl font-bold text-slate-950">Send us a message</h2>
              <p className="text-sm text-slate-500">Fields marked * are required.</p>
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="text-sm font-medium text-slate-700">Full name *<input name="name" autoComplete="name" required maxLength={100} className={inputClass} /></label>
                <label className="text-sm font-medium text-slate-700">Email address *<input name="email" type="email" autoComplete="email" required maxLength={254} className={inputClass} /></label>
                <label className="text-sm font-medium text-slate-700">Phone number<input name="phone" type="tel" autoComplete="tel" maxLength={40} className={inputClass} /></label>
                <label className="text-sm font-medium text-slate-700">Workshop / company<input name="workshop" autoComplete="organization" maxLength={150} className={inputClass} /></label>
              </div>
              <label className="block text-sm font-medium text-slate-700">Subject *<input name="subject" required maxLength={150} className={inputClass} /></label>
              <label className="block text-sm font-medium text-slate-700">Message *<textarea name="message" required minLength={10} maxLength={5000} rows={5} className={`${inputClass} resize-y`} /></label>
              <div className="hidden" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
              <label className="flex items-start gap-3 text-sm leading-relaxed text-slate-600"><input name="consent" type="checkbox" required className="mt-1 h-4 w-4 shrink-0 accent-[#161aff]" /><span>I agree to be contacted about my enquiry and have read the <Link href="/legal#privacy" className="text-[#161aff] underline">Privacy Policy</Link>. *</span></label>
              {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              <button disabled={send.isPending} type="submit" className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#161aff] px-6 py-3.5 font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60">
                {send.isPending ? <><Loader2 className="h-4 w-4 animate-spin" />Sending…</> : <>Send message <ArrowRight className="h-4 w-4" /></>}
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
