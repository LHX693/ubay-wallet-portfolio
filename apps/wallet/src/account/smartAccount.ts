/**
 * permissionless SimpleAccount (EntryPoint v0.8) for the buyer, plus the ONLY function that
 * builds a payment UserOperation. TESTNET ONLY.
 *
 * Hard rule (section 01 §4.3): there is no buyer-paid-gas path. `buildSignedPaymentOp` refuses to
 * sign (throws NoSponsorshipError) unless the op carries `paymaster` + non-empty `paymasterData`
 * returned by Ubay's sponsor. Submission happens server-side (POST /attempts/:id/submit);
 * this app never calls eth_sendUserOperation.
 */
import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  isAddressEqual,
  keccak256,
  concat,
  slice,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import {
  formatUserOperationRequest,
  getUserOperationHash,
  type SmartAccount,
  type UserOperation,
} from 'viem/account-abstraction';
import { toSimpleSmartAccount } from 'permissionless/accounts';
import type { PrivateKeyAccount } from 'viem/accounts';
import type { WalletConfig } from '../config/chain';
import type { UserOpJson } from '../api/client';
import type { SignedUserOperation as SignedUserOpJson } from '@ubay/shared';
import type { BundlerEstimator } from './bundler';

export const simpleAccountExecuteAbi = [
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'dest', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'func', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

export type AddressSource = 'chain' | 'cache' | 'mock';

export interface BuyerAccount {
  account: SmartAccount;
  address: Address;
  owner: Address;
  addressSource: AddressSource;
  publicClient: PublicClient;
}

export function makePublicClient(cfg: WalletConfig): PublicClient {
  return createPublicClient({
    chain: cfg.chain,
    transport: http(cfg.rpcUrl, { timeout: 5_000, retryCount: 0 }),
  }) as PublicClient;
}

function cacheKey(cfg: WalletConfig, owner: Address) {
  return `ubay.TESTNET_ONLY.accountAddress.${cfg.chainId}.${cfg.simpleAccountFactory}.${owner}`;
}

/** Placeholder address used ONLY when no chain is reachable and nothing is cached. Always labelled "mock". */
export function mockAccountAddress(cfg: WalletConfig, owner: Address): Address {
  return getAddress(slice(keccak256(concat([cfg.simpleAccountFactory, owner])), 12));
}

const simpleAccountFactoryGetAddressAbi = [
  {
    type: 'function',
    name: 'getAddress',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'salt', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'address' }],
  },
] as const;

/**
 * Real counterfactual SimpleAccount address via RPC: `factory.getAddress(owner, 0)` (salt/index 0,
 * the same as `createAccount(owner, 0)` in the op's factoryData and `seed-buyer`). Throws when the
 * chain is unreachable or the factory is not deployed.
 */
export async function counterfactualAddress(
  cfg: Pick<WalletConfig, 'simpleAccountFactory'>,
  client: PublicClient,
  owner: Address,
): Promise<Address> {
  const code = await client.getCode({ address: cfg.simpleAccountFactory });
  if (!code || code === '0x') throw new Error(`SimpleAccountFactory ${cfg.simpleAccountFactory} is not deployed on this chain`);
  const addr = await client.readContract({
    address: cfg.simpleAccountFactory,
    abi: simpleAccountFactoryGetAddressAbi,
    functionName: 'getAddress',
    args: [owner, 0n],
  });
  return getAddress(addr);
}

export async function loadBuyerAccount(cfg: WalletConfig, owner: PrivateKeyAccount): Promise<BuyerAccount> {
  const publicClient = makePublicClient(cfg);
  const base = {
    client: publicClient,
    owner,
    entryPoint: cfg.entryPoint,
    factoryAddress: cfg.simpleAccountFactory,
    nonceKey: 0n,
  } as const;

  let address: Address | null = null;
  let addressSource: AddressSource = 'chain';
  try {
    try {
      address = await counterfactualAddress(cfg, publicClient, owner.address);
    } catch {
      // Fallback: EntryPoint.getSenderAddress(initCode) via permissionless.
      address = (await toSimpleSmartAccount(base)).address;
    }
    try {
      localStorage.setItem(cacheKey(cfg, owner.address), address);
    } catch {
      /* ignore */
    }
  } catch {
    const cached = (() => {
      try {
        return localStorage.getItem(cacheKey(cfg, owner.address));
      } catch {
        return null;
      }
    })();
    if (cached && /^0x[0-9a-fA-F]{40}$/.test(cached)) {
      address = getAddress(cached);
      addressSource = 'cache';
    } else {
      address = mockAccountAddress(cfg, owner.address);
      addressSource = 'mock';
    }
  }
  const account = await toSimpleSmartAccount({ ...base, address });
  return { account, address, owner: owner.address, addressSource, publicClient };
}

