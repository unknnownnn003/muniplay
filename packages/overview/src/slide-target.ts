import { JudgeGrade, type SlidePlan, type SlidePlanTarget, type SlideVerdict } from '@muniplay/core';

export function meetsSlideTarget(verdict: SlideVerdict, target: SlidePlanTarget): boolean {
  return verdict.slide.length > 0 && verdict.slide.every(point => point.grade >= target) &&
    verdict.nearby.every(point => point.grade >= target);
}

/** Offers the JUSTICE path when it saves a real move, or when JHV is out of reach. */
export function slideAlternative(base?: SlidePlan, alternative?: SlidePlan): SlidePlan | undefined {
  if (!base || alternative?.target !== JudgeGrade.JUSTICE || !alternative.verdict || !alternative.route.length ||
      !meetsSlideTarget(alternative.verdict, JudgeGrade.JUSTICE)) return undefined;
  if (base.status !== 'ready') return alternative;
  const saved = base.distance - alternative.distance;
  return saved >= 2 || (saved > 0 && alternative.distance === 0) ? alternative : undefined;
}
