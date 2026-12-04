import { PrismaClient, Prisma } from '@prisma/client';
import type { Server } from 'socket.io';
import { previousCatalogVersions, ValidationCoordinator } from './coordinator.js';
import { isolationClassId } from './isolation.js';
import type { Finding, Reference } from './types.js';
import { decisionSelect, decisionTypes, latestFirst, saveDecision } from './decisions.js';
import type { ReviewChoice } from './review-options.js';
import type { DecisionType } from './decisions.js';

const prisma = new PrismaClient();
let io: Server | undefined;
export const setValidationSocketServer = (server: Server): void => { io = server; };

export async function canReadProject(projectId: number, userId: number): Promise<boolean> {
  return Boolean(await prisma.detalle_Proyecto.findFirst({ where: { id_proyecto: projectId, id_usuario: userId,
    Permisos: { descripcion: { in: ['creador', 'editor', 'vista'] } } }, select: { id_detalle: true } }));
}

export async function readValidationDecisions(projectId: number, page: number, noticeId?: string) {
  const entries = await prisma.validationAction.findMany({
    where: { type: { in: [...decisionTypes] }, notice: { run: { projectId } }, ...(noticeId ? { noticeId } : {}) },
    orderBy: latestFirst, skip: noticeId ? 0 : page * 20, take: noticeId ? 1 : 21, select: decisionSelect,
  });
  return { entries: entries.slice(0, 20), hasMore: entries.length > 20 };
}

export async function recordValidationDecision(projectId: number, actorId: number, noticeId: string, type: DecisionType, previousId: string | null, choice?: ReviewChoice) {
  const result = await saveDecision(prisma, projectId, actorId, noticeId, type, previousId, choice);
  if (result.changed) validation.resolveNotices(projectId, result.closedIds ?? [noticeId], result.isolatedId);
  if (result.changed) await publishToProject(projectId, 'validation-decisions-changed', String(projectId)).catch(error => {
    console.warn('No se pudo notificar una decisión UML.', error instanceof Error ? error.name : 'Error');
  });
  if (result.change) {
    const update = {projectId,...result.change,timestamp:new Date().toISOString()};
    validation.schedule(projectId,actorId);
    await publishToProject(projectId,'diagram-updated',update).catch(() => {});
    return {...result.decision, update};
  }
  return result.decision;
}

export const validation = new ValidationCoordinator({
  async readProject(projectId) {
    const project = await prisma.proyecto.findUnique({ where: { id_proyecto: projectId }, select: { diagrama_json: true, descripcion: true } });
    if (!project) throw new Error('Proyecto no disponible.');
    return { diagram: project.diagrama_json, description: project.descripcion };
  },
  async readCached(projectId, snapshotId, version) {
    const run = await prisma.validationRun.findUnique({ where: { projectId_snapshotHash_catalogVersion: { projectId, snapshotHash: snapshotId, catalogVersion: version } }, include: { notices: { where: { status: 'ACTIVE' } } } });
    if (!run || run.status !== 'COMPLETE') return null;
    return { projectId: String(projectId), snapshotId, diagramKey: '', catalogVersion: version, modelVersion: run.modelVersion, status: 'ready',
      message: 'Revisión recuperada para esta versión del diagrama.', notices: run.notices.map(notice => ({
        id: notice.id, projectId: String(projectId), snapshotId, ruleVersion: version, ruleCode: notice.ruleCode,
        severity: notice.severity.toLowerCase() as Finding['severity'], origin: notice.origin.toLowerCase() as Finding['origin'],
        status: notice.status.toLowerCase() as 'active' | 'resolved', title: notice.title, explanation: notice.explanation,
        recommendation: notice.recommendation, ...(notice.proposal ? {proposal:notice.proposal as unknown as NonNullable<Finding["proposal"]>} : {}), affected: notice.affected as unknown as Reference[], createdAt: notice.createdAt.toISOString(),
      })) };
  },
  async readClosed(projectId, snapshotId, catalogVersion) {
    const notices = await prisma.validationNotice.findMany({
      where: {
        status: 'RESOLVED', run: { projectId, snapshotHash:snapshotId, catalogVersion: { in: [catalogVersion, ...previousCatalogVersions()] } },
        OR: [{ ruleCode: { in: ['G02','G03'] } }, { actions: { some: {} } }],
      },
      select: { id:true, ruleCode:true, affected:true, proposal:true },
    });
    return {
      ids: notices.map(notice => notice.id),
      isolated: notices.flatMap(notice => {
        const id = isolationClassId(notice);
        return id === undefined ? [] : [id];
      }),
    };
  },
  async save(result, requestedById) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id_proyecto FROM "Proyecto" WHERE id_proyecto = ${Number(result.projectId)} FOR UPDATE`;
      const run = await tx.validationRun.upsert({
        where: { projectId_snapshotHash_catalogVersion: { projectId: Number(result.projectId), snapshotHash: result.snapshotId, catalogVersion: result.catalogVersion } },
        create: { projectId: Number(result.projectId), requestedById, snapshotHash: result.snapshotId, catalogVersion: result.catalogVersion,
          modelVersion: result.modelVersion, status: result.status === 'ready' ? 'COMPLETE' : 'PARTIAL', completedAt: new Date() },
        update: { modelVersion: result.modelVersion, status: result.status === 'ready' ? 'COMPLETE' : 'PARTIAL', completedAt: new Date() },
      });
      const notices = result.notices.map(notice => ({ id: notice.id, runId: run.id, fingerprint: notice.id, ruleCode: notice.ruleCode,
          severity: notice.severity === 'error' ? 'ERROR' as const : notice.severity === 'warning' ? 'WARNING' as const : 'RECOMMENDATION' as const,
          origin: notice.origin === 'rules' ? 'RULES' as const : notice.origin === 'graph' ? 'GRAPH' as const : 'SEMANTIC' as const,
          title: notice.title, explanation: notice.explanation, recommendation: notice.recommendation,
          ...(notice.proposal ? {proposal:notice.proposal} : {}), affected: notice.affected as unknown as Prisma.InputJsonValue }));
      const currentIds = notices.map(notice => notice.id);
      await tx.validationNotice.deleteMany({ where: { runId: run.id, id: { notIn: currentIds }, actions: { none: {} } } });
      await tx.validationNotice.updateMany({
        where: { runId: run.id, id: { notIn: currentIds }, status: 'ACTIVE' },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
      if (currentIds.length) await tx.validationNotice.updateMany({
        where: { runId: run.id, id: { in: currentIds }, status: 'RESOLVED', ruleCode: { notIn: ['G02','G03'] }, actions: { none: {} } },
        data: { status: 'ACTIVE', resolvedAt: null },
      });
      if (notices.length) await tx.validationNotice.createMany({ data: notices, skipDuplicates: true });
    });
  },
}, result => publishToProject(Number(result.projectId), 'validation-result', result));

async function publishToProject(projectId: number, event: string, payload: unknown) {
  if (!io) return;
  const [members, sockets] = await Promise.all([
    prisma.detalle_Proyecto.findMany({ where: { id_proyecto: projectId, Permisos: { descripcion: { in: ['creador', 'editor', 'vista'] } } }, select: { id_usuario: true } }),
    io.in(`project-${projectId}`).fetchSockets(),
  ]);
  const allowed = new Set(members.map(member => member.id_usuario));
  for (const socket of sockets) if (allowed.has(Number(socket.data.userId)) && socket.data.projectId === projectId) socket.emit(event, payload);
}