// ---------------------------------------------------------------------------------------------
// Call construction + self-check (section 03 §5)
// ---------------------------------------------------------------------------------------------

export interface InvoiceTerms {
  token: Address;
  receivingAddress: Address;
  amount: bigint;
}

export class CallMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CallMismatchError';
  }
}

/** Builds `DEMOUSD.transfer(receiving, amount)`, decodes it back and asserts it matches the invoice. */
export function buildTransferCall(terms: InvoiceTerms): { to: Address; value: 0n; data: Hex; decoded: { to: Address; amount: bigint } } {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [terms.receivingAddress, terms.amount] });
  const d = decodeFunctionData({ abi: erc20Abi, data });
  if (d.functionName !== 'transfer') throw new CallMismatchError('Decoded call is not transfer');
  const [to, amount] = d.args as readonly [Address, bigint];
  if (!isAddressEqual(to, terms.receivingAddress) || amount !== terms.amount) {
    throw new CallMismatchError('Decoded transfer does not match the invoice');
  }
  return { to: getAddress(terms.token), value: 0n, data, decoded: { to: getAddress(to), amount } };
}

/** Verifies the account callData is exactly execute(token, 0, transfer(receiving, amount)). */
export function assertCallDataMatches(callData: Hex, terms: InvoiceTerms): void {
  const outer = decodeFunctionData({ abi: simpleAccountExecuteAbi, data: callData });
  const [dest, value, func] = outer.args;
  if (!isAddressEqual(dest, terms.token)) throw new CallMismatchError('Call target is not DEMOUSD');
  if (value !== 0n) throw new CallMismatchError('Call sends ETH value');
  const expected = buildTransferCall(terms).data;
  if (func.toLowerCase() !== expected.toLowerCase()) throw new CallMismatchError('Inner call is not the invoice transfer');
}

// ---------------------------------------------------------------------------------------------
// Sponsored UserOperation
// ---------------------------------------------------------------------------------------------

export class NoSponsorshipError extends Error {
  constructor() {
    super('Refusing to build a UserOperation without Ubay paymaster data (no buyer-paid gas).');
    this.name = 'NoSponsorshipError';
  }
}

export interface SponsorFields {
  paymaster: Address;
  paymasterData: Hex;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
}

/** Throws unless the op is sponsored. Called right before hashing/signing. */
export function assertSponsored(op: Partial<Pick<UserOperation<'0.8'>, 'paymaster' | 'paymasterData'>>): asserts op is {
  paymaster: Address;
  paymasterData: Hex;
} {
  if (!op.paymaster || !/^0x[0-9a-fA-F]{40}$/.test(op.paymaster)) throw new NoSponsorshipError();
  if (/^0x0{40}$/i.test(op.paymaster)) throw new NoSponsorshipError();
  if (!op.paymasterData || op.paymasterData === '0x') throw new NoSponsorshipError();
}

export const DEFAULT_GAS = {
  callGasLimit: 120_000n,
  verificationGasLimit: 400_000n,
  preVerificationGas: 100_000n,
  paymasterVerificationGasLimit: 120_000n,
  paymasterPostOpGasLimit: 0n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000n,
};

export type UnsignedOp = Omit<UserOperation<'0.8'>, 'signature'> & { signature: Hex };

export type SponsorMode = 'stub' | 'final';

const simpleAccountFactoryAbi = [
  {
    type: 'function',
    name: 'createAccount',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'salt', type: 'uint256' },
    ],
    outputs: [{ name: 'ret', type: 'address' }],
  },
] as const;

export function simpleAccountFactoryArgs(cfg: Pick<WalletConfig, 'simpleAccountFactory'>, owner: Address) {
  return {
    factory: cfg.simpleAccountFactory,
    factoryData: encodeFunctionData({ abi: simpleAccountFactoryAbi, functionName: 'createAccount', args: [owner, 0n] }),
  };
}

export interface BuildDeps {
  account: SmartAccount;
  /** EOA owner (test signer) address; used for the account's initCode. */
  owner: Address;
  cfg: WalletConfig;
  publicClient?: PublicClient | null;
  /**
   * Ubay sponsor (POST /sponsor). 'stub' = dummy paymaster data for estimation (no budget);
   * 'final' = signed paymaster data. Throws on denial.
   */
  sponsor: (unsignedOp: UserOpJson, mode: SponsorMode) => Promise<SponsorFields | null | undefined>;
  /** Optional: chain reads (nonce, code, fees). Without them, offline defaults are used (mock mode). */
  onChain?: boolean;
  /** Optional bundler used for gas estimation / fee quotes only (never for sending). */
  bundler?: BundlerEstimator | null;
}

export interface SignedPaymentOp {
  userOp: UserOperation<'0.8'>;
  userOpJson: SignedUserOpJson;
  userOpHash: Hex;
}

export function userOpToJson(op: Partial<UserOperation<'0.8'>>): UserOpJson {
  return formatUserOperationRequest(op) as unknown as UserOpJson;
}

