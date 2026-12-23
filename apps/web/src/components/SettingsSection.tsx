import { useEffect, useState } from "react";
import {
  Clock,
  Cpu,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2
} from "lucide-react";
import { apiClient } from "../api";
import type {
  AiProviderMode,
  EnvironmentHealthStatus,
  ProviderConnectionState,
  ProviderTestResult,
  RuntimeSettingsResponse,
  SonarQubeConnectionStatus
} from "../types";
import { BandHeading, SignalTag, type SignalTone } from "./ui";

interface SettingsSectionProps {
  health: EnvironmentHealthStatus | null;
  apiError: string | null;
  runtimeSettings: RuntimeSettingsResponse | null;
  onSettingsUpdated: (next: RuntimeSettingsResponse) => void;
}

function providerStateMeta(state: ProviderConnectionState | undefined): {
  label: string;
  tone: SignalTone;
} {
  switch (state) {
    case "connected":
      return { label: "CONNECTED", tone: "ok" };
    case "disconnected":
      return { label: "DISCONNECTED", tone: "fail" };
    case "invalid_api_key":
      return { label: "INVALID API KEY", tone: "fail" };
    case "model_unavailable":
      return { label: "MODEL UNAVAILABLE", tone: "warn" };
    case "unsupported_format":
      return { label: "UNSUPPORTED FORMAT", tone: "warn" };
    case "connection_error":
      return { label: "CONNECTION ERROR", tone: "fail" };
    default:
      return { label: "NOT TESTED", tone: "neutral" };
  }
}

