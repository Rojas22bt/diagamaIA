import { isRecord, MAX_RELATIONS, parseDiagram } from './diagram.js';
import { allowsMany, multiplicity } from './multiplicity.js';
import { canonicalName, invertedSalesMultiplicities, isSalesNoteName } from './sales-multiplicities.js';
import { closesStructuralCycle, isStructuralType, readRelationAnalysis, type StructuralType } from './structural-relations.js';
import type { Diagram, Finding } from './types.js';

export type AssociationProposal = {
  kind: 'create-association';
  from: number;
  to: number;
  originCard: string;
  destCard: string;
  verb: string;
  associationClass?: { name: string; attributes: { name: string; type: string }[] };
};
export type StructuralProposal = { kind: 'create-structural-relation'; from: number; to: number; type: StructuralType };
export type NewRelationProposal = AssociationProposal | StructuralProposal;

const salesDetails = new Set(['detalleventa', 'detallenotaventa', 'lineaventa', 'lineadeventa', 'itemventa']);
export const pairKey = (from: number, to: number) => `${Math.min(from, to)}:${Math.max(from, to)}`;

function hasLink(diagram: Diagram, from: number, to: number) {
  const pair = pairKey(from, to);
  return diagram.relations.some(link => pairKey(link.fromDisplayId, link.toDisplayId) === pair);
}

function salesDetailConnects(diagram: Diagram, from: number, to: number) {
  return diagram.classes.some(cls => salesDetails.has(canonicalName(cls.name)) &&
    [from, to].every(id => diagram.relations.some(rel =>
      ['asociacion', 'composicion', 'agregacion'].includes(rel.type) &&
      pairKey(rel.fromDisplayId, rel.toDisplayId) === pairKey(cls.displayId, id))));
}

function canPropose(diagram: Diagram, from: number, to: number) {
  if (from === to || diagram.relations.length >= MAX_RELATIONS || hasLink(diagram, from, to)) return false;
  const source = diagram.classes.find(cls => cls.displayId === from);
  const target = diagram.classes.find(cls => cls.displayId === to);
  if (!source?.name || !target?.name) return false;
  const roles = [source.name, target.name];
  return !(roles.some(isSalesNoteName) && roles.some(name => canonicalName(name) === 'producto') && salesDetailConnects(diagram, from, to));
}

function associationFinding(diagram: Diagram, proposal: AssociationProposal, explanation: string,
  ruleCode: 'R10' | 'S07', conditions = ''): Finding {
  const from = diagram.classes.find(cls => cls.displayId === proposal.from)!.name;
  const to = diagram.classes.find(cls => cls.displayId === proposal.to)!.name;
  const origin = multiplicity(proposal.originCard)!;
  const dest = multiplicity(proposal.destCard)!;
  const type = allowsMany(origin) && allowsMany(dest) ? 'muchos a muchos (N:M)'
    : allowsMany(origin) ? 'muchos a uno (N:1)' : allowsMany(dest) ? 'uno a muchos (1:N)' : 'uno a uno (1:1)';
  const connector = proposal.verb ? ` — ${proposal.verb} — ` : ' — ';
  return {
    ruleCode, origin: ruleCode === 'R10' ? 'rules' : 'semantic', severity: 'recommendation',
    title: `Asociar ${from} con ${to}`,
    explanation,
    recommendation: `Asociación ${type}. ${from} [${proposal.originCard}]${connector}[${proposal.destCard}] ${to}. ` +
      `Por cada ${to} se cuentan ${proposal.originCard} instancias de ${from}. ` +
      `Por cada ${from} se cuentan ${proposal.destCard} instancias de ${to}.` + (conditions ? ` ${conditions}` : ''),
    affected: [proposal.from, proposal.to].map(displayId => ({ kind: 'class', displayId })),
    proposal,
  };
}

