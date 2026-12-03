import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentChannelResult, DocumentMessageLog } from "@workspace/api-client-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { getTenantSlug } from "@/lib/tenant";
import { formatDocumentSendResult } from "@/lib/documentSendResult";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Kind = "invoice" | "quotation";
const resource = (kind: Kind) => kind === "invoice" ? "invoices" : "quotations";
export function channelArray(channels: { whatsapp: boolean; email: boolean }) {
  return (["whatsapp", "email"] as const).filter(channel => channels[channel]);
}
export function showSendResult(result: { results: DocumentChannelResult[] }) {
  const message = formatDocumentSendResult(result.results);
  if (result.results.every(r => r.success)) toast.success(message);
  else toast.error(message, { duration: 10000 });
}

export function DocumentShareButton({ kind, id }: { kind: Kind; id: string }) {
  const [open, setOpen] = useState(false);
  const [channels, setChannels] = useState({ whatsapp: false, email: false });
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/${resource(kind)}/${id}/send?tenant=${getTenantSlug()}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: channelArray(channels) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not send document");
      return result;
    },
    onSuccess: result => { showSendResult(result); setOpen(false); },
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => {
      for (const key of [[kind, id], [resource(kind)], ["job"], ["message-log"]]) qc.invalidateQueries({ queryKey: key });
    },
  });
  return <>
    <Button size="sm" variant={kind === "quotation" ? "default" : "outline"}
      onClick={() => { setChannels({ whatsapp: false, email: false }); setOpen(true); }}>
      {kind === "quotation" ? "Send Estimation for Approval" : "Share"}
    </Button>
    <Dialog open={open} onOpenChange={v => { if (!send.isPending) setOpen(v); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Share {kind === "invoice" ? "invoice" : "quotation"}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Send only through the channels you select.</p>
        {(["whatsapp", "email"] as const).map(channel => <label key={channel} className="flex items-center gap-3 rounded-lg border p-4">
          <input type="checkbox" checked={channels[channel]} disabled={send.isPending}
            onChange={e => setChannels(current => ({ ...current, [channel]: e.target.checked }))} />
          {channel === "whatsapp" ? "WhatsApp" : "Email"}
        </label>)}
        <DialogFooter>
          <Button variant="outline" disabled={send.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={!channelArray(channels).length || send.isPending} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export function SentHistory({ kind, id }: { kind: Kind; id: string }) {
  const tenant = getTenantSlug();
  const query = useQuery<DocumentMessageLog[]>({
    queryKey: ["message-log", tenant, kind, id],
    queryFn: async () => {
      const response = await fetch(`${API}/api/${resource(kind)}/${id}/sent-history?tenant=${tenant}`);
      if (!response.ok) throw new Error("Could not load sent history");
      return response.json();
    },
    staleTime: 0, refetchInterval: 30000,
  });
  return <section className="rounded-xl border bg-card p-4 my-4">
    <h3 className="font-semibold mb-1">Sent history</h3>
    <p className="text-xs text-muted-foreground mb-3">“Sent” means accepted by the provider, not confirmed delivered or read.</p>
    {query.isLoading ? <p className="text-sm">Loading sent history…</p> : query.isError ?
      <div role="alert">Could not load sent history. <Button variant="link" onClick={() => query.refetch()}>Retry</Button></div> :
      !query.data?.length ? <p className="text-sm text-muted-foreground">No send attempts recorded yet.</p> :
      <div className="overflow-x-auto"><table className="w-full text-sm text-left">
        <thead><tr>{["Channel", "Recipient", "Time", "Status", "Provider ID / error"].map(label => <th key={label} className="p-2 border-b font-medium">{label}</th>)}</tr></thead>
        <tbody>{query.data.map(row => <tr key={row.id}>
          <td className="p-2 border-b">{row.channel === "whatsapp" ? "WhatsApp" : "Email"}</td>
          <td className="p-2 border-b">{row.recipient || "Not available"}</td>
          <td className="p-2 border-b whitespace-nowrap">{new Date(row.created_at).toLocaleString()}</td>
          <td className={`p-2 border-b ${row.status === "failed" ? "text-red-600" : ""}`}>{row.status === "pending" ? "Pending / unconfirmed" : row.status === "sent" ? "Sent" : "Failed"}</td>
          <td className="p-2 border-b break-all">{row.error || row.provider_id || "—"}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}
