import { translate as tr } from '@ubay/shared';
import { isUnmatched, REVIEW_REASON_COPY, type AuditEvent, type MerchantInvoiceDetail } from '@ubay/shared';
import { formatAmount, shortHex } from '../../api/format';

export interface StoryLine { key: 'signed' | 'gas' | 'released'; heading: string; text: string; tone: 'success' | 'warning' | 'neutral' }

export function actorLabel(actor: string): string {
  if (actor === 'api') return tr("Ubay API");
  if (actor.startsWith('worker')) return tr("Reconciliation worker");
  if (actor.startsWith('merchant')) return 'Merchant';
  if (actor === 'webhook') return tr("Provider webhook");
  if (actor.startsWith('buyer') || actor.startsWith('wallet') || actor.startsWith('checkout')) return tr("Buyer (Ubay Wallet)");
  if (actor.startsWith('sponsor') || actor.startsWith('paymaster')) return tr("Ubay sponsor");
  if (actor === 'mock' || actor.startsWith('mock')) return tr("Mock API");
  return actor;
}

const ATTEMPT_TO: Record<string, string> = {
  SIGNED: 'Buyer signed the payment in Ubay Wallet',
  SUBMITTED: 'Signed operation submitted to the bundler',
  INCLUDED_SUCCESS: 'Operation included on-chain',
  INCLUDED_REVERTED: 'Operation included but reverted',
  DROPPED: 'Operation dropped (not included)',
  REJECTED_SPONSORSHIP: 'Sponsorship rejected',
  UNKNOWN: 'Status unknown – worker keeps checking',
};

/** Human sentence for one audit row; raw event name stays visible as secondary text. */
export function eventLabel(e: AuditEvent): string {
  const d = e.data;
  const s = (k: string) => (typeof d[k] === 'string' || typeof d[k] === 'number' ? String(d[k]) : null);
  switch (e.event) {
    case 'invoice.created': return tr("Invoice created");
    case 'attempt.created': return tr("Payment attempt #{p0} started", { p0: s('seq') ?? '?' });
    case 'sponsorship.approved': return tr("Ubay approved gas sponsorship for this exact transfer");
    case 'sponsorship.denied': return tr("Ubay declined gas sponsorship{p0}", { p0: s('denyCode') ?? s('code') ? ` (${s('denyCode') ?? s('code')})` : '' });
    case 'attempt.resolved': return tr("Attempt outcome final{p0}", { p0: s('reason') ? ` (${s('reason')})` : '' });
    case 'transfer.recorded': {
      const amt = s('amount');
      return tr("Verified transfer recorded: {p0}{p1}", { p0: s('classification') ?? '?', p1: amt && /^[0-9]+$/.test(amt) ? tr(", {p0} DEMOUSD", { p0: formatAmount(amt) }) : '' });
    }
    case 'fulfillment.created': return tr("Fulfillment written (fictional item released)");
    case 'exception.second_payment': return tr("Extra payment flagged – fulfillment unchanged");
    case 'invoice.transition': return tr("Invoice {p0} → {p1}", { p0: e.fromState ?? '—', p1: e.toState ?? '—' });
    case 'attempt.transition': {
      const base = (e.toState && tr(ATTEMPT_TO[e.toState])) ?? tr("Attempt {p0} → {p1}", { p0: e.fromState ?? '—', p1: e.toState ?? '—' });
      const block = s('blockNumber');
      return block ? tr("{p0} (block {p1})", { p0: base, p1: block }) : base;
    }
  }
  const base = e.event.replace(/[._]/g, ' ');
  const pretty = base.charAt(0).toUpperCase() + base.slice(1);
  if (e.fromState && e.fromState === e.toState) return tr("{p0} (still {p1})", { p0: pretty, p1: e.toState });
  return e.fromState || e.toState ? `${pretty}: ${e.fromState ?? '—'} → ${e.toState ?? '—'}` : pretty;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : null;
}

const has = (e: AuditEvent, ...words: string[]) => words.some((w) => e.event.toLowerCase().includes(w));

