import { diagramKey, hash, parseDiagram } from './diagram.js';
import { checkGraph } from './graph.js';
import { isolationClassId } from './isolation.js';
import { pairKey, readStructuralRelation } from './missing-associations.js';
import { relationEditIssue } from './review-options.js';
import { projectSnapshotId, type ProjectValidationInput } from './project-context.js';
import { checkRules } from './rules.js';
import { analyzeSemantic, DEFAULT_MODEL, PROMPT_VERSION, selectSemanticContext } from './semantic.js';
import type { Diagram, Finding, Notice, ValidationResult } from './types.js';

export interface ValidationRepository {
  readProject(projectId: number): Promise<ProjectValidationInput>;
  readCached(projectId: number, snapshotId: string, version: string): Promise<ValidationResult | null>;
  readClosed?(projectId: number, snapshotId: string, version: string): Promise<{ ids: string[]; isolated: number[] }>;
  save(result: ValidationResult, requestedById: number): Promise<void>;
}
interface Entry {
  result: ValidationResult;
  controller: AbortController;
  finished: boolean;
  updatedAt: number;
  closedIds: Set<string>;
  closedClasses: Set<number>;
}
type SemanticAnalyzer = typeof analyzeSemantic;
const catalogFor = (prompt: string): string => `sprint2-v4:names-nfd:navigability-roles-methods:${process.env.OPENAI_MODEL || DEFAULT_MODEL}:${prompt}`;
export const catalogVersion = () => catalogFor(PROMPT_VERSION);
export const previousCatalogVersions = () =>
  ['semantic-16-inherited-identity', 'semantic-15-structural-relations', 'semantic-14-inherited-attributes', 'semantic-13-missing-associations',
    'semantic-12-sales-multiplicities'].map(catalogFor);
const noticeId = (projectId: string, snapshotId: string, version: string, fingerprint: string) =>
  hash(`${projectId}:${snapshotId}:${version}:${fingerprint}`);

function semanticLinks(diagram: Diagram, deterministic: Finding[], semantic: Finding[]): Finding[] {
  const linkedPairs = new Set(diagram.relations.map(r => pairKey(r.fromDisplayId, r.toDisplayId)));
  for (const finding of deterministic) {
    const proposal = finding.proposal;
    if (proposal?.kind === 'create-association') linkedPairs.add(pairKey(proposal.from, proposal.to));
  }
  const independent = semantic.filter(finding => {
    const proposal = finding.proposal;
    if (proposal?.kind !== 'create-association' && proposal?.kind !== 'create-structural-relation') return false;
    if (proposal.kind === 'create-structural-relation' && !readStructuralRelation(proposal, diagram)) return false;
    const pair = pairKey(proposal.from, proposal.to);
    if (linkedPairs.has(pair)) return false;
    linkedPairs.add(pair);
    return true;
  });
  return independent.concat(semantic.flatMap(finding => {
    const proposal = finding.proposal;
    if (proposal?.kind === 'create-association' || proposal?.kind === 'create-structural-relation') return [];
    if ((proposal?.kind === 'connect' || proposal?.kind === 'bridge') && linkedPairs.has(pairKey(proposal.from, proposal.to))) return [];
    if (proposal?.kind === 'relation-review') {
      const issue = relationEditIssue(diagram, proposal);
      if (issue) {
        const { proposal: _, ...advice } = finding;
        return [{ ...advice, recommendation: advice.recommendation + ' ' + issue }];
      }
    }
    return [finding];
  }));
}

export class ValidationCoordinator {
  private readonly entries = new Map<number, Entry>();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly generations = new Map<number, number>();
  private revision = 0;
  private activeSemantic = 0;
  constructor(private readonly repository: ValidationRepository,
    private readonly publish: (result: ValidationResult) => Promise<void> = async () => {},
    private readonly semantic: SemanticAnalyzer = analyzeSemantic) {}

