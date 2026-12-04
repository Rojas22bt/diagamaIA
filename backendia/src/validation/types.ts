export type Reference =
  | { kind: 'class'; displayId: number }
  | { kind: 'attribute'; displayId: number; name: string }
  | { kind: 'relation'; id: string };

export interface DiagramClass {
  displayId: number;
  name: string;
  stereotype?: string | undefined;
  abstract?: boolean | undefined;
  attributes: { name: string; type: string }[];
  methods?: { name: string; returns: string }[];
}
export interface DiagramRelation {
  id: string;
  fromDisplayId: number;
  toDisplayId: number;
  type: string;
  associationClass?: { name: string; attributes: DiagramClass['attributes'] };
  originCard: string;
  destCard: string;
  verb: string;
  originRole?: string | undefined;
  destRole?: string | undefined;
  originNavigable?: boolean | undefined;
  destNavigable?: boolean | undefined;
}
export interface Diagram {
  classes: DiagramClass[];
  relations: DiagramRelation[];
}
export interface Finding {
  proposal?: import('./isolation.js').IsolationProposal | import('./review-options.js').ReviewProposal |
    import('./missing-associations.js').NewRelationProposal;
  ruleCode: string;
  severity: 'error' | 'warning' | 'recommendation';
  origin: 'rules' | 'graph' | 'semantic';
  title: string;
  explanation: string;
  recommendation: string;
  affected: Reference[];
}
export interface Notice extends Finding {
  id: string;
  projectId: string;
  snapshotId: string;
  ruleVersion: string;
  status: 'active' | 'resolved';
  createdAt: string;
}
export interface ValidationResult {
  projectId: string;
  snapshotId: string;
  diagramKey: string;
  catalogVersion: string;
  modelVersion: string | null;
  status: 'loading' | 'ready' | 'partial' | 'failed';
  message: string;
  notices: Notice[];
}
