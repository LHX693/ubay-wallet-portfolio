/**
 * Mock scenarios. Selected per invoice at creation time from the `X-Mock-Scenario` header, else the
 * server default (`MOCK_SCENARIO` env or POST /__mock/reset {scenario}). A header on a later buyer request
 * (POST attempts, /sponsor, /submit) overrides the scenario for that attempt.
 */
export const MockScenario = [
  /** submit → SUBMITTED/CONFIRMING → included → confirmations 0..N → PAID + one fulfillment. */
  'happy',
  /** Confirmed transfer of amount − 0.10 DEMOUSD → NEEDS_REVIEW (UNDERPAID), no fulfillment. */
  'underpaid',
  /** Confirmed transfer of amount + 0.10 DEMOUSD → NEEDS_REVIEW (OVERPAID), no fulfillment. */
  'overpaid',
  /** Confirmed exact transfer whose block timestamp is after expiresAt + grace → NEEDS_REVIEW (LATE). */
  'late',
  /** Attempt #1 is INCLUDED_REVERTED → invoice back to AWAITING_PAYMENT; attempt #2+ behaves like happy. */
  'revert',
  /** POST /sponsor (final) → 403 SPONSOR_DENIED_CALLDATA, attempt REJECTED_SPONSORSHIP, invoice unchanged. */
  'sponsor_denied',
  /** First POST /sponsor per attempt → 503 SPONSOR_UNAVAILABLE (attempt stays CREATED); a retry succeeds. */
  'sponsor_unavailable',
  /** Happy path to PAID, then one more block brings a second exact transfer → DUPLICATE_AFTER_PAID, still one fulfillment. */
  'second_payment',
  /** Op is accepted but never included: attempt SUBMITTED, invoice stays CONFIRMING. */
  'slow',
] as const;
export type MockScenario = (typeof MockScenario)[number];

export function isMockScenario(v: unknown): v is MockScenario {
  return typeof v === 'string' && (MockScenario as readonly string[]).includes(v);
}

export function parseMockScenario(v: unknown, fallback: MockScenario): MockScenario {
  if (v === undefined || v === null || v === '') return fallback;
  const s = Array.isArray(v) ? v[0] : v;
  if (!isMockScenario(s)) throw new Error(`Unknown mock scenario ${JSON.stringify(s)} (allowed: ${MockScenario.join(', ')})`);
  return s;
}