  schedule(projectId: number, userId: number, input?: ProjectValidationInput): void {
    if (input !== undefined) {
      try {
        const existing = this.entries.get(projectId);
        const snapshotId = projectSnapshotId(diagramKey(parseDiagram(input.diagram)), input.description);
        if (existing && !existing.controller.signal.aborted && existing.result.catalogVersion === catalogVersion() && existing.result.snapshotId === snapshotId &&
          (!existing.finished || existing.result.status === 'ready' || Date.now() - existing.updatedAt < 60000)) return;
      } catch { /* The read endpoint reports invalid stored diagrams. */ }
    }
    const timer = this.timers.get(projectId);
    if (timer) clearTimeout(timer);
    // Invalidate before waiting: an older response must not become current during the pause.
    this.entries.get(projectId)?.controller.abort();
    this.entries.delete(projectId);
    this.generations.set(projectId, ++this.revision);
    if (this.generations.size > 200) {
      const oldest = this.generations.keys().next().value;
      if (oldest !== undefined) this.generations.delete(oldest);
    }
    if (this.timers.size >= 100 && !timer) {
      const oldest = this.timers.keys().next().value;
      if (oldest !== undefined) { clearTimeout(this.timers.get(oldest)); this.timers.delete(oldest); }
    }
    const delay = Math.max(100, Math.min(5000, Number(process.env.VALIDATION_DEBOUNCE_MS) || 500));
    const pending = setTimeout(() => {
      this.timers.delete(projectId);
      void this.current(projectId, userId).catch(() => { /* HTTP/reconnect exposes recoverable failures. */ });
    }, delay);
    pending.unref();
    this.timers.set(projectId, pending);
  }

  resolveNotices(projectId: number, ids: string[], isolatedId?: number): void {
    const entry = this.entries.get(projectId);
    if (!entry || !entry.result.notices.some(notice => ids.includes(notice.id))) return;
    ids.forEach(id => entry.closedIds.add(id));
    if (isolatedId !== undefined) entry.closedClasses.add(isolatedId);
    this.hideClosed(entry);
    void this.publish(entry.result).catch(() => {});
  }

  private hideClosed(entry: Entry): void {
    entry.result = { ...entry.result, notices: entry.result.notices.filter(notice => {
      const isolatedId = isolationClassId(notice);
      return !entry.closedIds.has(notice.id) && (isolatedId === undefined || !entry.closedClasses.has(isolatedId));
    }) };
  }

