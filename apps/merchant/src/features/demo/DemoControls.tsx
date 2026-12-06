import { tr, useLocale } from '../../lib/i18n';
import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MOCK_SCENARIOS, API_URL } from '../../config';
import { getNextMockScenario, resetMock, setNextMockScenario } from '../../api/client';

const KEY = 'ubay.merchant.mockScenario';

/** Demo tooling only: rendered when VITE_API_URL points at packages/mock-api. */
export function DemoControls() {
  useLocale();
  const [open, setOpen] = useState(false);
  const [scenario, setScenario] = useState<string>(() => {
    try { return localStorage.getItem(KEY) ?? 'happy'; } catch { return 'happy'; }
  });
  const [msg, setMsg] = useState('');
  const qc = useQueryClient();
  const panelId = useId();
  const selectId = useId();

  useEffect(() => {
    setNextMockScenario(scenario);
    try { localStorage.setItem(KEY, scenario); } catch { /* ignore */ }
  }, [scenario]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <aside className={`demo-drawer${open ? ' demo-drawer--open' : ''}`} aria-label={tr("Demo controls (demo tooling)")}>
      <button
        type="button"
        className="ubay-button ubay-button--secondary ubay-button--sm demo-drawer__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >{tr("Demo controls")}{getNextMockScenario() && getNextMockScenario() !== 'happy' ? tr(" · {p0}", { p0: scenario }) : ''}
      </button>
      <div id={panelId} className="demo-drawer__panel ubay-card" hidden={!open}>
        <p className="demo-drawer__tag">{tr("DEMO TOOLING – mock API only")}</p>
        <p className="ubay-meta">{tr("Talking to ")}<code>{tr(API_URL)}</code>{tr(". These controls are not part of the product.")}</p>
        <div className="ubay-field">
          <label className="ubay-field__label" htmlFor={selectId}>{tr("Scenario for the next invoice")}</label>
          <select id={selectId} className="ubay-input" value={scenario} onChange={(e) => setScenario(e.target.value)}>
            {MOCK_SCENARIOS.map((s) => <option key={s} value={s}>{tr(s)}</option>)}
          </select>
          <span className="ubay-field__hint">{tr("Sent as the X-Mock-Scenario header when the shop creates an invoice.")}</span>
        </div>
        <button
          type="button"
          className="ubay-button ubay-button--danger ubay-button--sm"
          onClick={() => {
            setMsg('Resetting…');
            resetMock()
              .then(() => { setMsg('Mock data reset.'); return qc.invalidateQueries(); })
              .catch((e: unknown) => setMsg(tr('Reset failed: {p0}', { p0: e instanceof Error ? e.message : String(e) })));
          }}
        >{tr("Reset mock data")}</button>
        <p className="ubay-meta" role="status" aria-live="polite">{tr(msg)}</p>
      </div>
    </aside>
  );
}
