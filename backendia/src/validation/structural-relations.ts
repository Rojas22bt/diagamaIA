import { isRecord } from './diagram.js';
import type { Diagram } from './types.js';

export const structuralTypes = ['herencia', 'agregacion', 'composicion'] as const;
export type StructuralType = typeof structuralTypes[number];
export const relationAnalysisSchema = {
  type: ['object', 'null'], additionalProperties: false, required: ['supportedType', 'evidence', 'question'],
  properties: {
    supportedType: { type: ['string', 'null'], enum: ['asociacion', ...structuralTypes, null] },
    evidence: { type: 'string' }, question: { type: ['string', 'null'] },
  },
};

export function isStructuralType(type: unknown): type is StructuralType {
  return structuralTypes.some(candidate => candidate === type);
}

export function closesStructuralCycle(diagram: Diagram, from: number, to: number, type: string, ignoredId?: string) {
  if (type !== 'herencia' && type !== 'composicion') return false;
  const links = new Map<number, number[]>();
  for (const relation of diagram.relations) {
    if (relation.type !== type || relation.id === ignoredId) continue;
    const targets = links.get(relation.fromDisplayId) ?? [];
    targets.push(relation.toDisplayId);
    links.set(relation.fromDisplayId, targets);
  }
  const reached = new Set([to]);
  for (const current of reached) {
    if (current === from) return true;
    for (const target of links.get(current) ?? []) reached.add(target);
  }
  return false;
}

export function readRelationAnalysis(value: unknown) {
  if (!isRecord(value)) return;
  const { supportedType, evidence, question } = value;
  if (!(supportedType === null || supportedType === 'asociacion' || isStructuralType(supportedType)) ||
      typeof evidence !== 'string' || !evidence.trim() || evidence.length > 800 ||
      !(question === null || (typeof question === 'string' && question.trim() && question.length <= 400))) return;
  return { supportedType, evidence: evidence.trim(), question: question?.trim() ?? null };
}
