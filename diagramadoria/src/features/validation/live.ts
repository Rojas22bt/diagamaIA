import { parseNotices } from './contracts';
import type { ValidationNotice } from './types';
import { withAssociationClass } from '../../utils/association';

export interface LiveClass {
  displayId: number;
  name: string;
  attributes: readonly string[];
  methods?: readonly string[];
  stereotype?: string;
  abstract?: boolean;
}
export interface LiveRelation {
  id: string;
  fromDisplayId: number;
  toDisplayId: number;
  type: string;
  originCard?: string;
  destCard?: string;
  verb?: string;
  originRole?: string;
  destRole?: string;
  originNavigable?: boolean;
  destNavigable?: boolean;
  associationClass?: import('../../utils/association').AssociationClass;
}
export interface LiveResult {
  projectId: string;
  snapshotId: string;
  diagramKey: string;
  status: 'loading' | 'ready' | 'partial' | 'failed';
  message: string;
  notices: ValidationNotice[];
}

export function parseMethodString(line: string) {
  const [signature, ...type] = line.replace(/\([^)]*\)/, '').split(':');
  return { name: signature.trim(), returns: type.length ? type.join(':').trim() : 'void' };
}

/** Match the backend's canonical JSON, including field order. Layout is excluded. */
export function currentDiagramKey(classes: readonly LiveClass[], relations: readonly LiveRelation[]): string {
  const names = new Map(classes.map(item => [item.displayId, item.name.trim()]));
  return JSON.stringify({
    classes: [...classes].sort((a, b) => a.displayId - b.displayId).map(item => ({ displayId: item.displayId,
      name: item.name.trim(),
      ...(item.stereotype?.trim() ? { stereotype: item.stereotype.trim() } : {}),
      ...(item.abstract !== undefined ? { abstract: item.abstract } : {}),
      attributes: item.attributes.map(line => {
        const [name, ...type] = line.split(':');
        return { name: name.trim(), type: type.join(':').trim() };
      }),
      ...(item.methods?.length ? { methods: item.methods.slice(0, 100).map(parseMethodString) } : {}) })),
    relations: relations.map(item => {
      const type = item.type.trim();
      const originRole = item.originRole?.trim();
      const destRole = item.destRole?.trim();
      const { associationClass } = withAssociationClass({ ...item, type },
        names.get(item.fromDisplayId) ?? '', names.get(item.toDisplayId) ?? '');
      return {
        id: item.id.trim(), fromDisplayId: item.fromDisplayId, toDisplayId: item.toDisplayId, type,
        originCard: (item.originCard ?? '').trim(), destCard: (item.destCard ?? '').trim(), verb: (item.verb ?? '').trim(),
        ...(associationClass ? { associationClass: {
          name: associationClass.name.trim(),
          attributes: associationClass.attributes.map(a => ({ name: a.name.trim(), type: a.type.trim() })),
        } } : {}),
        ...(originRole ? { originRole } : {}),
        ...(destRole ? { destRole } : {}),
        ...(item.originNavigable !== undefined ? { originNavigable: item.originNavigable } : {}),
        ...(item.destNavigable !== undefined ? { destNavigable: item.destNavigable } : {}),
      };
    }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  });
}

export function parseLiveResult(value: unknown, projectId: string): LiveResult {
  if (!value || typeof value !== 'object') throw new Error('Respuesta de revisión inválida.');
  const input = value as Record<string, unknown>;
  if (input.projectId !== projectId || typeof input.snapshotId !== 'string' || !input.snapshotId ||
    typeof input.diagramKey !== 'string' || typeof input.message !== 'string' ||
    !['loading', 'ready', 'partial', 'failed'].includes(String(input.status))) throw new Error('La revisión no corresponde al proyecto.');
  const notices = parseNotices(input.notices);
  if (notices.some(item => item.projectId !== projectId || item.snapshotId !== input.snapshotId)) throw new Error('Los avisos pertenecen a otra revisión.');
  return { projectId, snapshotId: input.snapshotId, diagramKey: input.diagramKey,
    status: input.status as LiveResult['status'], message: input.message, notices };
}
