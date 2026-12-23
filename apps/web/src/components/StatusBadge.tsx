import { SignalTag, type SignalTone } from "./ui";

export type BadgeTone = "neutral" | "blue" | "cyan" | "green" | "amber" | "red";

const MAP_TONE: Record<BadgeTone, SignalTone> = {
  neutral: "neutral",
  blue: "info",
  cyan: "accent",
  green: "ok",
  amber: "warn",
  red: "fail"
};

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
}

export function StatusBadge({ label, tone = "neutral", dot = false, pulse = false }: StatusBadgeProps) {
  return <SignalTag label={label} tone={MAP_TONE[tone]} dot={dot} pulse={pulse} />;
}
