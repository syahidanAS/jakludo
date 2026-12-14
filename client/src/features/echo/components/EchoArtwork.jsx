import React, { useEffect, useRef, useState } from 'react';
import { sound } from '../../../shared/audio/sound';

const SPECIES_PALETTES = {
  lumi: { body: '#EDE9FE', belly: '#FFF8EF', ear: '#A78BFA', innerEar: '#DDD6FE', iris: '#8B5CF6', cheek: '#FDA4AF', glow: '#DDD6FE' },
  momo: { body: '#FFEAD5', belly: '#FFFDF9', ear: '#FDBA9A', innerEar: '#FED7AA', iris: '#F97316', cheek: '#FDA4AF', glow: '#FED7AA' },
  pipi: { body: '#E0F2FE', belly: '#FFF8EF', ear: '#93C5FD', innerEar: '#DBEAFE', iris: '#3B82F6', cheek: '#FDA4AF', glow: '#BAE6FD' },
  nox: { body: '#D8B4FE', belly: '#F3E8FF', ear: '#6D28D9', innerEar: '#C4B5FD', iris: '#F59E0B', cheek: '#FDBA9A', glow: '#C4B5FD' },
  auri: { body: '#DCFCE7', belly: '#FFF8EF', ear: '#86C9A3', innerEar: '#BBF7D0', iris: '#10B981', cheek: '#FDA4AF', glow: '#BBF7D0' }
};

function renderMoodEyebrows(mood = 'curious', microPose = 'base', isReacting = false, isTalking = false) {
  const effectiveMood = isReacting && (mood === 'curious' || mood === 'calm') ? 'happy' : mood;
  const isWink = microPose === 'wink';
  const isTilt = microPose === 'head_tilt';
  const talkLift = isTalking ? -1.4 : 0;

  let leftY = talkLift;
  let rightY = talkLift;
  let leftRot = 0;
  let rightRot = 0;
  let strokeColor = '#292638';
  let leftD = 'M38 44 Q45 39.5 51 44';
  let rightD = 'M69 44 Q75 39.5 82 44';

  if (effectiveMood === 'happy') {
    leftD = 'M38 45 Q45 40.5 51 45';
    rightD = 'M69 45 Q75 40.5 82 45';
    leftY -= 0.8;
    rightY -= 0.8;
  } else if (effectiveMood === 'excited') {
    leftD = 'M37 43.5 Q45 37.5 52 43.5';
    rightD = 'M68 43.5 Q75 37.5 83 43.5';
    leftY -= 1.2;
    rightY -= 1.2;
  } else if (effectiveMood === 'surprised' || microPose === 'gasp_o') {
    leftD = 'M38 42 Q45 36 51 42';
    rightD = 'M69 42 Q75 36 82 42';
    leftY -= 2;
    rightY -= 2;
  } else if (effectiveMood === 'tickled') {
    leftD = 'M37 44.5 Q44 38 51.5 43.5';
    rightD = 'M68.5 43.5 Q76 38 83 44.5';
    leftY -= 1.8;
    rightY -= 1.8;
    leftRot = -6;
    rightRot = 6;
  } else if (effectiveMood === 'sleepy') {
    strokeColor = '#5B5373';
    leftD = 'M39 48 Q45 49.5 50 47';
    rightD = 'M70 47 Q75 49.5 81 48';
  } else if (effectiveMood === 'sad') {
    strokeColor = '#5B5373';
    leftD = 'M37.5 48.5 Q44 43 51 41.2';
    rightD = 'M69 41.2 Q76 43 82.5 48.5';
    leftY += 0.6;
    rightY += 0.6;
  } else if (effectiveMood === 'calm') {
    leftD = 'M39 47 Q45 45 51 47';
    rightD = 'M69 47 Q75 45 81 47';
  } else {
    leftD = 'M38 43.5 Q45 38.5 51 43.5';
    rightD = 'M69 46.5 Q75 44.5 81 46';
  }

  if (isWink) {
    leftY -= 2;
    leftRot = -6;
    rightY += 1.5;
    rightRot = 6;
  } else if (isTilt) {
    leftY -= 1.5;
    leftRot = -5;
    rightRot = 4;
  }

  return (
    <g stroke={strokeColor} strokeWidth="2" strokeLinecap="round" fill="none">
      <g className="echo-brow-left" style={{ transform: `translateY(${leftY}px) rotate(${leftRot}deg)` }}>
        <path d={leftD} />
      </g>
      <g className="echo-brow-right" style={{ transform: `translateY(${rightY}px) rotate(${rightRot}deg)` }}>
        <path d={rightD} />
      </g>
    </g>
  );
}

function renderMoodEyes(
  mood = 'curious',
  speciesId = 'lumi',
  { isReacting = false, microPose = 'base', gaze = { x: 0, y: 0 }, feedingPhase = null } = {}
) {
  const pal = SPECIES_PALETTES[speciesId] || SPECIES_PALETTES.lumi;
  const eyeColor = speciesId === 'nox' ? '#4C1D95' : '#292638';
  let effectiveMood = isReacting && (mood === 'curious' || mood === 'calm') ? 'happy' : mood;
  if (effectiveMood !== 'tickled') {
    if (feedingPhase === 'approach') effectiveMood = 'excited';
    else if (feedingPhase === 'chewing' || feedingPhase === 'satisfied') effectiveMood = 'happy';
  }
  const pupilTransform = `translate(${gaze.x.toFixed(2)}px, ${gaze.y.toFixed(2)}px)`;

  if (effectiveMood === 'tickled') {
    return (
      <g>
        <g stroke={eyeColor} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M37.5 50.5 L48.5 55.2 L37.5 59.8" />
          <path d="M82.5 50.5 L71.5 55.2 L82.5 59.8" />
        </g>
        <path d="M36 60.5 Q38.5 62.5 41.5 61.5" fill="none" stroke={pal.cheek} strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
        <path d="M84 60.5 Q81.5 62.5 78.5 61.5" fill="none" stroke={pal.cheek} strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
        <circle cx="34.5" cy="57.5" r="1.6" fill="#93C5FD" stroke="#292638" strokeWidth="0.7" />
        <circle cx="85.5" cy="57.5" r="1.6" fill="#93C5FD" stroke="#292638" strokeWidth="0.7" />
      </g>
    );
  }

  if (microPose === 'blink') {
    return (
      <g stroke={eyeColor} strokeWidth="2.6" strokeLinecap="round" fill="none">
        <path d="M38.5 55.5 Q45 59.5 51.5 55.5" />
        <path d="M68.5 55.5 Q75 59.5 81.5 55.5" />
      </g>
    );
  }

  if (microPose === 'wink' && effectiveMood !== 'sleepy') {
    return (
      <g>
        {/* Mata kiri terbuka berkilau menatap pemain */}
        <ellipse cx="45" cy="54.5" rx="5.6" ry="6.4" fill={eyeColor} />
        <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
          <path d="M41.2 57.5 Q45 60.4 48.8 57.5" fill="none" stroke={pal.iris} strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="43" cy="52" r="2.2" fill="#FFFDF9" />
          <circle cx="47.2" cy="56.4" r="1.1" fill="#FEF08A" />
        </g>
        {/* Mata kanan kedip manis (wink) */}
        <path d="M68 55.5 Q75 48.5 82 55.5" fill="none" stroke={eyeColor} strokeWidth="2.9" strokeLinecap="round" />
        <path d="M84 53 L81.5 54.8" fill="none" stroke={eyeColor} strokeWidth="1.9" strokeLinecap="round" />
      </g>
    );
  }

  if (effectiveMood === 'happy') {
    return (
      <g stroke={eyeColor} strokeWidth="2.9" strokeLinecap="round" fill="none">
        <path d="M38 56 Q45 48.5 52 56" />
        <path d="M68 56 Q75 48.5 82 56" />
        <path d="M36 53.5 L38.5 55.2" strokeWidth="1.8" />
        <path d="M84 53.5 L81.5 55.2" strokeWidth="1.8" />
      </g>
    );
  }

  if (effectiveMood === 'sleepy') {
    return (
      <g>
        <g stroke={eyeColor} strokeWidth="2.4" strokeLinecap="round" fill="none">
          <path d="M39 56 Q45 60.5 51 56" />
          <path d="M69 56 Q75 60.5 81 56" />
          <path d="M41 58.2 L40 60.2 M45 59 L45 61 M49 58.2 L50 60.2" strokeWidth="1.3" opacity="0.7" />
          <path d="M71 58.2 L70 60.2 M75 59 L75 61 M79 58.2 L80 60.2" strokeWidth="1.3" opacity="0.7" />
        </g>
        <text x="86" y="34" fontSize="11" fill="#A78BFA" fontWeight="700" fontFamily="serif" className="echo-emote-pop">z</text>
        <text x="94" y="25" fontSize="8.5" fill="#C4B5FD" fontWeight="700" fontFamily="serif" className="echo-emote-pop">z</text>
      </g>
    );
  }

  if (effectiveMood === 'excited') {
    return (
      <g>
        <ellipse cx="45" cy="54.5" rx="6" ry="6.7" fill={eyeColor} />
        <ellipse cx="75" cy="54.5" rx="6" ry="6.7" fill={eyeColor} />
        <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
          <path d="M40.5 57.5 Q45 61.5 49.5 57.5" fill="none" stroke={pal.iris} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M70.5 57.5 Q75 61.5 79.5 57.5" fill="none" stroke={pal.iris} strokeWidth="2.4" strokeLinecap="round" />
          <g className="echo-sparkle-twinkle">
            <path d="M43 49.2 L44.1 51.6 L46.6 52.6 L44.1 53.6 L43 56 L41.9 53.6 L39.4 52.6 L41.9 51.6 Z" fill="#FFFDF9" />
            <path d="M73 49.2 L74.1 51.6 L76.6 52.6 L74.1 53.6 L73 56 L71.9 53.6 L69.4 52.6 L71.9 51.6 Z" fill="#FFFDF9" />
          </g>
          <circle cx="47.5" cy="57.6" r="1.4" fill="#FEF08A" />
          <circle cx="77.5" cy="57.6" r="1.4" fill="#FEF08A" />
        </g>
      </g>
    );
  }

  if (effectiveMood === 'calm') {
    return (
      <g>
        <ellipse cx="45" cy="56" rx="5.2" ry="4.1" fill={eyeColor} />
        <ellipse cx="75" cy="56" rx="5.2" ry="4.1" fill={eyeColor} />
        <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
          <path d="M41.5 58 Q45 60 48.5 58" fill="none" stroke={pal.iris} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M71.5 58 Q75 60 78.5 58" fill="none" stroke={pal.iris} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="43.3" cy="54.8" r="1.6" fill="#FFF8EF" />
          <circle cx="73.3" cy="54.8" r="1.6" fill="#FFF8EF" />
        </g>
        <path d="M39 53.5 Q45 51 51 53.5" fill="none" stroke={eyeColor} strokeWidth="2" strokeLinecap="round" />
        <path d="M69 53.5 Q75 51 81 53.5" fill="none" stroke={eyeColor} strokeWidth="2" strokeLinecap="round" />
      </g>
    );
  }

  if (effectiveMood === 'sad') {
    return (
      <g>
        <ellipse cx="45" cy="55.2" rx="5.6" ry="5.9" fill={eyeColor} />
        <ellipse cx="75" cy="55.2" rx="5.6" ry="5.9" fill={eyeColor} />
        <path d="M38.5 52 Q45 48.5 51.2 50.8" fill="none" stroke={pal.body} strokeWidth="2.8" strokeLinecap="round" />
        <path d="M68.8 50.8 Q75 48.5 81.5 52" fill="none" stroke={pal.body} strokeWidth="2.8" strokeLinecap="round" />
        <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
          <path d="M40.8 58 Q45 61 49.2 58" fill="none" stroke="#93C5FD" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M70.8 58 Q75 61 79.2 58" fill="none" stroke="#93C5FD" strokeWidth="2.3" strokeLinecap="round" />
          <circle cx="43.2" cy="53" r="2.2" fill="#FFFDF9" />
          <circle cx="73.2" cy="53" r="2.2" fill="#FFFDF9" />
          <circle cx="46.6" cy="57.2" r="1.2" fill="#E0F2FE" />
          <circle cx="76.6" cy="57.2" r="1.2" fill="#E0F2FE" />
        </g>
        <path
          d="M39.5 59.5 C38 62.5 39.2 64.5 40.6 64.5 C42 64.5 43.2 62.5 41.7 59.5 Z"
          fill="#60A5FA"
          stroke="#292638"
          strokeWidth="0.9"
          className="echo-tear-drop"
        />
        <path
          d="M78.3 59.5 C76.8 62.5 78 64.5 79.4 64.5 C80.8 64.5 82 62.5 80.5 59.5 Z"
          fill="#60A5FA"
          stroke="#292638"
          strokeWidth="0.9"
          className="echo-tear-drop"
        />
      </g>
    );
  }

  if (effectiveMood === 'surprised' || microPose === 'gasp_o') {
    return (
      <g>
        <circle cx="45" cy="54.5" r="6.4" fill="#FFFDF9" stroke={eyeColor} strokeWidth="2" />
        <circle cx="75" cy="54.5" r="6.4" fill="#FFFDF9" stroke={eyeColor} strokeWidth="2" />
        <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
          <circle cx="45.2" cy="54.5" r="3.4" fill={eyeColor} />
          <circle cx="75.2" cy="54.5" r="3.4" fill={eyeColor} />
          <circle cx="43.6" cy="52.6" r="1.6" fill="#FFFDF9" />
          <circle cx="73.6" cy="52.6" r="1.6" fill="#FFFDF9" />
          <circle cx="46.8" cy="56.3" r="0.9" fill="#FFFDF9" />
          <circle cx="76.8" cy="56.3" r="0.9" fill="#FFFDF9" />
        </g>
      </g>
    );
  }

  // curious default: mata berkilau hidup dengan pelacakan tatapan (gaze)
  return (
    <g>
      <ellipse cx="45" cy="54.5" rx="5.6" ry="6.3" fill={eyeColor} />
      <ellipse cx="75" cy="54.5" rx="5.6" ry="6.3" fill={eyeColor} />
      <path d="M38.8 51.4 L40.8 52.5 M81.2 51.4 L79.2 52.5" stroke={eyeColor} strokeWidth="1.7" strokeLinecap="round" />
      <g className="echo-pupil-rig" style={{ transform: pupilTransform }}>
        <path d="M41.2 57.5 Q45 60.4 48.8 57.5" fill="none" stroke={pal.iris} strokeWidth="2.1" strokeLinecap="round" />
        <path d="M71.2 57.5 Q75 60.4 78.8 57.5" fill="none" stroke={pal.iris} strokeWidth="2.1" strokeLinecap="round" />
        <circle cx="43" cy="52.2" r="2.2" fill="#FFFDF9" />
        <circle cx="73" cy="52.2" r="2.2" fill="#FFFDF9" />
        <circle cx="47" cy="56.6" r="1.05" fill="#FFFDF9" opacity="0.95" />
        <circle cx="77" cy="56.6" r="1.05" fill="#FFFDF9" opacity="0.95" />
      </g>
    </g>
  );
}

