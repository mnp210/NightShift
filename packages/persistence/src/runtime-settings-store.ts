import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CLOUD_PROVIDER_PRESETS,
  DEMO_DURATION_DEFAULT_MINUTES,
  DEMO_DURATION_MAX_MINUTES,
  DEMO_DURATION_MIN_MINUTES,
  type PersistedRuntimeSettings,
  type ProviderTestResult,
  type RuntimeSettingsResponse
} from "@reponight/shared";

/**
 * Stores NON-SECRET runtime settings on disk (atomic write-temp-then-rename).
 * Cloud API keys are kept strictly in process memory (session-only) and are
 * NEVER written to disk, logged, or returned to the frontend.
 */
export class RuntimeSettingsStore {
  private readonly filePath: string;
  private settings: PersistedRuntimeSettings;
  private sessionCloudApiKey = "";
  private lastTestResult: ProviderTestResult | null = null;

  constructor(dataDir: string, defaults: Partial<PersistedRuntimeSettings> = {}) {
    mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, "runtime-settings.json");

    const baseDefaults: PersistedRuntimeSettings = {
      runDurationMinutes: clampDemoDuration(
        defaults.runDurationMinutes ?? DEMO_DURATION_DEFAULT_MINUTES
      ),
      aiProviderMode: defaults.aiProviderMode === "cloud" ? "cloud" : "ollama",
      ollamaBaseUrl: defaults.ollamaBaseUrl?.trim() || "http://127.0.0.1:11434",
      ollamaModel: defaults.ollamaModel?.trim() || "qwen3:4b-instruct",
      cloudProviderPreset: defaults.cloudProviderPreset?.trim() || "openai",
      cloudProviderName: defaults.cloudProviderName?.trim() || "OpenAI",
      cloudBaseUrl: defaults.cloudBaseUrl?.trim() || "https://api.openai.com/v1",
      cloudModelId: defaults.cloudModelId?.trim() || ""
    };

