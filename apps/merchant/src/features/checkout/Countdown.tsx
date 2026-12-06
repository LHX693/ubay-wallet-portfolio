import { tr, useLocale } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { formatCountdown } from '../../api/format';

/**
 * Countdown to expiresAt using the server clock: offset = serverNow - local time at response.
 * Screen readers are told only at 5:00, 1:00 and on expiry (not every second).
 */
export function useSecondsLeft(expiresAt: number, serverNow: number, receivedAtMs: number): number {
  const offset = serverNow - receivedAtMs / 1000;
  const compute = () => expiresAt - (Date.now() / 1000 + offset);
  const [left, setLeft] = useState(compute);
  useEffect(() => {
    setLeft(compute());
    const t = setInterval(() => setLeft(compute()), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, offset]);
  return Math.max(0, Math.floor(left));
}

export function Countdown({ expiresAt, serverNow, receivedAtMs }: { expiresAt: number; serverNow: number; receivedAtMs: number }) {
  useLocale();
  const left = useSecondsLeft(expiresAt, serverNow, receivedAtMs);
  const [announce, setAnnounce] = useState('');
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const mark = left === 0 ? 'expired' : left <= 60 ? '1' : left <= 300 ? '5' : null;
    if (mark && !announced.current.has(mark)) {
      announced.current.add(mark);
      setAnnounce(mark === 'expired' ? 'This invoice has expired' : `${mark} minute${mark === '1' ? '' : 's'} left`);
    }
  }, [left]);
  return (
    <span className={`countdown${left < 120 ? ' countdown--low' : ''}`}>
      {left > 0 && left < 120 && <span aria-hidden="true">! </span>}
      {left > 0 ? <>{tr("Expires in ")}<time aria-hidden="true">{tr(formatCountdown(left))}</time></> : tr('Payment window closed')}
      <span className="ubay-visually-hidden" aria-live="polite">{tr(announce)}</span>
    </span>
  );
}