function renderMoodMouth(
  mood = 'curious',
  { isReacting = false, isTalking = false, microPose = 'base', mouthFrame = 0, feedingPhase = null, feedingIsDrink = false } = {}
) {
  const effectiveMood =
    feedingPhase === 'satisfied'
      ? 'happy'
      : isReacting && (mood === 'curious' || mood === 'calm')
      ? 'happy'
      : mood;
  const talkingOpen = (isTalking || isReacting) && mouthFrame > 0;

  if (effectiveMood === 'tickled') {
    if (mouthFrame === 1) {
      return (
        <g className="echo-mouth-live">
          <ellipse cx="60" cy="60.4" rx="1.6" ry="1.1" fill="#FB7185" opacity="0.9" />
          <path
            d="M52.5 64.2 Q56.2 70.2 60 64.5 Q63.8 70.2 67.5 64.2"
            fill="none"
            stroke="#292638"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    }
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.4" rx="1.6" ry="1.1" fill="#FB7185" opacity="0.9" />
        <path
          d="M51.5 63.2 Q60 76.2 68.5 63.2 Q60 65.8 51.5 63.2 Z"
          fill="#FB7185"
          stroke="#292638"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M55 68.2 Q60 65.2 65 68.2 Q60 72 55 68.2 Z" fill="#FDA4AF" />
      </g>
    );
  }

  if (feedingPhase === 'approach') {
    return (
      <g className="echo-mouth-live is-feed-open">
        <ellipse cx="60" cy="60.2" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.9" />
        <ellipse cx="60" cy="66.5" rx="5.2" ry="5.5" fill="#FB7185" stroke="#292638" strokeWidth="2" />
        <ellipse cx="60" cy="69.2" rx="3.1" ry="1.9" fill="#FDA4AF" />
      </g>
    );
  }

  if (feedingPhase === 'chewing') {
    if (feedingIsDrink) {
      if (mouthFrame === 1) {
        return (
          <g className="echo-mouth-live">
            <ellipse cx="60" cy="60.4" rx="1.5" ry="1" fill="#FB7185" opacity="0.88" />
            <ellipse cx="60" cy="66.4" rx="3.3" ry="3.7" fill="#FB7185" stroke="#292638" strokeWidth="1.9" />
            <circle cx="58.9" cy="65.2" r="1.05" fill="#BAE6FD" opacity="0.92" />
          </g>
        );
      }
      if (mouthFrame === 2) {
        return (
          <g className="echo-mouth-live">
            <ellipse cx="60" cy="60.4" rx="1.5" ry="1" fill="#FB7185" opacity="0.85" />
            <path d="M55 65.4 Q60 69 65 65.4" fill="none" stroke="#292638" strokeWidth="2.1" strokeLinecap="round" />
          </g>
        );
      }
      return (
        <g className="echo-mouth-live">
          <ellipse cx="60" cy="60.4" rx="1.5" ry="1" fill="#FB7185" opacity="0.85" />
          <ellipse cx="60" cy="66.2" rx="2.4" ry="3" fill="#FB7185" stroke="#292638" strokeWidth="1.9" />
        </g>
      );
    }

    if (mouthFrame === 1) {
      return (
        <g className="echo-mouth-live">
          <ellipse cx="60" cy="60.4" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.88" />
          <ellipse cx="60" cy="66.4" rx="3.5" ry="2.2" fill="#FB7185" stroke="#292638" strokeWidth="2" />
        </g>
      );
    }
    if (mouthFrame === 2) {
      return (
        <g className="echo-mouth-live">
          <ellipse cx="60" cy="60.4" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.88" />
          <path d="M53 64.8 Q60 70.4 67 64.8" fill="none" stroke="#292638" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M51.5 64 Q50.2 66.2 51.8 68" fill="none" stroke="#292638" strokeWidth="1.5" strokeLinecap="round" opacity="0.6" />
          <path d="M68.5 64 Q69.8 66.2 68.2 68" fill="none" stroke="#292638" strokeWidth="1.5" strokeLinecap="round" opacity="0.6" />
        </g>
      );
    }
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.4" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.88" />
        <path d="M53.5 66.2 Q56.8 63.2 60 66.2 Q63.2 63.2 66.5 66.2" fill="none" stroke="#292638" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  }

  // Lip-sync aktif saat berbicara / merespons
  if (talkingOpen) {
    if (mouthFrame === 1) {
      return (
        <g className="echo-mouth-live">
          <ellipse cx="60" cy="60.4" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.85" />
          <ellipse cx="60" cy="66.2" rx="3.7" ry="3.8" fill="#FB7185" stroke="#292638" strokeWidth="1.9" />
          <ellipse cx="60" cy="67.5" rx="2" ry="1.4" fill="#FDA4AF" />
        </g>
      );
    }
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.4" rx="1.6" ry="1.05" fill="#FB7185" opacity="0.85" />
        <path d="M52.8 63.6 Q60 74.2 67.2 63.6 Z" fill="#FB7185" stroke="#292638" strokeWidth="1.9" strokeLinejoin="round" />
        <path d="M55.8 68 Q60 65.5 64.2 68 Q60 71.2 55.8 68 Z" fill="#FDA4AF" />
      </g>
    );
  }

  if (effectiveMood === 'excited' || microPose === 'smile_wide') {
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.5" rx="1.6" ry="1.1" fill="#FB7185" opacity="0.85" />
        <path d="M52.5 63.5 Q60 74.5 67.5 63.5 Z" fill="#FB7185" stroke="#292638" strokeWidth="2" strokeLinejoin="round" />
        <path d="M55.5 68.2 Q60 65.5 64.5 68.2 Q60 71.5 55.5 68.2 Z" fill="#FDA4AF" />
      </g>
    );
  }
  if (effectiveMood === 'happy' || microPose === 'wink') {
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.5" rx="1.6" ry="1.1" fill="#FB7185" opacity="0.82" />
        <path d="M53.5 63.8 Q60 72.2 66.5 63.8 Z" fill="#FB7185" stroke="#292638" strokeWidth="1.9" strokeLinejoin="round" />
        <path d="M56.5 67.4 Q60 65.5 63.5 67.4 Q60 69.8 56.5 67.4 Z" fill="#FDA4AF" />
      </g>
    );
  }

  if (effectiveMood === 'surprised' || microPose === 'gasp_o') {
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.2" rx="1.5" ry="1" fill="#FB7185" opacity="0.8" />
        <ellipse cx="60" cy="66.5" rx="3.4" ry="4.2" fill="#FDA4AF" stroke="#292638" strokeWidth="2" />
      </g>
    );
  }
  if (effectiveMood === 'sleepy') {
    const yawnRx = microPose === 'yawn' ? 3.5 : 2.5;
    const yawnRy = microPose === 'yawn' ? 4.3 : 3.0;
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.8" rx="1.4" ry="0.9" fill="#FB7185" opacity="0.65" />
        <ellipse cx="60" cy="66.2" rx={yawnRx} ry={yawnRy} fill="#FDBA9A" stroke="#292638" strokeWidth="1.8" />
      </g>
    );
  }
  if (effectiveMood === 'sad') {
    const droop = microPose === 'pout' ? 0.9 : 0;
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.8" rx="1.4" ry="0.9" fill="#FB7185" opacity="0.65" />
        <path
          d={`M53.5 ${67.8 + droop} Q60 ${62.4 - droop} 66.5 ${67.8 + droop}`}
          fill="none"
          stroke="#292638"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (effectiveMood === 'calm') {
    return (
      <g className="echo-mouth-live">
        <ellipse cx="60" cy="60.6" rx="1.5" ry="1" fill="#FB7185" opacity="0.7" />
        <path d="M55 64.5 Q60 68.5 65 64.5" fill="none" stroke="#292638" strokeWidth="2" strokeLinecap="round" />
      </g>
    );
  }
  return (
    <g className="echo-mouth-live">
      <ellipse cx="60" cy="60.5" rx="1.5" ry="1" fill="#FB7185" opacity="0.75" />
      <path d="M53.5 64 Q56.8 67.8 60 64 Q63.2 68.2 67 63.2" fill="none" stroke="#292638" strokeWidth="2.1" strokeLinecap="round" />
    </g>
  );
}

