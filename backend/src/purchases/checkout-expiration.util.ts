export const DEFAULT_CHECKOUT_EXPIRES_IN_SECONDS = 300;
export const MIN_CHECKOUT_EXPIRES_IN_SECONDS = 30;
export const MAX_CHECKOUT_EXPIRES_IN_SECONDS = 3600;

/**
 * Resolves the expiration window (in seconds) for digital checkouts (PIX / CARD).
 * Prefers CHECKOUT_EXPIRES_IN_SECONDS, falls back to legacy PURCHASE_EXPIRATION_MS,
 * and defaults to 300 seconds (5 minutes), clamped to [30, 3600].
 */
export function resolveCheckoutExpiresInSeconds(
  env: Record<string, string | undefined> = process.env,
): number {
  const fromSeconds = Number(env.CHECKOUT_EXPIRES_IN_SECONDS);
  if (Number.isFinite(fromSeconds) && fromSeconds > 0) {
    return Math.min(
      MAX_CHECKOUT_EXPIRES_IN_SECONDS,
      Math.max(MIN_CHECKOUT_EXPIRES_IN_SECONDS, Math.round(fromSeconds)),
    );
  }

  const fromLegacyMs = Number(env.PURCHASE_EXPIRATION_MS);
  if (Number.isFinite(fromLegacyMs) && fromLegacyMs > 0) {
    return Math.min(
      MAX_CHECKOUT_EXPIRES_IN_SECONDS,
      Math.max(
        MIN_CHECKOUT_EXPIRES_IN_SECONDS,
        Math.round(fromLegacyMs / 1000),
      ),
    );
  }

  return DEFAULT_CHECKOUT_EXPIRES_IN_SECONDS;
}
