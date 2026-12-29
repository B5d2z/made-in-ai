import type { Project } from '../shared/types';

export function canTest(p: Project) {
  return p.status === 'ready' && !!p.out?.trim() && !['image', 'audio', 'detect'].includes(p.method)
    && (p.method === 'none' ? p.rag.docs.some(x => x.trim()) : !!p.hasModel);
}

export function passedTest(p: Project) {
  return canTest(p) && Number.isFinite(p.testedAt) && (p.testedAt ?? 0) > 0;
}

export function testSucceeded(target: Project, current: Project | undefined, reply: unknown, ragActive: boolean) {
  return !!current && target.id === current.id && current.out === target.out
    && target.modelRevision === current.modelRevision && canTest(current)
    && (target.method !== 'none' || ragActive) && typeof reply === 'string' && !!reply.trim();
}

export function nextRevision(p: Project) {
  return { testedAt: undefined, modelRevision: (p.modelRevision ?? 0) + 1 };
}
