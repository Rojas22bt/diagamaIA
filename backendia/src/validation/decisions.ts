import { applyReview, isReviewProposal, type ReviewChoice } from './review-options.js';
import { applyIsolation, isolationClassId } from './isolation.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { catalogVersion } from './coordinator.js';
import { diagramKey, hash, isRecord, parseDiagram } from './diagram.js';
import { applyNewRelation } from './missing-associations.js';
import { projectSnapshotId } from './project-context.js';

export const decisionTypes = ['ACCEPTED', 'REJECTED'] as const;
export type DecisionType = typeof decisionTypes[number];
export const decisionSelect = {
  id: true, noticeId: true, type: true, createdAt: true, snapshotHash: true,
  auditAction: { select: { accion: true } },
  actor: { select: { nombre: true } },
  notice: { select: { title: true, ruleCode: true } },
} satisfies Prisma.ValidationActionSelect;
export const latestFirst = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.ValidationActionOrderByWithRelationInput[];

export class DecisionError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function saveDecision(prisma: PrismaClient, projectId: number, actorId: number,
  noticeId: string, type: DecisionType, previousId: string | null, choice?: ReviewChoice) {
  return prisma.$transaction(async tx => {
    // Serialize decisions with each other and with saves to the project diagram.
    const [project] = await tx.$queryRaw<{ diagrama_json: unknown; descripcion: string | null }[]>`
      SELECT diagrama_json, descripcion FROM "Proyecto" WHERE id_proyecto = ${projectId} FOR UPDATE
    `;
    const member = await tx.detalle_Proyecto.findFirst({
      where: { id_proyecto: projectId, id_usuario: actorId, Permisos: { descripcion: { in: ['creador', 'editor'] } } },
      select: { id_detalle: true },
    });
    if (!member || !project) throw new DecisionError(403, 'No tienes permiso para registrar decisiones en este proyecto.');
    const notice = await tx.validationNotice.findFirst({
      where: { id: noticeId, status: 'ACTIVE', run: { projectId, catalogVersion: catalogVersion(), status: { in: ['COMPLETE', 'PARTIAL'] } } },
      select: { origin:true, ruleCode:true, affected:true, proposal:true, runId:true, run: { select: { snapshotHash: true } } },
    });
    let snapshotId: string | undefined;
    try { snapshotId = projectSnapshotId(diagramKey(parseDiagram(project.diagrama_json)), project.descripcion); }
    catch { /* The diagram has no valid current snapshot. */ }
    if (!notice || notice.run.snapshotHash !== snapshotId) {
      throw new DecisionError(409, 'El aviso ya no corresponde a la revisión vigente o todavía se está guardando.');
    }
    const review = isReviewProposal(notice.proposal) ? notice.proposal : undefined;
    const isolatedId = isolationClassId(notice);
    if (notice.ruleCode === 'S04' && isolatedId !== undefined) {
      const closedParents = await tx.validationNotice.findMany({
        where: { runId:notice.runId, ruleCode:{in:['G02','G03']}, status:'RESOLVED' },
        select: { ruleCode:true, affected:true },
      });
      if (closedParents.some(parent => isolationClassId(parent) === isolatedId)) {
        throw new DecisionError(409, 'Ya se registró una decisión para esta desconexión.');
      }
    }
    const deleteClass = choice === 'delete-isolated-class' && type === 'ACCEPTED' &&
      notice.ruleCode === 'G02' && notice.origin === 'GRAPH' && isolatedId !== undefined;
    if (review ? !choice || choice === 'delete-isolated-class' || (choice === 'keep') !== (type === 'REJECTED') : choice !== undefined && !deleteClass) {
      throw new DecisionError(400, 'Selecciona una opción válida para este aviso.');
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
    const newRelation = isRecord(notice.proposal) &&
      (notice.proposal.kind === 'create-association' || notice.proposal.kind === 'create-structural-relation') ? notice.proposal : undefined;
    let change: (ReturnType<typeof applyIsolation> | ReturnType<typeof applyReview> | ReturnType<typeof applyNewRelation>)['change'] | undefined;
    if (type === 'ACCEPTED' && (notice.proposal || deleteClass)) {
      let applied;
      try {
        if (review && choice) applied = applyReview(project.diagrama_json, review, choice);
        else if (newRelation) applied = applyNewRelation(project.diagrama_json, newRelation, randomUUID());
        else applied = applyIsolation(project.diagrama_json, deleteClass ? { kind:'delete', isolatedId } : notice.proposal, randomUUID());
      }
      catch { throw new DecisionError(409, 'El cambio ya no es válido para este diagrama. Vuelve a revisar el aviso.'); }
      await tx.proyecto.update({where:{id_proyecto:projectId},data:{diagrama_json:
        typeof project.diagrama_json === 'string' ? JSON.stringify(applied.updated) : applied.updated as Prisma.InputJsonValue}});
      change = applied.change;
    }
    const audit = await tx.acciones_Proyecto.create({
      data: { id_detalle: member.id_detalle, accion: choice ? 'uml_' + choice : type === 'ACCEPTED' ? 'aceptar_recomendacion_uml' : 'rechazar_recomendacion_uml' },
      select: { id_accion: true },
    });
    const decision = await tx.validationAction.create({
      data: { noticeId, type, actorId, snapshotHash: notice.run.snapshotHash, auditActionId: audit.id_accion,
        idempotencyKey: hash(JSON.stringify([noticeId, previousId, type])),
        createdAt: new Date(Math.max(Date.now(), latest ? latest.createdAt.getTime() + 1 : 0)) },
      select: decisionSelect,
    });
    const closedIds = [noticeId];
    if (isolatedId !== undefined) {
      const family = await tx.validationNotice.findMany({
        where: { runId:notice.runId, ruleCode:{in:['G02','G03','S04','S05']} },
        select: { id:true, ruleCode:true, affected:true, proposal:true },
      });
      for (const sibling of family) if (isolationClassId(sibling) === isolatedId && sibling.id !== noticeId) closedIds.push(sibling.id);
    }
    await tx.validationNotice.updateMany({
      where: { id: { in: closedIds }, status: 'ACTIVE' },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
    return { decision, changed: true, change, closedIds, isolatedId };
  });
}
