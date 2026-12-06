/**
 * Wallet-side checks before signing (section 03 §2, §5). All values come from the API response,
 * never from the URL. Any blocker disables signing.
 */
import { getAddress, isAddressEqual, type Address } from 'viem';
import type { Invoice } from '@ubay/shared';
import type { WalletConfig } from '../../config/chain';
import { buildTransferCall, CallMismatchError } from '../../account/smartAccount';

export type Blocker =
  | { kind: 'network'; message: string }
  | { kind: 'buyer'; message: string }
  | { kind: 'call'; message: string }
  | { kind: 'balance'; message: string }
  | { kind: 'wrongChain'; message: string };

export interface CheckResult {
  blockers: Blocker[];
  /** Token to use: the configured DEMOUSD (never the invoice's if config has one). */
  token: Address;
  /** True when the token could not be verified against config (mock mode only). */
  tokenUnverified: boolean;
  decoded: { to: Address; amount: bigint } | null;
}

export const COPY_NETWORK_MISMATCH = 'This invoice is for a different network or token';
export const COPY_BUYER_MISMATCH = 'This invoice was issued to a different account';

export function checkInvoice(
  invoice: Invoice,
  cfg: Pick<WalletConfig, 'chainId' | 'token'>,
  smartAccount: Address | null,
  opts: { balance?: bigint | null; connectedChainId?: number | null } = {},
): CheckResult {
  const blockers: Blocker[] = [];
  const invoiceToken = getAddress(invoice.token.address);
  let tokenUnverified = false;

  if (invoice.chainId !== cfg.chainId) blockers.push({ kind: 'network', message: COPY_NETWORK_MISMATCH });
  if (cfg.token.address) {
    if (!isAddressEqual(invoiceToken, cfg.token.address) || invoice.token.decimals !== cfg.token.decimals) {
      if (!blockers.some((b) => b.kind === 'network')) blockers.push({ kind: 'network', message: COPY_NETWORK_MISMATCH });
    }
  } else {
    tokenUnverified = true;
  }
  if (opts.connectedChainId != null && opts.connectedChainId !== cfg.chainId) {
    blockers.push({ kind: 'wrongChain', message: 'Wrong network. Switch the wallet to the configured testnet.' });
  }

  if (!smartAccount || !isAddressEqual(getAddress(invoice.buyerAddress), smartAccount)) {
    blockers.push({ kind: 'buyer', message: COPY_BUYER_MISMATCH });
  }

  const token = cfg.token.address ?? invoiceToken;
  let decoded: CheckResult['decoded'] = null;
  try {
    const amount = BigInt(invoice.amount);
    if (amount <= 0n) throw new CallMismatchError('Amount must be positive');
    decoded = buildTransferCall({ token, receivingAddress: getAddress(invoice.receivingAddress), amount }).decoded;
  } catch {
    blockers.push({ kind: 'call', message: 'We could not build a payment that matches this invoice, so signing is blocked.' });
  }

  if (opts.balance != null && decoded && opts.balance < decoded.amount) {
    blockers.push({ kind: 'balance', message: 'balance' });
  }
  return { blockers, token, tokenUnverified, decoded };
}