function withSponsor(op: UnsignedOp, s: SponsorFields | null | undefined): UnsignedOp {
  return {
    ...op,
    paymaster: s?.paymaster,
    paymasterData: s?.paymasterData,
    paymasterVerificationGasLimit: s?.paymasterVerificationGasLimit ?? op.paymasterVerificationGasLimit,
    paymasterPostOpGasLimit: s?.paymasterPostOpGasLimit ?? op.paymasterPostOpGasLimit,
  };
}

/**
 * Builds, sponsors and signs the invoice payment op LOCALLY. Does not send anything to a bundler.
 * Order (section 01 §5): build → stub sponsorship → estimate → final sponsorship → sign.
 * Called only from an explicit user tap (see usePaymentFlow).
 */
export async function buildSignedPaymentOp(terms: InvoiceTerms, deps: BuildDeps): Promise<SignedPaymentOp> {
  const { account, cfg } = deps;
  const call = buildTransferCall(terms);
  const callData = await account.encodeCalls([{ to: call.to, value: 0n, data: call.data }]);
  assertCallDataMatches(callData, terms);

  const client = deps.onChain ? (deps.publicClient ?? null) : null;
  let nonce = 0n;
  let deployed = false;
  let fees = { maxFeePerGas: DEFAULT_GAS.maxFeePerGas, maxPriorityFeePerGas: DEFAULT_GAS.maxPriorityFeePerGas };
  if (client) {
    try {
      nonce = await account.getNonce();
      const code = await client.getCode({ address: account.address });
      deployed = !!code && code !== '0x';
      const f = await client.estimateFeesPerGas();
      fees = { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas };
    } catch {
      /* fall back to offline defaults */
    }
  }
  // Counterfactual deployment args computed locally (createAccount(owner, 0) on the configured factory),
  // so no RPC is needed when running offline against the mock API.
  const factoryArgs: { factory?: Address; factoryData?: Hex } = deployed ? {} : simpleAccountFactoryArgs(cfg, deps.owner);

  let op: UnsignedOp = {
    sender: account.address,
    nonce,
    ...(factoryArgs.factory ? { factory: factoryArgs.factory, factoryData: factoryArgs.factoryData } : {}),
    callData,
    callGasLimit: DEFAULT_GAS.callGasLimit,
    verificationGasLimit: deployed ? DEFAULT_GAS.verificationGasLimit / 2n : DEFAULT_GAS.verificationGasLimit,
    preVerificationGas: DEFAULT_GAS.preVerificationGas,
    ...fees,
    paymasterVerificationGasLimit: DEFAULT_GAS.paymasterVerificationGasLimit,
    paymasterPostOpGasLimit: DEFAULT_GAS.paymasterPostOpGasLimit,
    signature: await account.getStubSignature(),
  };

  // 1) Stub sponsorship (realistic paymaster field sizes for estimation; reserves no budget).
  const stub = await deps.sponsor(userOpToJson(op), 'stub');
  op = withSponsor(op, stub);

  // 2) Estimation only (never sends). +20 % buffer; defaults on failure.
  if (deps.onChain && deps.bundler) {
    const quote = await deps.bundler.fees();
    if (quote) op = { ...op, ...quote };
    const est = await deps.bundler.estimate(userOpToJson(op));
    if (est) {
      const pad = (v: bigint) => (v * 120n) / 100n;
      op = {
        ...op,
        callGasLimit: pad(est.callGasLimit),
        verificationGasLimit: pad(est.verificationGasLimit),
        preVerificationGas: pad(est.preVerificationGas),
        ...(est.paymasterVerificationGasLimit ? { paymasterVerificationGasLimit: pad(est.paymasterVerificationGasLimit) } : {}),
        ...(est.paymasterPostOpGasLimit !== undefined ? { paymasterPostOpGasLimit: est.paymasterPostOpGasLimit } : {}),
      };
    }
  }

  // 3) Final sponsorship over the exact gas values we will sign.
  const final = await deps.sponsor(userOpToJson({ ...op, paymaster: undefined, paymasterData: undefined }), 'final');
  const sponsored = withSponsor(op, final);
  // No sponsorship → no signature. There is intentionally no else-branch.
  assertSponsored(sponsored);

  const unsigned = sponsored as UserOperation<'0.8'>;
  const signature = await account.signUserOperation({ ...unsigned, chainId: cfg.chainId });
  const signedOp: UserOperation<'0.8'> = { ...unsigned, signature };
  const userOpHash = getUserOperationHash({
    userOperation: signedOp,
    entryPointAddress: cfg.entryPoint.address,
    entryPointVersion: '0.8',
    chainId: cfg.chainId,
  });
  return { userOp: signedOp, userOpJson: userOpToJson(signedOp) as SignedUserOpJson, userOpHash };
}
