import type { ReactNode } from "react";

export type SignalTone = "neutral" | "accent" | "ok" | "fail" | "warn" | "info";

const TONE_TEXT: Record<SignalTone, string> = {
  neutral: "text-[#B0B0B8]",
  accent: "text-[#E8A23B]",
  ok: "text-[#5AD4A5]",
  fail: "text-[#F2938E]",
  warn: "text-[#ECC66E]",
  info: "text-[#8EC0F3]"
};

const TONE_SURFACE: Record<SignalTone, string> = {
  neutral: "border-[#27272D] bg-[#16161A] text-[#B0B0B8]",
  accent: "border-[#E8A23B]/40 bg-[#291F0F] text-[#F0B45A]",
  ok: "border-[#2FB886]/35 bg-[#0D241C] text-[#5AD4A5]",
  fail: "border-[#E35D56]/40 bg-[#2B1413] text-[#F2938E]",
  warn: "border-[#D9A641]/35 bg-[#261E0F] text-[#ECC66E]",
  info: "border-[#5C9BE0]/35 bg-[#112033] text-[#8EC0F3]"
};

const TONE_DOT: Record<SignalTone, string> = {
  neutral: "bg-[#83838F]",
  accent: "bg-[#E8A23B]",
  ok: "bg-[#2FB886]",
  fail: "bg-[#E35D56]",
  warn: "bg-[#D9A641]",
  info: "bg-[#5C9BE0]"
};

export function SignalTag({
  label,
  tone = "neutral",
  dot = false,
  pulse = false
}: {
  label: string;
  tone?: SignalTone;
  dot?: boolean;
  pulse?: boolean;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-medium leading-[14px] tracking-[0.03em] whitespace-nowrap ${TONE_SURFACE[tone]}`}
    >
      {dot && (
        <span className="relative inline-flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className={`rn-live-dot absolute inset-0 rounded-full ${TONE_DOT[tone]}`}
              aria-hidden="true"
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${TONE_DOT[tone]}`} />
        </span>
      )}
      {label}
    </span>
  );
}

export function BandHeading({
  title,
  meta,
  action
}: {
  title: string;
  meta?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="font-display text-[14px] font-semibold tracking-[-0.01em] text-[#F4F4F1]">
          {title}
        </h2>
        {meta && <span className="font-mono text-[11px] text-[#83838F]">{meta}</span>}
      </div>
      {action}
    </div>
  );
}

export function StatusText({
  tone,
  children
}: {
  tone: SignalTone;
  children: ReactNode;
}) {
  return <span className={`font-mono text-[11px] font-medium ${TONE_TEXT[tone]}`}>{children}</span>;
}

export function ProgressBar({
  completed,
  total,
  tone = "ok"
}: {
  completed: number;
  total: number;
  tone?: "accent" | "ok" | "fail" | "neutral";
}) {
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const barColor =
    tone === "accent"
      ? "bg-[#E8A23B]"
      : tone === "fail"
        ? "bg-[#E35D56]"
        : tone === "ok"
          ? "bg-[#2FB886]"
          : "bg-[#3A3A44]";

  return (
    <div className="flex items-center gap-2.5">
      <div className="h-[3px] w-28 overflow-hidden rounded-[2px] bg-[#27272D]">
        <div
          className={`h-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="font-mono text-[11px] text-[#B0B0B8] tabular-nums">
        {completed}/{total}
      </span>
    </div>
  );
}

export function DiagnosticDisclosure({
  summary,
  detail,
  label = "Inspect diagnostic output",
  tone = "neutral"
}: {
  summary: string;
  detail: string;
  label?: string;
  tone?: "neutral" | "fail";
}) {
  return (
    <div className="min-w-0">
      <p className={`text-[12px] leading-[18px] ${tone === "fail" ? "text-[#F2938E]" : "text-[#F4F4F1]"}`}>
        {summary}
      </p>
      <details className="mt-1.5">
        <summary className="cursor-pointer select-none font-mono text-[11px] text-[#E8A23B] hover:text-[#F0B45A]">
          {label}
        </summary>
        <pre className="mt-1.5 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-[4px] border border-[#27272D] bg-[#0C0C0E] p-3 font-mono text-[11px] leading-[17px] text-[#B0B0B8]">
          {detail}
        </pre>
      </details>
    </div>
  );
}

export function RepoNightMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="24" height="24" rx="5" fill="#16161A" stroke="#3A3A44" strokeWidth="1" />
      <path
        d="M14.9 6.2a6.2 6.2 0 1 0 2.9 8.7 5 5 0 0 1-2.9-8.7Z"
        fill="#E8A23B"
      />
      <circle cx="16.4" cy="7.6" r="1.45" fill="#F4F4F1" />
    </svg>
  );
}