  async current(projectId: number, userId: number): Promise<ValidationResult> {
    // Coalesce concurrent readers before DB access, including reconnects.
    const generation = this.generations.get(projectId) ?? 0;
    const project = await this.repository.readProject(projectId);
    const diagram = parseDiagram(project.diagram);
    const key = diagramKey(diagram);
    const snapshotId = projectSnapshotId(key, project.description);
    const version = catalogVersion();
    const existing = this.entries.get(projectId);
    if (existing && !existing.controller.signal.aborted && existing.result.snapshotId === snapshotId && existing.result.catalogVersion === version &&
      (!existing.finished || existing.result.status === 'ready' || Date.now() - existing.updatedAt < 60000)) return existing.result;
    const [cached, closed] = await Promise.all([
      this.repository.readCached(projectId, snapshotId, version),
      this.repository.readClosed?.(projectId, snapshotId, version),
    ]);
    // A save while reading invalidates this request; don't install its stale snapshot.
    if ((this.generations.get(projectId) ?? 0) !== generation) return this.current(projectId, userId);
    const raced = this.entries.get(projectId);
    if (raced && !raced.controller.signal.aborted && raced.result.snapshotId === snapshotId && raced.result.catalogVersion === version &&
      (!raced.finished || raced.result.status === 'ready' || Date.now() - raced.updatedAt < 60000)) return raced.result;
    existing?.controller.abort();
    const context = selectSemanticContext(diagram, project.description);
    const deterministic = [...checkRules(diagram), ...checkGraph(diagram)];
    const projectKey = String(projectId);
    const deterministicNotices = this.notices(deterministic, projectKey, snapshotId, version);
    const closedIds = new Set(closed?.ids);
    // Keep decisions about unchanged local rules when upgrading a saved review.
    if (closedIds.size) {
      const previous = previousCatalogVersions();
      for (const finding of deterministic) {
        const fingerprint = hash(JSON.stringify(finding));
        if (previous.some(old => closedIds.has(noticeId(projectKey, snapshotId, old, fingerprint)))) {
          closedIds.add(noticeId(projectKey, snapshotId, version, fingerprint));
        }
      }
    }
    const hasSemantic = context.classes.length > 0;
    const model = process.env.OPENAI_MODEL || DEFAULT_MODEL;
    const result: ValidationResult = cached?.status === 'ready' ? { ...cached, diagramKey: key } : {
      projectId: String(projectId), snapshotId, diagramKey: key, catalogVersion: version, modelVersion: hasSemantic ? model : null,
      status: hasSemantic ? 'loading' : 'ready', message: hasSemantic ? 'Reglas revisadas. Consultando posibles problemas de significado…' : 'Revisión completada con las reglas disponibles.',
      notices: deterministicNotices,
    };
    const entry: Entry = { result, controller: new AbortController(), finished: cached?.status === 'ready', updatedAt: Date.now(),
      closedIds, closedClasses: new Set(closed?.isolated) };
    this.hideClosed(entry);
    if (this.entries.size >= 100 && !this.entries.has(projectId)) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) { this.entries.get(oldest)?.controller.abort(); this.entries.delete(oldest); this.generations.delete(oldest); }
    }
    this.entries.set(projectId, entry);
    if (cached?.status === 'ready') return entry.result;
    if (hasSemantic) void this.finish(projectId, userId, entry, diagram, context, deterministic, deterministicNotices);
    else await this.finish(projectId, userId, entry, diagram, context, deterministic, deterministicNotices);
    return entry.result;
  }

  private notices(findings: Finding[], projectId: string, snapshotId: string, version: string): ValidationResult['notices'] {
    const unique = new Map<string, ValidationResult['notices'][number]>();
    for (const finding of findings) {
      const fingerprint = hash(JSON.stringify(finding));
      unique.set(fingerprint, { ...finding, id: noticeId(projectId, snapshotId, version, fingerprint), projectId, snapshotId,
        ruleVersion: version, status: 'active', createdAt: new Date().toISOString() });
    }
    return [...unique.values()];
  }

  private async finish(projectId: number, userId: number, entry: Entry, diagram: Diagram,
    context: ReturnType<typeof selectSemanticContext>, deterministic: Finding[], deterministicNotices: Notice[]): Promise<void> {
    const current = () => !entry.controller.signal.aborted && this.entries.get(projectId) === entry;
    try {
      if (entry.result.status === 'loading') await this.publish(entry.result);
      if (!current()) return;
      if (context.classes.length > 0) {
        if (this.activeSemantic >= 4) throw new Error('Capacidad de análisis semántico ocupada.');
        this.activeSemantic++;
        let semantic: Finding[];
        try { semantic = await this.semantic(context, entry.controller.signal); }
        finally { this.activeSemantic--; }
        if (!current()) return;
        const { snapshotId, catalogVersion } = entry.result;
        entry.result = { ...entry.result, notices: deterministicNotices.concat(
          this.notices(semanticLinks(diagram, deterministic, semantic), String(projectId), snapshotId, catalogVersion)),
          status: context.truncated ? 'partial' : 'ready', message: context.truncated ? 'Reglas completas. Se revisó una selección limitada de casos semánticos; quedan candidatos sin revisar.' : 'Revisión completada. Las sugerencias de significado requieren revisión del usuario.' };
      }
    } catch {
      if (!current()) return;
      entry.result = { ...entry.result, status: 'partial', message: 'Se conservan las reglas y conexiones revisadas. No se pudo completar el análisis de OpenAI; comprueba la configuración o inténtalo después.' };
    }
    if (!current()) return;
    try {
      // Also protects against updates from another worker/process.
      const latest = await this.repository.readProject(projectId);
      const latestSnapshot = projectSnapshotId(diagramKey(parseDiagram(latest.diagram)), latest.description);
      if (!current() || latestSnapshot !== entry.result.snapshotId) return;
      // Keep deterministic connectivity rows in storage even when this review already hides it.
      const { snapshotId, catalogVersion } = entry.result;
      const tracked = new Set(entry.result.notices.map(notice => notice.id));
      await this.repository.save({ ...entry.result, notices: [
        ...entry.result.notices, ...deterministicNotices.filter(notice => !tracked.has(notice.id)),
      ] }, userId);
      const closed = await this.repository.readClosed?.(projectId, snapshotId, catalogVersion);
      if (!current()) return;
      closed?.ids.forEach(id => entry.closedIds.add(id));
      closed?.isolated.forEach(id => entry.closedClasses.add(id));
    } catch {
      if (!current()) return;
      entry.result = { ...entry.result, status: 'partial', message: 'Resultados disponibles, pero no se pudo guardar la revisión. Se volverá a intentar más adelante.' };
    }
    this.hideClosed(entry);
    entry.finished = true; entry.updatedAt = Date.now();
    if (current()) await this.publish(entry.result).catch(() => {});
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const entry of this.entries.values()) entry.controller.abort();
    this.timers.clear(); this.entries.clear(); this.generations.clear();
  }
}
