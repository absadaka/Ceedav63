import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TeamMemberDetailsInput, TeamMemberDetailsResult } from "@workspace/api-client-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Mounted only while open, so reopening always starts with the latest saved details. */
export function EditMemberDialog({ member, tenant, onClose }: {
  member: { id: string; name: string; email: string; phone?: string | null; status?: string };
  tenant: string; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [phone, setPhone] = useState(member.phone ?? "");
  const emailChanged = email.trim().toLowerCase() !== member.email.toLowerCase();
  const dirty = name.trim() !== member.name || emailChanged || phone.trim() !== (member.phone ?? "");
  const mutation = useMutation({
    mutationFn: async (): Promise<TeamMemberDetailsResult> => {
      const input: TeamMemberDetailsInput = {
        name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim() || null,
      };
      const response = await fetch(`${API}/api/team/${member.id}/details?tenant=${encodeURIComponent(tenant)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Could not save member details.");
      return result;
    },
    onSuccess: result => {
      qc.setQueryData(["team", tenant], (old: any) => old ? {
        ...old, members: old.members.map((row: { id: string }) => row.id === member.id
          ? { ...row, name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim() || null } : row),
      } : old);
      qc.invalidateQueries({ queryKey: ["team", tenant] });
      qc.invalidateQueries({ queryKey: ["technicians"] });
      toast.success("Member details updated");
      if (result.invitationEmailSent === false) {
        toast.warning(result.invitationEmailReason || "Details saved, but the invitation email could not be sent. The member can use Forgot password at the new address.");
      } else if (result.invitationEmailSent) {
        toast.success("A new invitation was sent to the updated email address.");
      }
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={open => { if (!open && !mutation.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Edit member details</DialogTitle>
          <DialogDescription>Update {member.name}'s name, email and phone number.</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => { event.preventDefault(); mutation.mutate(); }} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="team-member-name">Name</Label>
            <Input id="team-member-name" autoComplete="off" value={name} onChange={e => setName(e.target.value)}
              required maxLength={150} disabled={mutation.isPending} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-member-email">Email</Label>
            <Input id="team-member-email" type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)}
              required maxLength={254} disabled={mutation.isPending} />
            {emailChanged && <p className="text-xs text-amber-700 dark:text-amber-400">
              This changes the sign-in address and signs the member out. Old recovery links will stop working.
              {member.status === "pending" && " A new invitation will be sent to this address."}
            </p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-member-phone">Phone <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input id="team-member-phone" type="tel" autoComplete="off" value={phone} onChange={e => setPhone(e.target.value)}
              maxLength={40} disabled={mutation.isPending} />
          </div>
          {mutation.error && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={mutation.isPending || !dirty || !name.trim() || !email.trim()}>
              {mutation.isPending ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
