import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Returns true when running inside a serverless/ephemeral runtime such as Vercel
 * where `process.cwd()` is read-only and background intervals should not be spawned.
 */
export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT
  );
}

/**
 * Returns a writable cache directory path.
 * Uses `/tmp/.cache/<subpaths>` on Vercel/Lambda and `<cwd>/.cache/<subpaths>` locally.
 */
export function getWritableCacheDir(...subpaths: string[]): string {
  const base = isServerlessRuntime()
    ? path.join(os.tmpdir(), '.cache')
    : path.resolve(process.cwd(), '.cache');
  return path.join(base, ...subpaths);
}

/**
 * Resolves a cache file path for reads: checks the writable cache path first,
 * then falls back to any bundled `<cwd>/.cache/...` file if running in serverless.
 */
export function resolveReadableCacheFile(...segments: string[]): string {
  const writable = path.join(
    isServerlessRuntime() ? path.join(os.tmpdir(), '.cache') : path.resolve(process.cwd(), '.cache'),
    ...segments
  );
  if (fs.existsSync(writable) || !isServerlessRuntime()) {
    return writable;
  }
  const bundled = path.resolve(process.cwd(), '.cache', ...segments);
  return fs.existsSync(bundled) ? bundled : writable;
}
