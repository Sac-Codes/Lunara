import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalmHorizonOrb } from '../graphics/LunarArtwork';
import { LunaraMark } from '../ui/LunaraMark';
import lunaraBaseImage from '../../assets/lunara/lunara-base.png';
import lunaraBlinkingVideo from '../../assets/lunara/lunara-blinking-alpha.webm';
import lunaraFloatingVideo from '../../assets/lunara/lunara-floating-alpha.webm';
import lunaraGiggleVideo from '../../assets/lunara/lunara-giggle.mp4.webm';
import lunaraIdleVideo from '../../assets/lunara/lunara-idle-alpha.webm';
import lunaraSleepStillImage from '../../assets/lunara/lunara-sleep-still.png';
import lunaraSleepVideo from '../../assets/lunara/lunara-sleep.mp4.webm';
import lunaraWaveVideo from '../../assets/lunara/lunara-wave.mp4.webm';

export type LunaraCharacterMode = 'normal' | 'quiet' | 'sleep';
export type LunaraCharacterReaction = 'wave' | 'giggle' | 'quiet-touch';

type VideoClip = 'idle' | 'floating' | 'blinking' | 'wave' | 'giggle' | 'sleep';
type CharacterClip = VideoClip | 'sleep-still';

const CLIP_SOURCES: Record<VideoClip, string> = {
  idle: lunaraIdleVideo,
  floating: lunaraFloatingVideo,
  blinking: lunaraBlinkingVideo,
  wave: lunaraWaveVideo,
  giggle: lunaraGiggleVideo,
  sleep: lunaraSleepVideo,
};

let hasReportedUnsupportedVp9 = false;

interface LunaraCharacterProps {
  className?: string;
  mode?: LunaraCharacterMode;
  firstGreeting?: boolean;
  onReaction?: (reaction: LunaraCharacterReaction) => void;
}

