const SECRET_KEY_PATTERN = /(token|secret|password|apikey|api_key|authorization|credential)/i;

/**
 * Redacts known secret values, Bearer tokens, and GitHub/SonarQube token prefixes
 * from strings, arrays, or plain objects before logging or returning error messages.
 */
export function redactSecrets(value: unknown, knownSecrets: readonly string[] = []): unknown {
  if (typeof value === "string") {
    let sanitized = value;
    for (const secret of knownSecrets) {
      if (secret && secret.length >= 4) {
        sanitized = sanitized.split(secret).join("[REDACTED]");
      }
    }
    sanitized = sanitized
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/\b(gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|squ_[A-Za-z0-9_]{8,})\b/g, "[REDACTED]");
    return sanitized;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, knownSecrets));
  }

  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = redactSecrets(entry, knownSecrets);
      }
    }
    return output;
  }

  return value;
}

export function redactErrorMessage(error: unknown, knownSecrets: readonly string[] = []): string {
  const raw = error instanceof Error ? error.message : String(error);
  return String(redactSecrets(raw, knownSecrets));
}