export function SettingsSection({
  health,
  apiError,
  runtimeSettings,
  onSettingsUpdated
}: SettingsSectionProps) {
  const [liveSonar, setLiveSonar] = useState<SonarQubeConnectionStatus | null>(null);
  const [sonarChecking, setSonarChecking] = useState(false);
  const [sonarCheckError, setSonarCheckError] = useState<string | null>(null);

  // Execution & AI Model draft state
  const [runDurationMinutes, setRunDurationMinutes] = useState(
    runtimeSettings?.runDurationMinutes ?? 8
  );
  const [aiProviderMode, setAiProviderMode] = useState<AiProviderMode>(
    runtimeSettings?.aiProviderMode ?? "ollama"
  );
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(
    runtimeSettings?.ollamaBaseUrl ?? "http://127.0.0.1:11434"
  );
  const [ollamaModel, setOllamaModel] = useState(
    runtimeSettings?.ollamaModel ?? "qwen3:4b-instruct"
  );
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaLoading, setOllamaLoading] = useState(false);
  const [ollamaDetails, setOllamaDetails] = useState<string | null>(null);

  const [cloudPreset, setCloudPreset] = useState(
    runtimeSettings?.cloudProviderPreset ?? "openai"
  );
  const [cloudProviderName, setCloudProviderName] = useState(
    runtimeSettings?.cloudProviderName ?? "OpenAI"
  );
  const [cloudBaseUrl, setCloudBaseUrl] = useState(
    runtimeSettings?.cloudBaseUrl ?? "https://api.openai.com/v1"
  );
  const [cloudModelId, setCloudModelId] = useState(runtimeSettings?.cloudModelId ?? "");
  const [cloudApiKeyInput, setCloudApiKeyInput] = useState("");
  const [showCloudKey, setShowCloudKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(
    null
  );
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(
    runtimeSettings?.lastTestResult ?? null
  );

  useEffect(() => {
    if (!runtimeSettings) return;
    setRunDurationMinutes(runtimeSettings.runDurationMinutes);
    setAiProviderMode(runtimeSettings.aiProviderMode);
    setOllamaBaseUrl(runtimeSettings.ollamaBaseUrl);
    setOllamaModel(runtimeSettings.ollamaModel);
    setCloudPreset(runtimeSettings.cloudProviderPreset);
    setCloudProviderName(runtimeSettings.cloudProviderName);
    setCloudBaseUrl(runtimeSettings.cloudBaseUrl);
    setCloudModelId(runtimeSettings.cloudModelId);
    setTestResult(runtimeSettings.lastTestResult);
  }, [runtimeSettings]);

  const omegaLoaded = Boolean(
    health?.omega.coreLoaded && health?.omega.sdkLoaded && health?.omega.memoryLoaded
  );

  const staticSonar = health?.credentials.sonarQubeStatus;
  const publicReadAccess =
    liveSonar?.publicReadAccess ?? staticSonar?.publicReadAccess ?? "unavailable";
  const authState =
    liveSonar?.authenticatedAccess ??
    staticSonar?.authenticatedAccess ??
    (health?.credentials.sonarQubeTokenConfigured ? "not_checked" : "missing");
  const projectAccess =
    liveSonar?.projectAccessibility ?? staticSonar?.projectAccessibility ?? "not_checked";
  const analysisCap =
    liveSonar?.analysisCapability ?? staticSonar?.analysisCapability ?? "main_only_ci_secret";
  const gateStatus = liveSonar?.qualityGateStatus ?? staticSonar?.qualityGateStatus;

  const statusMeta = providerStateMeta(testResult?.state);
  const presets = runtimeSettings?.presets ?? [];

  async function handleRefreshOllamaModels() {
    setOllamaLoading(true);
    setOllamaDetails(null);
    try {
      const res = await apiClient.listOllamaModels(ollamaBaseUrl);
      setOllamaModels(res.models);
      setOllamaDetails(res.details);
    } catch (error) {
      setOllamaModels([]);
      setOllamaDetails(
        error instanceof Error ? error.message : "Failed to reach Ollama server."
      );
    } finally {
      setOllamaLoading(false);
    }
  }

  async function handleSaveSettings() {
    setSaving(true);
    setSaveMessage(null);
    try {
      const updated = await apiClient.saveSettings({
        runDurationMinutes,
        aiProviderMode,
        ollamaBaseUrl,
        ollamaModel,
        cloudProviderPreset: cloudPreset,
        cloudProviderName,
        cloudBaseUrl,
        cloudModelId,
        ...(cloudApiKeyInput.trim() ? { cloudApiKey: cloudApiKeyInput.trim() } : {})
      });
      setCloudApiKeyInput("");
      setShowCloudKey(false);
      onSettingsUpdated(updated);
      setTestResult(updated.lastTestResult);
      setSaveMessage({
        kind: "ok",
        text: "Settings saved. Cloud API keys remain in session memory only (never written to disk)."
      });
    } catch (error) {
      setSaveMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Failed to save settings."
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestProvider() {
    setTesting(true);
    setSaveMessage(null);
    try {
      const result = await apiClient.testProviderConnection({
        mode: aiProviderMode,
        ollamaBaseUrl,
        ollamaModel,
        cloudProviderPreset: cloudPreset,
        cloudProviderName,
        cloudBaseUrl,
        cloudModelId,
        ...(cloudApiKeyInput.trim() ? { cloudApiKey: cloudApiKeyInput.trim() } : {})
      });
      setTestResult(result);
      if (result.mode === "ollama" && result.availableModels) {
        setOllamaModels(result.availableModels);
      }
    } catch (error) {
      setTestResult({
        mode: aiProviderMode,
        state: "connection_error",
        providerName: aiProviderMode === "ollama" ? "Ollama (Local)" : cloudProviderName,
        baseUrl: aiProviderMode === "ollama" ? ollamaBaseUrl : cloudBaseUrl,
        model: aiProviderMode === "ollama" ? ollamaModel : cloudModelId,
        message: error instanceof Error ? error.message : "Connection test failed.",
        checkedAt: new Date().toISOString()
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleClearCloudKey() {
    setSaving(true);
    setSaveMessage(null);
    try {
      const updated = await apiClient.clearCloudApiKey();
      setCloudApiKeyInput("");
      setShowCloudKey(false);
      onSettingsUpdated(updated);
      setTestResult(updated.lastTestResult);
      setSaveMessage({ kind: "ok", text: "Session cloud API key cleared." });
    } catch (error) {
      setSaveMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Failed to clear cloud API key."
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifySonar() {
    setSonarChecking(true);
    setSonarCheckError(null);
    try {
      const result = await apiClient.getIntegrationsStatus();
      setLiveSonar(result.sonarqube);
    } catch (error) {
      setSonarCheckError(
        error instanceof Error ? error.message : "Failed to verify live SonarQube status."
      );
    } finally {
      setSonarChecking(false);
    }
  }

  function handlePresetChange(presetId: string) {
    setCloudPreset(presetId);
    const found = presets.find((item) => item.id === presetId);
    if (found) {
      setCloudProviderName(found.label);
      if (found.baseUrl) setCloudBaseUrl(found.baseUrl);
    }
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#E8A23B]">
            Runtime Configuration
          </p>
          <h1 className="mt-1 font-display text-[24px] font-semibold leading-[30px] tracking-[-0.03em] text-[#F4F4F1]">
            Settings
          </h1>
          <p className="mt-1 text-[13px] text-[#B0B0B8]">
            Configure demo run duration, AI model provider, and inspect live host integrations.
          </p>
        </div>
        <SignalTag label="SESSION CREDENTIALS · SAFE" tone="neutral" dot />
      </header>

      {/* Current Status Strip */}
      <section className="grid grid-cols-2 gap-4 rounded-[6px] border border-[#27272D] bg-[#111114] p-4 lg:grid-cols-4">
        <StatusCell
          label="Active Provider"
          value={runtimeSettings?.effectiveProvider ?? health?.credentials.llmProvider ?? "—"}
        />
        <StatusCell
          label="Active Model"
          value={runtimeSettings?.effectiveModel ?? "—"}
        />
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F]">
            Connection State
          </div>
          <div className="mt-1.5">
            <SignalTag label={statusMeta.label} tone={statusMeta.tone} dot />
          </div>
        </div>
        <StatusCell
          label="Run Duration"
          value={
            runtimeSettings
              ? `${runtimeSettings.runDurationMinutes} min (5–10m)`
              : "8 min (5–10m)"
          }
        />
      </section>

      {/* Execution Duration (5-10 min, default 8) */}
      <section className="space-y-4 border-y border-[#27272D] py-6">
        <BandHeading
          title="Execution"
          meta="demo run deadline · 5–10 minutes (default 8)"
          action={<Clock className="h-4 w-4 text-[#E8A23B]" />}
        />
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5" role="group" aria-label="Run duration presets">
            {[5, 6, 7, 8, 9, 10].map((minutes) => {
              const active = runDurationMinutes === minutes;
              return (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRunDurationMinutes(minutes)}
                  className={`rounded-[4px] border px-3 py-1.5 font-mono text-[12px] font-medium transition-colors duration-100 ${
                    active
                      ? "border-[#E8A23B]/60 bg-[#291F0F] text-[#F0B45A]"
                      : "border-[#27272D] bg-[#16161A] text-[#B0B0B8] hover:border-[#3A3A44] hover:text-[#F4F4F1]"
                  }`}
                >
                  {minutes}m
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="settings-duration" className="font-mono text-[11px] text-[#83838F]">
              Minutes
            </label>
            <input
              id="settings-duration"
              type="number"
              min={5}
              max={10}
              value={runDurationMinutes}
              onChange={(e) => setRunDurationMinutes(Number(e.target.value))}
              className="w-20 rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
            />
          </div>
          <p className="text-[12px] text-[#83838F]">
            Enforced directly by the Omega workflow deadline (stops scheduling new work & saves checkpoints).
          </p>
        </div>
      </section>

      {/* AI Model Configuration */}
      <section className="space-y-5 border-b border-[#27272D] pb-6">
        <BandHeading
          title="AI Model"
          meta="routed directly to Tirion worker & Omega"
          action={<Cpu className="h-4 w-4 text-[#E8A23B]" />}
        />

        {/* Mode toggle */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="AI provider mode">
          <button
            type="button"
            aria-pressed={aiProviderMode === "ollama"}
            onClick={() => setAiProviderMode("ollama")}
            className={`rounded-[4px] border px-3.5 py-2 text-[12px] font-medium transition-colors duration-100 ${
              aiProviderMode === "ollama"
                ? "border-[#E8A23B]/60 bg-[#291F0F] text-[#F0B45A]"
                : "border-[#27272D] bg-[#16161A] text-[#B0B0B8] hover:border-[#3A3A44]"
            }`}
          >
            Local Model — Ollama
          </button>
          <button
            type="button"
            aria-pressed={aiProviderMode === "cloud"}
            onClick={() => setAiProviderMode("cloud")}
            className={`rounded-[4px] border px-3.5 py-2 text-[12px] font-medium transition-colors duration-100 ${
              aiProviderMode === "cloud"
                ? "border-[#E8A23B]/60 bg-[#291F0F] text-[#F0B45A]"
                : "border-[#27272D] bg-[#16161A] text-[#B0B0B8] hover:border-[#3A3A44]"
            }`}
          >
            Cloud API — OpenAI-Compatible
          </button>
        </div>

        {aiProviderMode === "ollama" ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-5">
              <label htmlFor="ollama-url" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                Ollama Base URL (loopback only)
              </label>
              <input
                id="ollama-url"
                type="text"
                value={ollamaBaseUrl}
                onChange={(e) => setOllamaBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <label htmlFor="ollama-model" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                Installed Model
              </label>
              {ollamaModels.length > 0 ? (
                <select
                  id="ollama-model"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                >
                  {!ollamaModels.includes(ollamaModel) && ollamaModel && (
                    <option value={ollamaModel}>{ollamaModel} (not installed)</option>
                  )}
                  {ollamaModels.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="ollama-model"
                  type="text"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  placeholder="qwen3:4b-instruct"
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              )}
            </div>
            <div className="flex items-end md:col-span-3">
              <button
                type="button"
                onClick={() => void handleRefreshOllamaModels()}
                disabled={ollamaLoading}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-3 py-2 font-mono text-[11px] font-medium text-[#F4F4F1] hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${ollamaLoading ? "animate-spin" : ""}`} />
                {ollamaLoading ? "Fetching..." : "Fetch Models"}
              </button>
            </div>
            {ollamaDetails && (
              <p className="font-mono text-[11px] text-[#B0B0B8] md:col-span-12">{ollamaDetails}</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="md:col-span-3">
                <label htmlFor="cloud-preset" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                  Preset
                </label>
                <select
                  id="cloud-preset"
                  value={cloudPreset}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label htmlFor="cloud-name" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                  Provider Name
                </label>
                <input
                  id="cloud-name"
                  type="text"
                  value={cloudProviderName}
                  onChange={(e) => setCloudProviderName(e.target.value)}
                  placeholder="Custom Provider"
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>
              <div className="md:col-span-6">
                <label htmlFor="cloud-base-url" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                  API Base URL (OpenAI-compatible /v1)
                </label>
                <input
                  id="cloud-base-url"
                  type="text"
                  value={cloudBaseUrl}
                  onChange={(e) => setCloudBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>
              <div className="md:col-span-5">
                <label htmlFor="cloud-model" className="mb-1 block font-mono text-[11px] text-[#83838F]">
                  Model ID
                </label>
                <input
                  id="cloud-model"
                  type="text"
                  value={cloudModelId}
                  onChange={(e) => setCloudModelId(e.target.value)}
                  placeholder="e.g. gpt-4o-mini"
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>
              <div className="md:col-span-7">
                <div className="mb-1 flex items-center justify-between font-mono text-[11px]">
                  <label htmlFor="cloud-api-key" className="text-[#83838F]">
                    API Key (session-only memory · never written to disk)
                  </label>
                  {runtimeSettings?.cloudApiKeyConfigured && (
                    <span className="text-[#5AD4A5]">
                      Stored ({runtimeSettings.cloudApiKeySource === "env" ? "host .env" : "session memory"})
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <input
                      id="cloud-api-key"
                      type={showCloudKey ? "text" : "password"}
                      value={cloudApiKeyInput}
                      onChange={(e) => setCloudApiKeyInput(e.target.value)}
                      autoComplete="off"
                      placeholder={
                        runtimeSettings?.cloudApiKeyConfigured
                          ? "•••••••••••••••• (leave blank to keep)"
                          : "Enter API key"
                      }
                      className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] py-2 pl-2.5 pr-9 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCloudKey((prev) => !prev)}
                      aria-label={showCloudKey ? "Hide API key" : "Show API key"}
                      className="absolute right-2 top-2 text-[#83838F] hover:text-[#F4F4F1]"
                    >
                      {showCloudKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClearCloudKey()}
                    disabled={saving || (!runtimeSettings?.cloudApiKeyConfigured && !cloudApiKeyInput)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[#E35D56]/40 bg-[#2B1413] px-2.5 py-2 font-mono text-[11px] text-[#F2938E] hover:bg-[#2B1413]/80 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear Key
                  </button>
                </div>
              </div>
            </div>
            <p className="rounded-[4px] border border-[#D9A641]/30 bg-[#261E0F]/50 px-3 py-2 text-[11px] text-[#ECC66E]">
              Security note: Cloud API keys are held in backend process memory only (cleared on API restart) and never saved in plaintext or returned to the browser. Verify tool-calling support with a real provider before running unattended fixes.
            </p>
          </div>
        )}

        {/* Action Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => void handleTestProvider()}
            disabled={testing}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-3.5 py-1.5 text-[12px] font-medium text-[#F4F4F1] hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`} />
            {testing ? "Testing..." : "Test Connection"}
          </button>
          <button
            type="button"
            onClick={() => void handleSaveSettings()}
            disabled={saving}
            className="rounded-[4px] bg-[#E8A23B] px-3.5 py-1.5 text-[12px] font-semibold text-[#1A1205] hover:bg-[#F0B45A] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Configuration"}
          </button>
          <SignalTag label={statusMeta.label} tone={statusMeta.tone} dot />
        </div>

        {testResult && (
          <div
            className={`rounded-[4px] border px-3 py-2 font-mono text-[11px] ${
              testResult.state === "connected"
                ? "border-[#2FB886]/35 bg-[#0D241C] text-[#5AD4A5]"
                : testResult.state === "model_unavailable" ||
                    testResult.state === "unsupported_format"
                  ? "border-[#D9A641]/35 bg-[#261E0F] text-[#ECC66E]"
                  : "border-[#E35D56]/40 bg-[#2B1413] text-[#F2938E]"
            }`}
          >
            {testResult.message}
          </div>
        )}

        {saveMessage && (
          <div
            className={`rounded-[4px] border px-3 py-2 text-[12px] ${
              saveMessage.kind === "ok"
                ? "border-[#2FB886]/35 bg-[#0D241C] text-[#5AD4A5]"
                : "border-[#E35D56]/40 bg-[#2B1413] text-[#F2938E]"
            }`}
          >
            {saveMessage.text}
          </div>
        )}
      </section>

      {apiError && !health ? (
        <div className="rounded-[6px] border border-[#E35D56]/40 bg-[#2B1413] px-4 py-3 text-[12px] text-[#F2938E]">
          Host runtime probe is unavailable while the backend API is offline.
        </div>
      ) : !health ? (
        <div className="h-28 animate-pulse rounded-[6px] bg-[#16161A]" />
      ) : (
        <div className="space-y-8">
          <section>
            <BandHeading
              title="SonarQube Cloud Status"
              meta={health.credentials.sonarQubeHostUrl}
              action={
                <button
                  type="button"
                  onClick={() => void handleVerifySonar()}
                  disabled={sonarChecking}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-2.5 py-1 font-mono text-[11px] font-medium text-[#F4F4F1] transition-colors duration-100 hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${sonarChecking ? "animate-spin" : ""}`} />
                  {sonarChecking ? "Checking..." : "Verify Live Status"}
                </button>
              }
            />
            {sonarCheckError && (
              <div className="mb-3 rounded-[4px] border border-[#E35D56]/40 bg-[#2B1413] px-3 py-2 text-[12px] text-[#F2938E]">
                {sonarCheckError}
              </div>
            )}
            <div className="divide-y divide-[#27272D] border-y border-[#27272D] text-[12px]">
              <SettingRow
                label="1. Public Read Access"
                value="Anonymous REST issue discovery & main gate (does not imply authentication)"
                status={publicReadAccess === "available" ? "AVAILABLE" : "UNAVAILABLE"}
                tone={publicReadAccess === "available" ? "info" : "neutral"}
              />
              <SettingRow
                label="2. Authenticated Access"
                value="Local host SONARQUBE_TOKEN (never printed or exposed)"
                status={
                  authState === "verified"
                    ? "VERIFIED"
                    : authState === "invalid"
                      ? "INVALID AUTH"
                      : authState === "not_checked"
                        ? "TOKEN SET · UNVERIFIED"
                        : "MISSING"
                }
                tone={
                  authState === "verified"
                    ? "ok"
                    : authState === "invalid"
                      ? "fail"
                      : authState === "not_checked"
                        ? "neutral"
                        : "warn"
                }
              />
              <SettingRow
                label="3. Project Accessibility"
                value={
                  liveSonar?.error && projectAccess === "inaccessible"
                    ? liveSonar.error
                    : "Configured SonarQube project key (distinct from auth & gate)"
                }
                status={
                  projectAccess === "accessible"
                    ? "ACCESSIBLE"
                    : projectAccess === "inaccessible"
                      ? "INACCESSIBLE"
                      : projectAccess === "unconfigured"
                        ? "UNCONFIGURED"
                        : "NOT CHECKED"
                }
                tone={
                  projectAccess === "accessible"
                    ? "ok"
                    : projectAccess === "inaccessible"
                      ? "fail"
                      : "neutral"
                }
              />
              <SettingRow
                label="4. Analysis Capability"
                value="GitHub Actions uses separate secret SONAR_TOKEN (distinct from local SONARQUBE_TOKEN)"
                status={
                  analysisCap === "branch_and_main"
                    ? "BRANCH + MAIN"
                    : analysisCap === "main_only_ci_secret"
                      ? "MAIN ONLY · CI SECRET"
                      : "UNAVAILABLE"
                }
                tone={analysisCap === "branch_and_main" ? "ok" : "warn"}
              />
              <SettingRow
                label="5. Quality-Gate Status"
                value="Evaluated independently from authentication and project access"
                status={gateStatus ?? "NOT CHECKED"}
                tone={
                  gateStatus === "OK"
                    ? "ok"
                    : gateStatus === "ERROR"
                      ? "fail"
                      : gateStatus === "WARN" ||
                          gateStatus === "NONE" ||
                          gateStatus === "NOT_CONFIGURED"
                        ? "warn"
                        : "neutral"
                }
              />
            </div>
            {liveSonar?.error && projectAccess !== "inaccessible" && (
              <p className="mt-2 font-mono text-[11px] text-[#ECC66E]">{liveSonar.error}</p>
            )}
          </section>

          <section>
            <BandHeading
              title="Connections & Environment"
              meta="live /api/health probe"
              action={<Lock className="h-4 w-4 text-[#83838F]" />}
            />
            <div className="divide-y divide-[#27272D] border-y border-[#27272D] text-[12px]">
              <SettingRow
                label="Backend Service"
                value={`reponight-api v${health.version} · Node ${health.nodeVersion}`}
                status={health.status.toUpperCase()}
                tone={health.status === "ok" ? "ok" : "warn"}
              />
              <SettingRow
                label="GitHub Integration"
                value="Server-side GITHUB_TOKEN"
                status={health.credentials.githubConfigured ? "CONFIGURED" : "MISSING"}
                tone={health.credentials.githubConfigured ? "ok" : "warn"}
              />
              <SettingRow
                label="Process Uptime"
                value={`${health.uptimeSeconds}s`}
                status="LIVE"
                tone="neutral"
              />
            </div>
          </section>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <section>
              <BandHeading
                title="Toolchain Availability"
                action={<Terminal className="h-4 w-4 text-[#E8A23B]" />}
              />
              <div className="divide-y divide-[#27272D] border-y border-[#27272D] text-[12px]">
                <SettingRow
                  label="Omega Core / SDK / Memory"
                  value="Orchestration runtime"
                  status={omegaLoaded ? "LOADED" : "DEGRADED"}
                  tone={omegaLoaded ? "ok" : "warn"}
                />
                <SettingRow
                  label="Git CLI"
                  value={health.tools.git.details}
                  status={
                    health.tools.git.available
                      ? (health.tools.git.version?.replace(/^git version\s+/i, "") ?? "AVAILABLE")
                      : "MISSING"
                  }
                  tone={health.tools.git.available ? "ok" : "fail"}
                />
                <SettingRow
                  label="Tirion CLI"
                  value={health.tools.tirion.details}
                  status={
                    health.tools.tirion.available
                      ? (health.tools.tirion.version?.replace(/^tirion\s+/i, "") ?? "AVAILABLE")
                      : "MISSING"
                  }
                  tone={health.tools.tirion.available ? "ok" : "fail"}
                />
              </div>
            </section>

            <section>
              <BandHeading
                title="Execution Safety Policy"
                action={<ShieldCheck className="h-4 w-4 text-[#2FB886]" />}
              />
              <div className="divide-y divide-[#27272D] border-y border-[#27272D] text-[12px]">
                <SettingRow
                  label="Auto-merge"
                  value="Never merges PRs automatically"
                  status={health.safetyPolicy.autoMergeDisabled ? "DISABLED" : "ENABLED"}
                  tone={health.safetyPolicy.autoMergeDisabled ? "accent" : "fail"}
                />
                <SettingRow
                  label="Default branch protection"
                  value="Direct edits to main/master refused"
                  status={
                    health.safetyPolicy.directDefaultBranchModificationForbidden
                      ? "ENFORCED"
                      : "OPEN"
                  }
                  tone="accent"
                />
                <SettingRow
                  label="Branch isolation"
                  value="Dedicated reponight/ branches only"
                  status={health.safetyPolicy.isolatedBranchesRequired ? "REQUIRED" : "OPTIONAL"}
                  tone="accent"
                />
                <SettingRow
                  label="Human PR review"
                  value="CRITICAL, security & Free-tier gates"
                  status={health.safetyPolicy.humanReviewRequired ? "REQUIRED" : "OPTIONAL"}
                  tone="accent"
                />
              </div>
            </section>
          </div>
        </div>
      )}

      <footer className="flex items-center gap-2 border-t border-[#27272D] pt-4 text-[12px] text-[#83838F]">
        <Server className="h-3.5 w-3.5 shrink-0" />
        <span>
          Non-secret settings persist in <code className="text-[#B0B0B8]">runs/runtime-settings.json</code>.
          GitHub/Sonar tokens stay in <code className="text-[#B0B0B8]">.env</code>; cloud provider keys stay in session memory only.
        </span>
      </footer>
    </div>
  );
}

function StatusCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F]">
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-[13px] font-medium text-[#F4F4F1]" title={value}>
        {value}
      </div>
    </div>
  );
}

function SettingRow({
  label,
  value,
  status,
  tone
}: {
  label: string;
  value: string;
  status: string;
  tone: SignalTone;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-medium text-[#F4F4F1]">{label}</div>
        <div className="truncate font-mono text-[11px] text-[#83838F]" title={value}>
          {value}
        </div>
      </div>
      <div className="shrink-0">
        <SignalTag label={status} tone={tone} />
      </div>
    </div>
  );
}
