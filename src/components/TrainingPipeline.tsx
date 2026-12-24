import { Card, CardHead } from './ui';
import type { Project } from '../shared/types';
import { cx } from '../shared/utils';
import { Route } from 'lucide-react';

const STEPS = [
  { id: 'data', label: 'البيانات' },
  { id: 'train', label: 'التدريب' },
  { id: 'eval', label: 'التقييم' },
  { id: 'test', label: 'الاختبار' },
  { id: 'export', label: 'التصدير' },
] as const;

function stageOf(project: Project): number {
  const hasData = (project.cfg.data || []).length > 0 || (project.cfg.datasetIds || []).length > 0 || (project.cfg.pairs || []).length > 0 || project.method === 'none';
  if (!hasData && project.status === 'draft') return 0;
  if (project.status === 'training' || project.status === 'queued') return 1;
  if (project.status === 'ready' && project.hasModel && project.ev) return 4;
  if (project.status === 'ready' && project.hasModel) return 3;
  if (project.loss.length || project.ev) return 2;
  return hasData ? 1 : 0;
}

export function TrainingPipeline({ project }: { project: Project }) {
  const current = stageOf(project);
  return (
    <Card>
      <CardHead title="مسار التدريب" icon={Route} hint={project.status === 'ready' ? 'جاهز للمراحل التالية' : undefined} />
      <ol className="pipeline-steps">
        {STEPS.map((step, index) => (
          <li key={step.id} className={cx('pipeline-step', index < current && 'done', index === current && 'on')}>
            <span>{index + 1}</span>
            <b>{step.label}</b>
          </li>
        ))}
      </ol>
    </Card>
  );
}
