import { tr, useLocale } from '../lib/i18n';
export function TestnetBanner() {
  useLocale();
  return (
    <div className="testnet-banner ubay-banner--testnet" role="note">
      <span aria-hidden="true">⚠</span>{tr(" TESTNET – no real value. DEMOUSD is a fictional token.")}</div>
  );
}
