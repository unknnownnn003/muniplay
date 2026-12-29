import { JudgeGrade, type SlidePlan, type SlidePlanTarget, type SlideVerdict } from '@muniplay/core';

export function meetsSlideTarget(verdict: SlideVerdict, target: SlidePlanTarget): boolean {
  return verdict.slide.length > 0 && verdict.slide.every(point => point.grade >= target) &&
    verdict.nearby.every(point => point.grade >= target);
}

export function slideAlternative(base?: SlidePlan, alternative?: SlidePlan): SlidePlan | undefined {
  if (!base || alternative?.target !== JudgeGrade.JUSTICE || !alternative.verdict || !alternative.route.length ||
      !meetsSlideTarget(alternative.verdict, JudgeGrade.JUSTICE) || alternative.distance >= base.distance) return undefined;
  return alternative;
}
