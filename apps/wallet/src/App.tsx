import { tr, useLocale } from './lib/i18n';
import { LanguageSwitcher } from './components/LanguageSwitcher';
import { Link, Outlet, Route, Routes } from 'react-router';
import { TestnetBanner } from './components/TestnetBanner';
import { UbayMark } from './components/UbayMark';
import { NetworkBadge } from './components/NetworkBadge';
import { useWallet } from './wallet/WalletProvider';
import { useNetwork } from './wallet/useNetwork';
import { HomeScreen } from './features/home/HomeScreen';
import { PayRoute } from './features/pay/PayRoute';
import { SettingsScreen } from './features/settings/SettingsScreen';

function Layout() {
  useLocale();
  const { config } = useWallet();
  const net = useNetwork();
  return (
    <>
      <a href="#main" className="wallet-skip">{tr("Skip to content")}</a>
      <TestnetBanner />
      <header className="ubay-container wallet-header">
        <Link to="/" className="wallet-brand" aria-label={tr("Ubay Wallet home")}>
          <span className="wallet-brand-mark">
            <UbayMark size={32} title="" />
          </span>
          <span className="wallet-brand-name">{tr("Ubay Wallet")}</span>
        </Link>
        <div className="wallet-header-tools">
          <LanguageSwitcher />
          <NetworkBadge name={config.networkName} status={net.status} />
          <Link to="/settings" className="wallet-icon-link" aria-label={tr("Settings")}>
            <span aria-hidden="true">⚙</span>
          </Link>
        </div>
      </header>
      <main id="main" className="ubay-container wallet-main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="ubay-container wallet-footer ubay-meta">{tr("Ubay Wallet prototype · testnet only · DEMOUSD has no value")}</footer>
    </>
  );
}

function NotFound() {
  useLocale();
  return (
    <div className="ubay-card ubay-stack">
      <h1>{tr("Page not found")}</h1>
      <Link to="/">{tr("Back to wallet")}</Link>
    </div>
  );
}

export function App() {
  useLocale();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomeScreen />} />
        <Route path="pay/:invoiceId" element={<PayRoute />} />
        <Route path="settings" element={<SettingsScreen />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