export const LunaraCharacter: React.FC<LunaraCharacterProps> = ({
  className = '',
  mode = 'normal',
  firstGreeting = false,
  onReaction,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [currentClip, setCurrentClip] = useState<CharacterClip>('idle');
  const [readyClip, setReadyClip] = useState<VideoClip | null>(null);
  const [failedClips, setFailedClips] = useState<Set<VideoClip>>(() => new Set());
  const [baseImageFailed, setBaseImageFailed] = useState(false);
  const [sleepImageFailed, setSleepImageFailed] = useState(false);
  const transitionToClip = useCallback((nextClip: CharacterClip) => {
    setReadyClip(null);
    setCurrentClip(nextClip);
  }, []);
  const playbackFailureReportedRef = useRef(new Set<VideoClip>());
  const previousModeRef = useRef(mode);
  const firstGreetingHandledRef = useRef(false);
  const interactionCooldownRef = useRef(0);
  const previousReactionRef = useRef<'wave' | 'giggle' | null>(null);
  const previousVariationRef = useRef<'floating' | 'blinking' | null>(null);
  const [supportsVp9] = useState(
    () => document.createElement('video').canPlayType('video/webm; codecs="vp9"') !== ''
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (!supportsVp9 && !hasReportedUnsupportedVp9) {
      hasReportedUnsupportedVp9 = true;
      console.warn('VP9 WebM playback is unavailable; showing Lunara\'s static character.');
    }
  }, [supportsVp9]);

  useEffect(() => {
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotionPreference = () => setPrefersReducedMotion(motionPreference.matches);

    motionPreference.addEventListener('change', updateMotionPreference);
    return () => motionPreference.removeEventListener('change', updateMotionPreference);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!('IntersectionObserver' in window)) {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setIsVisible(entry.isIntersecting),
      { threshold: 0.1 }
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const previousMode = previousModeRef.current;
    if (previousMode === mode) return;
    previousModeRef.current = mode;

    if (mode === 'sleep') {
      transitionToClip(failedClips.has('sleep') ? 'sleep-still' : 'sleep');
    } else if (mode === 'quiet' || prefersReducedMotion) {
      transitionToClip('idle');
    } else if (
      previousMode === 'sleep' &&
      supportsVp9 &&
      !failedClips.has('wave')
    ) {
      transitionToClip('wave');
    } else {
      transitionToClip('idle');
    }
  }, [failedClips, mode, prefersReducedMotion, supportsVp9, transitionToClip]);

  useEffect(() => {
    if (prefersReducedMotion) {
      transitionToClip(mode === 'sleep' ? 'sleep-still' : 'idle');
    } else if (mode === 'sleep' && !failedClips.has('sleep')) {
      transitionToClip('sleep');
    }
  }, [failedClips, mode, prefersReducedMotion, transitionToClip]);

  useEffect(() => {
    if (firstGreetingHandledRef.current) return;
    firstGreetingHandledRef.current = true;
    if (
      firstGreeting &&
      mode === 'normal' &&
      supportsVp9 &&
      !prefersReducedMotion &&
      !failedClips.has('wave')
    ) {
      transitionToClip('wave');
    }
  }, [failedClips, firstGreeting, mode, prefersReducedMotion, supportsVp9, transitionToClip]);

  const displayClip: CharacterClip =
    mode === 'sleep'
      ? prefersReducedMotion || failedClips.has('sleep') || currentClip === 'sleep-still'
        ? 'sleep-still'
        : 'sleep'
      : mode === 'quiet' || prefersReducedMotion
        ? 'idle'
        : currentClip === 'sleep' || currentClip === 'sleep-still'
          ? 'wave'
          : currentClip;
  const videoClip = displayClip === 'sleep-still' ? null : displayClip;
  const videoSource = videoClip ? CLIP_SOURCES[videoClip] : undefined;
  const canRenderVideo =
    videoClip !== null &&
    supportsVp9 &&
    !prefersReducedMotion &&
    !failedClips.has(videoClip);
  const shouldPlay = canRenderVideo && isVisible;
  const isClipReady = videoClip !== null && readyClip === videoClip;
  const showVideo = canRenderVideo && isClipReady;
  const activeStillImageFailed = mode === 'sleep' ? sleepImageFailed : baseImageFailed;

  const reportPlaybackFailure = useCallback((failedClip: VideoClip, error: unknown) => {
    if (playbackFailureReportedRef.current.has(failedClip)) return;
    playbackFailureReportedRef.current.add(failedClip);
    console.error(`Lunara ${failedClip} animation failed.`, error);
    setFailedClips((current) => new Set(current).add(failedClip));
    transitionToClip(failedClip === 'sleep' ? 'sleep-still' : 'idle');
  }, [transitionToClip]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!shouldPlay) {
      video.pause();
      return;
    }

    void video.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (videoClip) reportPlaybackFailure(videoClip, error);
    });
  }, [displayClip, reportPlaybackFailure, shouldPlay, videoClip]);

  useEffect(() => {
    if (
      mode !== 'normal' ||
      displayClip !== 'idle' ||
      !isVisible ||
      !supportsVp9 ||
      prefersReducedMotion ||
      failedClips.has('idle')
    ) {
      return;
    }

    const timeout = window.setTimeout(() => {
      let candidates: Array<'floating' | 'blinking'> = ['floating', 'blinking'];
      candidates = candidates.filter((clip) => !failedClips.has(clip));
      if (candidates.length > 1 && previousVariationRef.current) {
        candidates = candidates.filter((clip) => clip !== previousVariationRef.current);
      }
      if (candidates.length === 0) return;
      const nextClip = candidates[Math.floor(Math.random() * candidates.length)];
      previousVariationRef.current = nextClip;
      transitionToClip(nextClip);
    }, 50_000 + Math.random() * 40_000);

    return () => window.clearTimeout(timeout);
  }, [
    displayClip,
    failedClips,
    isVisible,
    mode,
    prefersReducedMotion,
    supportsVp9,
    transitionToClip,
  ]);

  const handleVideoCanPlay = () => {
    if (videoClip) setReadyClip(videoClip);
  };

  const handleVideoError = () => {
    const error = videoRef.current?.error;
    if (!videoClip) return;
    reportPlaybackFailure(
      videoClip,
      error
        ? new Error(`Media error ${error.code}: ${error.message}`)
        : new Error('The video could not be decoded.')
    );
  };

  const handleVideoEnded = (finishedClip: VideoClip) => {
    if (finishedClip === 'sleep') {
      transitionToClip('sleep-still');
    } else if (finishedClip !== 'idle') {
      transitionToClip('idle');
    }
  };

  const handleBaseImageError = () => {
    if (baseImageFailed) return;
    console.error('Lunara base character image failed to load.');
    setBaseImageFailed(true);
  };

  const handleSleepImageError = () => {
    if (sleepImageFailed) return;
    console.error('Lunara sleeping character image failed to load.');
    setSleepImageFailed(true);
  };

  const handleInteraction = useCallback(() => {
    if (mode === 'sleep') return;
    if (mode === 'normal' && displayClip !== 'idle') return;

    const now = Date.now();
    if (now < interactionCooldownRef.current) return;
    interactionCooldownRef.current = now + (mode === 'quiet' ? 12_000 : 10_000);

    if (mode === 'quiet') {
      onReaction?.('quiet-touch');
      return;
    }
    if (Math.random() > 0.68) return;

    let reactions: Array<'wave' | 'giggle'> = ['giggle', 'wave'];
    reactions = reactions.filter(
      (reaction) =>
        !failedClips.has(reaction) && reaction !== previousReactionRef.current
    );
    if (reactions.length === 0) {
      reactions = (['giggle', 'wave'] as const).filter((reaction) => !failedClips.has(reaction));
    }
    if (reactions.length === 0) {
      onReaction?.('giggle');
      return;
    }

    const reaction = reactions[Math.floor(Math.random() * reactions.length)];
    previousReactionRef.current = reaction;
    if (supportsVp9 && !prefersReducedMotion) transitionToClip(reaction);
    onReaction?.(reaction);
  }, [
    displayClip,
    failedClips,
    mode,
    onReaction,
    prefersReducedMotion,
    supportsVp9,
    transitionToClip,
  ]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handleInteraction();
  };

  return (
    <div
      ref={containerRef}
      className={`relative isolate overflow-hidden cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--lavender-strong)] ${className}`}
      data-mode={mode}
      data-animation={displayClip}
      role="button"
      tabIndex={0}
      aria-label={
        mode === 'sleep'
          ? 'Lunara is asleep. Tapping will not wake her.'
          : 'Interact with Lunara'
      }
      onClick={handleInteraction}
      onKeyDown={handleKeyDown}
    >
      {activeStillImageFailed && !showVideo && (
        <div
          role="img"
          aria-label="Lunara's character image is unavailable; showing her celestial symbol."
          className="relative z-20 flex h-full w-full items-center justify-center"
        >
          <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(155,112,220,0.2),transparent_68%)]" />
          <CalmHorizonOrb className="relative z-10 h-auto w-[min(72%,24rem)]" />
          <LunaraMark className="absolute z-10 h-[18%] w-[18%]" />
        </div>
      )}
      <img
        src={lunaraBaseImage}
        alt=""
        aria-hidden="true"
        onError={handleBaseImageError}
        className={`absolute inset-0 z-0 h-full w-full object-contain transition-opacity duration-500 motion-reduce:transition-none ${
          mode !== 'sleep' && !showVideo ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <img
        src={lunaraSleepStillImage}
        alt=""
        aria-hidden="true"
        onError={handleSleepImageError}
        className={`absolute inset-0 z-0 h-full w-full object-contain transition-opacity duration-500 motion-reduce:transition-none ${
          mode === 'sleep' && !showVideo ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {canRenderVideo && videoSource && (
        <video
          key={displayClip}
          ref={videoRef}
          src={videoSource}
          loop={videoClip === 'idle'}
          muted
          playsInline
          controls={false}
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
          onLoadStart={() => setReadyClip(null)}
          onCanPlay={handleVideoCanPlay}
          onError={handleVideoError}
          onEnded={() => videoClip && handleVideoEnded(videoClip)}
          className={`relative z-10 h-full w-full object-contain transition-opacity duration-500 motion-reduce:transition-none ${
            showVideo ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
};
