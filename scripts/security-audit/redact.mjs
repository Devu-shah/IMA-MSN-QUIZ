/**
 * Shared secret-redaction helper for security audit reporting and storage.
 * Zero model-provider or external dependencies.
 */

export function redactSecrets(input, knownSecrets = []) {
  let out = String(input ?? '');
  for (const secret of knownSecrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  out = out.replace(/-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END\s+[A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
  out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]');
  out = out.replace(/\b(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_GITHUB_TOKEN]');
  out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]');
  out = out.replace(/(x-goog-api-key\s*[:=]\s*)[^\s"',}]+/gi, '$1[REDACTED]');
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{20,})\b/g, '[REDACTED_API_KEY]');
  return out;
}