/** The three-line "who signed / who paid gas / why released" story for the walkthrough. */
export function buildStory(d: MerchantInvoiceDetail): StoryLine[] {
  const inv = d.invoice;
  const dec = inv.token.decimals;
  const sym = inv.token.symbol;
  const lines: StoryLine[] = [];

  const signedAttempt = d.attempts.find((a) => a.userOpHash);
  /** Transfers found by the address scanner (sent directly, not through a checkout attempt). */
  const scanned = d.transfers.filter((t) => t.source === 'ADDRESS_SCAN' && !t.attemptId);
  const signedEvent = d.audit.find((e) => has(e, 'signed') || e.toState === 'SIGNED');
  const sender = signedAttempt?.sender ?? inv.buyerAddress;
  if (signedAttempt || signedEvent) {
    const signer = str(signedEvent?.data['signer']) ?? str(signedEvent?.data['owner']);
    lines.push({
      key: 'signed', tone: 'neutral', heading: tr("Who signed"),
      text: tr("The buyer's smart account{p0} signed the payment in Ubay Wallet with its in-browser test key{p1}.", { p0: sender ? ` ${shortHex(sender)}` : '', p1: signer ? ` (${shortHex(signer)})` : '' })
        + (signedAttempt?.userOpHash ? tr(" Operation {p0}.", { p0: shortHex(signedAttempt.userOpHash) }) : ''),
    });
  } else if (scanned.length) {
    lines.push({
      key: 'signed', tone: 'neutral', heading: tr("Who signed"),
      text: tr("No payment was signed in Ubay Wallet checkout. The sender {p0} sent {p1} directly to this invoice's receiving address; the address scanner found {p2}.", { p0: shortHex(scanned[0]!.from), p1: scanned.length === 1 ? tr("a transfer") : tr("{p0} transfers", { p0: scanned.length }), p2: scanned.length === 1 ? 'it' : 'them' }),
    });
  } else {
    lines.push({ key: 'signed', tone: 'neutral', heading: tr("Who signed"), text: tr("Nobody has signed a payment for this invoice yet.") });
  }

  const sponsorEvents = d.audit.filter((e) => has(e, 'sponsor', 'paymaster'));
  const denied = sponsorEvents.find((e) => has(e, 'denied', 'rejected', 'unavailable') || e.data['decision'] === 'DENIED');
  const approved = sponsorEvents.find((e) => has(e, 'approved') || e.data['decision'] === 'APPROVED');
  const gasWei = approved ? str(approved.data['actualGasCostWei'] ?? approved.data['actualCostWei'] ?? approved.data['maxCostWei']) : null;
  const denyCode = d.attempts.find((a) => a.sponsorDenyCode)?.sponsorDenyCode ?? null;
  if (approved) {
    lines.push({
      key: 'gas', tone: 'success', heading: tr("Who paid gas"),
      text: tr("Ubay's paymaster sponsored the gas{p0}. The buyer paid 0 ETH.", { p0: gasWei ? tr(" ({p0} wei)", { p0: gasWei }) : '' }),
    });
  } else if (denied || denyCode) {
    const code = denyCode ?? str(denied?.data['denyCode'] ?? denied?.data['code']);
    lines.push({ key: 'gas', tone: 'warning', heading: tr("Who paid gas"), text: tr("Ubay declined to sponsor an attempt{p0}. Nothing was sent and the buyer was not charged.", { p0: code ? ` (${code})` : '' }) });
  } else if (d.attempts.some((a) => a.bundleTxHash)) {
    lines.push({ key: 'gas', tone: 'success', heading: tr("Who paid gas"), text: tr("Ubay's paymaster sponsored the gas. The buyer paid 0 ETH.") });
  } else if (scanned.length) {
    lines.push({ key: 'gas', tone: 'neutral', heading: tr("Who paid gas"), text: tr("Ubay did not sponsor anything for this invoice: the direct transfer was paid for by its sender.") });
  } else {
    lines.push({ key: 'gas', tone: 'neutral', heading: tr("Who paid gas"), text: tr("No gas has been spent on this invoice.") });
  }

  const exact = d.transfers.find((t) => t.classification === 'EXACT');
  const fulfilled = inv.state === 'PAID' && d.fulfillment;
  if (fulfilled && exact) {
    const conf = tr("{p0}/{p1} confirmations", { p0: Math.min(exact.confirmations, inv.confirmations.required), p1: inv.confirmations.required });
    lines.push({
      key: 'released', tone: 'success', heading: tr("Why the order was released"),
      text: tr("The worker verified on-chain transfer {p0}: {p1} {p2} from the buyer to this invoice's receiving address, ", { p0: shortHex(exact.txHash), p1: formatAmount(exact.amount, dec), p2: sym })
        + tr("which equals the expected {p0} {p1}, on time, after {p2}. It then marked the invoice Paid and wrote exactly one fulfillment.", { p0: formatAmount(inv.amount, dec), p1: sym, p2: conf }),
    });
  } else if (inv.state === 'PAID') {
    lines.push({ key: 'released', tone: 'success', heading: tr("Why the order was released"), text: tr("The invoice was marked Paid after an exact, confirmed on-chain transfer.") });
  } else if (inv.state === 'NEEDS_REVIEW') {
    lines.push({
      key: 'released', tone: 'warning', heading: tr("Why the order was not released"),
      text: tr("{p0}. No item was unlocked and nothing is refunded automatically; manual review is required.", { p0: inv.reviewReason ? REVIEW_REASON_COPY[inv.reviewReason] : tr("The transfer did not match the invoice exactly") }),
    });
  } else if (inv.state === 'EXPIRED') {
    lines.push({ key: 'released', tone: 'neutral', heading: tr("Why the order was not released"), text: tr("The payment window closed without a verified payment.") });
  } else if (d.transfers.some((t) => isUnmatched(t.classification))) {
    lines.push({ key: 'released', tone: 'warning', heading: tr("Release status"), text: tr("A transfer touched this invoice but did not match it (wrong token, sender or recipient). It does not count toward the invoice.") });
  } else {
    lines.push({ key: 'released', tone: 'neutral', heading: tr("Release status"), text: tr("Not released yet. The order is released only after an exact payment is confirmed on-chain.") });
  }
  return lines;
}

