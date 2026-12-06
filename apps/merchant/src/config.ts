export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8787';
export const MERCHANT_KEY: string = (import.meta.env.VITE_MERCHANT_KEY as string | undefined) ?? 'demo_merchant_key';
export const MERCHANT_NAME = 'Demo Shop';

const demoFlag = import.meta.env.VITE_DEMO_CONTROLS as string | undefined;
/**
 * Demo controls drawer: 'on' / 'off' when VITE_DEMO_CONTROLS is "true" / "false"; otherwise 'auto' =
 * shown only if the API answers the mock-only route GET /__mock/state (i.e. it is packages/mock-api,
 * on whatever port). Never shown against the real services/api.
 */
export const DEMO_CONTROLS_MODE: 'on' | 'off' | 'auto' =
  demoFlag === 'true' ? 'on' : demoFlag === 'false' ? 'off' : 'auto';

const DEMO_BUYER = (import.meta.env.VITE_DEMO_BUYER_ADDRESS as string | undefined)?.trim();
/**
 * Address filled by "Use demo buyer". `pnpm demo` sets VITE_DEMO_BUYER_ADDRESS to the seeded sim buyer
 * (100 DEMOUSD); otherwise a placeholder that only works with the timer-mode mock API.
 */
export const DEMO_BUYER_ADDRESS: string =
  DEMO_BUYER && /^0x[0-9a-fA-F]{40}$/.test(DEMO_BUYER) ? DEMO_BUYER : '0x' + 'b0'.repeat(20);
export const DEMO_BUYER_IS_REAL: boolean = DEMO_BUYER_ADDRESS !== '0x' + 'b0'.repeat(20);

export const MOCK_SCENARIOS = [
  'happy', 'underpaid', 'overpaid', 'late', 'revert',
  'sponsor_denied', 'sponsor_unavailable', 'second_payment', 'slow',
] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];
