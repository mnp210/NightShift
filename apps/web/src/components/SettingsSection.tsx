import { Lock, Server, ShieldCheck, Terminal } from "lucide-react";
import type { EnvironmentHealthStatus } from "../types";
import { StatusBadge } from "./StatusBadge";

interface SettingsSectionProps {
  health: EnvironmentHealthStatus | null;
  apiError: string | null;
}

export function SettingsSection({ health, apiError }: SettingsSectionProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[20px] font-semibold leading-[28px] tracking-[-0.4px] text-[#F1F5F9]">
            Settings
          </h1>
          <p className="text-[13px] text-[#94A3B8]">
            Read-only runtime configuration loaded from backend environment variables.
          </p>
        </div>
        <StatusBadge label="ENV-MANAGED" tone="neutral" dot />
      </div>

      <div className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
          <Lock className="h-4 w-4 text-[#94A3B8]" />
          Environment & Credentials Status
        </div>
        <p className="mt-1 text-[12px] text-[#7C8B9E]">
          Tokens and provider endpoints stay exclusively in <code>.env</code> on the host and are
          never returned to the browser.
        </p>

        {apiError && !health ? (
          <div className="mt-4 rounded-[6px] border border-[#F87171]/35 bg-[#331419] px-3 py-2 text-[12px] text-[#FCA5A5]">
            Runtime configuration unavailable while the backend API is offline.
          </div>
        ) : !health ? (
          <div className="mt-4 h-24 animate-pulse rounded-[6px] border border-[#232B3B] bg-[#1B2230]" />
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-px overflow-hidden rounded-[6px] border border-[#232B3B] bg-[#232B3B] sm:grid-cols-2 lg:grid-cols-3">
            <SettingCell
              label="GitHub Token"
              value={health.credentials.githubConfigured ? "Configured" : "Not configured"}
              tone={health.credentials.githubConfigured ? "green" : "amber"}
            />
            <SettingCell
              label="SonarQube Token / Mode"
              value={health.credentials.sonarQubeConfigured ? "Configured" : "Not configured"}
              tone={health.credentials.sonarQubeConfigured ? "green" : "amber"}
            />
            <SettingCell
              label="SonarQube Host"
              value={health.credentials.sonarQubeHostUrl}
              mono
            />
            <SettingCell
              label="LLM Provider"
              value={health.credentials.llmProvider || "Unconfigured"}
              tone={health.credentials.llmProviderConfigured ? "cyan" : "amber"}
            />
            <SettingCell
              label="Backend Service"
              value={`v${health.version} · Node ${health.nodeVersion}`}
              mono
            />
            <SettingCell label="Uptime" value={`${health.uptimeSeconds}s`} mono />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
            <Terminal className="h-4 w-4 text-[#22D3EE]" />
            Toolchain Probes
          </div>
          <div className="mt-3 divide-y divide-[#232B3B] text-[12px]">
            <ProbeRow
              name="Omega Core / SDK / Memory"
              status={
                health
                  ? health.omega.coreLoaded &&
                    health.omega.sdkLoaded &&
                    health.omega.memoryLoaded
                    ? "LOADED"
                    : "DEGRADED"
                  : "UNAVAILABLE"
              }
              tone={
                health?.omega.coreLoaded && health.omega.sdkLoaded && health.omega.memoryLoaded
                  ? "green"
                  : "amber"
              }
            />
            <ProbeRow
              name="Git CLI"
              status={health ? (health.tools.git.available ? health.tools.git.version ?? "AVAILABLE" : "MISSING") : "UNAVAILABLE"}
              tone={health?.tools.git.available ? "green" : "red"}
            />
            <ProbeRow
              name="Tirion CLI"
              status={
                health
                  ? health.tools.tirion.available
                    ? health.tools.tirion.version ?? "AVAILABLE"
                    : "MISSING"
                  : "UNAVAILABLE"
              }
              tone={health?.tools.tirion.available ? "green" : "amber"}
            />
          </div>
        </div>

        <div className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
            <ShieldCheck className="h-4 w-4 text-[#34D399]" />
            Enforced Safety Policy
          </div>
          <div className="mt-3 divide-y divide-[#232B3B] text-[12px]">
            <ProbeRow
              name="Auto-merge"
              status="DISABLED"
              tone="cyan"
            />
            <ProbeRow
              name="Direct default branch edits"
              status="FORBIDDEN"
              tone="cyan"
            />
            <ProbeRow
              name="Isolated Git branches"
              status="REQUIRED"
              tone="cyan"
            />
            <ProbeRow
              name="Human PR review"
              status="REQUIRED"
              tone="cyan"
            />
          </div>
        </div>
      </div>

      <div className="rounded-[8px] border border-[#232B3B] bg-[#10141D] px-4 py-3 text-[12px] text-[#94A3B8]">
        <div className="flex items-center gap-2">
          <Server className="h-3.5 w-3.5 text-[#7C8B9E]" />
          <span>
            To modify configuration, update <code>.env</code> on the host and restart{" "}
            <code>npm run dev:api</code>.
          </span>
        </div>
      </div>
    </div>
  );
}

function SettingCell({
  label,
  value,
  tone,
  mono
}: {
  label: string;
  value: string;
  tone?: "green" | "amber" | "cyan" | "neutral";
  mono?: boolean;
}) {
  return (
    <div className="bg-[#151A25] p-3">
      <div className="text-[12px] text-[#7C8B9E]">{label}</div>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        {tone ? (
          <StatusBadge label={value.toUpperCase()} tone={tone} dot />
        ) : (
          <span className={`truncate text-[12px] text-[#F1F5F9] ${mono ? "font-mono" : ""}`}>
            {value}
          </span>
        )}
      </div>
    </div>
  );
}

function ProbeRow({
  name,
  status,
  tone
}: {
  name: string;
  status: string;
  tone: "green" | "amber" | "red" | "cyan" | "neutral";
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <span className="text-[#E2E8F0]">{name}</span>
      <StatusBadge label={status} tone={tone} />
    </div>
  );
}
