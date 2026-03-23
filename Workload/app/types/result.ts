/**
 * result.ts
 * ---------
 * Shared generic Result wrapper used across the ITGC workload for
 * type-safe error handling without exceptions.
 */

export type Result<T, E = Error> =
  | { ok: true; data: T }
  | { ok: false; error: E };
