import { tr, useLocale } from '../lib/i18n';
import { useState, type ReactNode } from 'react';
import { explorerUrl } from '@ubay/shared';
import { shortHex } from '../api/format';

/** Shortened hash/address; the full value is in title + aria-label. */
export function Hash({ value, label }: { value: string; label?: string }) {
  useLocale();
  return (
    <code className="ubay-address" title={tr(value)} aria-label={label ? tr("{p0} {p1}", { p0: label, p1: value }) : tr(value)}>
      {tr(shortHex(value))}
    </code>
  );
}

export function buildExplorerUrl(chainId: number, kind: 'tx' | 'address' | 'token', value: string): string | null {
  try {
    return explorerUrl(chainId, kind === 'tx' ? { tx: value } : kind === 'address' ? { address: value } : { token: value });
  } catch {
    return null; // not a testnet chain id: never link out
  }
}

export function ExplorerLink({ chainId, kind, value, href, children }: {
  chainId: number; kind: 'tx' | 'address' | 'token'; value: string; href?: string | null; children?: ReactNode;
}) {
  useLocale();
  const url = href ?? buildExplorerUrl(chainId, kind, value);
  if (!url) return <span className="ubay-meta">{tr("(no explorer on this chain)")}</span>;
  return (
    <a className="explorer-link" href={url} target="_blank" rel="noreferrer noopener">
      {children ?? tr("Explorer")}<span aria-hidden="true"> ↗</span>
      <span className="ubay-visually-hidden">{tr(" (opens in a new tab)")}</span>
    </a>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  useLocale();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ubay-button ubay-button--ghost ubay-button--sm ubay-copy"
      data-copied={copied}
      aria-label={tr(label)}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? tr("Copied") : tr("Copy")}
    </button>
  );
}
