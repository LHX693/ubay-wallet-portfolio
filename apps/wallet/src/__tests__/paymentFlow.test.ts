import { describe, expect, it, vi } from 'vitest';
import { recoverAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toSimpleSmartAccount } from 'permissionless/accounts';
import { UbayApiError } from '@ubay/shared';
import {
  assertSponsored,
  buildSignedPaymentOp,
  makePublicClient,
  NoSponsorshipError,
  type SponsorFields,
} from '../account/smartAccount';
import { signAndPay, resumeSubmit, SponsorshipError, type FlowDeps } from '../features/pay/paymentFlow';
import { attempt, cfg, RECEIVING, TOKEN } from './fixtures';

const OWNER_PK = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const;
const SENDER = '0x5f1e2f9d6e3a1c0b8a7d6e5f4a3b2c1d0e9f8a7b' as const;
const PAYMASTER = '0x00000000000000000000000000000000000000Aa' as const;
const terms = { token: TOKEN, receivingAddress: RECEIVING, amount: 10_000_000n } as const;

async function offlineAccount() {
  const owner = privateKeyToAccount(OWNER_PK);
  const account = await toSimpleSmartAccount({
    client: makePublicClient(cfg),
    owner,
    entryPoint: cfg.entryPoint,
    factoryAddress: cfg.simpleAccountFactory,
    nonceKey: 0n,
    address: SENDER,
  });
  return { owner, account };
}

const goodSponsor = vi.fn(async (): Promise<SponsorFields> => ({
  paymaster: PAYMASTER,
  paymasterData: '0x1234',
  paymasterVerificationGasLimit: 100_000n,
  paymasterPostOpGasLimit: 0n,
}));

describe('buildSignedPaymentOp (offline, real signature)', () => {
  it('produces a real signature over the real v0.8 UserOp hash', async () => {
    const { owner, account } = await offlineAccount();
    const r = await buildSignedPaymentOp(terms, { account, owner: owner.address, cfg, sponsor: goodSponsor, onChain: false });
    expect(r.userOp.paymaster).toBe(PAYMASTER);
    expect(r.userOpHash).toMatch(/^0x[0-9a-f]{64}$/);
    // SimpleAccount v0.8 validates ECDSA.recover(userOpHash, signature) == owner
    expect(await recoverAddress({ hash: r.userOpHash, signature: r.userOp.signature })).toBe(owner.address);
    expect(r.userOpJson.paymasterData).toBe('0x1234');
    expect(goodSponsor.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['stub', 'final']);
  });

  it.each([
    ['no sponsorship', null],
    ['no paymaster', { paymasterData: '0x12' }],
    ['empty paymasterData', { paymaster: PAYMASTER, paymasterData: '0x' }],
    ['zero paymaster', { paymaster: '0x0000000000000000000000000000000000000000', paymasterData: '0x12' }],
  ])('refuses to sign with %s', async (_n, final) => {
    const { account, owner } = await offlineAccount();
    const sign = vi.spyOn(account, 'signUserOperation');
    const sponsor = vi.fn(async (_op: unknown, mode: string) => (mode === 'stub' ? await goodSponsor() : final)) as never;
    await expect(buildSignedPaymentOp(terms, { account, owner: owner.address, cfg, sponsor })).rejects.toBeInstanceOf(NoSponsorshipError);
    expect(sign).not.toHaveBeenCalled();
  });

  it('assertSponsored rejects unsponsored ops', () => {
    expect(() => assertSponsored({})).toThrow(NoSponsorshipError);
    expect(() => assertSponsored({ paymaster: PAYMASTER, paymasterData: '0xab' })).not.toThrow();
  });
});

function fakeApi(start: ReturnType<typeof attempt>) {
  const calls: string[] = [];
  const api: FlowDeps['api'] = {
    startOrResumeAttempt: vi.fn(async () => (calls.push('attempt'), start)),
    sponsor: vi.fn(async (b) => {
      calls.push(`sponsor:${b.mode}`);
      return {
        paymaster: PAYMASTER,
        paymasterData: '0xbeef',
        paymasterVerificationGasLimit: '0x186a0',
        paymasterPostOpGasLimit: '0x0',
        validAfter: 0,
        validUntil: 1,
        isFinal: b.mode === 'final',
        sponsor: { name: 'Ubay' },
        sponsorshipId: 1,
      } as never;
    }),
    recordSigned: vi.fn(async (_id, body) => {
      calls.push('record');
      expect(body.userOp.paymaster.toLowerCase()).toBe(PAYMASTER.toLowerCase());
      return attempt('SIGNED', { userOpHash: body.userOpHash });
    }),
    submit: vi.fn(async () => (calls.push('submit'), { id: start.id, state: 'SUBMITTED', userOpHash: `0x${'1'.repeat(64)}`, bundlerAck: true } as never)),
  };
  return { api, calls };
}

