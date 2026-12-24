import type { Project } from './types';

export function isLanguageTask(method: string): boolean {
  return !['image', 'audio', 'detect'].includes(method);
}

export function isClassifierTask(method: string): boolean {
  return method === 'image' || method === 'audio';
}

export function canResumeTraining(project: Pick<Project, 'out' | 'hasModel'>): boolean {
  return !!project.out && !!project.hasModel;
}

export function evalSummary(project: Project): string {
  if (!project.ev) return '';
  if (project.method === 'detect') {
    const map50 = (project.ev as Project['ev'] & { map50?: number }).map50;
    return map50 != null ? `mAP50 ${Number(map50).toFixed(3)}` : `Loss ${project.ev.loss.toFixed(3)}`;
  }
  if (isClassifierTask(project.method)) {
    return project.ev.accuracy != null ? `Acc ${(project.ev.accuracy * 100).toFixed(1)}%` : `Loss ${project.ev.loss.toFixed(3)}`;
  }
  const ppl = project.ev.ppl > 0 ? project.ev.ppl.toFixed(2) : '—';
  return `Loss ${project.ev.loss.toFixed(3)} · PPL ${ppl}`;
}
