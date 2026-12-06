import { describe, expect, it } from 'vitest';
import {
  AttemptSchema,
  BaseUnitsSchema,
  CreateInvoiceRequestSchema,
  CreateInvoiceResponseSchema,
  ErrorEnvelopeSchema,
  InvoiceIdSchema,
  InvoiceSchema,
  InvoiceStatusSchema,
  MerchantInvoiceListResponseSchema,
  PatchAttemptRequestSchema,
  SignedUserOperationSchema,
  SponsorRequestSchema,
  SponsorResponseSchema,
  newAttemptId,
  newInvoiceId,
  AttemptIdSchema,
} from '../src/index.js';
import { ADDR_BUYER, ADDR_TOKEN, HASH, INV, ATT, attemptFixture, createdInvoiceFixture, invoiceFixture } from './fixtures.js';

const signedOp = {
  sender: ADDR_BUYER,
  nonce: '0x0',
  callData: '0xb61d27f6',
  callGasLimit: '0x1',
  verificationGasLimit: '0x1',
  preVerificationGas: '0x1',
  maxFeePerGas: '0x1',
  maxPriorityFeePerGas: '0x1',
  paymaster: ADDR_TOKEN,
  paymasterVerificationGasLimit: '0x1',
  paymasterPostOpGasLimit: '0x1',
  paymasterData: '0x',
  signature: '0x00',
};

describe('ids', () => {
  it('generates and validates inv_/att_ ULIDs', () => {
    expect(InvoiceIdSchema.safeParse(newInvoiceId()).success).toBe(true);
    expect(AttemptIdSchema.safeParse(newAttemptId()).success).toBe(true);
    expect(InvoiceIdSchema.safeParse('inv_123').success).toBe(false);
    expect(InvoiceIdSchema.safeParse(newAttemptId()).success).toBe(false);
    expect(InvoiceIdSchema.safeParse(INV).success).toBe(true);
    expect(AttemptIdSchema.safeParse(ATT).success).toBe(true);
  });
});

describe('BaseUnitsSchema', () => {
  it.each(['0', '1', '10000000', '123456789012345678901234567890'])('accepts %s', (v) => {
    expect(BaseUnitsSchema.safeParse(v).success).toBe(true);
  });
  it.each(['', '01', '-1', '1.5', '1e6', ' 1', 10000000])('rejects %s', (v) => {
    expect(BaseUnitsSchema.safeParse(v).success).toBe(false);
  });
});

describe('CreateInvoiceRequestSchema', () => {
  it('applies the 900 s default TTL', () => {
    const r = CreateInvoiceRequestSchema.parse({ amount: '10000000', buyerAddress: ADDR_BUYER });
    expect(r.ttlSeconds).toBe(900);
  });
  it('rejects zero/decimal amounts and TTL outside 60–3600', () => {
    expect(CreateInvoiceRequestSchema.safeParse({ amount: '0', buyerAddress: ADDR_BUYER }).success).toBe(false);
    expect(CreateInvoiceRequestSchema.safeParse({ amount: '10.5', buyerAddress: ADDR_BUYER }).success).toBe(false);
    expect(CreateInvoiceRequestSchema.safeParse({ amount: '1', buyerAddress: ADDR_BUYER, ttlSeconds: 59 }).success).toBe(false);
    expect(CreateInvoiceRequestSchema.safeParse({ amount: '1', buyerAddress: ADDR_BUYER, ttlSeconds: 3601 }).success).toBe(false);
    expect(CreateInvoiceRequestSchema.safeParse({ amount: '1', buyerAddress: '0x123' }).success).toBe(false);
  });
});

