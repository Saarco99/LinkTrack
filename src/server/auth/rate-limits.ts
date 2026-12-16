/**
 * Per client IP, per auth endpoint (paths below /api/auth). Windows are in
 * seconds. Everything else falls back to 100 requests a minute.
 *
 * The tighter limits sit on the endpoints that send email or guess secrets:
 * each email-sending endpoint allows a few requests every five minutes, enough
 * for "I did not get it, send again" and too few to flood an inbox.
 */
export const AUTH_RATE_LIMITS = {
  "/sign-in/email": { window: 60, max: 5 },
  "/sign-up/email": { window: 10 * 60, max: 5 },
  "/send-verification-email": { window: 5 * 60, max: 3 },
  "/verify-email": { window: 60, max: 10 },
  "/request-password-reset": { window: 5 * 60, max: 3 },
  "/reset-password": { window: 5 * 60, max: 5 },
  "/reset-password/*": { window: 60, max: 10 },
  "/two-factor/verify-totp": { window: 60, max: 5 },
  "/two-factor/verify-backup-code": { window: 60, max: 5 },
} as const satisfies Record<string, { window: number; max: number }>;
