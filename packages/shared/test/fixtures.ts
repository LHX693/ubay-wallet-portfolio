import type { Attempt, CreateInvoiceResponse, Invoice } from '../src/index.js';

export const INV = 'inv_01JEB5Z7K3M2N4P6Q8R9S0T1V2' as const;
export const ATT = 'att_01JEB5Z7K3M2N4P6Q8R9S0T1V3' as const;
export const HASH = `0x${'9e'.repeat(32)}` as const;
export const ADDR_BUYER = '0xabc0000000000000000000000000000000000001' as const;
export const ADDR_RECV = '0x7f30000000000000000000000000000000000002' as const;
export const ADDR_TOKEN = '0xde40000000000000000000000000000000000003' as const;

export function attemptFixture(over: Partial<Attempt> = {}): Attempt {
  return {
    id: ATT,
    invoiceId: INV,
    seq: 1,
    state: 'CREATED',
    stateVersion: 0,
    sender: ADDR_BUYER,
    chainId: 84532,
    entryPoint: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108',
    call: { to: ADDR_TOKEN, data: '0xa9059cbb', value: '0' as Attempt['call']['value'] },
    userOpHash: null,
    userOp: null,
    opNonce: null,
    validUntil: null,
    sponsorDenyCode: null,
    bundleTxHash: null,
    includedBlockNumber: null,
    confirmations: { current: 0, required: 5 },
    submitError: null,
    resolvedAt: null,
    resolutionReason: null,
    createdAt: 1765000000,
    updatedAt: 1765000000,
    ...over,
  };
}

export function invoiceFixture(over: Partial<Invoice> = {}): Invoice {
  return {
    id: INV,
    externalRef: 'order-1042',
    description: 'Golden Badge',
    merchant: { id: 'mer_demo', name: 'Demo Shop' },
    state: 'AWAITING_PAYMENT',
    stateVersion: 0,
    reviewReason: null,
    chainId: 84532,
    token: { address: ADDR_TOKEN, symbol: 'DEMOUSD', decimals: 6 },
    amount: '10000000' as Invoice['amount'],
    buyerAddress: ADDR_BUYER,
    receivingAddress: ADDR_RECV,
    createdAt: 1765000000,
    expiresAt: 1765000900,
    graceSeconds: 120,
    serverNow: 1765000000,
    attempt: null,
    confirmations: { current: 0, required: 5 },
    paidTxHash: null,
    fulfillment: null,
    ...over,
  };
}

export function createdInvoiceFixture(): CreateInvoiceResponse {
  return {
    ...invoiceFixture(),
    checkoutToken: 'ct_9HqAAAAAAAAAAAAAAAAAAAAAAAA',
    checkoutUrl: `http://localhost:5173/pay/${INV}#ct_9HqAAAAAAAAAAAAAAAAAAAAAAAA`,
  };
}
