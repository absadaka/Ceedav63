import type { QueryClient } from "@tanstack/react-query";

export function showInvitedMember(qc: QueryClient, slug: string, response: any) {
  if (!response.member) return;
  qc.setQueryData(["team", slug], (old: any) => {
    if (!old) return old;
    const email = response.member.email.toLowerCase();
    const members = [response.member, ...old.members.filter((m: any) => m.email.toLowerCase() !== email)];
    const invites = old.invites.filter((i: any) => i.email.toLowerCase() !== email);
    return { ...old, members, invites, stats: { ...old.stats,
      total: members.length + invites.length, pending_invites: members.filter((m: any) => m.status === "pending").length + invites.length,
    } };
  });
}
