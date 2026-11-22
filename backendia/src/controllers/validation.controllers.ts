import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { canReadProject, readValidationDecisions, recordValidationDecision, validation } from '../validation/service.js';
import { DecisionError } from '../validation/decisions.js';
import { reviewChoices, type ReviewChoice } from '../validation/review-options.js';
import { isRecord } from '../validation/diagram.js';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{1,80}$/i.test(value);

export async function getValidationDecisions(req: Request, res: Response): Promise<void> {
  const projectId = Number(req.params.id);
  const userId = (req as Request & { user: { id: number } }).user.id;
  const { noticeId, page } = req.query;
  const pageNumber = typeof page === 'string' && /^\d+$/.test(page) ? Number(page) : page === undefined ? 0 : NaN;
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(pageNumber) ||
      pageNumber > 10000 || (noticeId !== undefined && !validId(noticeId))) {
    res.status(400).json({ error: 'Consulta de historial inválida.' });
    return;
  }
  if (!await canReadProject(projectId, userId)) {
    res.status(403).json({ error: 'No tienes permiso para consultar este proyecto.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(await readValidationDecisions(projectId, pageNumber, noticeId));
}

export async function postValidationDecision(req: Request, res: Response): Promise<void> {
  const projectId = Number(req.params.id);
  const userId = (req as Request & { user: { id: number } }).user.id;
  const { noticeId } = req.params;
  const body: unknown = req.body;
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !validId(noticeId) || !isRecord(body) ||
      (body.type !== 'ACCEPTED' && body.type !== 'REJECTED') ||
      (body.previousId !== null && !validId(body.previousId)) ||
      (body.choice !== undefined && !reviewChoices.some(choice => choice === body.choice))) {
    res.status(400).json({ error: 'Decisión inválida.' });
    return;
  }
  try {
    res.json(await recordValidationDecision(projectId, userId, noticeId, body.type, body.previousId, body.choice as ReviewChoice | undefined));
  } catch (error) {
    if (!(error instanceof DecisionError)) throw error;
    res.status(error.status).json({ error: error.message });
  }
}

export async function getValidation(req: Request, res: Response): Promise<void> {
  const projectId = Number(req.params.id);
  const userId = (req as Request & { user: { id: number } }).user.id;
  if (!Number.isSafeInteger(projectId) || projectId <= 0) { res.status(400).json({ error: 'Proyecto inválido.' }); return; }
  try {
    if (!await canReadProject(projectId, userId)) { res.status(403).json({ error: 'No tienes permiso para consultar este proyecto.' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json(await validation.current(projectId, userId));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') {
      res.status(503).json({ error: 'Faltan las tablas de validación. Aplica las migraciones pendientes del backend y vuelve a abrir el panel.' });
      return;
    }
    res.status(422).json({ error: 'No se pudo revisar el diagrama. Comprueba la conexión, el formato guardado y los límites de revisión.' });
  }
}