export function reviewMissingAssociations(diagram: Diagram): Finding[] {
  const uniqueClass = (match: (name: string) => boolean) => {
    const matches = diagram.classes.filter(cls => match(cls.name));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const product = uniqueClass(name => canonicalName(name) === 'producto');
  if (!product) return [];
  const findings: Finding[] = [];
  const category = uniqueClass(name => canonicalName(name) === 'categoria');
  if (category && canPropose(diagram, category.displayId, product.displayId)) {
    findings.push(associationFinding(diagram, {
      kind: 'create-association', from: category.displayId, to: product.displayId,
      originCard: '1..1', destCard: '0..*', verb: 'clasifica',
    }, 'Si el catálogo asigna una sola categoría a cada producto, una categoría puede agrupar varios productos y puede existir antes de agregar el primero.',
    'R10', 'Si un producto puede quedar sin categoría, usa 0..1 junto a Categoría. Si un producto puede tener varias, revisa una asociación de muchos a muchos. Usa 1..* junto a Producto si cada categoría debe tener al menos uno.'));
  }

  const sale = uniqueClass(isSalesNoteName);
  if (sale && canPropose(diagram, sale.displayId, product.displayId)) {
    const names = new Set([...diagram.classes.map(cls => canonicalName(cls.name)),
      ...diagram.relations.flatMap(rel => rel.associationClass ? [canonicalName(rel.associationClass.name)] : [])]);
    let detailName = 'DetalleVenta';
    for (let suffix = 2; names.has(canonicalName(detailName)); suffix++) detailName = `DetalleVenta${suffix}`;
    findings.push(associationFinding(diagram, {
      kind: 'create-association', from: sale.displayId, to: product.displayId,
      originCard: '0..*', destCard: '1..*', verb: 'incluye',
      associationClass: { name: detailName, attributes: [{ name: 'cantidad', type: 'Int' }, { name: 'precioUnitario', type: 'Decimal' }] },
    }, 'Una nota emitida incluye al menos un producto. El mismo producto puede aparecer en varias notas o seguir sin venderse.',
    'R10', `Si permites notas en borrador vacías, usa 0..* junto a Producto. ${detailName} guarda la cantidad y el precio unitario de la venta.`));
  }
  return findings;
}

function readAssociation(value: Record<string, unknown>, diagram: Diagram) {
  const { from, to, originCard, destCard, verb } = value;
  if (typeof from !== 'number' || typeof to !== 'number' || !canPropose(diagram, from, to) ||
      typeof originCard !== 'string' || !originCard || originCard.length > 40 ||
      typeof destCard !== 'string' || !destCard || destCard.length > 40 ||
      typeof verb !== 'string' || verb.length > 200) return;
  const origin = multiplicity(originCard), dest = multiplicity(destCard);
  if (!origin || !dest || origin.upper === 0n || dest.upper === 0n) return;
  const source = diagram.classes.find(cls => cls.displayId === from)!;
  const target = diagram.classes.find(cls => cls.displayId === to)!;
  if (invertedSalesMultiplicities(source.name, target.name, originCard, destCard)) return;
  return { kind: 'create-association' as const, from, to, originCard, destCard, verb: verb.trim() };
}

export function readStructuralRelation(value: Record<string, unknown>, diagram: Diagram): StructuralProposal | undefined {
  const { from, to, type } = value;
  if (typeof from !== 'number' || typeof to !== 'number' || !isStructuralType(type) ||
      !canPropose(diagram, from, to) || closesStructuralCycle(diagram, from, to, type) ||
      (type === 'herencia' && closesStructuralCycle(diagram, to, from, type))) return;
  return { kind: 'create-structural-relation', from, to, type };
}

const structuralLabels: Record<StructuralType, string> = {
  herencia: 'herencia', agregacion: 'agregación', composicion: 'composición',
};

export function semanticRelationFindings(input: unknown, diagram: Diagram): Finding[] {
  if (!Array.isArray(input) || input.length > 12) return [];
  return input.flatMap(item => {
    if (!isRecord(item) || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 1200) return [];
    if (item.kind === 'associate' && item.type === 'asociacion') {
      const proposal = readAssociation({ ...item, originCard: item.fromPerTo, destCard: item.toPerFrom }, diagram);
      return proposal ? [associationFinding(diagram, proposal, item.reason.trim(), 'S07')] : [];
    }
    if (item.kind !== 'relate') return [];
    const proposal = readStructuralRelation(item, diagram);
    const analysis = readRelationAnalysis(item.analysis);
    if (!proposal || !analysis || analysis.supportedType !== proposal.type || analysis.question) return [];
    const from = diagram.classes.find(cls => cls.displayId === proposal.from)!.name;
    const to = diagram.classes.find(cls => cls.displayId === proposal.to)!.name;
    const label = structuralLabels[proposal.type];
    const description = proposal.type === 'herencia'
      ? `${from} hereda de ${to}. El triángulo apunta a ${to}.`
      : `${from} es parte de ${to}. El rombo ${proposal.type === 'composicion' ? 'relleno' : 'vacío'} va junto a ${to}.`;
    return [{ ruleCode: 'S07', origin: 'semantic', severity: 'recommendation', title: `Proponer ${label} entre ${from} y ${to}`,
      explanation: analysis.evidence, recommendation: `${description} ${item.reason.trim()}`,
      affected: [proposal.from, proposal.to].map(displayId => ({ kind: 'class', displayId })), proposal }];
  });
}

export function applyNewRelation(raw: unknown, stored: Record<string, unknown>, id: string) {
  const model = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw;
  const diagram = parseDiagram(model);
  const proposal = stored.kind === 'create-structural-relation' ? readStructuralRelation(stored, diagram) : readAssociation(stored, diagram);
  if (!proposal || !isRecord(model) || !Array.isArray(model.relations)) throw new Error('La relación propuesta ya no corresponde al diagrama.');
  const link = {
    id, fromDisplayId: proposal.from, toDisplayId: proposal.to,
    ...(proposal.kind === 'create-structural-relation' ? { type: proposal.type } : {
      type: 'asociacion', originCard: proposal.originCard, destCard: proposal.destCard, verb: proposal.verb,
      ...(stored.associationClass === undefined ? {} : { associationClass: stored.associationClass }),
    }),
  };
  const relation = parseDiagram({ classes: model.classes, relations: [link] }).relations[0]!;
  return { updated: { ...model, relations: [...model.relations, relation] },
    change: { changeType: 'create_relation', diagramData: { relation } } };
}
