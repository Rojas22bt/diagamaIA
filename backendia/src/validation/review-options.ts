import { isRecord, parseDiagram } from './diagram.js';
import { closesStructuralCycle, isStructuralType } from './structural-relations.js';
import { allowsMany, multiplicity } from './multiplicity.js';
import { invertedSalesMultiplicities } from './sales-multiplicities.js';
import type { Diagram, Reference } from './types.js';

const relationTypes = ['asociacion', 'agregacion', 'composicion', 'herencia'];
export const reviewChoices = ['change-type', 'remove-attribute', 'edit-relation', 'keep', 'delete-isolated-class'] as const;
export type ReviewChoice = typeof reviewChoices[number];
export type ReviewProposal =
  | { kind: 'attribute-review'; displayId: number; name: string; currentType: string; suggestedType?: string }
  | { kind: 'relation-review'; id: string; currentType: string; type: string; originCard: string; destCard: string; reverse?: true };

export function buildReviewProposal(
  diagram: Diagram, rule: string, refs: Reference[], suggestedType: unknown, relationChange: unknown,
): ReviewProposal | undefined {
  const attrs = refs.filter(ref => ref.kind === 'attribute');
  if (rule === 'S02' && attrs.length === 1) {
    const { displayId, name } = attrs[0]!;
    const matches = diagram.classes.find(c => c.displayId === displayId)?.attributes.filter(a => a.name === name);
    if (matches?.length !== 1) return;
    const currentType = matches[0]!.type;
    const next = typeof suggestedType === 'string' ? suggestedType.trim() : '';
    return { kind: 'attribute-review', displayId, name, currentType,
      ...(next && next.length <= 200 && !/[\r\n]/.test(next) && next !== currentType ? { suggestedType: next } : {}) };
  }
  if (!['S03', 'S06'].includes(rule) || !isRecord(relationChange)) return;
  const relation = diagram.relations.find(r => refs.some(ref => ref.kind === 'relation' && ref.id === r.id) && r.id === relationChange.id);
  if (!relation || typeof relationChange.type !== 'string' || !relationTypes.includes(relationChange.type)) return;
  const type = relationChange.type;
  if (relation.associationClass && type !== 'asociacion') return;
  if (relationChange.reverse !== undefined && typeof relationChange.reverse !== 'boolean') return;
  const reverse = relationChange.reverse === true;
  if (reverse && (!isStructuralType(type) || relation.fromDisplayId === relation.toDisplayId)) return;
  const originCard = type === 'asociacion' ? relationChange.originCard : '';
  const destCard = type === 'asociacion' ? relationChange.destCard : '';
  if (typeof originCard !== 'string' || typeof destCard !== 'string' || originCard.length > 200 || destCard.length > 200) return;
  if (type === 'asociacion' && (!originCard || !destCard || !multiplicity(originCard) || !multiplicity(destCard))) return;
  if (!reverse && type === relation.type && originCard === relation.originCard && destCard === relation.destCard) return;
  return { kind: 'relation-review', id: relation.id, currentType: relation.type, type, originCard, destCard,
    ...(reverse ? { reverse: true as const } : {}) };
}

export function relationEditIssue(diagram: Diagram, proposal: Extract<ReviewProposal, { kind: 'relation-review' }>) {
  const current = diagram.relations.find(relation => relation.id === proposal.id);
  if (!current) return 'Relación desactualizada.';
  if (!isStructuralType(proposal.type) || (!proposal.reverse && proposal.currentType === proposal.type)) return;
  const from = proposal.reverse ? current.toDisplayId : current.fromDisplayId;
  const to = proposal.reverse ? current.fromDisplayId : current.toDisplayId;
  if (diagram.relations.some(r => r.id !== current.id && r.type === proposal.type && r.fromDisplayId === from && r.toDisplayId === to)) {
    return 'Ya existe una relación con ese tipo y esos extremos.';
  }
  if (from === to || closesStructuralCycle(diagram, from, to, proposal.type, current.id)) return 'El cambio crearía un ciclo.';
}

