import React from "react";
import { AbsoluteFill, Easing } from "remotion";
import type { TransitionPresentation, TransitionPresentationComponentProps } from "@remotion/transitions";

type P = Record<string, never>;

const ease = Easing.inOut(Easing.cubic);

/**
 * Scene change that keeps moving forward: the outgoing scene pushes toward the
 * viewer and softens, while the incoming one fades in as it settles from slightly wide.
 */
const ZoomFadeView: React.FC<TransitionPresentationComponentProps<P>> = ({ children, presentationDirection, presentationProgress }) => {
  const p = ease(presentationProgress);
  if (presentationDirection === "exiting") {
    return <AbsoluteFill style={{ transform: `scale(${1 + 0.1 * p})`, filter: `blur(${(5 * p).toFixed(2)}px)` }}>{children}</AbsoluteFill>;
  }
  return <AbsoluteFill style={{ opacity: p, transform: `scale(${0.93 + 0.07 * p})` }}>{children}</AbsoluteFill>;
};

export const zoomFade = (): TransitionPresentation<P> => ({ component: ZoomFadeView, props: {} as P });
