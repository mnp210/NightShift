import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Text source extensions that RepoNight may authorize for bounded edits.
 * Executables, binaries, archives, lockfiles, and unknown types are rejected.
 */
export const AUTHORIZED_SOURCE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs"
] as const;

export interface RepoPathCheck {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export interface AuthorizedRepoPathCheck extends RepoPathCheck {
  absolutePath?: string;
  canonicalPath?: string;
}

/**
 * Converts path separators to forward slashes and removes leading "./".
 * This is only a display/normalization helper; use validateRepoRelativePath
 * before authorizing any path.
 */
export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
}

/**
 * Validates a repository-relative path syntactically. It rejects absolute
 * paths, drive paths, UNC paths, NUL/control characters, dot segments, and
 * any ".." traversal segment before resolving it.
 */
export function validateRepoRelativePath(filePath: string): RepoPathCheck {
  if (typeof filePath !== "string" || filePath.length === 0) {
    return { valid: false, normalized: "", reason: "path is empty" };
  }
  if (filePath.trim() !== filePath) {
    return { valid: false, normalized: filePath, reason: "path has leading or trailing whitespace" };
  }
  for (const character of filePath) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) {
      return { valid: false, normalized: filePath, reason: "path contains control characters" };
    }
  }

  const slashes = filePath.replace(/\\/g, "/");
  if (
    slashes.startsWith("/") ||
    /^[A-Za-z]:/.test(slashes) ||
    path.posix.isAbsolute(slashes)
  ) {
    return { valid: false, normalized: slashes, reason: "absolute paths are not allowed" };
  }

  let candidate = slashes;
  while (candidate.startsWith("./")) {
    candidate = candidate.slice(2);
  }
  if (!candidate) {
    return { valid: false, normalized: slashes, reason: "path is empty" };
  }
  if (candidate.endsWith("/")) {
    return { valid: false, normalized: candidate, reason: "path must name a file, not a directory" };
  }

  const segments = candidate.split("/");
  if (segments.some((segment) => segment === "..")) {
    return { valid: false, normalized: candidate, reason: "parent traversal ('..') is not allowed" };
  }
  if (segments.some((segment) => segment === "" || segment === ".")) {
    return { valid: false, normalized: candidate, reason: "empty or dot path segments are not allowed" };
  }

  return { valid: true, normalized: segments.join("/") };
}

function isContained(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative.length > 0 &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function isAuthorizedExtension(filePath: string, allowedExtensions: readonly string[]): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return Boolean(ext) && allowedExtensions.includes(ext);
}

/**
 * Authorizes an existing regular source file inside a canonical repository root.
 * The check rejects absolute/traversal paths, disallowed extensions, missing
 * files, directories, symlinks anywhere in the path, and paths whose real path
 * escapes the repository root.
 */
export function validateAuthorizedRepoPath(options: {
  repoRoot: string;
  filePath: string;
  allowedExtensions?: readonly string[];
}): AuthorizedRepoPathCheck {
  const relative = validateRepoRelativePath(options.filePath);
  if (!relative.valid) {
    return relative;
  }

  const allowedExtensions = options.allowedExtensions ?? AUTHORIZED_SOURCE_EXTENSIONS;
  if (!isAuthorizedExtension(relative.normalized, allowedExtensions)) {
    const ext = path.posix.extname(relative.normalized) || "(none)";
    return {
      valid: false,
      normalized: relative.normalized,
      reason: `file type '${ext}' is not an authorized source type`
    };
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync.native(path.resolve(options.repoRoot));
    if (!statSync(canonicalRoot).isDirectory()) {
      return { valid: false, normalized: relative.normalized, reason: "repository root is not a directory" };
    }
  } catch {
    return { valid: false, normalized: relative.normalized, reason: "repository root does not exist" };
  }

  const resolved = path.resolve(canonicalRoot, ...relative.normalized.split("/"));
  if (!isContained(canonicalRoot, resolved)) {
    return { valid: false, normalized: relative.normalized, reason: "path is outside the repository root" };
  }

  if (!existsSync(resolved)) {
    return { valid: false, normalized: relative.normalized, reason: "file does not exist" };
  }

  let current = canonicalRoot;
  for (const segment of relative.normalized.split("/")) {
    current = path.join(current, segment);
    let entry;
    try {
      entry = lstatSync(current);
    } catch {
      return { valid: false, normalized: relative.normalized, reason: "file does not exist" };
    }
    if (entry.isSymbolicLink()) {
      return { valid: false, normalized: relative.normalized, reason: "symlink path components are not allowed" };
    }
  }

  let realPath: string;
  try {
    realPath = realpathSync.native(resolved);
  } catch {
    return { valid: false, normalized: relative.normalized, reason: "could not resolve real path" };
  }
  if (!isContained(canonicalRoot, realPath)) {
    return { valid: false, normalized: relative.normalized, reason: "path escapes the repository root" };
  }

  let stat;
  try {
    stat = statSync(realPath);
  } catch {
    return { valid: false, normalized: relative.normalized, reason: "file does not exist" };
  }
  if (!stat.isFile()) {
    return { valid: false, normalized: relative.normalized, reason: "path is not a regular file" };
  }

  return {
    valid: true,
    normalized: relative.normalized,
    absolutePath: realPath,
    canonicalPath: realPath
  };
}

/**
 * Deterministic companion-test mapping. Only tests in the same directory or a
 * directly adjacent __tests__ directory, with the exact source basename, are
 * authorized. Arbitrary test files are never authorized by pattern alone.
 */
export function getAuthorizedCompanionTestFiles(expectedFiles: readonly string[]): string[] {
  const allowed = new Set<string>();
  for (const expected of expectedFiles) {
    const check = validateRepoRelativePath(expected);
    if (!check.valid) continue;
    const ext = path.posix.extname(check.normalized);
    if (!ext) continue;
    const dir = path.posix.dirname(check.normalized);
    const base = path.posix.basename(check.normalized, ext);
    const prefix = dir === "." ? "" : `${dir}/`;
    for (const testExt of AUTHORIZED_SOURCE_EXTENSIONS) {
      allowed.add(`${prefix}${base}.test${testExt}`);
      allowed.add(`${prefix}${base}.spec${testExt}`);
      allowed.add(`${prefix}__tests__/${base}.test${testExt}`);
      allowed.add(`${prefix}__tests__/${base}.spec${testExt}`);
    }
  }
  return Array.from(allowed).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function isAuthorizedCompanionTestFile(
  changedFile: string,
  expectedFiles: readonly string[]
): boolean {
  const check = validateRepoRelativePath(changedFile);
  if (!check.valid) return false;
  return getAuthorizedCompanionTestFiles(expectedFiles).includes(check.normalized);
}
