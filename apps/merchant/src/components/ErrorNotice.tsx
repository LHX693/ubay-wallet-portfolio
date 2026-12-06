import { tr, useLocale } from '../lib/i18n';
import { API_ERROR_COPY, isUbayApiError } from '@ubay/shared';

export function errorText(error: unknown): string {
  if (isUbayApiError(error)) {
    const copy = API_ERROR_COPY[error.code as keyof typeof API_ERROR_COPY];
    return `${tr(copy?.body ?? error.message)} (${error.code})`;
  }
  return tr(error instanceof Error ? error.message : 'Unknown error');
}

export function ErrorNotice({ error, what }: { error: unknown; what: string }) {
  useLocale();
  return (
    <div className="ubay-alert ubay-alert--danger" role="alert">
      <div><p className="ubay-alert__title">{tr("Could not load ")}{tr(what)}.</p><p>{tr(errorText(error))}</p></div>
    </div>
  );
}
