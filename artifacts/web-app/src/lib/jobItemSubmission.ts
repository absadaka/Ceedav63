/** Retain a failed submission's key; only a changed draft or success starts a new addition. */
export function createJobItemSubmission() {
  let pending: { key: string; body: string; scope: string } | undefined;
  return {
    prepare(body: string, scope = "") {
      if (!pending || pending.body !== body || pending.scope !== scope) pending = { key: crypto.randomUUID(), body, scope };
      return pending;
    },
    complete(key: string) {
      if (pending?.key === key) pending = undefined;
    },
  };
}
