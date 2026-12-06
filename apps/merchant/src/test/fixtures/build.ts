// Hand-built fixtures that are validated against the @ubay/shared zod schemas,
// so tests fail if the contract drifts.
import {
  InvoiceSchema, MerchantInvoiceDetailSchema, MerchantInvoiceListResponseSchema,
  type Invoice, type InvoiceState, type MerchantInvoiceDetail, type MerchantInvoiceListResponse,
} from '@ubay/shared';

const h = (c: string) => `0x${c.repeat(64)}`;
const a = (c: string) => `0x${c.repeat(40)}`;
export const INV_ID = 'inv_01JEAAAAAAAAAAAAAAAAAAAAAA';
export const ATT_ID = 'att_01JEAAAAAAAAAAAAAAAAAAAAAA';
const NOW = 1765000000;

export function invoice(state: InvoiceState, over: Partial<Record<string, unknown>> = {}): Invoice {
  const paid = state === 'PAID';
  return InvoiceSchema.parse({
    id: INV_ID, externalRef: 'dt-lantern-abc', description: 'Dream Town Lantern',
    merchant: { id: 'demo', name: 'Demo Shop' }, state, stateVersion: 1,
    reviewReason: state === 'NEEDS_REVIEW' ? 'UNDERPAID' : null,
    chainId: 84532, token: { address: a('d'), symbol: 'DEMOUSD', decimals: 6 },
    amount: '10000000', buyerAddress: a('b'), receivingAddress: a('5'),
    createdAt: NOW, expiresAt: NOW + 900, graceSeconds: 120, serverNow: NOW + 10,
    attempt: null, confirmations: { current: state === 'CONFIRMING' ? 2 : 0, required: 5 },
    paidTxHash: paid ? h('9') : null,
    fulfillment: paid ? { id: 1, invoiceId: INV_ID, verifiedTransferId: 1, kind: 'DEMO_UNLOCK', payload: { unlockCode: 'DT-7Q2F' }, createdAt: NOW + 60 } : null,
    ...over,
  });
}

export function list(): MerchantInvoiceListResponse {
  const base = { description: 'Dream Town Lantern', chainId: 84532, expectedAmount: '10000000', attempts: 1, createdAt: NOW, expiresAt: NOW + 900, reviewReason: null };
  return MerchantInvoiceListResponseSchema.parse({
    nextCursor: null,
    items: [
      { ...base, id: 'inv_01JEAAAAAAAAAAAAAAAAAAAAA1', externalRef: 'order-1', state: 'PAID', verifiedAmount: '10000000', difference: '0', exceptions: [], explorerUrl: `https://sepolia.basescan.org/tx/${h('1')}`, fulfilled: true },
      { ...base, id: 'inv_01JEAAAAAAAAAAAAAAAAAAAAA2', externalRef: 'order-2', state: 'NEEDS_REVIEW', reviewReason: 'UNDERPAID', verifiedAmount: '9900000', difference: '-100000', exceptions: ['UNDERPAID'], explorerUrl: null, fulfilled: false },
      { ...base, id: 'inv_01JEAAAAAAAAAAAAAAAAAAAAA3', externalRef: 'order-3', state: 'NEEDS_REVIEW', reviewReason: 'OVERPAID', verifiedAmount: '10100000', difference: '100000', exceptions: ['OVERPAID'], explorerUrl: null, fulfilled: false },
      { ...base, id: 'inv_01JEAAAAAAAAAAAAAAAAAAAAA4', externalRef: 'order-4', state: 'CONFIRMING', verifiedAmount: null, difference: null, exceptions: [], explorerUrl: null, fulfilled: false },
      { ...base, id: 'inv_01JEAAAAAAAAAAAAAAAAAAAAA5', externalRef: 'order-5', state: 'EXPIRED', attempts: 0, verifiedAmount: null, difference: null, exceptions: [], explorerUrl: null, fulfilled: false },
    ],
  });
}

export function paidDetail(): MerchantInvoiceDetail {
  const inv = invoice('PAID');
  return MerchantInvoiceDetailSchema.parse({
    invoice: inv,
    summary: { id: inv.id, externalRef: inv.externalRef, description: inv.description, state: 'PAID', chainId: 84532, expectedAmount: '10000000', verifiedAmount: '20000000', difference: '10000000', reviewReason: null, attempts: 1, exceptions: ['DUPLICATE_AFTER_PAID'], explorerUrl: null, fulfilled: true, createdAt: NOW, expiresAt: NOW + 900 },
    attempts: [{
      id: ATT_ID, invoiceId: inv.id, seq: 1, state: 'INCLUDED_SUCCESS', stateVersion: 4, sender: a('b'), chainId: 84532, entryPoint: a('4'),
      call: { to: a('d'), data: '0xa9059cbb', value: '0' }, userOpHash: h('a'), userOp: null, opNonce: '0', validUntil: NOW + 600,
      sponsorDenyCode: null, bundleTxHash: h('9'), includedBlockNumber: 100, confirmations: { current: 5, required: 5 },
      submitError: null, resolvedAt: NOW + 60, resolutionReason: null, createdAt: NOW + 5, updatedAt: NOW + 60,
    }],
    transfers: [
      { id: 1, chainId: 84532, txHash: h('9'), logIndex: 3, blockNumber: 100, blockHash: h('8'), blockTimestamp: NOW + 30, tokenAddress: a('d'), from: a('b'), to: a('5'), amount: '10000000', userOpHash: h('a'), attemptId: ATT_ID, invoiceId: inv.id, candidateInvoiceId: null, classification: 'EXACT', source: 'ATTEMPT_RECEIPT', confirmations: 5, recordedAt: NOW + 60, explorerUrl: null },
      { id: 2, chainId: 84532, txHash: h('7'), logIndex: 1, blockNumber: 120, blockHash: h('6'), blockTimestamp: NOW + 90, tokenAddress: a('d'), from: a('b'), to: a('5'), amount: '10000000', userOpHash: null, attemptId: null, invoiceId: inv.id, candidateInvoiceId: null, classification: 'DUPLICATE_AFTER_PAID', source: 'ADDRESS_SCAN', confirmations: 5, recordedAt: NOW + 120, explorerUrl: null },
    ],
    fulfillment: inv.fulfillment,
    audit: [
      { id: 1, at: NOW, actor: 'merchant:demo', entityType: 'invoice', entityId: inv.id, event: 'invoice.created', fromState: null, toState: 'AWAITING_PAYMENT', correlationId: null, data: {} },
      { id: 2, at: NOW + 4, actor: 'api', entityType: 'attempt', entityId: ATT_ID, event: 'sponsorship.approved', fromState: null, toState: null, correlationId: null, data: { decision: 'APPROVED' } },
      { id: 3, at: NOW + 5, actor: 'api', entityType: 'attempt', entityId: ATT_ID, event: 'attempt.signed', fromState: 'CREATED', toState: 'SIGNED', correlationId: null, data: {} },
      { id: 4, at: NOW + 60, actor: 'worker:w-1#1', entityType: 'invoice', entityId: inv.id, event: 'invoice.paid', fromState: 'CONFIRMING', toState: 'PAID', correlationId: null, data: {} },
    ],
  });
}
