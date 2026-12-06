import { tr, useLocale } from '../../lib/i18n';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { useCreateInvoice } from '../../api/queries';
import { errorText } from '../../components/ErrorNotice';
import { Amount } from '../../components/Amount';
import { CATALOG, type CatalogItem } from './catalog';
import { DEMO_BUYER_ADDRESS, DEMO_BUYER_IS_REAL } from '../../config';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const BUYER_KEY = 'ubay.merchant.demoBuyer';

function loadBuyer(): string {
  try { return localStorage.getItem(BUYER_KEY) ?? ''; } catch { return ''; }
}

export function ShopPage() {
  useLocale();
  const navigate = useNavigate();
  const create = useCreateInvoice();
  const [buyer, setBuyer] = useState(loadBuyer);
  const [pendingSku, setPendingSku] = useState<string | null>(null);
  const buyerId = useId();
  const buyerValid = ADDRESS_RE.test(buyer.trim());

  async function pay(item: CatalogItem) {
    if (!buyerValid || create.isPending) return;
    setPendingSku(item.sku);
    try { localStorage.setItem(BUYER_KEY, buyer.trim()); } catch { /* ignore */ }
    try {
      const inv = await create.mutateAsync({
        externalRef: `${item.sku}-${Date.now().toString(36)}`,
        description: item.name,
        amount: item.amount,
        buyerAddress: buyer.trim() as `0x${string}`,
      });
      navigate(`/checkout/${inv.id}`);
    } catch {
      /* error shown below */
    } finally {
      setPendingSku(null);
    }
  }

  return (
    <section aria-labelledby="shop-title">
      <h1 id="shop-title">{tr("Demo Shop")}</h1>
      <p className="lead">{tr("Fictional items for the Ubay testnet demo. Paying unlocks a demo item only – nothing real is sold.")}</p>

      <div className="ubay-card buyer-card">
        <label htmlFor={buyerId} className="ubay-field__label">{tr("Buyer smart-account address")}</label>
        <p className="ubay-meta" id={`${buyerId}-help`}>{tr("Paste the address shown on the Ubay Wallet home screen. The invoice can only be paid from this account.")}</p>
        <div className="field-row">
          <input
            id={buyerId}
            className="ubay-input mono"
            value={buyer}
            onChange={(e) => setBuyer(e.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            aria-describedby={`${buyerId}-help ${buyerId}-err`}
            aria-invalid={buyer.length > 0 && !buyerValid}
          />
          <button
            type="button"
            className="ubay-button ubay-button--secondary"
            onClick={() => setBuyer(DEMO_BUYER_ADDRESS)}
            title={DEMO_BUYER_IS_REAL ? tr("Fill the seeded demo buyer (the Ubay Wallet test account with 100 DEMOUSD)") : tr("Fill a placeholder demo buyer address (timer-mode mock API only)")}
          >{tr("Use demo buyer")}</button>
        </div>
        <p id={`${buyerId}-err`} className="ubay-field__error" aria-live="polite">
          {buyer.length > 0 && !buyerValid ? tr("Enter a 0x address with 40 hex characters.") : ''}
        </p>
      </div>

      <ul className="product-grid" aria-label={tr("Items")}>
        {CATALOG.map((item) => (
          <li key={item.sku} className="ubay-card product">
            <div className="product__glyph" aria-hidden="true">{tr(item.glyph)}</div>
            <h2 className="product__name">{tr(item.name)}</h2>
            <p className="ubay-muted">{tr(item.blurb)}</p>
            <p className="product__price"><Amount value={item.amount} /></p>
            <button
              type="button"
              className="ubay-button ubay-button--primary"
              disabled={!buyerValid || create.isPending}
              aria-describedby={!buyerValid ? `${buyerId}-help` : undefined}
              onClick={() => void pay(item)}
            >
              {pendingSku === item.sku ? tr("Creating invoice…") : tr("Pay with Ubay Wallet")}
            </button>
          </li>
        ))}
      </ul>

      {create.isError && (
        <div className="ubay-alert ubay-alert--danger" role="alert">
          <strong>{tr("Could not create the invoice.")}</strong>{' '}
          {tr(errorText(create.error))}
        </div>
      )}
    </section>
  );
}
