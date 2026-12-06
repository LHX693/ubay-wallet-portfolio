import { tr, useLocale } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';

export function CopyButton({ value, label, toast = 'Copied' }: { value: string; label: string; toast?: string }) {
  useLocale();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="ubay-button ubay-button--secondary ubay-button--sm ubay-copy"
        data-copied={copied}
        aria-label={tr(label)}
        onClick={copy}
      >
        {copied ? tr("✓ Copied") : tr("Copy")}
      </button>
      <span className="ubay-visually-hidden" aria-live="polite">
        {copied ? tr(toast) : ''}
      </span>
    </>
  );
}
