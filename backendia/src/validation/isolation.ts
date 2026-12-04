import { invertedSalesMultiplicities, salesEndpoints } from './sales-multiplicities.js';
import { isRecord, parseDiagram } from './diagram.js';
import { connectedComponents } from './graph.js';
import { allowsMany, multiplicity } from './multiplicity.js';
import { isStructuralType, readRelationAnalysis, relationAnalysisSchema } from './structural-relations.js';
import type { Diagram, Finding } from './types.js';

type LinkDetails = { from: number; to: number; type: string; originCard: string; destCard: string; verb: string };
export type IsolationProposal =
  | { kind: 'delete'; isolatedId: number }
  | ({ kind: 'connect'; isolatedId: number } & LinkDetails)
  | ({ kind: 'bridge'; componentId: number } & LinkDetails);

export const isolationSchema = { type: 'array', maxItems: 12, items: {
  type: 'object', additionalProperties: false,
  required: ['kind','isolatedId','componentId','from','to','type','fromPerTo','toPerFrom','verb','reason','analysis'],
  properties: {
    kind: {type:'string',enum:['delete','connect','bridge','keep','associate','relate']}, isolatedId: {type:['integer','null']},
    componentId: {type:['integer','null']},
    from:{type:['integer','null']}, to:{type:['integer','null']},
    type:{enum:['asociacion','agregacion','composicion','herencia',null],type:['string','null']},
    fromPerTo:{type:['string','null']},toPerFrom:{type:['string','null']},verb:{type:['string','null']},reason:{type:'string'},
    analysis: relationAnalysisSchema,
  }
} };

const relationTypes = ['asociacion','herencia','agregacion','composicion'];
const componentKey = (ids: number[]) => ids.reduce((min, id) => Math.min(min, id), Infinity);

/** Identifies a graph warning and the alternatives about its component. */
export function isolationClassId(notice: {ruleCode:string; affected:unknown; proposal?:unknown}): number | undefined {
  if (notice.ruleCode === 'S04' && isRecord(notice.proposal)) {
    const id = notice.proposal.kind === 'bridge' ? notice.proposal.componentId : notice.proposal.isolatedId;
    return typeof id === 'number' ? id : undefined;
  }
  if (!['G02','G03','S05'].includes(notice.ruleCode) || !Array.isArray(notice.affected) || !notice.affected.length) return;
  const ids = notice.affected.flatMap(ref => isRecord(ref) && ref.kind === 'class' && typeof ref.displayId === 'number' ? [ref.displayId] : []);
  if (ids.length) return componentKey(ids);
}

type ReviewComponent = { id: number; members: number[]; size: number };
interface OptionContext {classes: Diagram['classes']; isolated?: number[]; deletable?: number[]; components?: ReviewComponent[]}

export function connectivityContext(diagram: Diagram): Required<OptionContext> {
  const groups = connectedComponents(diagram);
  const isolated = groups.length > 1 ? groups.filter(group => group.length === 1).map(group => group[0]!) : [];
  const incident = new Set(diagram.relations.flatMap(r => [r.fromDisplayId,r.toDisplayId]));
  const components = groups.map(members => ({id:componentKey(members), members, size:members.length}));
  return { classes:diagram.classes, components, isolated, deletable:isolated.filter(id=>!incident.has(id)) };
}

export function readProposal(value: unknown, context: OptionContext): IsolationProposal | undefined {
  if (!isRecord(value)) return;
  const isolatedId = typeof value.isolatedId === 'number' && context.isolated?.includes(value.isolatedId) ? value.isolatedId : undefined;
  if (value.kind === 'delete') return isolatedId !== undefined && context.deletable?.includes(isolatedId) ? {kind:'delete',isolatedId} : undefined;
  const {from,to,type} = value;
  if (typeof from !== 'number' || typeof to !== 'number' || from === to ||
    ![from,to].every(id=>context.classes.some(c=>c.displayId===id)) ||
    typeof type !== 'string' || !relationTypes.includes(type)) return;
  let scope: {kind:'connect'; isolatedId:number} | {kind:'bridge'; componentId:number};
  if (value.kind === 'connect' && isolatedId !== undefined && (from === isolatedId || to === isolatedId)) {
    scope = { kind:'connect', isolatedId };
  } else if (value.kind === 'bridge') {
    const fromGroup = context.components?.find(group => group.members.includes(from));
    const toGroup = context.components?.find(group => group.members.includes(to));
    if (!fromGroup || !toGroup || fromGroup.id === toGroup.id) return;
    const group = [fromGroup,toGroup].find(group => group.id === value.componentId && group.size > 1);
    if (!group) return;
    scope = {kind:'bridge',componentId:group.id};
  } else return;
  const originCard = value.originCard ?? '', destCard = value.destCard ?? '', verb = value.verb ?? '';
  if (![originCard,destCard,verb].every(v=>typeof v === 'string' && v.length <= 200)) return;
  if (typeof originCard !== 'string' || typeof destCard !== 'string' || typeof verb !== 'string') return;
  if (type === 'asociacion' && (!originCard || !destCard || !multiplicity(originCard) || !multiplicity(destCard))) return;
  return {...scope,from,to,type,originCard:type==='asociacion'?originCard:'',destCard:type==='asociacion'?destCard:'',verb:type==='asociacion'?verb:''};
}

