import { normalizeName } from './diagram.js';
import { allowsMany, multiplicity } from './multiplicity.js';

export const canonicalName = (name: string) => normalizeName(name).replace(/[\s_-]/g, '');
export const isSalesNoteName = (name: string) => ['notaventa', 'notadeventa'].includes(canonicalName(name));

export function salesEndpoints(source: string, target: string): 'origin' | 'destination' | undefined {
  if (canonicalName(source) === 'cliente' && isSalesNoteName(target)) return 'origin';
  if (isSalesNoteName(source) && canonicalName(target) === 'cliente') return 'destination';
}

/** Detect the reversed one-customer-per-sale pattern without changing the lower bounds. */
export function invertedSalesMultiplicities(source: string, target: string, originCard: string, destCard: string) {
  const customerEnd = salesEndpoints(source, target);
  if (!customerEnd) return;
  const [customer, notes] = customerEnd === 'origin'
    ? [multiplicity(originCard), multiplicity(destCard)]
    : [multiplicity(destCard), multiplicity(originCard)];
  if (!customer || !notes || !allowsMany(customer) || notes.upper !== 1n) return;
  return { originCard: destCard || '1', destCard: originCard || '1' };
}