    this.settings = this.loadFromDisk(baseDefaults);
  }

  private loadFromDisk(fallback: PersistedRuntimeSettings): PersistedRuntimeSettings {
    if (!existsSync(this.filePath)) {
      return fallback;
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<PersistedRuntimeSettings>;
      return {
        runDurationMinutes: clampDemoDuration(
          typeof raw.runDurationMinutes === "number"
            ? raw.runDurationMinutes
            : fallback.runDurationMinutes
        ),
        aiProviderMode: raw.aiProviderMode === "cloud" ? "cloud" : "ollama",
        ollamaBaseUrl:
          typeof raw.ollamaBaseUrl === "string" && raw.ollamaBaseUrl.trim()
            ? raw.ollamaBaseUrl.trim()
            : fallback.ollamaBaseUrl,
        ollamaModel:
          typeof raw.ollamaModel === "string" && raw.ollamaModel.trim()
            ? raw.ollamaModel.trim()
            : fallback.ollamaModel,
        cloudProviderPreset:
          typeof raw.cloudProviderPreset === "string" && raw.cloudProviderPreset.trim()
            ? raw.cloudProviderPreset.trim()
            : fallback.cloudProviderPreset,
        cloudProviderName:
          typeof raw.cloudProviderName === "string" && raw.cloudProviderName.trim()
            ? raw.cloudProviderName.trim()
            : fallback.cloudProviderName,
        cloudBaseUrl:
          typeof raw.cloudBaseUrl === "string" ? raw.cloudBaseUrl.trim() : fallback.cloudBaseUrl,
        cloudModelId:
          typeof raw.cloudModelId === "string" ? raw.cloudModelId.trim() : fallback.cloudModelId
      };
    } catch {
      return fallback;
    }
  }

  private persist(): void {
    // Explicitly pick non-secret fields so credentials can never be serialized to disk.
    const safePayload: PersistedRuntimeSettings = {
      runDurationMinutes: this.settings.runDurationMinutes,
      aiProviderMode: this.settings.aiProviderMode,
      ollamaBaseUrl: this.settings.ollamaBaseUrl,
      ollamaModel: this.settings.ollamaModel,
      cloudProviderPreset: this.settings.cloudProviderPreset,
      cloudProviderName: this.settings.cloudProviderName,
      cloudBaseUrl: this.settings.cloudBaseUrl,
      cloudModelId: this.settings.cloudModelId
    };
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(safePayload, null, 2)}\n`, "utf8");
    renameSync(tmp, this.filePath);
  }

  getSettings(): PersistedRuntimeSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<PersistedRuntimeSettings>): PersistedRuntimeSettings {
    const next: PersistedRuntimeSettings = {
      ...this.settings,
      ...(patch.runDurationMinutes !== undefined
        ? { runDurationMinutes: clampDemoDuration(patch.runDurationMinutes) }
        : {}),
      ...(patch.aiProviderMode !== undefined ? { aiProviderMode: patch.aiProviderMode } : {}),
      ...(patch.ollamaBaseUrl !== undefined ? { ollamaBaseUrl: patch.ollamaBaseUrl.trim() } : {}),
      ...(patch.ollamaModel !== undefined ? { ollamaModel: patch.ollamaModel.trim() } : {}),
      ...(patch.cloudProviderPreset !== undefined
        ? { cloudProviderPreset: patch.cloudProviderPreset.trim() }
        : {}),
      ...(patch.cloudProviderName !== undefined
        ? { cloudProviderName: patch.cloudProviderName.trim() }
        : {}),
      ...(patch.cloudBaseUrl !== undefined ? { cloudBaseUrl: patch.cloudBaseUrl.trim() } : {}),
      ...(patch.cloudModelId !== undefined ? { cloudModelId: patch.cloudModelId.trim() } : {})
    };
    this.settings = next;
    this.persist();
    return this.getSettings();
  }

  setSessionCloudApiKey(apiKey: string): void {
    this.sessionCloudApiKey = apiKey.trim();
  }

  getSessionCloudApiKey(): string {
    return this.sessionCloudApiKey;
  }

  clearSessionCloudApiKey(): void {
    this.sessionCloudApiKey = "";
    if (this.lastTestResult?.mode === "cloud") {
      this.lastTestResult = null;
    }
  }

  setLastTestResult(result: ProviderTestResult | null): void {
    this.lastTestResult = result;
  }

  getLastTestResult(): ProviderTestResult | null {
    return this.lastTestResult;
  }

  toResponse(): RuntimeSettingsResponse {
    const preset =
      CLOUD_PROVIDER_PRESETS.find((item) => item.id === this.settings.cloudProviderPreset) ??
      CLOUD_PROVIDER_PRESETS[CLOUD_PROVIDER_PRESETS.length - 1]!;
    const hasSessionKey = Boolean(this.sessionCloudApiKey);
    const hasEnvKey = Boolean(process.env[preset.envVar]?.trim());
    const cloudApiKeySource = hasSessionKey ? "session_memory" : hasEnvKey ? "env" : "none";

    return {
      ...this.settings,
      minDurationMinutes: DEMO_DURATION_MIN_MINUTES,
      maxDurationMinutes: DEMO_DURATION_MAX_MINUTES,
      defaultDurationMinutes: DEMO_DURATION_DEFAULT_MINUTES,
      cloudApiKeyConfigured: hasSessionKey || hasEnvKey,
      cloudApiKeySource,
      cloudCredentialStorage: "session_memory",
      effectiveProvider:
        this.settings.aiProviderMode === "cloud"
          ? this.settings.cloudProviderName || preset.label
          : "ollama",
      effectiveModel:
        this.settings.aiProviderMode === "cloud"
          ? this.settings.cloudModelId || "Not set"
          : this.settings.ollamaModel,
      presets: CLOUD_PROVIDER_PRESETS,
      lastTestResult: this.lastTestResult
    };
  }
}

export function clampDemoDuration(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEMO_DURATION_DEFAULT_MINUTES;
  return Math.min(
    DEMO_DURATION_MAX_MINUTES,
    Math.max(DEMO_DURATION_MIN_MINUTES, Math.round(minutes))
  );
}
