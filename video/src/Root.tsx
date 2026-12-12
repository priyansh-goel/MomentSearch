import { CameraToClip, cameraToClipFrames } from "./CameraToClip";
import { PlatformAlertLibrary } from "./PlatformAlertLibrary";
import { VideoIntelligence, intelligenceFrames } from "./VideoIntelligence";
import { CameraJury, cameraJuryFrames } from "./CameraJury";
import { LiveCameraWorkflow, liveWorkflowFrames } from "./LiveCameraWorkflow";
import { FactoryHandover, handoverFrames, videoUnderstandingFrames } from "./FactoryHandover";
import { LiveAIPitch, liveAIFrames } from "./LiveAIPitch";
import { RestoredPitch, restoredFrames } from "./RestoredPitch";
import { ProductTour, productFrames } from "./ProductTour";
import { PlatformFilm, filmFrames } from "./PlatformFilm";
import React from "react";
import { Composition } from "remotion";
import { MomentSearchDemo, totalFrames } from "./Video";
import { Hook, HOOK_FRAMES } from "./scenes/Hook";
import { Title, TITLE_FRAMES } from "./scenes/Title";
import { Pipeline, PIPELINE_FRAMES } from "./scenes/Pipeline";
import { Finale, FINALE_FRAMES } from "./scenes/Finale";
import { FPS, H, W } from "./theme";

export const Root: React.FC = () => (
  <>
    <Composition id="PlatformEditorEnding" component={PlatformAlertLibrary} defaultProps={{revisedEnding:true}} durationInFrames={120*FPS} fps={FPS} width={W} height={H} />
    <Composition id="PlatformAlertLibrary" component={PlatformAlertLibrary} durationInFrames={120*FPS} fps={FPS} width={W} height={H} />
    <Composition id="CameraToClipLibrary" component={CameraToClip} defaultProps={{pitch:true,archivedIntro:true,libraryTitle:true}} durationInFrames={cameraToClipFrames} fps={FPS} width={W} height={H} />
    <Composition id="CameraToClipOriginalIntro" component={CameraToClip} defaultProps={{pitch:true,archivedIntro:true}} durationInFrames={cameraToClipFrames} fps={FPS} width={W} height={H} />
    <Composition id="CameraToClipPitch" component={CameraToClip} defaultProps={{pitch:true}} durationInFrames={cameraToClipFrames} fps={FPS} width={W} height={H} />
    <Composition id="CameraToClip" component={CameraToClip} durationInFrames={cameraToClipFrames} fps={FPS} width={W} height={H} />
    <Composition id="VideoIntelligence" component={VideoIntelligence} durationInFrames={intelligenceFrames} fps={FPS} width={W} height={H} />
    <Composition id="LiveCameraWorkflow" component={LiveCameraWorkflow} durationInFrames={liveWorkflowFrames} fps={FPS} width={W} height={H} />
    <Composition id="VideoUnderstanding" component={FactoryHandover} defaultProps={{platform: true}} durationInFrames={videoUnderstandingFrames} fps={FPS} width={W} height={H} />
    <Composition id="FactoryHandover" component={FactoryHandover} durationInFrames={handoverFrames} fps={FPS} width={W} height={H} />
    <Composition id="FactoryCamera" component={CameraJury} defaultProps={{factory: true, intro: false}} durationInFrames={cameraJuryFrames} fps={FPS} width={W} height={H} />
    <Composition id="FactoryCameraIntro" component={CameraJury} defaultProps={{factory: true, intro: true}} durationInFrames={cameraJuryFrames} fps={FPS} width={W} height={H} />
    <Composition id="LiveCameraJury" component={CameraJury} defaultProps={{intro: false}} durationInFrames={cameraJuryFrames} fps={FPS} width={W} height={H} />
    <Composition id="LiveCameraJuryIntro" component={CameraJury} defaultProps={{intro: true}} durationInFrames={cameraJuryFrames} fps={FPS} width={W} height={H} />
    <Composition id="LiveAIPitch" component={LiveAIPitch} defaultProps={{intro: false}} durationInFrames={liveAIFrames} fps={FPS} width={W} height={H} />
    <Composition id="LiveAIPitchWithIntro" component={LiveAIPitch} defaultProps={{intro: true}} durationInFrames={liveAIFrames} fps={FPS} width={W} height={H} />
    <Composition id="RestoredPitch" component={RestoredPitch} durationInFrames={restoredFrames} fps={FPS} width={W} height={H} />
    <Composition id="ProductTour" component={ProductTour} durationInFrames={productFrames} fps={FPS} width={W} height={H} />
    <Composition id="PlatformFilm" component={PlatformFilm} durationInFrames={filmFrames} fps={FPS} width={W} height={H} />
    <Composition id="MomentSearchDemo" component={MomentSearchDemo} durationInFrames={totalFrames()} fps={FPS} width={W} height={H} defaultProps={{ music: true }} />
    <Composition id="Hook" component={Hook} durationInFrames={HOOK_FRAMES} fps={FPS} width={W} height={H} />
    <Composition id="Title" component={Title} durationInFrames={TITLE_FRAMES} fps={FPS} width={W} height={H} />
    <Composition id="Pipeline" component={Pipeline} durationInFrames={PIPELINE_FRAMES} fps={FPS} width={W} height={H} />
    <Composition id="Finale" component={Finale} durationInFrames={FINALE_FRAMES} fps={FPS} width={W} height={H} />
  </>
);