function renderMoodAccents(mood = 'curious', microPose = 'base', isReacting = false, { feedingPhase = null, feedingIsDrink = false } = {}) {
  const effectiveMood = isReacting && (mood === 'curious' || mood === 'calm') ? 'happy' : mood;
  if (effectiveMood === 'tickled') {
    return (
      <g className="echo-emote-pop">
        <path d="M17 58 Q13 63 17 68" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
        <path d="M13 60 Q9.5 63 13 66" fill="none" stroke="#FB7185" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M103 58 Q107 63 103 68" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
        <path d="M107 60 Q110.5 63 107 66" fill="none" stroke="#FB7185" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M97 33 C97 30.5 93.5 29.5 92.5 32 C91.5 29.5 88 30.5 88 33 C88 36 92.5 38.5 92.5 38.5 C92.5 38.5 97 36 97 33 Z" fill="#FDA4AF" stroke="#292638" strokeWidth="1.2" />
        <path d="M21 38 L22.8 33.5 L24.6 38 L29 39.8 L24.6 41.6 L22.8 46 L21 41.6 L16.5 39.8 Z" fill="#FDE047" stroke="#292638" strokeWidth="1" />
      </g>
    );
  }
  if (feedingPhase === 'chewing') {
    return (
      <g className="echo-chew-accents">
        {feedingIsDrink ? (
          <>
            <circle cx="46" cy="67" r="1.8" fill="#60A5FA" stroke="#292638" strokeWidth="0.7" />
            <circle cx="74.5" cy="65" r="2.1" fill="#BAE6FD" stroke="#292638" strokeWidth="0.7" />
            <circle cx="71" cy="72.5" r="1.5" fill="#60A5FA" opacity="0.9" />
            <circle cx="49" cy="73" r="1.3" fill="#93C5FD" opacity="0.85" />
          </>
        ) : (
          <>
            <circle cx="45.5" cy="67" r="1.7" fill="#FDBA74" stroke="#292638" strokeWidth="0.7" />
            <circle cx="75" cy="65.5" r="1.9" fill="#FDE68A" stroke="#292638" strokeWidth="0.7" />
            <circle cx="71.5" cy="72.5" r="1.4" fill="#86EFAC" stroke="#292638" strokeWidth="0.6" />
            <circle cx="48.5" cy="73" r="1.3" fill="#FDE68A" opacity="0.9" />
          </>
        )}
        <path d="M93 34 L94.8 30 L96.6 34 L100.6 35.8 L96.6 37.6 L94.8 41.6 L93 37.6 L89 35.8 Z" fill="#FDE047" stroke="#292638" strokeWidth="0.9" />
      </g>
    );
  }
  if (feedingPhase === 'satisfied') {
    return (
      <g className="echo-emote-pop">
        <path d="M97 34 C97 31.3 93.2 30.2 92 33 C90.8 30.2 87 31.3 87 34 C87 37.4 92 40.2 92 40.2 C92 40.2 97 37.4 97 34 Z" fill="#FDA4AF" stroke="#292638" strokeWidth="1.2" />
        <path d="M29 36 C29 33.8 26 32.8 25 35 C24 32.8 21 33.8 21 36 C21 38.6 25 40.8 25 40.8 C25 40.8 29 38.6 29 36 Z" fill="#FBCFE8" stroke="#292638" strokeWidth="1.1" />
        <path d="M18 48 L20 43.5 L22 48 L26.5 50 L22 52 L20 56.5 L18 52 L13.5 50 Z" fill="#FDE047" stroke="#292638" strokeWidth="0.9" />
      </g>
    );
  }
  if (effectiveMood === 'happy' || microPose === 'wink' || microPose === 'smile_wide') {
    return (
      <g className="echo-emote-pop">
        <path d="M96 36 C96 33.5 92.5 32.5 91.5 35 C90.5 32.5 87 33.5 87 36 C87 39 91.5 41.5 91.5 41.5 C91.5 41.5 96 39 96 36 Z" fill="#FDA4AF" stroke="#292638" strokeWidth="1.2" />
        <path d="M22 44 L23.5 40.5 L25 44 L28.5 45.5 L25 47 L23.5 50.5 L22 47 L18.5 45.5 Z" fill="#FDE68A" />
      </g>
    );
  }
  if (effectiveMood === 'excited') {
    return (
      <g className="echo-emote-pop">
        <path d="M20 38 L22 33 L24 38 L29 40 L24 42 L22 47 L20 42 L15 40 Z" fill="#FDE047" stroke="#292638" strokeWidth="1" />
        <path d="M97 36 L98.8 31.5 L100.6 36 L105 37.8 L100.6 39.6 L98.8 44 L97 39.6 L92.5 37.8 Z" fill="#FDE047" stroke="#292638" strokeWidth="1" />
      </g>
    );
  }
  if (effectiveMood === 'surprised' || microPose === 'gasp_o') {
    return (
      <g className="echo-emote-pop" stroke="#292638" strokeWidth="1.8" strokeLinecap="round">
        <line x1="93" y1="27" x2="91" y2="35" />
        <circle cx="90.5" cy="39" r="1.1" fill="#292638" stroke="none" />
      </g>
    );
  }
  if (effectiveMood === 'sad') {
    return (
      <g className="echo-emote-pop">
        <path
          d="M93 30 C90.5 34.5 91.5 38 93.8 38 C96.1 38 97.1 34.5 94.6 30 Z"
          fill="#93C5FD"
          stroke="#292638"
          strokeWidth="1.2"
        />
        <path d="M21 72 Q25 69 22 66 Q19 63 23 60" fill="none" stroke="#FB7185" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        <path d="M16 74 Q20 71 17 68" fill="none" stroke="#FB7185" strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
      </g>
    );
  }
  if (effectiveMood === 'curious') {
    return (
      <g className="echo-emote-pop">
        <path d="M90 31 Q94 27 97 30.5 Q99 33 95 35 L95 36.5" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" />
        <circle cx="95" cy="39.5" r="1.2" fill="#7C3AED" />
      </g>
    );
  }
  return null;
}

