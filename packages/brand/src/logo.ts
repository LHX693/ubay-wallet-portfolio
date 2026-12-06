/**
 * Ubay logo — original geometric mark + wordmark.
 * React-free: plain SVG strings using currentColor, so color follows CSS `color`.
 *
 * Mark: a rounded square tile with a single "U" stroke cut from it. The U's
 * right arm is shorter, reading as an open cup / receiving tray ("payment received").
 * Wordmark: "ubay" drawn from stroke primitives (no font dependency).
 *
 * Usage (React):  <span aria-hidden dangerouslySetInnerHTML={{ __html: ubayMarkSvg }} />
 * Or as <img>:    <img src={ubayMarkDataUri('#2f5bea')} alt="Ubay" />
 */

export const UBAY_BRAND_NAME = 'Ubay' as const;
export const UBAY_PRODUCT_NAME = 'Ubay Wallet' as const;

/** Square "U" mark, 32x32 viewBox. Filled tile in currentColor, U knocked out. */
export const ubayMarkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" role="img" aria-label="Ubay"><path fill="currentColor" fill-rule="evenodd" d="M8 0h16a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8Zm1 8v9a7 7 0 0 0 14 0v-5h-4v5a3 3 0 0 1-6 0V8Z"/></svg>`;

/** Outline variant of the mark (stroke only) for small/monochrome contexts. */
export const ubayMarkOutlineSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" role="img" aria-label="Ubay"><rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="none" stroke="currentColor" stroke-width="3"/><path d="M11 8v9a5 5 0 0 0 10 0v-5" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>`;

/** Wordmark "ubay" in geometric strokes, 76x32 viewBox. */
export const ubayWordmarkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 76 32" width="76" height="32" role="img" aria-label="Ubay"><g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11v7a5 5 0 0 0 10 0v-7v12"/><path d="M22 4v19"/><circle cx="28" cy="17" r="6"/><circle cx="48" cy="17" r="6"/><path d="M54 11v12"/><path d="M62 11v6a5 5 0 0 0 10 0"/><path d="M72 11v14a5 5 0 0 1-5 5h-3"/></g></svg>`;

/** Lockup: mark + wordmark, 116x32 viewBox. */
export const ubayLockupSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 116 32" width="116" height="32" role="img" aria-label="Ubay"><path fill="currentColor" fill-rule="evenodd" d="M8 0h16a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8Zm1 8v9a7 7 0 0 0 14 0v-5h-4v5a3 3 0 0 1-6 0V8Z"/><g transform="translate(40 0)" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11v7a5 5 0 0 0 10 0v-7v12"/><path d="M22 4v19"/><circle cx="28" cy="17" r="6"/><circle cx="48" cy="17" r="6"/><path d="M54 11v12"/><path d="M62 11v6a5 5 0 0 0 10 0"/><path d="M72 11v14a5 5 0 0 1-5 5h-3"/></g></svg>`;

/** Replace currentColor with a concrete color and return a data: URI (for <img>, favicons). */
export function svgToDataUri(svg: string, color = '#2f5bea'): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replaceAll('currentColor', color))}`;
}

export const ubayMarkDataUri = (color?: string): string => svgToDataUri(ubayMarkSvg, color);
