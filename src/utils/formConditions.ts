import type { FormConditionRule, FormFieldConfig } from '../types/domain';

export function isFormValuePresent(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'boolean') return true;
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return Boolean(obj.file_id || obj.file_name || Object.keys(obj).length > 0);
  }
  return false;
}

export function normalizeFormValueText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    return val.map((x) => normalizeFormValueText(x)).filter(Boolean).join(', ');
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.file_name) return String(obj.file_name);
    if (obj.label) return String(obj.label);
    return JSON.stringify(val);
  }
  return String(val);
}

export function evaluateFormConditionRules(
  rules: FormConditionRule[] | undefined,
  matchMode: 'ALL' | 'ANY' | undefined,
  valuesByKey: Record<string, unknown>
): boolean {
  if (!rules || rules.length === 0) return true;
  const mode = matchMode === 'ANY' ? 'ANY' : 'ALL';

  const checkRule = (rule: FormConditionRule): boolean => {
    const rawActual = valuesByKey[rule.source_field_key];
    const expected = String(rule.value ?? '').trim().toLowerCase();
    const actualStr = normalizeFormValueText(rawActual).toLowerCase();
    const actualArr = Array.isArray(rawActual) ? rawActual.map((v) => String(v).trim().toLowerCase()) : null;

    switch (rule.operator) {
      case 'not_empty':
        return isFormValuePresent(rawActual);
      case 'empty':
        return !isFormValuePresent(rawActual);
      case 'equals':
        return actualArr ? actualArr.includes(expected) : actualStr === expected;
      case 'not_equals':
        return actualArr ? !actualArr.includes(expected) : actualStr !== expected;
      case 'contains':
        return actualArr ? actualArr.some((x) => x.includes(expected)) : actualStr.includes(expected);
      case 'gt': {
        const a = Number(rawActual);
        const b = Number(rule.value);
        return Number.isFinite(a) && Number.isFinite(b) && a > b;
      }
      case 'lt': {
        const a = Number(rawActual);
        const b = Number(rule.value);
        return Number.isFinite(a) && Number.isFinite(b) && a < b;
      }
      default:
        return true;
    }
  };

  return mode === 'ANY' ? rules.some(checkRule) : rules.every(checkRule);
}

export function isFormFieldVisible(field: FormFieldConfig, valuesByKey: Record<string, unknown>): boolean {
  const rules = field.conditional?.visibility_rules || [];
  if (rules.length === 0) return true;
  return evaluateFormConditionRules(rules, field.conditional?.visibility_match, valuesByKey);
}

export function isFormFieldRequired(field: FormFieldConfig, valuesByKey: Record<string, unknown>): boolean {
  if (field.field_type === 'INSTRUCTIONS' || field.field_type === 'SECTION_HEADING') return false;
  if (!isFormFieldVisible(field, valuesByKey)) return false;
  if (field.is_required) return true;
  const reqRules = field.conditional?.required_rules || [];
  if (reqRules.length === 0) return false;
  return evaluateFormConditionRules(reqRules, field.conditional?.required_match, valuesByKey);
}
