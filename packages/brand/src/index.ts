export * from './logo';

/** Token names as a typed list (for docs, tests and storybook-style previews). */
export const UBAY_TOKENS = {
  color: [
    'primary', 'primary-hover', 'primary-active', 'on-primary', 'primary-subtle',
    'bg', 'surface', 'surface-raised', 'surface-sunken',
    'text', 'text-muted', 'text-subtle', 'border', 'border-strong',
    'success', 'success-bg', 'success-border',
    'warning', 'warning-bg', 'warning-border',
    'danger', 'danger-bg', 'danger-border',
    'info', 'info-bg', 'info-border',
    'neutral', 'neutral-bg', 'neutral-border',
    'testnet-bg', 'testnet-text', 'testnet-border',
  ],
  space: [1, 2, 3, 4, 5, 6, 7, 8],
  radius: ['sm', 'md', 'lg', 'pill'],
  fontSize: ['xs', 'sm', 'md', 'lg', 'xl', '2xl'],
  shadow: ['sm', 'md'],
  duration: ['fast', 'normal', 'slow'],
} as const;

/** `var(--ubay-color-<name>)` helper for inline styles. */
export const cssVar = (name: string): string => `var(--ubay-${name})`;
