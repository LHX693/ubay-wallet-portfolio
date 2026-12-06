import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateInvoiceRequest, InvoiceState } from '@ubay/shared';
import { createInvoice, getInvoice, getMerchantInvoice, listMerchantInvoices } from './client';
import { saveCheckoutLink } from './checkoutLinks';

/** Poll fast while the invoice can still move; slow down once it is final. */
export function pollInterval(state: InvoiceState | undefined): number {
  if (state === 'PAID' || state === 'EXPIRED') return 15000;
  if (state === 'NEEDS_REVIEW') return 10000;
  return 2500;
}

export const qk = {
  invoice: (id: string) => ['invoice', id] as const,
  merchantList: (state: string) => ['merchant-invoices', state] as const,
  merchantDetail: (id: string) => ['merchant-invoice', id] as const,
};

export function useInvoice(id: string) {
  return useQuery({
    queryKey: qk.invoice(id),
    queryFn: () => getInvoice(id),
    refetchInterval: (q) => pollInterval(q.state.data?.state),
  });
}

export function useMerchantInvoices(state: InvoiceState | '') {
  return useQuery({
    queryKey: qk.merchantList(state),
    queryFn: () => listMerchantInvoices(state),
    refetchInterval: 4000,
  });
}

export function useMerchantInvoice(id: string) {
  return useQuery({
    queryKey: qk.merchantDetail(id),
    queryFn: () => getMerchantInvoice(id),
    refetchInterval: (q) => pollInterval(q.state.data?.invoice.state),
  });
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInvoiceRequest) => createInvoice(input),
    onSuccess: (inv) => {
      saveCheckoutLink(inv.id, inv.checkoutUrl);
      void qc.invalidateQueries({ queryKey: ['merchant-invoices'] });
    },
  });
}
