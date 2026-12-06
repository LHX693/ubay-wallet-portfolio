import { useLocale } from '../lib/i18n';
/** Ubay "U" logo mark (inline SVG, currentColor). Mirrors @ubay/brand's ubayMarkSvg. */
export function UbayMark({ size = 24, title = 'Ubay' }: { size?: 24 | 32 | 40; title?: string }) {
  useLocale();
  return (
    <svg
      className="ubay-mark"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
      focusable="false"
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M8 0h16a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8Zm1 8v9a7 7 0 0 0 14 0v-5h-4v5a3 3 0 0 1-6 0V8Z"
      />
    </svg>
  );
}
