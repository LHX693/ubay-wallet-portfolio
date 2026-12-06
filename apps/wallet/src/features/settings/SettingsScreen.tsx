import { tr, useLocale } from '../../lib/i18n';
import { useState } from 'react';
import { useWallet } from '../../wallet/WalletProvider';
import { revealTestSignerKeyForDisplay } from '../../signer/testSigner';
import { Address } from '../../components/Address';

export function SettingsScreen() {
  useLocale();
  const { signer, buyer, config, reset } = useWallet();
  const [showKey, setShowKey] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="ubay-stack">
      <h1>{tr("Settings")}</h1>

      <section className="ubay-card ubay-stack" aria-labelledby="key-h">
        <h2 id="key-h">{tr("Test signer")}</h2>
        <div className="ubay-alert ubay-alert--warning" role="note">{tr("This is a throwaway test key stored only in this browser. Never import a real key.")}</div>
        <dl className="ubay-kv">
          <dt>{tr("Signer address")}</dt>
          <dd>
            <Address value={signer.account.address} label={tr("Test signer address")} />
          </dd>
          <dt>{tr("Smart account")}</dt>
          <dd>{buyer ? <Address value={buyer.address} label={tr("Smart account address")} /> : '…'}</dd>
          <dt>{tr("Key source")}</dt>
          <dd>{signer.source === 'env' ? tr("VITE_TEST_SIGNER_PK (demo)") : tr("Generated in this browser")}</dd>
        </dl>
        <button
          type="button"
          className="ubay-button ubay-button--secondary"
          aria-expanded={showKey}
          aria-controls="test-key"
          onClick={() => setShowKey((v) => !v)}
        >
          {showKey ? tr("Hide test key") : tr("Show test key")}
        </button>
        {showKey && (
          <code id="test-key" className="wallet-code" aria-label={tr("Test private key (testnet only)")}>
            {tr(revealTestSignerKeyForDisplay())}
          </code>
        )}
        {signer.source === 'env' ? (
          <p className="ubay-meta">{tr("Reset is disabled while VITE_TEST_SIGNER_PK is set.")}</p>
        ) : !confirmReset ? (
          <button type="button" className="ubay-button ubay-button--danger" onClick={() => setConfirmReset(true)}>{tr("Reset test signer")}</button>
        ) : (
          <div className="ubay-alert ubay-alert--danger ubay-stack" role="alert">
            <p>
              <strong>{tr("Reset test signer?")}</strong>{tr(" This creates a new account with 0 DEMOUSD. The old test account stays on-chain but this browser won't be able to use it.")}</p>
            <div className="ubay-row">
              <button
                type="button"
                className="ubay-button ubay-button--danger"
                onClick={() => {
                  reset();
                  setConfirmReset(false);
                  setShowKey(false);
                }}
              >{tr("Reset")}</button>
              <button type="button" className="ubay-button ubay-button--secondary" onClick={() => setConfirmReset(false)}>{tr("Cancel")}</button>
            </div>
          </div>
        )}
      </section>

      <section className="ubay-card ubay-stack" aria-labelledby="net-h">
        <h2 id="net-h">{tr("Network")}</h2>
        <dl className="ubay-kv">
          <dt>{tr("Network")}</dt>
          <dd>
            {tr(config.networkName)} ({tr(config.chainId)})
          </dd>
          <dt>RPC</dt>
          <dd className="wallet-break">{tr(config.rpcUrl)}</dd>
          <dt>{tr("Bundler (estimates only)")}</dt>
          <dd className="wallet-break">{tr(config.bundlerUrl)}</dd>
          <dt>{tr("Ubay API")}</dt>
          <dd className="wallet-break">{tr(config.apiUrl)}</dd>
          <dt>{tr("EntryPoint v0.8")}</dt>
          <dd>
            <Address value={config.entryPoint.address} label={tr("EntryPoint")} />
          </dd>
          <dt>DEMOUSD</dt>
          <dd>{config.token.address ? <Address value={config.token.address} label={tr("DEMOUSD token")} /> : tr('not configured (mock)')}</dd>
          <dt>{tr("Config source")}</dt>
          <dd>{config.sources.length ? config.sources.map((source) => tr(source)).join(', ') : tr("defaults")}</dd>
        </dl>
        <p className="ubay-meta">{tr("Switch networks with VITE_CHAIN=local|baseSepolia when starting the app.")}</p>
      </section>
    </div>
  );
}
