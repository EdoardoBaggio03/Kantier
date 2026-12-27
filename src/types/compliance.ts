import type { SelectionTarget } from './tools';

export type ComplianceSeverity = 'ok' | 'info' | 'warning' | 'error';

export type ComplianceStandard = 'CEI 64-8' | 'UNI 7129' | 'DM 05/07/1975' | 'CLASH';

export interface ComplianceIssue {
  id: string;
  standard: ComplianceStandard;
  severity: ComplianceSeverity;
  title: string;
  description: string;
  floorId?: string;
  floorLabel?: string;
  target?: SelectionTarget;
}
