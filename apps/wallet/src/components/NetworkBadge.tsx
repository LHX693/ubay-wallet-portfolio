import { tr, useLocale } from '../lib/i18n';
import type { NetworkStatus } from '../wallet/useNetwork';

export function NetworkBadge({ name, status }: { name: string; status: NetworkStatus }) {
  useLocale();
  if (status === 'wrong') {
    return (
      <span className="ubay-badge ubay-badge--review" role="status">
        <span aria-hidden="true">✕ </span>{tr("Wrong network")}</span>
    );
  }
  if (status === 'offline') {
    return (
      <span className="ubay-badge ubay-badge--neutral" title={tr("{p0}: chain RPC not reachable – showing mock values", { p0: name })}>{tr("Offline (mock)")}</span>
    );
  }
  return (
    <span className="ubay-badge ubay-badge--awaiting wallet-network" data-status={status}>
      {status === 'checking' ? tr("{p0} …", { p0: name }) : tr(name)}
    </span>
  );
}
