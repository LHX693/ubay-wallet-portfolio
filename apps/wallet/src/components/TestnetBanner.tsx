import { tr, useLocale } from '../lib/i18n';
export function TestnetBanner() {
  useLocale();
  return (
    <div className="ubay-banner--testnet" role="note" aria-label={tr("Testnet notice")}>
      <span aria-hidden="true">⚠</span>
      <span>{tr("TESTNET – no real value. DEMOUSD is a fictional token.")}</span>
    </div>
  );
}
