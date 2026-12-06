import { tr, useLocale } from './lib/i18n';
import { Navigate, Route, Routes, useParams } from 'react-router';
import { Layout } from './components/Layout';
import { ShopPage } from './features/shop/ShopPage';
import { CheckoutPage } from './features/checkout/CheckoutPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { InvoiceDetailPage } from './features/dashboard/InvoiceDetailPage';

function LegacyInvoiceRedirect() {
  useLocale();
  const { id = '' } = useParams();
  return <Navigate to={`/merchant/invoices/${id}`} replace />;
}

export function App() {
  useLocale();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/shop" replace />} />
        <Route path="shop" element={<ShopPage />} />
        <Route path="checkout/:invoiceId" element={<CheckoutPage />} />
        <Route path="merchant" element={<DashboardPage />} />
        <Route path="merchant/invoices/:id" element={<InvoiceDetailPage />} />
        <Route path="dashboard" element={<Navigate to="/merchant" replace />} />
        <Route path="dashboard/invoices/:id" element={<LegacyInvoiceRedirect />} />
        <Route path="*" element={<p>{tr("Page not found. ")}<a href="/shop">{tr("Go to the shop")}</a>.</p>} />
      </Route>
    </Routes>
  );
}
