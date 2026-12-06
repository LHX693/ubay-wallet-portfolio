import { tr, useLocale } from '../../lib/i18n';
import { QRCodeSVG } from 'qrcode.react';

export function PayQr({ url, invoiceId }: { url: string | undefined; invoiceId: string }) {
  useLocale();
  if (!url) {
    return (
      <div className="qr-box qr-box--missing">
        <p className="ubay-meta">{tr("The wallet link is only shown in the browser tab that created this order. Create a new order from the shop to get a fresh link.")}</p>
      </div>
    );
  }
  return (
    <div className="qr-box">
      <div className="qr-box__code">
        <QRCodeSVG value={url} size={176} marginSize={4} title={tr("QR code to pay invoice {p0} in Ubay Wallet", { p0: invoiceId })} />
      </div>
      <div className="qr-box__actions">
        <p>{tr("Scan with Ubay Wallet")}</p>
        <p className="ubay-meta">{tr("or")}</p>
        <a className="ubay-button ubay-button--primary" href={url} target="_blank" rel="noopener">{tr("Open in Ubay Wallet")}</a>
      </div>
    </div>
  );
}
