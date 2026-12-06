import { tr, useLocale } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../../lib/format';

export function secondsRemaining(expiresAt: number, serverOffsetMs: number, deviceNowMs = Date.now()): number {
  return Math.max(0, Math.floor(expiresAt - (deviceNowMs + serverOffsetMs) / 1000));
}

/**
 * Countdown using server time (serverNow offset), not the device clock.
 * Screen readers hear it only at 5:00, 1:00 and on expiry (section 03 §6).
 */
export function ExpiryCountdown({
  expiresAt,
  serverOffsetMs,
  onExpire,
}: {
  expiresAt: number;
  serverOffsetMs: number;
  onExpire?: () => void;
}) {
  useLocale();
  const [left, setLeft] = useState(() => secondsRemaining(expiresAt, serverOffsetMs));
  const [announce, setAnnounce] = useState('');
  const fired = useRef(false);

  useEffect(() => {
    const tick = () => {
      const s = secondsRemaining(expiresAt, serverOffsetMs);
      setLeft(s);
      if (s === 300) setAnnounce('5 minutes left to pay');
      if (s === 60) setAnnounce('1 minute left to pay');
      if (s === 0 && !fired.current) {
        fired.current = true;
        setAnnounce('This invoice has expired');
        onExpire?.();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt, serverOffsetMs, onExpire]);

  return (
    <>
      <span className={left < 60 ? 'wallet-countdown wallet-countdown--low' : 'wallet-countdown'}>
        {left > 0 ? tr("in {p0}", { p0: formatClock(left) }) : tr("expired")}
      </span>
      <span className="ubay-visually-hidden" aria-live="polite">
        {tr(announce)}
      </span>
    </>
  );
}
