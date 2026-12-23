export type BadgeTone = "neutral" | "blue" | "cyan" | "green" | "amber" | "red";

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "border-[#232B3B] bg-[#1B2230] text-[#94A3B8]",
  blue: "border-[#60A5FA]/35 bg-[#132644] text-[#93C5FD]",
  cyan: "border-[#22D3EE]/35 bg-[#0E3A47] text-[#67E8F9]",
  green: "border-[#34D399]/35 bg-[#0B2E26] text-[#4EDEA3]",
  amber: "border-[#FBBF24]/35 bg-[#2D210B] text-[#FCD34D]",
  red: "border-[#F87171]/35 bg-[#331419] text-[#FCA5A5]"
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[#7C8B9E]",
  blue: "bg-[#60A5FA]",
  cyan: "bg-[#22D3EE]",
  green: "bg-[#34D399]",
  amber: "bg-[#FBBF24]",
  red: "bg-[#F87171]"
};

export function StatusBadge({ label, tone = "neutral", dot = false }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border px-2 py-0.5 font-mono text-[12px] font-medium leading-[14px] tracking-[0.02em] whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASSES[tone]}`} />}
      {label}
    </span>
  );
}
