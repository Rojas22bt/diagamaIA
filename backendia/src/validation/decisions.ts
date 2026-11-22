import { applyIsolation } from './isolation.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { catalogVersion } from './coordinator.js';
import { diagramKey, hash, parseDiagram } from './diagram.js';

export const decisionTypes = ['ACCEPTED', 'REJECTED'] as const;
export type DecisionType = typeof decisionTypes[number];
export const decisionSelect = {
  id: true, noticeId: true, type: true, createdAt: true, snapshotHash: true,
  actor: { select: { nombre: true } },
  notice: { select: { title: true, ruleCode: true } },
} satisfies Prisma.ValidationActionSelect;
export const latestFirst = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.ValidationActionOrderByWithRelationInput[];

export class DecisionError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function saveDecision(prisma: PrismaClient, projectId: number, actorId: number,
  noticeId: string, type: DecisionType, previousId: string | null) {
  return prisma.$transaction(async tx => {
    // Serialize decisions with each other and with saves to the project diagram.
    const [project] = await tx.$queryRaw<{ diagrama_json: unknown }[]>`
      SELECT diagrama_json FROM "Proyecto" WHERE id_proyecto = ${projectId} FOR UPDATE
    `;
    const member = await tx.detalle_Proyecto.findFirst({
      where: { id_proyecto: projectId, id_usuario: actorId, Permisos: { descripcion: { in: ['creador', 'editor'] } } },
      select: { id_detalle: true },
    });
    if (!member || !project) throw new DecisionError(403, 'No tienes permiso para registrar decisiones en este proyecto.');
    const notice = await tx.validationNotice.findFirst({
      where: { id: noticeId, status: 'ACTIVE', run: { projectId, catalogVersion: catalogVersion(), status: { in: ['COMPLETE', 'PARTIAL'] } } },
      select: { proposal:true, run: { select: { snapshotHash: true } } },
    });
    let snapshotId: string | undefined;
    try { snapshotId = hash(diagramKey(parseDiagram(project.diagrama_json))); } catch { /* The diagram has no valid current snapshot. */ }
    if (!notice || notice.run.snapshotHash !== snapshotId) {
      throw new DecisionError(409, 'El aviso ya no corresponde a la revisión vigente o todavía se está guardando.');
    }
    const latest = await tx.validationAction.findFirst({
      where: { noticeId, type: { in: [...decisionTypes] } }, orderBy: latestFirst, select: decisionSelect,
    });
    if (latest?.type === type) {
      await tx.validationNotice.update({
        where: { id: noticeId },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
      return { decision: latest, changed: true };
    }
    if ((latest?.id ?? null) !== previousId) {
      throw new DecisionError(409, 'Otro colaborador cambió la decisión. Revisa el estado actual antes de volver a decidir.');
    }
    let change: ReturnType<typeof applyIsolation>['change'] | undefined;
    if (type === 'ACCEPTED' && notice.proposal) {
      let applied;
      try { applied = applyIsolation(project.diagrama_json, notice.proposal, randomUUID()); }
      catch { throw new DecisionError(409, 'El cambio ya no es válido para este diagrama. Vuelve a revisar la clase.'); }
      await tx.proyecto.update({where:{id_proyecto:projectId},data:{diagrama_json:
        typeof project.diagrama_json === 'string' ? JSON.stringify(applied.updated) : applied.updated as Prisma.InputJsonValue}});
      change = applied.change;
    }
    const audit = await tx.acciones_Proyecto.create({
      data: { id_detalle: member.id_detalle, accion: type === 'ACCEPTED' ? 'aceptar_recomendacion_uml' : 'rechazar_recomendacion_uml' },
      select: { id_accion: true },
    });
    const decision = await tx.validationAction.create({
      data: { noticeId, type, actorId, snapshotHash: notice.run.snapshotHash, auditActionId: audit.id_accion,
        idempotencyKey: hash(JSON.stringify([noticeId, previousId, type])),
        createdAt: new Date(Math.max(Date.now(), latest ? latest.createdAt.getTime() + 1 : 0)) },
      select: decisionSelect,
    });
    await tx.validationNotice.update({
      where: { id: noticeId },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
    return { decision, changed: true, change };
  });
}