describe('response schemas', () => {
  it('accepts invoice / create / attempt fixtures', () => {
    expect(InvoiceSchema.parse(invoiceFixture()).id).toBe(INV);
    expect(CreateInvoiceResponseSchema.parse(createdInvoiceFixture()).checkoutUrl).toContain('/pay/');
    expect(AttemptSchema.parse(attemptFixture()).state).toBe('CREATED');
  });
  it('rejects unknown states and float amounts', () => {
    expect(InvoiceSchema.safeParse({ ...invoiceFixture(), state: 'SETTLED' }).success).toBe(false);
    expect(InvoiceSchema.safeParse({ ...invoiceFixture(), amount: 10 }).success).toBe(false);
    expect(AttemptSchema.safeParse({ ...attemptFixture(), state: 'DONE' }).success).toBe(false);
  });
  it('parses the doc example status payload', () => {
    const s = InvoiceStatusSchema.parse({
      id: INV,
      state: 'CONFIRMING',
      stateVersion: 3,
      reviewReason: null,
      attempt: { id: ATT, seq: 1, state: 'SUBMITTED', userOpHash: HASH, txHash: null, sponsorDenyCode: null, resolved: false },
      confirmations: { current: 2, required: 5 },
      fulfilled: false,
      expiresAt: 1765000900,
      serverNow: 1765000312,
    });
    expect(s.confirmations.required).toBe(5);
  });
  it('parses the doc example merchant list', () => {
    const r = MerchantInvoiceListResponseSchema.parse({
      items: [
        {
          id: INV,
          externalRef: 'order-1042',
          description: null,
          state: 'NEEDS_REVIEW',
          chainId: 84532,
          expectedAmount: '10000000',
          verifiedAmount: '9900000',
          difference: '-100000',
          reviewReason: 'UNDERPAID',
          attempts: 1,
          exceptions: ['UNDERPAID'],
          explorerUrl: `https://sepolia.basescan.org/tx/${HASH}`,
          fulfilled: false,
          createdAt: 1765000000,
          expiresAt: 1765000900,
        },
      ],
      nextCursor: null,
    });
    expect(r.items[0]?.difference).toBe('-100000');
  });
});

describe('PatchAttemptRequestSchema', () => {
  it('accepts the three events', () => {
    expect(PatchAttemptRequestSchema.parse({ event: 'signed', userOp: signedOp, userOpHash: HASH }).event).toBe('signed');
    expect(PatchAttemptRequestSchema.parse({ event: 'client_submitted', bundlerReturnedHash: HASH }).event).toBe('client_submitted');
    expect(
      PatchAttemptRequestSchema.parse({ event: 'client_submit_failed', rpcError: { code: -32501, message: 'AA33 reverted' } }).event,
    ).toBe('client_submit_failed');
  });
  it('requires a paymaster on signed ops (no buyer-paid fallback)', () => {
    const { paymaster: _p, ...noPm } = signedOp;
    expect(SignedUserOperationSchema.safeParse(noPm).success).toBe(false);
    expect(PatchAttemptRequestSchema.safeParse({ event: 'signed', userOp: noPm, userOpHash: HASH }).success).toBe(false);
  });
  it('rejects unknown events', () => {
    expect(PatchAttemptRequestSchema.safeParse({ event: 'paid' }).success).toBe(false);
  });
});

describe('sponsor schemas', () => {
  it('defaults mode to final and accepts a stub-stage op without gas fields', () => {
    const r = SponsorRequestSchema.parse({
      invoiceId: INV,
      attemptId: ATT,
      entryPoint: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108',
      chainId: 84532,
      userOperation: { sender: ADDR_BUYER, nonce: '0x0', callData: '0xb61d27f6' },
    });
    expect(r.mode).toBe('final');
  });
  it('validates the ERC-7677 response', () => {
    expect(
      SponsorResponseSchema.safeParse({
        paymaster: ADDR_TOKEN,
        paymasterData: '0x1234',
        paymasterVerificationGasLimit: '0x186a0',
        paymasterPostOpGasLimit: '0x0',
        validAfter: 1,
        validUntil: 2,
        isFinal: true,
        sponsor: { name: 'Ubay' },
        sponsorshipId: 1,
      }).success,
    ).toBe(true);
  });
});

describe('ErrorEnvelopeSchema', () => {
  it('accepts core and sponsor codes, rejects unknown codes', () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'INVOICE_EXPIRED', message: 'x', details: {} } }).success).toBe(true);
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'SPONSOR_CAP_EXCEEDED', message: 'x' } }).success).toBe(true);
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'NOPE', message: 'x' } }).success).toBe(false);
  });
});
