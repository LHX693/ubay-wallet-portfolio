import { NOTHING_MOVED, SPONSOR_ERROR_COPY, SPONSOR_FALLBACK_COPY, isSponsorDenyCode, type ErrorCopy } from '@ubay/shared';

export { NOTHING_MOVED };

/** Copy for every sponsorship error code (owned by @ubay/shared). Never offers "pay gas yourself". */
export function sponsorErrorCopy(code: string | null | undefined): ErrorCopy & { code: string } {
  if (isSponsorDenyCode(code)) return { ...SPONSOR_ERROR_COPY[code], code };
  if (code === 'SPONSORSHIP_REJECTED') return { ...SPONSOR_FALLBACK_COPY.SPONSORSHIP_REJECTED, code };
  return { ...SPONSOR_FALLBACK_COPY.UNKNOWN, code: code ?? 'REJECTED_SPONSORSHIP' };
}
