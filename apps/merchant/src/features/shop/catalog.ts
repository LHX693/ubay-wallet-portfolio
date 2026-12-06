/** `glyph` is a one-letter monogram tile (no emoji: DESIGN_QA §4, and emoji fonts are not guaranteed). */
export interface CatalogItem { sku: string; name: string; blurb: string; amount: string; glyph: string }

/** Fictional items. Amounts are base units (6 decimals). Unlocking them only flips a demo flag. */
export const CATALOG: CatalogItem[] = [
  { sku: 'dt-lantern', name: 'Dream Town Lantern', blurb: 'A warm lantern for your Dream Town porch.', amount: '10000000', glyph: 'L' },
  { sku: 'dt-badge', name: 'Golden Badge', blurb: 'A shiny badge for Dream Town residents.', amount: '2500000', glyph: 'B' },
  { sku: 'dt-key', name: 'Old Town Key', blurb: 'Opens the (fictional) clock tower.', amount: '25000000', glyph: 'K' },
];

export function findItemByRef(externalRef: string | null | undefined): CatalogItem | undefined {
  if (!externalRef) return undefined;
  return CATALOG.find((i) => externalRef.startsWith(`${i.sku}-`));
}
