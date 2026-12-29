import { JudgeGrade, type SlidePlan, type SlidePlanOptions, type SlideVerdict } from '@muniplay/core';

export type SlideTarget = JudgeGrade.JUSTICE_HEAVEN | JudgeGrade.JUSTICE;

// Remove these intersections when the core planner exports its target contract.
export type TargetSlideOptions = SlidePlanOptions & { target?: SlideTarget };
export type TargetSlidePlan = SlidePlan & { readonly target?: SlideTarget };

export function meetsSlideTarget(verdict: SlideVerdict, target: SlideTarget): boolean {
  return verdict.slide.length > 0 && verdict.slide.every(point => point.grade >= target) &&
    verdict.nearby.every(point => point.grade >= target);
}

export function slideAlternative(base?: SlidePlan, alternative?: TargetSlidePlan): TargetSlidePlan | undefined {
  if (!base || alternative?.target !== JudgeGrade.JUSTICE || !alternative.verdict || !alternative.route.length ||
      !meetsSlideTarget(alternative.verdict, JudgeGrade.JUSTICE) || alternative.distance >= base.distance) return undefined;
  return alternative;
}
