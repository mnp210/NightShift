import { isLocalOllamaUrl } from "@reponight/shared";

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
 * Checks the local Ollama server and model store. Non-loopback URLs are
 * refused so a zero-cost configuration cannot accidentally call a remote host.
 */
export async function probeOllama(
  baseUrl: string,
  model: string,
  fetchFn: typeof fetch = fetch
): Promise<OllamaProbeStatus> {
  if (!isLocalOllamaUrl(baseUrl)) {
    return {
      name: "ollama",
      available: false,
      baseUrl,
      model,
      modelAvailable: false,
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
        name: "ollama",
        available: false,
        baseUrl,
        model,
        modelAvailable: false,
        details: `Ollama returned HTTP ${response.status} for /api/tags.`
      };
    }
    const body = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
    const names = new Set(
      (body.models ?? []).map((entry) => entry.name ?? entry.model ?? "").filter(Boolean)
    );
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
        : `Ollama reachable; model '${model}' is not installed (${names.size} other models found).`
    };
  } catch (error) {
    return {
      name: "ollama",
      available: false,
      baseUrl,
      model,
      modelAvailable: false,
      details: error instanceof Error ? error.message : String(error)
    };
  }
}