export interface CheckItem { ok: boolean; text: string }

/** "Why released" checklist (PRODUCT_DESIGN.md M3), derived only from API evidence. PAID only. */
export function releaseChecklist(d: MerchantInvoiceDetail): CheckItem[] | null {
  const inv = d.invoice;
  if (inv.state !== 'PAID') return null;
  const t = d.transfers.find((x) => x.classification === 'EXACT');
  if (!t) return [{ ok: false, text: tr("No exact verified transfer found in the API response") }];
  const dec = inv.token.decimals;
  const lc = (s: string) => s.toLowerCase();
  const att = t.attemptId ? d.attempts.find((a) => a.id === t.attemptId) : undefined;
  const req = inv.confirmations.required;
  const items: CheckItem[] = [
    att
      ? { ok: att.state === 'INCLUDED_SUCCESS', text: att.state === 'INCLUDED_SUCCESS' ? tr("UserOperation succeeded") : tr("UserOperation state {p0}", { p0: att.state }) }
      : { ok: true, text: tr("Direct transfer found by the address scanner (no UserOperation)") },
    { ok: t.chainId === inv.chainId, text: tr("Chain {p0} matched", { p0: t.chainId }) },
    { ok: lc(t.tokenAddress) === lc(inv.token.address), text: tr("Token {p0} matched", { p0: inv.token.symbol }) },
    { ok: lc(t.from) === lc(inv.buyerAddress), text: tr("Sender {p0} matched", { p0: shortHex(t.from) }) },
    { ok: lc(t.to) === lc(inv.receivingAddress), text: tr("Recipient {p0} matched", { p0: shortHex(t.to) }) },
    { ok: t.amount === inv.amount, text: tr("Amount {p0} = {p1}", { p0: formatAmount(t.amount, dec), p1: formatAmount(inv.amount, dec) }) },
    { ok: t.confirmations >= req, text: tr("{p0}/{p1} confirmations", { p0: Math.min(t.confirmations, req), p1: req }) },
    { ok: d.fulfillment != null, text: d.fulfillment ? tr("One fulfillment recorded (#{p0})", { p0: d.fulfillment.id }) : tr("No fulfillment recorded") },
  ];
  return items;
}
