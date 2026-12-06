import type { Fulfillment } from '@ubay/shared';

export function unlockCodeOf(f: Fulfillment | null | undefined): string | null {
  return f?.payload.unlockCode ?? null;
}
