import type { Attempt } from '@ubay/shared';
import { buildConfig } from '../config/chain';

export const TOKEN = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as const;
export const RECEIVING = '0x7f3a000000000000000000000000000000000a21' as const;
export const cfg = buildConfig({ env: { VITE_CHAIN: 'local', VITE_DEMOUSD_ADDRESS: TOKEN, VITE_RPC_URL: 'http://127.0.0.1:1' }, simState: null });

export function attempt(state: Attempt['state'], over: Partial<Attempt> = {}): Attempt {
  return {
    id: 'att_01JE0000000000000000000000',
    invoiceId: 'inv_01JE0000000000000000000000',
    seq: 1,
    state,
    stateVersion: 0,
    sender: '0x0000000000000000000000000000000000000001',
    chainId: 31337,
    entryPoint: cfg.entryPoint.address,
    call: { to: TOKEN, data: '0x', value: '0' as never },
    userOpHash: null,
    userOp: null,
    opNonce: null,
    validUntil: null,
    sponsorDenyCode: null,
    bundleTxHash: null,
    includedBlockNumber: null,
    confirmations: { current: 0, required: 2 },
    submitError: null,
    resolvedAt: null,
    resolutionReason: null,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  } as Attempt;
}
