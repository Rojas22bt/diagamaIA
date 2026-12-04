import { hash } from './diagram.js';

export const MAX_PROJECT_DESCRIPTION_LENGTH = 1200;

export interface ProjectValidationInput {
  diagram: unknown;
  description?: string | null;
}

export function projectSnapshotId(diagramKey: string, description?: string | null) {
  const context = description?.trim();
  return hash(context ? JSON.stringify([diagramKey, context]) : diagramKey);
}
