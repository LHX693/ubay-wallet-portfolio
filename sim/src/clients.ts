import {
    type Address,
    type Hex,
    createPublicClient,
    createWalletClient,
    erc20Abi,
    formatUnits,
    http,
    parseAbi,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { anvil } from "viem/chains"
import { createSmartAccountClient } from "permissionless"
import { toSimpleSmartAccount } from "permissionless/accounts"
import { createPimlicoClient } from "permissionless/clients/pimlico"
import { DEMOUSD_DECIMALS, ENTRYPOINT_VERSION, LOCAL_CHAIN_ID } from "./constants.ts"
import { getPaymasterStubData, signPaymasterData } from "./paymasterSigner.ts"
import type { SimState } from "./state.ts"

export const demoUsdAbi = [...erc20Abi, ...parseAbi(["function mint(address to, uint256 amount)"])] as const

export const entryPointAbi = parseAbi([
    "function balanceOf(address account) view returns (uint256)",
    "function getNonce(address sender, uint192 key) view returns (uint256)",
    "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
    "event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)",
])

export const fmt = (v: bigint) => formatUnits(v, DEMOUSD_DECIMALS)

export function publicClientFor(state: SimState) {
    if (state.chainId !== LOCAL_CHAIN_ID) throw new Error("REFUSING_NON_TEST_CHAIN")
    return createPublicClient({ chain: anvil, transport: http(state.rpcUrl) })
}

export function deployerWallet(state: SimState) {
    return createWalletClient({
        chain: anvil,
        account: privateKeyToAccount(state.testKeys.deployer),
        transport: http(state.rpcUrl),
    })
}

/** Counterfactual (or deployed) SimpleAccount v0.8 for an owner key, salt/index 0. */
export async function buyerAccount(state: SimState, ownerPk: Hex) {
    return toSimpleSmartAccount({
        client: publicClientFor(state),
        owner: privateKeyToAccount(ownerPk),
        entryPoint: { address: state.addresses.entryPoint, version: ENTRYPOINT_VERSION },
        factoryAddress: state.addresses.simpleAccountFactory,
        index: 0n,
        nonceKey: 0n, // P0: strictly sequential ops, key 0
    })
}

/**
 * Smart account client wired to local Alto with the LOCAL paymaster signer standing in for
 * services/api /sponsor. There is deliberately no unsponsored path.
 */
export async function sponsoredClient(
    state: SimState,
    ownerPk: Hex,
    opts: { validUntil?: number; validAfter?: number } = {},
) {
    const account = await buyerAccount(state, ownerPk)
    const pimlico = createPimlicoClient({
        transport: http(state.bundlerUrl),
        entryPoint: { address: state.addresses.entryPoint, version: ENTRYPOINT_VERSION },
    })
    const client = createSmartAccountClient({
        account,
        chain: anvil,
        bundlerTransport: http(state.bundlerUrl),
        paymaster: {
            async getPaymasterStubData() {
                return getPaymasterStubData(state.addresses.paymaster)
            },
            async getPaymasterData(userOperation) {
                const { paymaster, paymasterData, paymasterVerificationGasLimit, paymasterPostOpGasLimit } =
                    await signPaymasterData({
                        // biome-ignore lint: viem's union type includes 0.6 shapes we never use
                        userOperation: userOperation as any,
                        paymaster: state.addresses.paymaster,
                        chainId: state.chainId,
                        signer: state.testKeys.sponsorSigner,
                        ...opts,
                    })
                return { paymaster, paymasterData, paymasterVerificationGasLimit, paymasterPostOpGasLimit }
            },
        },
        userOperation: {
            estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
        },
    })
    return { account, client, pimlico }
}

export async function balances(state: SimState, who: Record<string, Address>) {
    const pc = publicClientFor(state)
    const out: Record<string, { demoUSD: string; eth: bigint }> = {}
    for (const [name, addr] of Object.entries(who)) {
        const [tok, eth] = await Promise.all([
            pc.readContract({ address: state.addresses.demoUSD, abi: demoUsdAbi, functionName: "balanceOf", args: [addr] }),
            pc.getBalance({ address: addr }),
        ])
        out[name] = { demoUSD: fmt(tok), eth }
    }
    return out
}

export async function paymasterDeposit(state: SimState): Promise<bigint> {
    return publicClientFor(state).readContract({
        address: state.addresses.entryPoint,
        abi: entryPointAbi,
        functionName: "balanceOf",
        args: [state.addresses.paymaster],
    })
}
