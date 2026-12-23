import {
  isLocalOllamaUrl,
  redactErrorMessage,
  type OllamaModelsResult,
  type ProviderTestResult
} from "@reponight/shared";

/** Trims trailing "/" characters without backtracking regexes. */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

export interface OllamaProbeStatus {
  name: "ollama";
  available: boolean;
  baseUrl: string;
  model: string;
  modelAvailable: boolean;
  details: string;
}

/**
 * Fetches installed model names dynamically from the local Ollama server.
 * Non-loopback URLs are refused in local Ollama mode.
 */
export async function listOllamaModels(
  baseUrl: string,
  fetchFn: typeof fetch = fetch
): Promise<OllamaModelsResult> {
  if (!isLocalOllamaUrl(baseUrl)) {
    return {
      available: false,
      baseUrl,
      models: [],
      details: "OLLAMA_BASE_URL is not a loopback address; refusing remote Ollama in zero-cost mode."
    };
  }

  const base = trimTrailingSlashes(baseUrl);
  try {
    const response = await fetchFn(`${base}/api/tags`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      return {
        available: false,
        baseUrl,
        models: [],
        details: `Ollama returned HTTP ${response.status} for /api/tags.`
      };
    }
    const body = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
    const models = [
      ...new Set(
        (body.models ?? []).map((entry) => entry.name ?? entry.model ?? "").filter(Boolean)
      )
    ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    return {
      available: true,
      baseUrl,
      models,
      details:
        models.length > 0
          ? `Ollama reachable (${models.length} installed model${models.length === 1 ? "" : "s"}).`
          : "Ollama reachable, but no models are currently installed."
    };
  } catch (error) {
    return {
      available: false,
      baseUrl,
      models: [],
      details: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Checks the local Ollama server and model store. Non-loopback URLs are
 * refused so a zero-cost configuration cannot accidentally call a remote host.
 */
export async function probeOllama(
  baseUrl: string,
  model: string,
  fetchFn: typeof fetch = fetch
): Promise<OllamaProbeStatus> {
  const result = await listOllamaModels(baseUrl, fetchFn);
  if (!result.available) {
    return {
      name: "ollama",
      available: false,
      baseUrl,
      model,
      modelAvailable: false,
      details: result.details
    };
  }
  const names = new Set(result.models);
  const modelAvailable =
    names.has(model) || (!model.includes(":") && names.has(`${model}:latest`));
  return {
    name: "ollama",
    available: true,
    baseUrl,
    model,
    modelAvailable,
    details: modelAvailable
      ? `Ollama reachable; model '${model}' is installed.`
      : `Ollama reachable; model '${model}' is not installed (${names.size} other model${names.size === 1 ? "" : "s"} found).`
  };
}

/**
 * Tests an OpenAI-compatible cloud endpoint without logging or returning the API key.
 * Calls GET <baseUrl>/models with Bearer authentication and classifies failures honestly.
 */
export async function testOpenAiCompatibleProvider(options: {
  providerName: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  fetchFn?: typeof fetch;
}): Promise<ProviderTestResult> {
  const checkedAt = new Date().toISOString();
  const base = trimTrailingSlashes(options.baseUrl.trim());
  const model = options.modelId.trim();
  const providerName = options.providerName.trim() || "OpenAI-Compatible API";
  const key = options.apiKey.trim();
  const fetchFn = options.fetchFn ?? fetch;

  if (!base) {
    return {
      mode: "cloud",
      state: "unsupported_format",
      providerName,
      baseUrl: base,
      model,
      message: "API base URL is required (for example https://api.openai.com/v1).",
      checkedAt
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(base);
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      throw new Error("Unsupported protocol");
    }
  } catch {
    return {
      mode: "cloud",
      state: "unsupported_format",
      providerName,
      baseUrl: base,
      model,
      message: "Invalid API base URL. Use http:// or https://.",
      checkedAt
    };
  }

  if (!key) {
    return {
      mode: "cloud",
      state: "invalid_api_key",
      providerName,
      baseUrl: base,
      model,
      message: "API key is missing. Enter a key before testing the cloud connection.",
      checkedAt
    };
  }

  const modelsUrl = `${base}/models`;
  try {
    const response = await fetchFn(modelsUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (response.status === 401 || response.status === 403) {
      return {
        mode: "cloud",
        state: "invalid_api_key",
        providerName,
        baseUrl: base,
        model,
        message: `Authentication rejected by provider (HTTP ${response.status}). Check your API key.`,
        checkedAt
      };
    }

    if (response.status === 404) {
      return {
        mode: "cloud",
        state: "unsupported_format",
        providerName,
        baseUrl: base,
        model,
        message: `Endpoint GET /models returned HTTP 404. Verify the base URL uses an OpenAI-compatible path (e.g. /v1).`,
        checkedAt
      };
    }

    if (!response.ok) {
      return {
        mode: "cloud",
        state: "connection_error",
        providerName,
        baseUrl: base,
        model,
        message: `Provider returned HTTP ${response.status} for GET /models.`,
        checkedAt
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return {
        mode: "cloud",
        state: "unsupported_format",
        providerName,
        baseUrl: base,
        model,
        message: "Provider returned non-JSON for GET /models (expected OpenAI-compatible { data: [...] }).",
        checkedAt
      };
    }

    const rec = body as { data?: unknown };
    if (!rec || typeof rec !== "object" || !Array.isArray(rec.data)) {
      return {
        mode: "cloud",
        state: "unsupported_format",
        providerName,
        baseUrl: base,
        model,
        message: "Unexpected response schema from GET /models (missing data array).",
        checkedAt
      };
    }

    const availableModels = [
      ...new Set(
        rec.data
          .map((item) =>
            item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
              ? (item as { id: string }).id
              : ""
          )
          .filter(Boolean)
      )
    ].slice(0, 100);

    if (model && availableModels.length > 0 && !availableModels.includes(model)) {
      return {
        mode: "cloud",
        state: "model_unavailable",
        providerName,
        baseUrl: base,
        model,
        availableModels,
        message: `Connected to ${providerName}, but model '${model}' was not found in the returned catalog (${availableModels.length} model${availableModels.length === 1 ? "" : "s"}).`,
        checkedAt
      };
    }

    return {
      mode: "cloud",
      state: "connected",
      providerName,
      baseUrl: base,
      model,
      availableModels,
      message: model
        ? `Connected to ${providerName}; model '${model}' is available via OpenAI-compatible /models.`
        : `Connected to ${providerName} (${availableModels.length} model${availableModels.length === 1 ? "" : "s"} listed).`,
      checkedAt
    };
  } catch (error) {
    return {
      mode: "cloud",
      state: "connection_error",
      providerName,
      baseUrl: base,
      model,
      message: redactErrorMessage(error, [key]),
      checkedAt
    };
  }
}
