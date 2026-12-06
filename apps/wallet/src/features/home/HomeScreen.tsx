import { tr, useLocale } from '../../lib/i18n';
import { Link } from 'react-router';
import { useWallet } from '../../wallet/WalletProvider';
import { formatEth, useBalances, useNetwork } from '../../wallet/useNetwork';
import { Address } from '../../components/Address';
import { CopyButton } from '../../components/CopyButton';
import { MockTag } from '../../components/MockTag';
import { HeroAmount } from '../../components/HeroAmount';

export function HomeScreen() {
  useLocale();
  const { buyer, config, signer, error } = useWallet();
  const balances = useBalances();
  const net = useNetwork();

  if (error) {
    return (
      <div className="ubay-alert ubay-alert--danger" role="alert">{tr("Could not set up the test smart account: ")}{tr(error)}
      </div>
    );
  }

  return (
    <div className="ubay-stack">
      {net.status === 'wrong' && (
        <div className="ubay-alert ubay-alert--danger" role="alert">{tr("Ubay Wallet is set up for ")}{tr(config.networkName)} ({tr(config.chainId)}{tr("). Switch the app configuration to continue.")}</div>
      )}
      <section className="ubay-card" aria-labelledby="acct-h">
        <h2 id="acct-h" className="ubay-meta">{tr("Smart account")}</h2>
        {buyer ? (
          <div className="ubay-row wallet-between">
            <span className="ubay-row">
              <Address value={buyer.address} label={tr("Smart account address")} />
              {buyer.addressSource === 'mock' && <MockTag why={tr("chain not reachable; placeholder address")} />}
            </span>
            <CopyButton value={buyer.address} label={tr("Copy smart account address")} toast={tr("Address copied")} />
          </div>
        ) : (
          <div className="ubay-skeleton wallet-skel-sm" aria-busy="true" aria-label={tr("Setting up your test account")} />
        )}

        <div className="wallet-balance" aria-live="polite">
          {balances.data ? (
            <>
              <HeroAmount value={balances.data.demoUsd}>
                {balances.data.mockReason && <MockTag why={tr(balances.data.mockReason)} />}
              </HeroAmount>
              <p className="ubay-muted">
                {tr(formatEth(balances.data.eth))}{tr(" ETH ·")}{' '}
                <span className="ubay-meta">{tr("You don't need ETH – Ubay sponsors gas for invoice payments.")}</span>
                {balances.data.mockReason && <MockTag why={tr(balances.data.mockReason)} />}
              </p>
            </>
          ) : (
            <div aria-busy="true" aria-label={tr("Loading balance")}>
              <div className="ubay-skeleton wallet-skel-lg" />
              <div className="ubay-skeleton wallet-skel-sm" />
            </div>
          )}
        </div>

        {config.chainKey === 'local' &&
          signer.source !== 'env' &&
          buyer &&
          balances.data &&
          !balances.data.mockReason &&
          balances.data.demoUsd === 0n && (
          <SeedHint address={buyer.address} />
        )}
      </section>

      <section className="ubay-card" aria-labelledby="signer-h">
        <h2 id="signer-h" className="ubay-meta">{tr("Test signer")}</h2>
        <p>
          {signer.source === 'env' ? tr("Test signer: fixed demo key (VITE_TEST_SIGNER_PK)") : tr("Test signer: local key in this browser")}
        </p>
        <Link to="/settings" className="ubay-button ubay-button--secondary ubay-button--sm">{tr("Show details")}</Link>
      </section>

      <section className="ubay-card" aria-labelledby="act-h">
        <h2 id="act-h" className="ubay-meta">{tr("Recent activity")}</h2>
        <p className="ubay-muted">{tr("No payments yet. Scan a checkout QR code to pay.")}</p>
      </section>
    </div>
  );
}

function SeedHint({ address }: { address: string }) {
  useLocale();
  const cmd = `pnpm --filter @ubay/sim seed-buyer --account ${address}`;
  return (
    <div className="ubay-alert ubay-alert--warning wallet-seed">
      <div className="ubay-stack">
        <p>{tr("This test account has no DEMOUSD yet. Mint 100 test DEMOUSD to it from the simulator:")}</p>
        <code className="wallet-code">{tr(cmd)}</code>
        <div>
          <CopyButton value={cmd} label={tr("Copy seed command")} toast={tr("Command copied")} />
        </div>
      </div>
    </div>
  );
}
