import { useQuery } from '@tanstack/react-query';
import { erc20Abi, formatUnits } from 'viem';
import { useWallet } from './WalletProvider';

export type NetworkStatus = 'checking' | 'ok' | 'wrong' | 'offline';

/** Reads the chain ID from the connected RPC. 'offline' = no chain reachable (mock mode). */
export function useNetwork(): { status: NetworkStatus; chainId: number | null } {
  const { buyer, config } = useWallet();
  const q = useQuery({
    queryKey: ['chainId', config.rpcUrl],
    enabled: !!buyer,
    queryFn: async () => {
      try {
        return await buyer!.publicClient.getChainId();
      } catch {
        return null;
      }
    },
    refetchInterval: 15_000,
  });
  if (!buyer || q.isPending) return { status: 'checking', chainId: null };
  if (q.data == null) return { status: 'offline', chainId: null };
  return { status: q.data === config.chainId ? 'ok' : 'wrong', chainId: q.data };
}

export interface Balances {
  demoUsd: bigint;
  eth: bigint;
  /** null = real on-chain values; otherwise why these are mock values. */
  mockReason: string | null;
}

export const MOCK_BALANCES = { demoUsd: 100_000_000n, eth: 0n };

/** DEMOUSD + ETH balance via viem, polled every 10 s. Falls back to labelled mock values. */
export function useBalances() {
  const { buyer, config } = useWallet();
  return useQuery({
    queryKey: ['balances', config.chainId, config.token.address, buyer?.address],
    enabled: !!buyer,
    refetchInterval: 10_000,
    queryFn: async (): Promise<Balances> => {
      if (!buyer) throw new Error('no account');
      if (!config.token.address) return { ...MOCK_BALANCES, mockReason: 'DEMOUSD address not configured' };
      if (buyer.addressSource === 'mock') return { ...MOCK_BALANCES, mockReason: 'chain not reachable' };
      try {
        const [demoUsd, eth] = await Promise.all([
          buyer.publicClient.readContract({
            address: config.token.address,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [buyer.address],
          }),
          buyer.publicClient.getBalance({ address: buyer.address }),
        ]);
        return { demoUsd, eth, mockReason: null };
      } catch {
        return { ...MOCK_BALANCES, mockReason: 'chain not reachable' };
      }
    },
  });
}

export function formatEth(wei: bigint): string {
  const s = formatUnits(wei, 18);
  const [w, f = ''] = s.split('.');
  return f ? `${w}.${f.slice(0, 6).replace(/0+$/, '') || '0'}` : (w ?? '0');
}