async function deps(api: FlowDeps['api'], buildSigned?: FlowDeps['buildSigned']): Promise<FlowDeps> {
  const { account, owner } = await offlineAccount();
  return {
    api,
    invoiceId: 'inv_01JE0000000000000000000000',
    sender: SENDER,
    chainId: cfg.chainId,
    entryPoint: cfg.entryPoint.address,
    terms,
    buildSigned: buildSigned ?? ((t, sponsor) => buildSignedPaymentOp(t, { account, owner: owner.address, cfg, sponsor })),
  };
}

describe('signAndPay order and resume', () => {
  it('CREATED: attempt → sponsor(stub, final) → record signed → submit', async () => {
    const { api, calls } = fakeApi(attempt('CREATED'));
    const r = await signAndPay(await deps(api));
    expect(calls).toEqual(['attempt', 'sponsor:stub', 'sponsor:final', 'record', 'submit']);
    expect(r.state).toBe('SUBMITTED');
  });

  it('SIGNED (reload): submits the stored op only, never signs again', async () => {
    const { api, calls } = fakeApi(attempt('SIGNED', { userOpHash: `0x${'2'.repeat(64)}` }));
    const buildSigned = vi.fn();
    await signAndPay(await deps(api, buildSigned));
    expect(buildSigned).not.toHaveBeenCalled();
    expect(calls).toEqual(['attempt', 'submit']);
  });

  it.each(['SUBMITTED', 'UNKNOWN', 'INCLUDED_SUCCESS'] as const)('%s: waits (no sign, no submit)', async (s) => {
    const { api, calls } = fakeApi(attempt(s));
    const buildSigned = vi.fn();
    await signAndPay(await deps(api, buildSigned));
    expect(buildSigned).not.toHaveBeenCalled();
    expect(calls).toEqual(['attempt']);
  });

  it('resumeSubmit only calls submit', async () => {
    const { api, calls } = fakeApi(attempt('SIGNED'));
    await resumeSubmit(api, 'att_x');
    expect(calls).toEqual(['submit']);
  });
});

describe('no code path submits without paymaster data', () => {
  it.each([
    ['SPONSOR_DENIED_CALLDATA', 403],
    ['SPONSOR_CAP_EXCEEDED', 422],
    ['SPONSOR_BUDGET_EXHAUSTED', 503],
    ['SPONSOR_UNAVAILABLE', 503],
  ] as const)('%s → SponsorshipError, nothing recorded or submitted', async (code, status) => {
    const { api } = fakeApi(attempt('CREATED'));
    api.sponsor = vi.fn(async () => {
      throw new UbayApiError({ status, code, message: code });
    });
    await expect(signAndPay(await deps(api))).rejects.toMatchObject({ name: 'SponsorshipError', code });
    expect(api.recordSigned).not.toHaveBeenCalled();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('network failure of the sponsor maps to SPONSOR_UNAVAILABLE (no fallback)', async () => {
    const { api } = fakeApi(attempt('CREATED'));
    api.sponsor = vi.fn(async () => {
      throw new UbayApiError({ status: 0, code: 'NETWORK_ERROR', message: 'down' });
    });
    const err = await signAndPay(await deps(api)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SponsorshipError);
    expect((err as SponsorshipError).code).toBe('SPONSOR_UNAVAILABLE');
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('sponsor response without paymaster data never reaches record/submit', async () => {
    const { api } = fakeApi(attempt('CREATED'));
    api.sponsor = vi.fn(async () => ({ paymaster: PAYMASTER, paymasterData: '0x' }) as never);
    await expect(signAndPay(await deps(api))).rejects.toBeInstanceOf(NoSponsorshipError);
    expect(api.recordSigned).not.toHaveBeenCalled();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('a buildSigned that returns an unsponsored op is still blocked before record', async () => {
    const { api } = fakeApi(attempt('CREATED'));
    const buildSigned = vi.fn(async () => ({ userOp: { paymaster: undefined } as never, userOpJson: {} as never, userOpHash: '0x00' as const }));
    await expect(signAndPay(await deps(api, buildSigned))).rejects.toBeInstanceOf(NoSponsorshipError);
    expect(api.recordSigned).not.toHaveBeenCalled();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('the source has no eth_sendUserOperation call', async () => {
    const mods = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(mods).length).toBeGreaterThan(10);
    for (const [path, src] of Object.entries(mods)) {
      if (path.includes('__tests__')) continue;
      expect(src, path).not.toMatch(/eth_sendUserOperation['"`]/);
      expect(src, path).not.toMatch(/sendUserOperation\(/);
    }
  });
});
