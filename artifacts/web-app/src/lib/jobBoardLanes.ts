/** Board groupings only: underlying workflow statuses and transition gates stay unchanged. */
export const JOB_BOARD_LANES = [
  { key: "new", label: "New", statusKeys: ["new"], color: "bg-slate-100 text-slate-700 border-slate-300" },
  { key: "waiting", label: "Checked-in", statusKeys: ["waiting"], color: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  { key: "on_hold", label: "Inspection", statusKeys: ["on_hold", "qc"], color: "bg-indigo-100 text-indigo-800 border-indigo-300" },
  { key: "in_progress", label: "Work in Progress", statusKeys: ["in_progress", "waiting_parts"], color: "bg-orange-100 text-orange-800 border-orange-300" },
  { key: "completed", label: "Work Done", statusKeys: ["completed", "invoiced", "paid"], color: "bg-green-100 text-green-800 border-green-300" },
  { key: "delivered", label: "Delivered", statusKeys: ["delivered"], color: "bg-teal-100 text-teal-800 border-teal-300" },
] as const;