export function isReviewProposal(proposal: unknown): proposal is ReviewProposal {
  return isRecord(proposal) && (proposal.kind === 'attribute-review' || proposal.kind === 'relation-review');
}

export function applyReview(raw: unknown, proposal: ReviewProposal, choice: ReviewChoice) {
  const model: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!isRecord(model) || !Array.isArray(model.classes) || !Array.isArray(model.relations)) throw new Error('Diagrama inválido.');
  const diagram = parseDiagram(model);
  if (proposal.kind === 'attribute-review') {
    const { displayId, name, currentType, suggestedType } = proposal;
    const node = model.classes.find((c: unknown) => isRecord(c) && c.displayId === displayId);
    const verified = buildReviewProposal(diagram, 'S02', [{kind:'attribute', displayId, name}], suggestedType, null);
    if (verified?.kind !== 'attribute-review' || verified.currentType !== currentType || !isRecord(node) || !Array.isArray(node.attributes)) throw new Error('Atributo desactualizado.');
    let attributes: unknown[];
    const matches = (a: unknown) => isRecord(a) && typeof a.name === 'string' && a.name.trim() === name;
    if (choice === 'change-type' && verified.suggestedType) {
      attributes = node.attributes.map(a => matches(a) && isRecord(a) ? { ...a, type: verified.suggestedType } : a);
    } else if (choice === 'remove-attribute') {
      attributes = node.attributes.filter(a => !matches(a));
    } else throw new Error('Opción inválida.');
    const updated = { ...model, classes: model.classes.map(c => c === node ? { ...node, attributes } : c) };
    const parsed = parseDiagram(updated).classes.find(c => c.displayId === displayId)!;
    return { updated, change: { changeType: 'edit_element', diagramData: { displayId, attributes: parsed.attributes } } };
  }

  const verified = buildReviewProposal(diagram, 'S03', [{kind:'relation', id:proposal.id}], null, proposal);
  if (choice !== 'edit-relation' || verified?.kind !== 'relation-review' || verified.currentType !== proposal.currentType) throw new Error('Relación desactualizada.');
  const issue = relationEditIssue(diagram, verified);
  if (issue) throw new Error(issue);
  if (verified.type === 'asociacion') {
    const relation = diagram.relations.find(r => r.id === verified.id)!;
    const source = diagram.classes.find(c => c.displayId === relation.fromDisplayId)?.name ?? '';
    const target = diagram.classes.find(c => c.displayId === relation.toDisplayId)?.name ?? '';
    if (invertedSalesMultiplicities(source,target,verified.originCard,verified.destCard)) {
      throw new Error('Las multiplicidades de la venta están invertidas.');
    }
  }
  const updated = { ...model, relations: model.relations.map((r: unknown) => {
    if (!isRecord(r) || r.id !== verified.id) return r;
    const { type, originCard, destCard } = verified;
    if (type === 'asociacion') return { ...r, type, originCard, destCard };
    const changed = { ...r, type, originCard, destCard, verb: '',
      ...(verified.reverse ? { fromDisplayId: r.toDisplayId, toDisplayId: r.fromDisplayId } : {}) };
    for (const key of ['originRole','destRole','originNavigable','destNavigable']) delete (changed as Record<string, unknown>)[key];
    return changed;
  }) };
  const after = parseDiagram(updated);
  const relation = after.relations.find(r => r.id === verified.id)!;
  // Keep the editor's generated association class in saved data when both ends admit many.
  const from = multiplicity(relation.originCard), to = multiplicity(relation.destCard);
  if (relation.associationClass && from && to && allowsMany(from) && allowsMany(to)) {
    updated.relations = updated.relations.map(r => isRecord(r) && r.id === relation.id ? { ...r, associationClass: relation.associationClass } : r);
  }
  return { updated, change: { changeType: 'edit_relation', diagramData: { relation } } };
}