export function isolationFindings(input: unknown, context: OptionContext): Finding[] {
  if (!Array.isArray(input) || input.length > 12) return [];
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const name = (id:number) => context.classes.find(c=>c.displayId===id)?.name + ' (#' + id + ')';
  for (const item of input) {
    if (!isRecord(item) || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 1200) continue;
    if (item.kind === 'keep' && typeof item.isolatedId === 'number' && context.isolated?.includes(item.isolatedId)) {
      findings.push({ruleCode:'S05',origin:'semantic',severity:'recommendation',title:'Conservar ' + name(item.isolatedId),
        explanation:item.reason.trim(),recommendation:'Puedes dejar la clase como está.',affected:[{kind:'class',displayId:item.isolatedId}]});
      continue;
    }
    // The model states counts per instance. The editor stores each count next to the class it counts.
    const proposal = readProposal({
      ...item,
      originCard: item.fromPerTo ?? item.originCard,
      destCard: item.toPerFrom ?? item.destCard,
    },context);
    if (!proposal) continue;
    let explanation = item.reason.trim();
    if (proposal.kind !== 'delete' && isStructuralType(proposal.type)) {
      const analysis = readRelationAnalysis(item.analysis);
      if (!analysis || analysis.supportedType !== proposal.type || analysis.question) continue;
      explanation = analysis.evidence;
    }
    if (proposal.kind !== 'delete' && proposal.type === 'asociacion') {
      const endpoints = [proposal.from,proposal.to].map(id => context.classes.find(c=>c.displayId===id)!);
      const [source,target] = endpoints;
      const customerEnd = salesEndpoints(source!.name,target!.name);
      const corrected = invertedSalesMultiplicities(source!.name,target!.name,proposal.originCard,proposal.destCard);
      if (corrected) Object.assign(proposal, corrected);
      if (customerEnd) {
        const count = multiplicity(customerEnd === 'origin' ? proposal.originCard : proposal.destCard);
        const sales = multiplicity(customerEnd === 'origin' ? proposal.destCard : proposal.originCard);
        if (count?.upper === 1n && sales && allowsMany(sales)) {
          explanation = (count.lower === 0n ? 'Cada nota puede tener un cliente registrado. ' : 'Cada nota requiere un cliente registrado. ')
            + 'Un cliente puede tener varias notas. Confirma si se permiten ventas sin cliente registrado. Si se permiten, usa 0..1 junto a Cliente.';
        }
      }
    }
    const key = proposal.kind === 'delete' ? 'delete:' + proposal.isolatedId
      : JSON.stringify(proposal.type === 'asociacion'
        ? [proposal.type, ...[proposal.from,proposal.to].sort((a,b)=>a-b)]
        : [proposal.type,proposal.from,proposal.to]);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = proposal.kind === 'delete' ? 'Eliminar ' + name(proposal.isolatedId)
      : 'Crear ' + proposal.type + ': ' + name(proposal.from) + ' → ' + name(proposal.to);
    const recommendation = proposal.kind === 'delete' ? 'Al aceptar se eliminará la clase con sus atributos y métodos.'
      : proposal.type === 'asociacion' ? name(proposal.from) + ' [' + proposal.originCard + '] — ' + proposal.verb + ' — [' + proposal.destCard + '] ' + name(proposal.to)
      : proposal.type === 'herencia' ? name(proposal.from) + ' hereda de ' + name(proposal.to) : name(proposal.from) + ' es parte de ' + name(proposal.to);
    findings.push({ruleCode:'S04',origin:'semantic',severity:'recommendation',title,explanation,recommendation,
      affected:(proposal.kind==='delete'?[proposal.isolatedId]:[proposal.from,proposal.to]).map(displayId=>({kind:'class',displayId})),proposal});
  }
  const connectedIds = new Set(findings.flatMap(f => {
    const p = f.proposal;
    return p?.kind === 'connect' || p?.kind === 'bridge' ? [p.from,p.to] : [];
  }));
  return findings.filter(f => f.ruleCode !== 'S05' || !connectedIds.has(isolationClassId(f)!));
}

/** Operate on the saved editor JSON to retain coordinates, methods and extension fields. */
export function applyIsolation(raw: unknown, stored: unknown, relationId: string) {
  const model = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw;
  const diagram = parseDiagram(model);
  const p = readProposal(stored, connectivityContext(diagram));
  if (!p || !isRecord(model) || !Array.isArray(model.classes) || !Array.isArray(model.relations)) throw new Error('La clase o la propuesta ya no corresponden al diagrama.');
  if (p.kind === 'delete') {
    const updated = {...model,classes:model.classes.filter(c=>!isRecord(c) || c.displayId!==p.isolatedId)};
    return {updated,change:{changeType:'delete_element',diagramData:{displayId:p.isolatedId}}};
  }
  const link = {id:relationId,fromDisplayId:p.from,toDisplayId:p.to,type:p.type,originCard:p.originCard,destCard:p.destCard,verb:p.verb};
  if (p.type === 'asociacion') {
    const source = diagram.classes.find(c => c.displayId === p.from)!;
    const target = diagram.classes.find(c => c.displayId === p.to)!;
    const corrected = invertedSalesMultiplicities(source.name,target.name,p.originCard,p.destCard);
    if (corrected) Object.assign(link, corrected);
  }
  const updated = {...model,relations:[...model.relations,link]};
  const relation = parseDiagram(updated).relations.find(r=>r.id===relationId)!;
  updated.relations[updated.relations.length-1]=relation;
  return {updated, change:{changeType:'create_relation',diagramData:{relation}}};
}
