import type { SelectionTarget } from './tools';

export type ComplianceSeverity = 'ok' | 'info' | 'warning' | 'error';

export type ComplianceCategory = 'normative' | 'ergonomics' | 'clash';

export type ComplianceStandard =
  | 'CEI 64-8'
  | 'UNI 7129'
  | 'DM 05/07/1975'
  | 'ERGONOMIA'
  | 'CLASH';

export interface ComplianceIssue {
  id: string;
  standard: ComplianceStandard;
  /** High-level category for panel filter chips (defaults to 'normative' when omitted) */
  category?: ComplianceCategory;
  severity: ComplianceSeverity;
  title: string;
  description: string;
  floorId?: string;
  floorLabel?: string;
  target?: SelectionTarget;
}