export function EchoCreatureSvg({
  speciesId = 'lumi',
  customImageUrl = '',
  mood = 'curious',
  evolutionStage = 1,
  outfitId = null,
  accessoryId = null,
  animationId = null,
  size = 140,
  isReacting = false,
  isTalking = false,
  isTickled = false,
  isEvolving = false,
  feedingPhase = null,
  feedingIsDrink = false,
  pointerGaze = null,
  animated = true
}) {
  const [autoGaze, setAutoGaze] = useState({ x: 0, y: 0 });
  const [microPose, setMicroPose] = useState('base');
  const [mouthFrame, setMouthFrame] = useState(0);

  // Siklus mimik wajah hidup (kedip, lirik, wink, head-tilt, tersenyum lebar)
  useEffect(() => {
    if (!animated || customImageUrl) return undefined;
    let blinkTimeout;
    const posePool =
      mood === 'sad'
        ? ['base', 'pout', 'head_tilt', 'base']
        : mood === 'sleepy'
        ? ['base', 'yawn', 'base', 'head_tilt']
        : mood === 'excited' || mood === 'happy'
        ? ['base', 'smile_wide', 'wink', 'head_tilt']
        : ['base', 'head_tilt', 'wink', 'smile_wide', 'gasp_o'];

    const interval = setInterval(() => {
      // Lirik kanan/kiri/atas secara lembut bila pointer tidak sedang mengarahkan tatapan
      const randX = Number(((Math.random() - 0.5) * 4.2).toFixed(2));
      const randY = Number(((Math.random() - 0.5) * 2.4).toFixed(2));
      setAutoGaze({ x: randX, y: randY });

      // Kedip cepat lalu masuk ke ekspresi berikutnya
      setMicroPose('blink');
      blinkTimeout = setTimeout(() => {
        const nextPose = posePool[Math.floor(Math.random() * posePool.length)];
        setMicroPose(nextPose);
      }, 145);
    }, 2700);

    return () => {
      clearInterval(interval);
      if (blinkTimeout) clearTimeout(blinkTimeout);
    };
  }, [animated, customImageUrl, mood]);

  // Animasi gerak mulut (lip-sync) saat Echo berbicara, bereaksi, tertawa kegelian, atau mengunyah
  useEffect(() => {
    if (!animated || customImageUrl || (!isTalking && !isReacting && !isTickled && feedingPhase !== 'chewing')) {
      setMouthFrame(0);
      return undefined;
    }
    setMouthFrame(1);
    let step = 1;
    const id = setInterval(
      () => {
        step = (step + 1) % 3;
        setMouthFrame(step);
      },
      isTickled ? 105 : feedingPhase === 'chewing' ? 180 : 135
    );
    return () => clearInterval(id);
  }, [animated, customImageUrl, isTalking, isReacting, isTickled, feedingPhase]);

  if (customImageUrl) {
    return (
      <img
        src={customImageUrl}
        alt={speciesId}
        style={{ width: size, height: size, objectFit: 'contain' }}
        className={`echo-creature-svg is-evo-stage-${Math.max(1, Math.min(5, Math.round(Number(evolutionStage || 1))))} ${isEvolving ? 'is-evolving' : ''} ${isTickled ? 'is-tickled' : ''} ${isReacting ? 'is-reacting' : ''} ${feedingPhase === 'chewing' ? 'is-chewing' : ''} ${animationId ? 'has-special-anim' : ''}`}
      />
    );
  }

  const pal = SPECIES_PALETTES[speciesId] || SPECIES_PALETTES.lumi;
  const evoStage = clampNum(Math.round(Number(evolutionStage || 1)), 1, 5);
  const displayMood = isTickled ? 'tickled' : mood;
  const moodClass = `is-mood-${displayMood || 'curious'}`;
  const effectiveGaze = pointerGaze || autoGaze;
  const effectivePose = isTickled ? 'base' : feedingPhase ? 'base' : isReacting ? 'smile_wide' : microPose;
  const isCheering =
    isTickled ||
    Boolean(feedingPhase) ||
    isReacting ||
    (displayMood !== 'sad' && (isTalking || displayMood === 'happy' || displayMood === 'excited' || effectivePose === 'wink' || effectivePose === 'smile_wide'));
  const tiltDeg =
    isTickled
      ? -7
      : feedingPhase === 'approach'
      ? 6
      : feedingPhase === 'chewing'
      ? mouthFrame === 1
        ? -4.5
        : 4.5
      : feedingPhase === 'satisfied'
      ? -4
      : isReacting
      ? -6
      : displayMood === 'sad' && effectivePose === 'head_tilt'
      ? 4.5
      : effectivePose === 'head_tilt'
      ? 6
      : effectivePose === 'wink'
      ? -4.5
      : Number((effectiveGaze.x * 1.15).toFixed(2));
  const faceShiftX = Number((effectiveGaze.x * 0.6).toFixed(2));
  const faceShiftY = Number((effectiveGaze.y * 0.45).toFixed(2));

  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={`echo-creature-svg is-evo-stage-${evoStage} ${moodClass} ${isEvolving ? 'is-evolving' : ''} ${isTickled ? 'is-tickled' : ''} ${isReacting ? 'is-reacting' : ''} ${isTalking ? 'is-talking' : ''} ${feedingPhase === 'approach' ? 'is-feeding-approach' : ''} ${feedingPhase === 'chewing' ? 'is-chewing' : ''} ${feedingPhase === 'satisfied' ? 'is-feeding-satisfied' : ''} ${animationId ? 'has-special-anim' : ''}`}
      role="img"
      aria-label={`Ilustrasi Echo ${speciesId}`}
    >
      {/* Aura lembut di belakang Echo (semakin berpendar pada tahap evolusi lebih tinggi) */}
      <circle cx="60" cy="64" r={evoStage >= 2 ? 48 : 46} fill={pal.glow} opacity={evoStage >= 4 ? '0.62' : evoStage >= 2 ? '0.54' : '0.45'} />
      {evoStage >= 2 && (
        <circle cx="60" cy="64" r="52" fill="none" stroke={pal.ear} strokeWidth="1.2" strokeDasharray="3 5" opacity={evoStage >= 4 ? '0.55' : '0.32'} />
      )}
      {evoStage >= 5 && (
        <g className="echo-evo-orbit">
          <circle cx="60" cy="62" r="54" fill="none" stroke="#F59E0B" strokeWidth="1.4" strokeDasharray="4 6" opacity="0.65" />
          <path d="M12 62 L14.5 56.5 L17 62 L22.5 64.5 L17 67 L14.5 72.5 L12 67 L6.5 64.5 Z" fill="#FDE047" stroke="#292638" strokeWidth="0.9" />
          <path d="M105 56 L107 51.5 L109 56 L113.5 58 L109 60 L107 64.5 L105 60 L100.5 58 Z" fill="#FDE047" stroke="#292638" strokeWidth="0.9" />
        </g>
      )}
      {animationId === 'anim_starlight_twirl' && (
        <g className="echo-starlight-ring" stroke="#A78BFA" strokeWidth="1.5" fill="none" opacity="0.75">
          <circle cx="60" cy="62" r="51" strokeDasharray="5 6" />
          <path d="M14 40 L17 34 L20 40 L26 43 L20 46 L17 52 L14 46 L8 43 Z" fill="#FDE68A" stroke="none" />
          <path d="M98 78 L100 73 L102 78 L107 80 L102 82 L100 87 L98 82 L93 80 Z" fill="#A78BFA" stroke="none" />
        </g>
      )}

      <g className="echo-head-tilt-rig" style={{ transform: `rotate(${tiltDeg}deg)` }}>
        {/* Telinga & bentuk khas tiap spesies */}
        {speciesId === 'lumi' && (
          <g>
            <g className="echo-ear-left">
              <path d="M36 44 C22 20, 42 12, 49 35 Z" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
              <path d="M36 40 C28 26, 39 20, 44 33 Z" fill={pal.innerEar} opacity="0.9" />
            </g>
            <g className="echo-ear-right">
              <path d="M84 44 C98 20, 78 12, 71 35 Z" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
              <path d="M84 40 C92 26, 81 20, 76 33 Z" fill={pal.innerEar} opacity="0.9" />
            </g>
            <path d="M60 36 Q61 28 60 22" fill="none" stroke="#292638" strokeWidth="2" strokeLinecap="round" />
            <g className="echo-lumi-orb">
              <circle cx="60" cy="20" r="8.5" fill="#FEF08A" opacity="0.4" />
              <circle cx="60" cy="20" r="4.8" fill="#FDE047" stroke="#292638" strokeWidth="1.8" />
              <circle cx="58.5" cy="18.4" r="1.4" fill="#FFFDF9" />
            </g>
          </g>
        )}
        {speciesId === 'momo' && (
          <g>
            <ellipse cx="36" cy="40" rx="11" ry="13" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <ellipse cx="84" cy="40" rx="11" ry="13" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <circle cx="29" cy="78" r="9" fill={pal.body} stroke="#292638" strokeWidth="2" />
          </g>
        )}
        {speciesId === 'pipi' && (
          <g>
            <path d="M34 45 C16 28, 28 12, 46 33 Z" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <path d="M86 45 C104 28, 92 12, 74 33 Z" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <path d="M55 28 Q60 15 66 28" fill="none" stroke="#292638" strokeWidth="2.2" strokeLinecap="round" />
          </g>
        )}
        {speciesId === 'nox' && (
          <g>
            <path d="M27 55 C24 26, 48 16, 60 18 C72 16, 96 26, 93 55 C84 42, 36 42, 27 55 Z" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <polygon points="60,21 63,28 57,28" fill="#FDE68A" />
          </g>
        )}
        {speciesId === 'auri' && (
          <g>
            <path d="M34 48 C18 32, 22 18, 38 30" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <path d="M86 48 C102 32, 98 18, 82 30" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
            <path d="M52 24 A8 8 0 1 0 68 24 A6 6 0 1 1 52 24 Z" fill="#FDE68A" stroke="#292638" strokeWidth="1.6" />
          </g>
        )}

        {/* Jubah Starry Outfit */}
        {outfitId === 'outfit_starry_cape' && (
          <path
            d="M25 68 Q20 100 35 104 Q60 98 85 104 Q100 100 95 68 Q60 76 25 68 Z"
            fill="#8B5CF6"
            stroke="#292638"
            strokeWidth="2.2"
          />
        )}

        {/* Sayap Peri Evolusi (Tahap 3+) & Pita Ekor (Tahap 4+) */}
        {evoStage >= 3 && (
          <g className="echo-evo-wings">
            <path
              d={evoStage >= 4 ? 'M32 62 C8 38, 6 66, 28 74 Z' : 'M33 64 C14 48, 12 68, 30 74 Z'}
              fill={pal.innerEar}
              stroke="#292638"
              strokeWidth="1.9"
              opacity="0.92"
            />
            <path
              d={evoStage >= 4 ? 'M88 62 C112 38, 114 66, 92 74 Z' : 'M87 64 C106 48, 108 68, 90 74 Z'}
              fill={pal.innerEar}
              stroke="#292638"
              strokeWidth="1.9"
              opacity="0.92"
            />
            {evoStage >= 4 && (
              <>
                <path d="M31 74 C14 78, 16 94, 34 86 Z" fill={pal.glow} stroke="#292638" strokeWidth="1.6" opacity="0.88" />
                <path d="M89 74 C106 78, 104 94, 86 86 Z" fill={pal.glow} stroke="#292638" strokeWidth="1.6" opacity="0.88" />
              </>
            )}
          </g>
        )}
        {evoStage >= 4 && (
          <path
            d="M84 84 Q102 82 104 70 Q98 92 80 91 Z"
            fill={pal.ear}
            stroke="#292638"
            strokeWidth="1.8"
            opacity="0.9"
          />
        )}

        {/* Tubuh Utama */}
        <ellipse cx="60" cy="66" rx="32" ry="30" fill={pal.body} stroke="#292638" strokeWidth="2.4" />
        <ellipse cx="60" cy="74" rx="20" ry="17" fill={pal.belly} opacity="0.92" />
        {speciesId === 'lumi' && (
          <path d="M55 37 Q59 33 61 37 Q64 34 65 38" fill="none" stroke="#292638" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
        )}
        {/* Tanda / Permata Dada Evolusi */}
        {evoStage === 2 && (
          <polygon points="60,72 63.5,77 60,82 56.5,77" fill="#FDE68A" stroke="#292638" strokeWidth="1.4" />
        )}
        {evoStage === 3 && (
          <polygon points="60,71 65,77 60,84 55,77" fill={pal.ear} stroke="#292638" strokeWidth="1.5" />
        )}
        {evoStage >= 4 && (
          <g>
            <circle cx="60" cy="77.5" r="5.8" fill="#FEF08A" opacity="0.55" />
            <path d="M60 71.5 L62 75.8 L66.5 77.5 L62 79.2 L60 83.5 L58 79.2 L53.5 77.5 L58 75.8 Z" fill="#FDE047" stroke="#292638" strokeWidth="1.3" />
          </g>
        )}

        {/* Tangan & Kaki kecil */}
        <g className={`echo-paw-left ${isCheering ? 'is-waving' : ''}`}>
          <ellipse
            cx={isCheering ? 29 : 31}
            cy={isCheering ? 65 : 72}
            rx="7"
            ry="5.5"
            transform={isCheering ? 'rotate(24 29 65)' : 'rotate(-18 31 72)'}
            fill={pal.body}
            stroke="#292638"
            strokeWidth="2.2"
          />
        </g>
        <g className={`echo-paw-right ${isCheering ? 'is-waving' : ''}`}>
          <ellipse
            cx={isCheering ? 91 : 89}
            cy={isCheering ? 65 : 72}
            rx="7"
            ry="5.5"
            transform={isCheering ? 'rotate(-24 91 65)' : 'rotate(18 89 72)'}
            fill={pal.body}
            stroke="#292638"
            strokeWidth="2.2"
          />
        </g>
        <ellipse cx="47" cy="95" rx="7" ry="4.5" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />
        <ellipse cx="73" cy="95" rx="7" ry="4.5" fill={pal.ear} stroke="#292638" strokeWidth="2.2" />

        {/* Syal Meadow Ribbon */}
        {outfitId === 'outfit_meadow_scarf' && (
          <g>
            <path d="M34 70 Q60 80 86 70 Q88 78 60 85 Q32 78 34 70 Z" fill="#FDBA9A" stroke="#292638" strokeWidth="2" />
            <path d="M70 76 L79 92 L69 90 L64 78 Z" fill="#FB923C" stroke="#292638" strokeWidth="1.8" />
          </g>
        )}

        {/* Mimik Wajah dengan parallax 2.5D mengikuti tatapan */}
        <g className="echo-face-rig" style={{ transform: `translate(${faceShiftX}px, ${faceShiftY}px)` }}>
          <g className={`echo-blush-live ${isCheering ? 'is-bright' : ''} ${feedingPhase === 'chewing' ? 'is-chewing' : ''}`} opacity={isCheering ? '0.9' : '0.72'}>
            <ellipse cx="36.5" cy="62.5" rx="6" ry="3.4" fill={pal.cheek} />
            <ellipse cx="83.5" cy="62.5" rx="6" ry="3.4" fill={pal.cheek} />
            <g stroke="#FB7185" strokeWidth="1.1" strokeLinecap="round" opacity="0.65">
              <line x1="34" y1="63.5" x2="35.6" y2="61.3" />
              <line x1="37.2" y1="63.5" x2="38.8" y2="61.3" />
              <line x1="81.2" y1="63.5" x2="82.8" y2="61.3" />
              <line x1="84.4" y1="63.5" x2="86" y2="61.3" />
            </g>
          </g>
          {renderMoodEyebrows(displayMood, effectivePose, isReacting, isTalking)}
          {renderMoodEyes(displayMood, speciesId, { isReacting, microPose: effectivePose, gaze: effectiveGaze, feedingPhase })}
          {renderMoodMouth(displayMood, { isReacting, isTalking, microPose: effectivePose, mouthFrame, feedingPhase, feedingIsDrink })}
        </g>

        {renderMoodAccents(displayMood, effectivePose, isReacting, { feedingPhase, feedingIsDrink })}

        {/* Mahkota Bintang Evolusi Puncak (Tahap 5) */}
        {evoStage >= 5 && (
          <g transform="translate(46, 7)">
            <path d="M4 11 Q14 4 24 11" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
            <path d="M14 0 L16 4.5 L20.5 6.2 L16 7.9 L14 12.2 L12 7.9 L7.5 6.2 L12 4.5 Z" fill="#FDE047" stroke="#292638" strokeWidth="1.2" />
          </g>
        )}
        {/* Aksesori Kepala */}
        {accessoryId === 'acc_sprout_clip' && (
          <g transform="translate(54, 21)">
            <path d="M6 16 Q6 6 2 2" fill="none" stroke="#15803D" strokeWidth="2.2" strokeLinecap="round" />
            <ellipse cx="2" cy="4" rx="6" ry="3.5" transform="rotate(-25 2 4)" fill="#86C9A3" stroke="#292638" strokeWidth="1.6" />
            <ellipse cx="11" cy="6" rx="5.5" ry="3.2" transform="rotate(25 11 6)" fill="#4ADE80" stroke="#292638" strokeWidth="1.6" />
          </g>
        )}
        {accessoryId === 'acc_moon_crown' && (
          <g transform="translate(46, 12)">
            <ellipse cx="14" cy="12" rx="14" ry="4.5" fill="none" stroke="#F59E0B" strokeWidth="2.4" />
            <circle cx="14" cy="7" r="3" fill="#FDE68A" stroke="#292638" strokeWidth="1.4" />
          </g>
        )}
      </g>
    </svg>
  );
}

