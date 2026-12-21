interface StatusBadgeProps {
  label: string;
  tone?: "neutral" | "blue" | "cyan" | "purple" | "green" | "amber" | "red";
}

const TONE_CLASSES: Record<NonNullable<StatusBadgeProps["tone"]>, string> = {
  neutral: "border-slate-700/80 bg-slate-900/80 text-slate-300",
  blue: "border-blue-500/40 bg-blue-500/10 text-blue-300",
  cyan: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
  purple: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  red: "border-rose-500/40 bg-rose-500/10 text-rose-300"
};

export function StatusBadge({ label, tone = "neutral" }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}
