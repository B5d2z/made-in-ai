import type { Project } from '../shared/types';

type ModelRef = Pick<Project, 'id' | 'modelId'>;
const key = (value: string) => value.trim().normalize('NFC').toLowerCase();
const valid = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]*(?:[/:][\p{L}\p{N}][\p{L}\p{N}\p{M}._-]*)*$/u;

export function modelIdError(value: string, projects: ModelRef[], editing?: string): string {
  const id = value.trim();
  if (!id) return 'أدخل معرّف النموذج.';
  if (id.length > 100 || !valid.test(id)) {
    return 'ابدأ بحرف أو رقم واستخدم حتى 100 حرف دون مسافات، مثل team/model-v1.';
  }
  if (projects.some(p => p.id !== editing && key(p.modelId) === key(id))) {
    return 'هذا المعرّف مستخدم في مشروع آخر.';
  }
  return '';
}

export function suggestModelId(name: string, projects: ModelRef[]): string {
  const stem = Array.from(key(name).replace(/[^\p{L}\p{N}]+/gu, '-')).slice(0, 48).join('').replace(/^-+|-+$/g, '') || 'model';
  const taken = new Set(projects.map(p => key(p.modelId)));
  let id = stem;
  for (let n = 2; taken.has(key(id)); n++) id = stem + '-' + n;
  return id;
}

export function assignMissingModelIds(projects: Project[]): Project[] {
  const assigned: ModelRef[] = [];
  for (const project of projects) {
    if (modelIdError(project.modelId, assigned)) project.modelId = '';
    else assigned.push(project);
  }
  for (const project of projects) {
    if (project.modelId) continue;
    project.modelId = suggestModelId(project.name, assigned);
    assigned.push(project);
  }
  return projects;
}

export function validProviderModelId(value: string): boolean {
  return !!value && value.length <= 200 && !/[\s\p{Cc}\p{Cf}]/u.test(value);
}