export function EchoFoodItemSvg({ itemId = 'meat', size = 28 }) {
  if (itemId === 'meat') {
    return (
      <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
        <path d="M27 25 L34 32" stroke="#FFF8EF" strokeWidth="5.5" strokeLinecap="round" />
        <circle cx="34.5" cy="30.5" r="2.7" fill="#FFF8EF" stroke="#292638" strokeWidth="1.5" />
        <circle cx="31.5" cy="33.5" r="2.7" fill="#FFF8EF" stroke="#292638" strokeWidth="1.5" />
        <path
          d="M9 12 C14 6, 26 7, 30 14 C34 20, 29 29, 21 29 C13 29, 5 20, 9 12 Z"
          fill="#FB923C"
          stroke="#292638"
          strokeWidth="2.1"
        />
        <ellipse cx="17" cy="17" rx="5.5" ry="4" transform="rotate(-24 17 17)" fill="#FDBA74" />
        <circle cx="21" cy="14" r="2.2" fill="#FFF8EF" opacity="0.85" />
      </svg>
    );
  }
  if (itemId === 'rice') {
    return (
      <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
        <path d="M16 9 Q15 6 17 4 M24 9 Q23 6 25 4" stroke="#CBD5E1" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        <path d="M8 21 C8 12, 32 12, 32 21 Z" fill="#FFFDF9" stroke="#292638" strokeWidth="2.1" />
        <circle cx="15" cy="17" r="1.1" fill="#E2E8F0" />
        <circle cx="21" cy="15.5" r="1.1" fill="#E2E8F0" />
        <circle cx="25.5" cy="18" r="1.1" fill="#E2E8F0" />
        <path d="M6 21 H34 C33 30, 27 33, 20 33 C13 33, 7 30, 6 21 Z" fill="#A78BFA" stroke="#292638" strokeWidth="2.1" />
        <path d="M10 25 H30" stroke="#DDD6FE" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (itemId === 'veggie') {
    return (
      <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
        <path d="M16 23 L14 33 L21 33 L20 23 Z" fill="#86EFAC" stroke="#292638" strokeWidth="1.9" strokeLinejoin="round" />
        <circle cx="12.5" cy="17.5" r="6" fill="#4ADE80" stroke="#292638" strokeWidth="1.9" />
        <circle cx="22.5" cy="17.5" r="6" fill="#22C55E" stroke="#292638" strokeWidth="1.9" />
        <circle cx="17.5" cy="12" r="6.2" fill="#4ADE80" stroke="#292638" strokeWidth="1.9" />
        <circle cx="28.5" cy="26.5" r="5.5" fill="#FB923C" stroke="#292638" strokeWidth="1.9" />
        <circle cx="28.5" cy="26.5" r="2.1" fill="#FED7AA" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <path d="M10 9 L12.5 33 C12.8 34.5 27.2 34.5 27.5 33 L30 9 Z" fill="#E0F2FE" stroke="#292638" strokeWidth="2.1" strokeLinejoin="round" />
      <path d="M11.3 18 Q20 15.5 28.7 18 L27.5 32.5 C27 33.8 13 33.8 12.5 32.5 Z" fill="#60A5FA" opacity="0.85" />
      <ellipse cx="20" cy="9" rx="10" ry="2.6" fill="#BAE6FD" stroke="#292638" strokeWidth="1.8" />
      <circle cx="16.5" cy="24" r="1.8" fill="#FFFDF9" opacity="0.85" />
      <circle cx="22.5" cy="27.5" r="1.3" fill="#FFFDF9" opacity="0.8" />
    </svg>
  );
}

function EchoFeedingPropSvg({ itemId = 'meat', phase = 'approach' }) {
  if (itemId === 'water') {
    return (
      <div className="echo-feeding-drink-wrap">
        <EchoFoodItemSvg itemId="water" size={46} />
        {phase === 'chewing' && (
          <svg viewBox="0 0 36 32" width="36" height="32" className="echo-sip-drops" aria-hidden="true">
            <circle cx="14" cy="10" r="2.6" fill="#60A5FA" stroke="#292638" strokeWidth="1.1" />
            <circle cx="8" cy="18" r="2.2" fill="#BAE6FD" stroke="#292638" strokeWidth="1" />
            <circle cx="4" cy="25" r="1.8" fill="#60A5FA" stroke="#292638" strokeWidth="0.9" />
          </svg>
        )}
      </div>
    );
  }

  return (
    <div className="echo-feeding-spoon-wrap">
      {phase === 'approach' && (
        <div className="echo-spoon-food">
          <EchoFoodItemSvg itemId={itemId} size={32} />
        </div>
      )}
      <svg viewBox="0 0 84 40" width="88" height="42" className="echo-wooden-spoon-svg" aria-hidden="true">
        <path
          d="M32 21 L76 11 C79.5 10.2 81.2 14.8 77.6 16.2 L33 26.5 Z"
          fill="#D97706"
          stroke="#292638"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <ellipse cx="21" cy="24" rx="16" ry="9.5" transform="rotate(-10 21 24)" fill="#F59E0B" stroke="#292638" strokeWidth="2.2" />
        <ellipse cx="20.5" cy="23.2" rx="11" ry="5.5" transform="rotate(-10 20.5 23.2)" fill="#FDE68A" opacity="0.65" />
      </svg>
    </div>
  );
}

function EchoToyBallSvg() {
  return (
    <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
      <circle cx="20" cy="20" r="16" fill="#FFF8EF" stroke="#292638" strokeWidth="2.2" />
      <path d="M20 4 A16 16 0 0 1 35 26 Q24 22 14 26 A16 16 0 0 1 20 4 Z" fill="#A78BFA" opacity="0.85" />
      <path d="M5 24 Q16 18 35 24 A16 16 0 0 1 5 24 Z" fill="#FDBA9A" opacity="0.92" />
      <circle cx="20" cy="20" r="16" fill="none" stroke="#292638" strokeWidth="2.2" />
      <circle cx="14" cy="13" r="3" fill="#FFFFFF" opacity="0.8" />
    </svg>
  );
}

const clampNum = (v, min, max) => Math.max(min, Math.min(max, v));

export function EchoHabitatScene({
  habitatId = 'cozy_garden',
  customizations = {},
  companion,
  mood = 'curious',
  isReacting = false,
  isTalking = false,
  isEvolving = false,
  feedingItem = null,
  feedingSeq = 0,
  speechBubble = '',
  topOverlay = null,
  isFullscreenRoom = false,
  enableToyBall = false,
  soundEnabled = true,
  onBallToss,
  onTickleEcho,
  onTapEcho
}) {
  const sceneRef = useRef(null);
  const [pointerGaze, setPointerGaze] = useState(null);
  const [isTickled, setIsTickled] = useState(false);
  const [tickleSpot, setTickleSpot] = useState(null);
  const [feedingPhase, setFeedingPhase] = useState(null);
  const [ball, setBall] = useState({
    active: false,
    resting: false,
    justTossed: false,
    dragging: false,
    x: 24,
    y: 84,
    rot: 0
  });
  const ballPhysRef = useRef({ x: 24, y: 84, vx: 0, vy: 0, rot: 0, active: false, moving: false });
  const dragRef = useRef({ dragging: false, pointerId: null, startX: 0, startY: 0, movedDist: 0, samples: [] });
  const rubRef = useRef({ active: false, pointerId: null, lastX: 0, lastY: 0, lastDirX: 0, dist: 0, strokes: 0, lastMoveAt: 0, didRub: false, lastCallbackAt: 0 });
  const rafRef = useRef(null);
  const tossTimerRef = useRef(null);
  const tickleTimerRef = useRef(null);
  const feedPhaseTimersRef = useRef([]);

  const clientToScenePct = (clientX, clientY) => {
    const el = sceneRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clampNum(((clientX - rect.left) / rect.width) * 100, 8, 92),
      y: clampNum(((clientY - rect.top) / rect.height) * 100, 14, 85)
    };
  };

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (tossTimerRef.current) clearTimeout(tossTimerRef.current);
      if (tickleTimerRef.current) clearTimeout(tickleTimerRef.current);
      feedPhaseTimersRef.current.forEach(id => clearTimeout(id));
      feedPhaseTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    feedPhaseTimersRef.current.forEach(id => clearTimeout(id));
    feedPhaseTimersRef.current = [];
    if (!feedingItem) {
      setFeedingPhase(null);
      return undefined;
    }
    setFeedingPhase('approach');
    const tChew = setTimeout(() => {
      setFeedingPhase('chewing');
      if (soundEnabled) sound.playStep?.(0);
    }, 680);
    const tMunch2 = setTimeout(() => {
      if (soundEnabled) sound.playStep?.(0);
    }, 1120);
    const tMunch3 = setTimeout(() => {
      if (soundEnabled) sound.playStep?.(0);
    }, 1560);
    const tSatisfied = setTimeout(() => {
      setFeedingPhase('satisfied');
      if (soundEnabled) sound.playHop?.();
    }, 2000);
    feedPhaseTimersRef.current = [tChew, tMunch2, tMunch3, tSatisfied];
    return () => {
      feedPhaseTimersRef.current.forEach(id => clearTimeout(id));
      feedPhaseTimersRef.current = [];
    };
  }, [feedingItem, feedingSeq, soundEnabled]);

  const stepPhysics = () => {
    const p = ballPhysRef.current;
    if (!p.active || !p.moving) {
      rafRef.current = null;
      return;
    }

    p.x += p.vx;
    p.vy += 0.095;
    p.y += p.vy;
    p.rot = (p.rot + p.vx * 8.5) % 360;

    // Pantul dinding kiri / kanan & langit-langit ruangan
    if (p.x <= 8) {
      p.x = 8;
      p.vx = Math.abs(p.vx) * 0.82;
    } else if (p.x >= 92) {
      p.x = 92;
      p.vx = -Math.abs(p.vx) * 0.82;
    }
    if (p.y <= 14) {
      p.y = 14;
      p.vy = Math.abs(p.vy) * 0.72;
    }

    // Pantul lantai taman (y = 85%)
    const floorY = 85;
    if (p.y >= floorY) {
      p.y = floorY;
      if (Math.abs(p.vy) > 0.34) {
        p.vy = -p.vy * 0.66;
        p.vx *= 0.9;
        if (soundEnabled) sound.playStep?.(0);
      } else {
        p.vy = 0;
        p.vx *= 0.94;
        if (Math.abs(p.vx) < 0.04) {
          p.vx = 0;
          p.moving = false;
        }
      }
    }

    setBall(prev => ({
      ...prev,
      active: true,
      resting: !p.moving,
      x: Number(p.x.toFixed(2)),
      y: Number(p.y.toFixed(2)),
      rot: Math.round(p.rot)
    }));

    if (p.moving) {
      rafRef.current = requestAnimationFrame(stepPhysics);
    } else {
      rafRef.current = null;
    }
  };

  const throwBallRandomly = e => {
    if (e) e.stopPropagation();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (tossTimerRef.current) clearTimeout(tossTimerRef.current);

    const p = ballPhysRef.current;
    const startX = p.active ? p.x : Math.random() < 0.5 ? 20 : 80;
    const startY = p.active ? p.y : 78;
    const dir = startX > 50 ? -1 : 1;
    const speedX = (0.45 + Math.random() * 0.65) * (Math.random() < 0.75 ? dir : -dir);
    const speedY = -(1.95 + Math.random() * 0.85);

    ballPhysRef.current = {
      x: startX,
      y: startY,
      vx: speedX,
      vy: speedY,
      rot: p.rot || 0,
      active: true,
      moving: true
    };

    setBall({
      active: true,
      resting: false,
      justTossed: true,
      dragging: false,
      x: startX,
      y: startY,
      rot: ballPhysRef.current.rot
    });

    if (soundEnabled) sound.playHop?.() || sound.playClick?.();
    onBallToss?.();

    tossTimerRef.current = setTimeout(() => {
      setBall(prev => ({ ...prev, justTossed: false }));
    }, 800);

    rafRef.current = requestAnimationFrame(stepPhysics);
  };

  const stowBall = e => {
    if (e) e.stopPropagation();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    dragRef.current = { dragging: false, pointerId: null, startX: 0, startY: 0, movedDist: 0, samples: [] };
    ballPhysRef.current = { x: 24, y: 84, vx: 0, vy: 0, rot: 0, active: false, moving: false };
    setBall({ active: false, resting: false, justTossed: false, dragging: false, x: 24, y: 84, rot: 0 });
  };

  const handleBallPointerDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Abaikan jika browser menolak pointer capture
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (tossTimerRef.current) {
      clearTimeout(tossTimerRef.current);
      tossTimerRef.current = null;
    }

    const pos = clientToScenePct(e.clientX, e.clientY) || {
      x: ballPhysRef.current.x,
      y: ballPhysRef.current.y
    };
    ballPhysRef.current = {
      ...ballPhysRef.current,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      active: true,
      moving: false
    };
    dragRef.current = {
      dragging: true,
      pointerId: e.pointerId,
      startX: pos.x,
      startY: pos.y,
      movedDist: 0,
      samples: [{ x: pos.x, y: pos.y, t: performance.now() }]
    };

    setBall(prev => ({
      ...prev,
      active: true,
      resting: false,
      justTossed: false,
      dragging: true,
      x: Number(pos.x.toFixed(2)),
      y: Number(pos.y.toFixed(2))
    }));
  };

  const handleBallPointerMove = e => {
    if (!dragRef.current.dragging || dragRef.current.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const pos = clientToScenePct(e.clientX, e.clientY);
    if (!pos) return;

    const dx = pos.x - ballPhysRef.current.x;
    const dy = pos.y - ballPhysRef.current.y;
    const now = performance.now();

    dragRef.current.movedDist += Math.hypot(dx, dy);
    const nextSamples = [...dragRef.current.samples, { x: pos.x, y: pos.y, t: now }].filter(
      (s, idx, arr) => now - s.t <= 120 || idx >= arr.length - 2
    );
    dragRef.current.samples = nextSamples;

    ballPhysRef.current.x = pos.x;
    ballPhysRef.current.y = pos.y;
    ballPhysRef.current.rot = (ballPhysRef.current.rot + dx * 6) % 360;

    setBall(prev => ({
      ...prev,
      active: true,
      resting: false,
      dragging: true,
      x: Number(pos.x.toFixed(2)),
      y: Number(pos.y.toFixed(2)),
      rot: Math.round(ballPhysRef.current.rot)
    }));
  };

  const handleBallPointerUp = e => {
    if (!dragRef.current.dragging || dragRef.current.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Abaikan jika pointer capture sudah dilepas
    }

    const drag = dragRef.current;
    dragRef.current = { dragging: false, pointerId: null, startX: 0, startY: 0, movedDist: 0, samples: [] };

    if (drag.movedDist < 2.2 && e.type !== 'pointercancel') {
      throwBallRandomly();
      return;
    }

    const now = performance.now();
    const last = drag.samples[drag.samples.length - 1];
    const first = drag.samples[0];
    let vx = 0;
    let vy = 0.05;

    if (last && first && now - last.t <= 110) {
      const dt = Math.max(16, last.t - first.t);
      vx = clampNum(((last.x - first.x) / dt) * 16.6 * 1.15, -3.4, 3.4);
      vy = clampNum(((last.y - first.y) / dt) * 16.6 * 1.15, -3.6, 2.8);
    }

    const speed = Math.hypot(vx, vy);
    const aboveFloor = ballPhysRef.current.y < 84.5;
    const shouldMove = aboveFloor || speed > 0.12;
    const wasFlung = speed > 0.55;

    ballPhysRef.current = {
      ...ballPhysRef.current,
      vx: shouldMove ? vx : 0,
      vy: shouldMove ? vy : 0,
      active: true,
      moving: shouldMove
    };

    setBall(prev => ({
      ...prev,
      active: true,
      dragging: false,
      resting: !shouldMove,
      justTossed: wasFlung
    }));

    if (wasFlung) {
      if (soundEnabled) sound.playHop?.() || sound.playClick?.();
      onBallToss?.();
      tossTimerRef.current = setTimeout(() => {
        setBall(prev => ({ ...prev, justTossed: false }));
      }, 800);
    }

    if (shouldMove) {
      rafRef.current = requestAnimationFrame(stepPhysics);
    }
  };

  const handlePointerMove = e => {
    const el = sceneRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.6) * 2;
    setPointerGaze({
      x: clampNum(Number((nx * 2.6).toFixed(2)), -2.6, 2.6),
      y: clampNum(Number((ny * 1.8).toFixed(2)), -1.8, 1.8)
    });
  };

  const handlePointerLeave = () => {
    setPointerGaze(null);
  };

  const triggerTicklePulse = (relX, relY) => {
    setIsTickled(true);
    setTickleSpot({
      x: clampNum(relX * 100, 18, 82),
      y: clampNum(relY * 100, 32, 82)
    });
    if (tickleTimerRef.current) clearTimeout(tickleTimerRef.current);
    tickleTimerRef.current = setTimeout(() => {
      setIsTickled(false);
      setTickleSpot(null);
    }, 1200);

    const now = performance.now();
    if (now - rubRef.current.lastCallbackAt > 1350) {
      rubRef.current.lastCallbackAt = now;
      if (soundEnabled) sound.playHop?.() || sound.playClick?.();
      onTickleEcho?.();
    }
  };

  const handleEchoPointerDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Abaikan jika browser menolak pointer capture
    }
    rubRef.current = {
      ...rubRef.current,
      active: true,
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      lastDirX: 0,
      dist: 0,
      strokes: 0,
      lastMoveAt: performance.now(),
      didRub: false
    };
  };

  const handleEchoPointerMove = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const now = performance.now();
    const dx = rubRef.current.lastX ? e.clientX - rubRef.current.lastX : 0;
    const dy = rubRef.current.lastY ? e.clientY - rubRef.current.lastY : 0;
    const stepDist = Math.hypot(dx, dy);

    const inBodyZone = relX >= 0.14 && relX <= 0.86 && relY >= 0.3 && relY <= 0.88;
    const inBellyZone = relX >= 0.2 && relX <= 0.8 && relY >= 0.4 && relY <= 0.84;

    if (rubRef.current.active && rubRef.current.pointerId === e.pointerId) {
      if (inBodyZone && stepDist > 0) {
        rubRef.current.dist += stepDist;
        if (rubRef.current.dist >= 16) {
          rubRef.current.didRub = true;
          triggerTicklePulse(relX, relY);
        }
      }
    } else if (e.pointerType === 'mouse' && !rubRef.current.active && e.buttons === 0 && inBellyZone) {
      if (now - rubRef.current.lastMoveAt > 420) {
        rubRef.current.dist = 0;
        rubRef.current.strokes = 0;
        rubRef.current.lastDirX = 0;
      }
      rubRef.current.dist += stepDist;
      const dirX = Math.abs(dx) >= 2 ? Math.sign(dx) : 0;
      if (dirX !== 0 && rubRef.current.lastDirX !== 0 && dirX !== rubRef.current.lastDirX) {
        rubRef.current.strokes += 1;
      }
      if (dirX !== 0) rubRef.current.lastDirX = dirX;
      if (rubRef.current.strokes >= 2 && rubRef.current.dist >= 42) {
        triggerTicklePulse(relX, relY);
      }
    }

    rubRef.current.lastX = e.clientX;
    rubRef.current.lastY = e.clientY;
    rubRef.current.lastMoveAt = now;
  };

  const handleEchoPointerUp = e => {
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Abaikan jika pointer capture sudah dilepas
    }
    rubRef.current.active = false;
    rubRef.current.pointerId = null;
  };

  const handleEchoClick = e => {
    if (rubRef.current.didRub) {
      rubRef.current.didRub = false;
      return;
    }
    onTapEcho?.(e);
  };

  // Saat bola aktif, Echo senang & menatap/condong mengikuti arah bola di dalam ruangan
  const bodyShiftPct = ball.active ? clampNum((ball.x - 50) * 0.14, -7, 7) : 0;
  const bodyShiftPx = ball.active
    ? clampNum((ball.x - 50) * (isFullscreenRoom ? 1.05 : 0.72), isFullscreenRoom ? -46 : -28, isFullscreenRoom ? 46 : 28)
    : 0;
  const ballGaze = ball.active
    ? {
        x: clampNum(Number(((ball.x - (50 + bodyShiftPct)) / 12.5).toFixed(2)), -2.8, 2.8),
        y: clampNum(Number(((ball.y - 62) / 14).toFixed(2)), -2.2, 1.8)
      }
    : null;
  const foodGaze =
    feedingPhase === 'approach'
      ? { x: 2.1, y: 0.7 }
      : feedingPhase === 'chewing'
      ? { x: 0, y: 0.3 }
      : feedingPhase === 'satisfied'
      ? { x: 0, y: -0.4 }
      : null;
  const activeMood = ball.active ? (ball.dragging || !ball.resting ? 'excited' : 'happy') : isEvolving ? 'excited' : feedingItem ? 'happy' : mood;
  const baseCreatureSize = isFullscreenRoom ? 250 : 185;
  const creatureSize = Math.round(baseCreatureSize * clampNum(Number(companion?.growthScale || 0.84), 0.82, 1.24));
  const shadowScale = ball.active ? clampNum(1.05 - ((85 - ball.y) / 110), 0.45, 1.05) : 1;

  const isMoonlight = habitatId === 'moonlight_sanctuary';
  const hasLamp = customizations?.lightingItemId === 'dec_garden_lamp' || customizations?.lightingItemId === 'crafted_moon_lamp';
  const isMoonLamp = customizations?.lightingItemId === 'crafted_moon_lamp';
  const hasChair = customizations?.furnitureItemId === 'dec_wooden_chair';
  const hasFlower = customizations?.plantItemId === 'dec_simple_flower';
  const hasArch = customizations?.decorationItemId === 'crafted_forest_arch';
  const hasFireflies = customizations?.weatherItemId === 'dec_firefly_breeze';

  return (
    <div
      ref={sceneRef}
      className={`echo-scene ${isMoonlight ? 'is-moonlight' : 'is-garden'} ${isFullscreenRoom ? 'is-fullscreen-room' : ''}`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <svg viewBox="0 0 640 320" className="echo-scene__bg" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="echoSkyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={isMoonlight ? '#312E81' : '#DBEAFE'} />
            <stop offset="65%" stopColor={isMoonlight ? '#4C1D95' : '#FFF8EF'} />
            <stop offset="100%" stopColor={isMoonlight ? '#3B0764' : '#FEF3C7'} />
          </linearGradient>
        </defs>
        <rect width="640" height="320" fill="url(#echoSkyGrad)" />

        {/* Benda langit */}
        {isMoonlight ? (
          <g>
            <circle cx="520" cy="68" r="32" fill="#FEF3C7" opacity="0.95" />
            <circle cx="534" cy="62" r="26" fill="#312E81" />
            <circle cx="110" cy="54" r="2.2" fill="#FFF8EF" />
            <circle cx="195" cy="82" r="1.8" fill="#FDE68A" />
            <circle cx="315" cy="46" r="2.4" fill="#FFF8EF" />
            <circle cx="420" cy="74" r="1.8" fill="#FFF8EF" />
          </g>
        ) : (
          <g>
            <circle cx="530" cy="70" r="34" fill="#FDBA9A" opacity="0.55" />
            <ellipse cx="145" cy="68" rx="46" ry="18" fill="#FFFFFF" opacity="0.75" />
            <ellipse cx="176" cy="62" rx="34" ry="15" fill="#FFFFFF" opacity="0.82" />
            <ellipse cx="425" cy="86" rx="40" ry="14" fill="#FFFFFF" opacity="0.65" />
          </g>
        )}

        {/* Bukit lembut & daratan taman */}
        <path
          d="M0 220 Q160 172 340 214 T640 202 L640 320 L0 320 Z"
          fill={isMoonlight ? '#3F6212' : '#BBF7D0'}
          opacity={isMoonlight ? '0.45' : '0.65'}
        />
        <path
          d="M0 240 Q220 206 430 238 T640 232 L640 320 L0 320 Z"
          fill={isMoonlight ? '#1E293B' : '#86C9A3'}
          opacity={isMoonlight ? '0.78' : '0.75'}
        />

        {/* Forest Arch Decoration */}
        {hasArch && (
          <g transform="translate(215, 90)">
            <path d="M10 155 Q15 25 105 22 Q195 25 200 155" fill="none" stroke="#78350F" strokeWidth="9" strokeLinecap="round" />
            <circle cx="45" cy="48" r="14" fill="#4ADE80" opacity="0.85" />
            <circle cx="105" cy="24" r="16" fill="#86C9A3" opacity="0.9" />
            <circle cx="165" cy="48" r="14" fill="#4ADE80" opacity="0.85" />
            <circle cx="105" cy="24" r="5" fill="#FDE68A" />
          </g>
        )}

        {/* Kolam tenang di Moonlight Sanctuary */}
        {isMoonlight && (
          <ellipse cx="490" cy="272" rx="95" ry="24" fill="#93C5FD" opacity="0.35" stroke="#BAE6FD" strokeWidth="2" />
        )}

        {/* Bangku Kayu */}
        {hasChair && (
          <g transform="translate(86, 206)">
            <rect x="6" y="22" width="76" height="10" rx="4" fill="#D97706" stroke="#292638" strokeWidth="2" />
            <rect x="12" y="4" width="64" height="14" rx="4" fill="#F59E0B" stroke="#292638" strokeWidth="2" />
            <rect x="14" y="32" width="8" height="22" rx="2" fill="#92400E" />
            <rect x="68" y="32" width="8" height="22" rx="2" fill="#92400E" />
          </g>
        )}

        {/* Lampu Taman / Moon Lamp */}
        {hasLamp && (
          <g transform="translate(490, 146)">
            <rect x="18" y="36" width="6" height="72" rx="3" fill="#475569" />
            <ellipse cx="21" cy="28" rx="18" ry="18" fill={isMoonLamp ? '#BAE6FD' : '#FDE68A'} opacity="0.38" />
            <circle cx="21" cy="28" r="11" fill={isMoonLamp ? '#E0F2FE' : '#FEF08A'} stroke="#292638" strokeWidth="2" />
          </g>
        )}

        {/* Rumpun Bunga Sederhana */}
        {hasFlower && (
          <g transform="translate(155, 248)">
            <path d="M12 30 Q10 15 6 10 M24 30 Q26 14 30 12 M38 30 Q38 18 42 15" stroke="#15803D" strokeWidth="2.5" fill="none" />
            <circle cx="6" cy="9" r="7" fill="#FDBA9A" stroke="#292638" strokeWidth="1.6" />
            <circle cx="6" cy="9" r="2.5" fill="#FEF08A" />
            <circle cx="30" cy="11" r="7.5" fill="#DDD6FE" stroke="#292638" strokeWidth="1.6" />
            <circle cx="30" cy="11" r="2.5" fill="#FEF08A" />
            <circle cx="42" cy="15" r="6" fill="#FDE68A" stroke="#292638" strokeWidth="1.6" />
          </g>
        )}

        {/* Kunang-kunang hangat */}
        {(hasFireflies || isMoonlight) && (
          <g className="echo-fireflies" fill="#FEF08A">
            <circle cx="140" cy="140" r="3.2" opacity="0.8" />
            <circle cx="260" cy="105" r="2.6" opacity="0.7" />
            <circle cx="390" cy="135" r="3.4" opacity="0.85" />
            <circle cx="470" cy="185" r="2.5" opacity="0.75" />
            <circle cx="205" cy="195" r="2.8" opacity="0.7" />
          </g>
        )}
      </svg>

      {topOverlay ? (
        <div className="echo-scene-hud-top">
          {topOverlay}
          {speechBubble && (
            <div className="echo-speech-bubble is-stacked" role="status" aria-live="polite">
              <span>{speechBubble}</span>
            </div>
          )}
        </div>
      ) : (
        speechBubble && (
          <div className="echo-speech-bubble" role="status" aria-live="polite">
            <span>{speechBubble}</span>
          </div>
        )
      )}

      <button
        type="button"
        className="echo-companion-stage-btn"
        style={bodyShiftPx ? { transform: `translateX(${bodyShiftPx}px)` } : undefined}
        onClick={handleEchoClick}
        onPointerDown={handleEchoPointerDown}
        onPointerMove={handleEchoPointerMove}
        onPointerUp={handleEchoPointerUp}
        onPointerCancel={handleEchoPointerUp}
        aria-label={`Sapa atau usap perut ${companion?.name || 'Echo'}`}
      >
        {isEvolving && <div className="echo-evolve-burst" aria-hidden="true" />}
        <div className="echo-creature-stage-wrap">
          <EchoCreatureSvg
            speciesId={companion?.speciesId || 'lumi'}
            customImageUrl={companion?.species?.customImageUrl}
            mood={activeMood}
            evolutionStage={companion?.evolutionStage || 1}
            outfitId={companion?.equippedOutfitId}
            accessoryId={companion?.equippedAccessoryId}
            animationId={companion?.equippedAnimationId}
            size={creatureSize}
            isReacting={isReacting || ball.justTossed}
            isTalking={isTalking}
            isTickled={isTickled}
            isEvolving={isEvolving}
            feedingPhase={feedingPhase}
            feedingIsDrink={feedingItem === 'water'}
            pointerGaze={ballGaze || foodGaze || pointerGaze}
          />
          {feedingItem && (feedingPhase === 'approach' || feedingPhase === 'chewing') && (
            <div
              key={`${feedingItem}-${feedingSeq}-${feedingPhase}`}
              className={`echo-feeding-prop ${feedingItem === 'water' ? 'is-drink' : 'is-spoon'} is-${feedingPhase}`}
              aria-hidden="true"
            >
              <EchoFeedingPropSvg itemId={feedingItem} phase={feedingPhase} />
            </div>
          )}
        </div>
        {isTickled && tickleSpot && (
          <span className="echo-tickle-spot" style={{ left: `${tickleSpot.x}%`, top: `${tickleSpot.y}%` }} aria-hidden="true">
            ✦
          </span>
        )}
        {!ball.active && (
          <span className="echo-tap-hint">
            <span className="echo-hide-mobile">Ketuk atau usap perut {companion?.name || 'Echo'}</span>
            <span className="echo-show-mobile">Ketuk / usap perut</span>
          </span>
        )}
      </button>

      {enableToyBall && ball.active && (
        <>
          <div
            className="echo-toy-ball-shadow"
            style={{
              left: `${ball.x}%`,
              transform: `translate(-50%, -50%) scale(${shadowScale})`,
              opacity: clampNum(shadowScale * 0.35, 0.12, 0.38)
            }}
            aria-hidden="true"
          />
          <button
            type="button"
            className={`echo-toy-ball ${ball.dragging ? 'is-dragging' : ''}`}
            style={{ left: `${ball.x}%`, top: `${ball.y}%` }}
            onPointerDown={handleBallPointerDown}
            onPointerMove={handleBallPointerMove}
            onPointerUp={handleBallPointerUp}
            onPointerCancel={handleBallPointerUp}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                throwBallRandomly(e);
              }
            }}
            title="Seret atau swipe untuk melempar bola, atau ketuk untuk lempar acak!"
            aria-label="Seret, swipe, atau ketuk bola mainan Echo"
          >
            <span style={{ display: 'inline-flex', transform: `rotate(${ball.rot}deg)` }}>
              <EchoToyBallSvg />
            </span>
          </button>
        </>
      )}

      {enableToyBall && (
        <div className="echo-scene-toy-controls">
          <button type="button" className="echo-toy-btn" onClick={throwBallRandomly}>
            Lempar Bola
          </button>
          {ball.active && (
            <button type="button" className="echo-toy-btn is-secondary" onClick={stowBall}>
              Simpan
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function EchoLocationArt({ themeKey = 'forest' }) {
  const palettes = {
    forest: { bg: '#ECFDF5', accent: '#86C9A3', hill: '#34D399', sky: '#D1FAE5' },
    lake: { bg: '#EFF6FF', accent: '#93C5FD', hill: '#60A5FA', sky: '#DBEAFE' },
    cloud: { bg: '#FFF7ED', accent: '#FDBA9A', hill: '#FED7AA', sky: '#FFEDD5' },
    starfall: { bg: '#F5F3FF', accent: '#A78BFA', hill: '#8B5CF6', sky: '#EDE9FE' },
    library: { bg: '#FEF3C7', accent: '#F59E0B', hill: '#D97706', sky: '#FDE68A' }
  };
  const p = palettes[themeKey] || palettes.forest;

  return (
    <svg viewBox="0 0 180 96" className="echo-loc-art" aria-hidden="true">
      <rect width="180" height="96" rx="12" fill={p.sky} />
      <circle cx="140" cy="28" r="14" fill={p.accent} opacity="0.6" />
      <path d="M0 68 Q45 48 95 66 T180 62 L180 96 L0 96 Z" fill={p.accent} opacity="0.55" />
      <path d="M0 78 Q65 62 125 76 T180 72 L180 96 L0 96 Z" fill={p.hill} opacity="0.45" />
      {themeKey === 'forest' && (
        <g fill="#059669" opacity="0.75">
          <polygon points="34,74 44,44 54,74" />
          <polygon points="56,76 68,38 80,76" />
        </g>
      )}
      {themeKey === 'lake' && <ellipse cx="90" cy="80" rx="52" ry="9" fill="#93C5FD" opacity="0.85" />}
      {themeKey === 'cloud' && (
        <g fill="#FFFFFF" opacity="0.9">
          <ellipse cx="52" cy="52" rx="22" ry="10" />
          <ellipse cx="118" cy="46" rx="26" ry="11" />
        </g>
      )}
      {themeKey === 'starfall' && (
        <g fill="#FDE68A">
          <circle cx="42" cy="26" r="3" />
          <circle cx="84" cy="20" r="2.2" />
          <path d="M68 18 L96 38" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}
      {themeKey === 'library' && (
        <g fill="#92400E" opacity="0.65">
          <rect x="28" y="34" width="14" height="44" rx="2" />
          <rect x="46" y="42" width="12" height="36" rx="2" />
          <rect x="118" y="38" width="14" height="40" rx="2" />
        </g>
      )}
    </svg>
  );
}

export function EchoMemoryArt({ artKey = 'first_meeting', category = 'Milestone', unlocked = true }) {
  const catColors = {
    Adventure: ['#DBEAFE', '#93C5FD'],
    Friendship: ['#FFEDD5', '#FDBA9A'],
    Discovery: ['#D1FAE5', '#86C9A3'],
    Milestone: ['#EDE9FE', '#A78BFA'],
    Seasonal: ['#FEF3C7', '#F59E0B']
  };
  const [bg, fg] = catColors[category] || catColors.Milestone;

  return (
    <svg viewBox="0 0 200 120" className="echo-mem-art" aria-hidden="true">
      <rect width="200" height="120" rx="12" fill={unlocked ? bg : '#F3F4F6'} />
      <circle cx="100" cy="56" r="34" fill={unlocked ? fg : '#D1D5DB'} opacity="0.35" />
      <path d="M22 96 Q75 78 128 94 T182 88 L182 110 L22 110 Z" fill={unlocked ? fg : '#E5E7EB'} opacity="0.55" />
      {unlocked ? (
        <g>
          <circle cx="100" cy="56" r="18" fill="#FFF8EF" stroke="#292638" strokeWidth="2" />
          <circle cx="94" cy="54" r="2.2" fill="#292638" />
          <circle cx="106" cy="54" r="2.2" fill="#292638" />
          <path d="M95 60 Q100 64 105 60" fill="none" stroke="#292638" strokeWidth="1.8" strokeLinecap="round" />
          {artKey === 'winter_lanterns' && <circle cx="48" cy="36" r="8" fill="#FDBA9A" stroke="#292638" strokeWidth="1.6" />}
          {artKey === 'starfall_valley' && <circle cx="152" cy="32" r="4" fill="#FDE68A" />}
        </g>
      ) : (
        <g stroke="#9CA3AF" strokeWidth="2.5" fill="none">
          <rect x="86" y="48" width="28" height="22" rx="5" />
          <path d="M92 48 V41 A8 8 0 0 1 108 41 V48" />
        </g>
      )}
    </svg>
  );
}

export function EchoItemArt({ iconKey = 'forest_leaf', size = 34 }) {
  const colorMap = {
    forest_leaf: '#86C9A3',
    glow_mushroom: '#FDBA9A',
    ancient_seed: '#D97706',
    water_flower: '#93C5FD',
    moon_crystal: '#A78BFA',
    star_dust: '#FBBF24',
    memory_fragment: '#C084FC',
    basic_gift_box: '#FB923C',
    memory_postcard: '#F472B6',
    scarf: '#FDBA9A',
    starry_cape: '#8B5CF6',
    sprout: '#4ADE80',
    moon_halo: '#FBBF24',
    simple_flower: '#FDA4AF',
    wooden_chair: '#D97706',
    garden_lamp: '#FBBF24',
    moonlight_habitat: '#6366F1',
    fireflies: '#FDE047',
    forest_decor: '#34D399',
    moon_lamp: '#93C5FD',
    lavender_theme: '#A78BFA',
    golden_frame: '#F59E0B',
    starlight_twirl: '#A855F7',
    lantern_evening: '#FB923C'
  };
  const fill = colorMap[iconKey] || '#A78BFA';

  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className="echo-item-art" aria-hidden="true">
      <circle cx="20" cy="20" r="17" fill={fill} opacity="0.22" />
      {iconKey === 'basic_gift_box' ? (
        <g stroke="#292638" strokeWidth="1.8" fill={fill}>
          <rect x="10" y="15" width="20" height="15" rx="3" />
          <path d="M20 15 V30 M10 20 H30" fill="none" />
          <circle cx="17" cy="12" r="2.5" fill="#FFF8EF" />
          <circle cx="23" cy="12" r="2.5" fill="#FFF8EF" />
        </g>
      ) : iconKey.includes('crystal') || iconKey.includes('fragment') ? (
        <polygon points="20,6 30,18 24,33 16,33 10,18" fill={fill} stroke="#292638" strokeWidth="1.8" />
      ) : iconKey.includes('star') || iconKey.includes('twirl') || iconKey.includes('fireflies') ? (
        <path d="M20 6 L23.5 15 L33 16.5 L26 23 L27.8 32.5 L20 27.8 L12.2 32.5 L14 23 L7 16.5 L16.5 15 Z" fill={fill} stroke="#292638" strokeWidth="1.6" />
      ) : (
        <g>
          <path d="M11 28 C11 16, 20 9, 30 11 C30 22, 22 30, 11 28 Z" fill={fill} stroke="#292638" strokeWidth="1.8" />
          <path d="M11 28 L24 16" stroke="#292638" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}
