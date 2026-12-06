import { tr, useLocale } from '../lib/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';
import { NavLink, Outlet } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { TestnetBanner } from './TestnetBanner';
import { DemoControls } from '../features/demo/DemoControls';
import { API_URL, DEMO_CONTROLS_MODE } from '../config';

/** True when the API is packages/mock-api (answers the mock-only GET /__mock/state). */
function useIsMockApi(): boolean {
  const q = useQuery({
    queryKey: ['isMockApi', API_URL],
    enabled: DEMO_CONTROLS_MODE === 'auto',
    queryFn: async () => {
      try {
        const res = await fetch(`${API_URL.replace(/\/+$/, '')}/__mock/state`);
        return res.ok;
      } catch {
        return false;
      }
    },
    retry: false,
    staleTime: Infinity,
  });
  return DEMO_CONTROLS_MODE === 'on' || (DEMO_CONTROLS_MODE === 'auto' && q.data === true);
}

export function Layout() {
  useLocale();
  const showDemoControls = useIsMockApi();
  return (
    <>
      <a className="skip-link" href="#main">{tr("Skip to content")}</a>
      <TestnetBanner />
      <header className="site-header">
        <div className="site-header__inner">
          <span className="wordmark" aria-label={tr("Demo Shop")}>
            <span className="wordmark__dot" aria-hidden="true" />{tr("Demo Shop")}</span>
          <nav aria-label={tr("Main")}>
            <NavLink to="/shop">{tr("Shop")}</NavLink>
            <NavLink to="/merchant">{tr("Merchant dashboard")}</NavLink>
            <LanguageSwitcher />
          </nav>
        </div>
      </header>
      <main id="main" className="ubay-container ubay-container--wide" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">{tr("Payments by Ubay Wallet (testnet) · Gas sponsored by Ubay · DEMOUSD has no real value.")}</footer>
      {showDemoControls && <DemoControls />}
    </>
  );
}
