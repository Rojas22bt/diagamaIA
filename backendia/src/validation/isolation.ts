import { isRecord, parseDiagram } from './diagram.js';
import { multiplicity } from './multiplicity.js';
import type { Diagram, Finding } from './types.js';

export type IsolationProposal =
  | { kind: 'delete'; isolatedId: number }
  | { kind: 'connect'; isolatedId: number; from: number; to: number; type: string; originCard: string; destCard: string; verb: string };

export const isolationSchema = { type: 'array', maxItems: 12, items: {
  type: 'object', additionalProperties: false,
  required: ['kind','isolatedId','from','to','type','originCard','destCard','verb','reason'],
  properties: {
    kind: {type:'string',enum:['delete','connect','keep']}, isolatedId: {type:'integer'},
    from:{type:['integer','null']}, to:{type:['integer','null']},
    type:{enum:['asociacion','agregacion','composicion','herencia',null],type:['string','null']},
    originCard:{type:['string','null']},destCard:{type:['string','null']},verb:{type:['string','null']},reason:{type:'string'}
  }
} };

const relationTypes = ['asociacion','herencia','agregacion','composicion'];
export function isolatedIds(diagram: Diagram) {
  const ids = new Set(diagram.classes.map(c => c.displayId));
  const isolated = new Set(ids.size > 1 ? ids : []);
  for (const r of diagram.relations) {
    if (r.fromDisplayId !== r.toDisplayId && ids.has(r.fromDisplayId) && ids.has(r.toDisplayId) && relationTypes.includes(r.type)) {
      isolated.delete(r.fromDisplayId); isolated.delete(r.toDisplayId);
    }
  }
  return isolated;
}

interface OptionContext {classes: Diagram['classes']; isolated?: number[]; deletable?: number[]}
export function readProposal(value: unknown, context: OptionContext): IsolationProposal | undefined {
  if (!isRecord(value) || typeof value.isolatedId !== 'number' || !context.isolated?.includes(value.isolatedId)) return;
  const isolatedId = value.isolatedId;
  if (value.kind === 'delete') return context.deletable?.includes(isolatedId) ? {kind:'delete',isolatedId} : undefined;
  const {from,to,type} = value;
  if (value.kind !== 'connect' || typeof from !== 'number' || typeof to !== 'number' || from === to ||
    (from !== isolatedId && to !== isolatedId) || ![from,to].every(id=>context.classes.some(c=>c.displayId===id)) ||
    typeof type !== 'string' || !relationTypes.includes(type)) return;
  const originCard = value.originCard ?? '', destCard = value.destCard ?? '', verb = value.verb ?? '';
  if (![originCard,destCard,verb].every(v=>typeof v === 'string' && v.length <= 200)) return;
  if (typeof originCard !== 'string' || typeof destCard !== 'string' || typeof verb !== 'string') return;
  if (type === 'asociacion' && (!originCard || !destCard || !multiplicity(originCard) || !multiplicity(destCard))) return;
  return {kind:'connect',isolatedId,from,to,type,originCard:type==='asociacion'?originCard:'',destCard:type==='asociacion'?destCard:'',verb:type==='asociacion'?verb:''};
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
    const proposal = readProposal(item,context);
    if (!proposal) continue;
    const key = JSON.stringify(proposal);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = proposal.kind === 'delete' ? 'Eliminar ' + name(proposal.isolatedId)
      : 'Crear ' + proposal.type + ': ' + name(proposal.from) + ' → ' + name(proposal.to);
    const recommendation = proposal.kind === 'delete' ? 'Al aceptar se eliminará la clase con sus atributos y métodos.'
      : proposal.type === 'asociacion' ? name(proposal.from) + ' [' + proposal.originCard + '] — ' + proposal.verb + ' — [' + proposal.destCard + '] ' + name(proposal.to)
      : proposal.type === 'herencia' ? name(proposal.from) + ' hereda de ' + name(proposal.to) : name(proposal.from) + ' es parte de ' + name(proposal.to);
    findings.push({ruleCode:'S04',origin:'semantic',severity:'recommendation',title,explanation:item.reason.trim(),recommendation,
      affected:(proposal.kind==='delete'?[proposal.isolatedId]:[proposal.from,proposal.to]).map(displayId=>({kind:'class',displayId})),proposal});
  }
  return findings;
}

/** Operate on the saved editor JSON to retain coordinates, methods and extension fields. */
export function applyIsolation(raw: unknown, stored: unknown, relationId: string) {
  const model = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw;
  const diagram = parseDiagram(model);
  const isolated = [...isolatedIds(diagram)];
  const deletable = isolated.filter(id=>!diagram.relations.some(r=>r.fromDisplayId===id || r.toDisplayId===id));
  const p = readProposal(stored,{classes:diagram.classes,isolated,deletable});
  if (!p || !isRecord(model) || !Array.isArray(model.classes) || !Array.isArray(model.relations)) throw new Error('La clase o la propuesta ya no corresponden al diagrama.');
  if (p.kind === 'delete') {
    const updated = {...model,classes:model.classes.filter(c=>!isRecord(c) || c.displayId!==p.isolatedId)};
    return {updated,change:{changeType:'delete_element',diagramData:{displayId:p.isolatedId}}};
  }
  const link = {id:relationId,fromDisplayId:p.from,toDisplayId:p.to,type:p.type,originCard:p.originCard,destCard:p.destCard,verb:p.verb};
  const updated = {...model,relations:[...model.relations,link]};
  const relation = parseDiagram(updated).relations.find(r=>r.id===relationId)!;
  updated.relations[updated.relations.length-1]=relation;
  return {updated, change:{changeType:'create_relation',diagramData:{relation}}};
}
