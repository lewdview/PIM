// PIM : beatstar-vault gameplay engine
import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, memo } from "react";
import { useParams, useLocation } from "wouter";
import { getSongById, saveHighScore, getModifierForSong, STAGEIFICATION_CONFIG, getCandidateAudioUrls } from "@/game/api";
import { saveMedal, saveScoreHistory, getMedalForSong, getHighScore } from "@/game/progress";
import type { GameSong } from "@/game/api";
import type { Note, JudgmentDisplay, GameState, NoteType } from "@/game/types";
import { loadOpts, activeLyricsMode, keyLabel, laneForKey, normalizeLaneKey, getEffectiveDpr, type GameOpts, type PovMode, type RenderResolution, type GfxLevel, type FpsTarget, type ParticleDensity } from "@/lib/options";
import { gateShadows, shadowScaleFor } from './shadowGate';
import { AdaptiveQuality, gfxAt, gfxRank } from './adaptiveQuality';
import { audioManager, AudioManager, HEALING_LANE_FREQUENCIES } from "@/game/audio";
import { useVaultStore, ownsCardForDay } from "@/store/useVaultStore";
import { useGlobalPlayer } from "@/store/useGlobalPlayer";
import { haptics } from "../../utils/haptics";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, Film } from "lucide-react";
import { logAnalyticsEvent } from "../../services/telemetryService";
import { gameSenseService } from "@/services/gameSenseService";
import { supabase } from "@/services/supabaseClient";
import { useAuthStore } from "@/store/useAuthStore";
import { purchasePack, requestRunToken, type OwnedCard } from "@/services/vaultService";
import { TransmissionIcon } from "../../components/icons/CustomVectorIcons";
import VideoExportModal from "@/components/ui/VideoExportModal";
import { getRelativeDay, getCurrentDay } from "../../utils/dayCalc";
import { getSmartCoverCandidates, isBombshellCoverPath } from "@/utils/rarityArtwork";
import { MEDAL_STOPS, MEDAL_COLOR_MAP, LANE_COUNT, HIT_RATIO, HW_TOP, HW_BOT, MATRIX_CHARS, MATRIX_COLUMNS, POWER_UPS, type PUType } from './constants';
import { type StageGeometry, getStageGeometry, approachTime, hwAtProgress, laneAt, lerp, formatTimeSec, isDirectionMatch } from './geometry';
import { colorWithAlpha, hslToHex, getDifficultyLaneColor } from './colorUtils';
import { perfectPlusWindow, perfectWindow, goodWindow, missWindow, setTimingScale } from './timing';
import { MODE_TUNING, recordFinish, runModeFor, hasModeFinish, type RunMode } from '@/platform/playgama/runMode';
import { ALBUM_ON, rewardRun } from '@/platform/playgama/album';
// Imported statically: as a lazy chunk it re-preloaded the entry stylesheet, which
// fails on Playgama's patched asset host ("Unable to preload CSS ... index-*.css")
// and crashed the pause-menu album. The chapter screen already bundles it.
import MonthAlbumScreen from '@/pages/month/album/MonthAlbum';
const MonthAlbum = ALBUM_ON ? MonthAlbumScreen : () => null;
import { track as trackFunnel, msSincePlayPressed, sinceLaunch } from '@/platform/playgama/funnel';
import IntroCoach from './IntroCoach';
import { type TrackArchetype, type ArchetypeMeta, ARCHETYPE_METAS, selectSongArchetype, selectSongPov, isArchetypeDevModeEnabled } from './archetypes';
import { type ProjectionResult, getCorkscrewSpiralPos, getWaveCoasterPos, getFlat2DPos, getHorizontalDriftPos, getCockpitHudPos, getHyperPrismPos, getDnaHelixPos, getVertigoDropPos, getSingularityVoidPos, getGroundZeroPos, getOrbitalHaloPos, getMobiusLoopPos, getArchetypeProjection, getLaneFromCoords } from './projections';
import { hasPovScene, usesFlatHighway, hasStraightHitLine, drawPovScene, drawPovLanes, type PovSceneInput } from './povScenes';
import { refineAndBlendEdges, disposeCanvas, drawMovingGasAura } from './drawHelpers';
import JudgmentBadge, { getJudgmentBadgeSvgHtml, getJudgmentStreamItemHtml } from './JudgmentBadge';
import GameplayVisualizer from './GameplayVisualizer';
import HudMuteButton from './HudMuteButton';
import TutorialOverlay, { type TutorialStepType } from './TutorialOverlay';
import { loadLyricsForDay, drawTrackLyrics, drawLyricBackdrop, type TimedLine, type LyricAvoidRect } from './trackLyrics';
import { setNoteSkin, resolveNoteSkin, drawSkinnedKey, registerClassicKey } from './noteSkins';
import { hudArt } from './artPalette';

// Fixed HUD blocks per style that Poetic Lines words fit around (Neon / Console / Beta).
const LYRIC_AVOID_SELECTOR = '.neon-hud-left, .neon-hud-score, .neon-hud-combo, .pim-rail-strip-row, .pim-rail-panel, .gameplay-hud-left-wing, .gameplay-hud-right-wing, [data-lyric-avoid]';

/** HUD blocks Poetic / on-track lyrics fit around, relative to `box`. Layout reads, so at most twice a second. */
function measureLyricAvoidInto(store: { at: number; rects: LyricAvoidRect[] }, boxEl: Element, nowMs: number) {
  if (nowMs - store.at <= 500) return;
  store.at = nowMs;
  const box = boxEl.getBoundingClientRect();
  store.rects = [];
  document.querySelectorAll(LYRIC_AVOID_SELECTOR).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    store.rects.push({ x0: r.left - box.left, y0: r.top - box.top, x1: r.right - box.left, y1: r.bottom - box.top });
  });
}
import { getStageStarts, stageAtTime } from './stageTimeline';
import { VerseHud, comboInk } from './verseHud';
import { generateMasterChart, ANALYSIS_SAMPLE_RATE, CHART_MASTER_VERSION, CHART_MASTER_DELUXE_VERSION } from '@/game/chartMaster';
import { sendGameplayMessage, PLATFORM_PAUSE_EVENT } from '@/platform';
import { MONTH_BOMBSHELL, PLAYGAMA_MONTH } from '@/platform/playgama/month';
import { drawSlabBody, drawTopFaceBevel, drawHitPop3D, drawHitPillar3D, hitPillarReach, makeHitShards, setNote3DQuality, type HitShard } from './notes3d';
import { spawnCelebration, drawCelebrations, type Celebration } from './noteCelebrations';
import '../../styles/gameplayHud.css';
import '../../styles/gameplayHudRail.css';
import '../../styles/neonHud.css';
import { drawStageGrade } from './stageGrade';
import { drawMotionTrail, motionTrailLook } from './motionTrails';
import { chooseWarpNote, collectWarpWhistle, isWarpNote, parseWarpOverride, secretLevelPath, INSTANT_WARP_DELAY_MS, WARP_SCORE_BONUS, type WarpType } from '@/game/secret/warp';
import { noteKey, saveWarpResume, takeWarpResume, WARP_RESUME_LEAD_IN, type WarpResumeSnapshot } from '@/game/secret/warpResume';
import { t, t as tr } from '@/i18n';

// Use Vite's eager glob to grab files in /public/data/slideshow/
const imageModules = import.meta.glob<string>('../../public/data/slideshow/**/*.{png,jpg,jpeg,gif,webp,svg}', { query: '?url', import: 'default', eager: true });
const staticImages: string[] = Object.values(imageModules).length > 0
  ? (Object.values(imageModules) as string[])
  : Object.keys(imageModules).map(key => key.replace(/.*\/public/, ''));

export interface TransmissionLoadState {
  step: number;
  stepLabel: string;
  detailMsg: string;
  bytesLoaded: number;
  bytesTotal: number;
  speedBps: number;
  etaSeconds: number;
  pct: number;
  isStreaming: boolean;
  logs: string[];
}

function formatLoadBytes(bytes: number): string {
  if (!bytes || isNaN(bytes) || bytes <= 0) return "--";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatLoadSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || isNaN(bytesPerSec) || bytesPerSec <= 0) return "-- MB/s";
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatLoadEta(seconds: number): string {
  if (seconds === undefined || seconds === null || isNaN(seconds) || !isFinite(seconds) || seconds <= 0) return "--";
  if (seconds < 1) return "< 1s left";
  if (seconds > 60) return `~${(seconds / 60).toFixed(1)}m left`;
  return `~${seconds.toFixed(1)}s left`;
}

// ── 6-ARCHETYPE TRACK GEOMETRY & STAGE COLOR PRIMER ENGINE ──







/** Explicitly zero canvas dimensions and clear context to release GPU backing textures */





/** Check if actual swipe direction matches required swipe direction (with 45° angle tolerance) */


// ── constants ────────────────────────────────────────────────────
// PERF: Moved from inside draw() to module scope to avoid per-frame allocation (60x/sec)




// Approach time scales with difficulty: Level 1 = 2.5 s (easy), Level 10 = 1.35 s (brutal)
// Precomputed matrix columns for cyber_streets background (C5 - avoids 540 DOM spans & allocations per render)


// Hit windows scale with difficulty — easier = more forgiving.
// When timingProfile === 'elite' (Deluxe edition charts), windows tighten by 15% for elite precision play.




/** ── Custom Vector SVG Judgment Badges (PERFECT+, PERFECT, GOOD, MISS, SHIELDED) ── */



// Perspective highway geometry


// ── helpers ──────────────────────────────────────────────────────





// (getLaneFromCoords moved below getArchetypeProjection for full multi-POV and 3D projection awareness)





// 🎢 3D UNDULATING WAVE ROLLERCOASTER (Crest airtime, high-G dip, banking roll, and 0-bob hit runway)

// 🎹 ORTHOGRAPHIC 2D FLAT PIANO HIGHWAY

// 🎯 360° RADIAL CYBER ORBIT (Concentric Spoke Inward Plunge)

// ⏩ 90° HORIZONTAL SIDE-SCROLLER (Left to Right Highway)

// 🏎️ STARFIGHTER COCKPIT HUD

// 🪞 PRISMATIC KALEIDOSCOPE REFRACTION

// 🧬 DNA DOUBLE-HELIX QUANTUM STRAND

// 🏙️ SKYSCRAPER FREEFALL VERTIGO (90° Downward Plunge)

// 🪐 SINGULARITY EVENT HORIZON (Relativistic Inward Pull)

// 🚗 ASPHALT GROUND ZERO BUMPER CAM

// 🌌 CELESTIAL STARGATE HALO

// ♾️ MÖBIUS INFINITY LOOP


// Helper to determine exact lane column from screen (clientX, clientY) coordinates,
// perfectly aligned with the visual judgment target strike zones across ALL POV modes!

function drawArchetypeHoldTrail(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  ns: any,
  note: Note,
  prog: number,
  headP: number,
  noteColor: string,
  archetype: TrackArchetype,
  stage: number,
  t: number,
  povMode: PovMode = 'classic'
) {
  const startLane = note.lane;
  const endLane = note.targetLane !== undefined ? note.targetLane : note.lane;
  const steps = 12;

  const pStart = ns.holdActive ? lerp(headP, 1.0, ns.holdProgress) : headP;
  const pEnd = ns.holdActive ? Math.min(prog, 1.0) : prog;

  if (pEnd <= pStart) return;

  const leftPoints: { x: number; y: number }[] = [];
  const rightPoints: { x: number; y: number }[] = [];

  for (let s = 0; s <= steps; s++) {
    const sampleP = lerp(pStart, pEnd, s / steps);
    const sampleLane = ns.holdActive ? lerp(endLane, ns.visualLane, s / steps) : lerp(endLane, startLane, s / steps);
    const projSample = getArchetypeProjection(sampleLane, sampleP, W, H, archetype, stage, t, povMode);

    const cx = projSample.x + projSample.w / 2;
    const cy = projSample.y;
    const halfW = projSample.w * 0.38;

    if (projSample.rot !== 0) {
      const cosR = Math.cos(projSample.rot);
      const sinR = Math.sin(projSample.rot);
      leftPoints.push({ x: cx - halfW * cosR, y: cy - halfW * sinR });
      rightPoints.push({ x: cx + halfW * cosR, y: cy + halfW * sinR });
    } else {
      leftPoints.push({ x: cx - halfW, y: cy });
      rightPoints.push({ x: cx + halfW, y: cy });
    }
  }

  // Draw Ribbon Outer Glow / Body (Translucent so oncoming notes remain clearly visible)
  ctx.save();
  ctx.fillStyle = ns.holdActive ? colorWithAlpha(noteColor, 0.28) : "rgba(245, 240, 228, 0.16)";
  ctx.beginPath();
  ctx.moveTo(leftPoints[0].x, leftPoints[0].y);
  for (let i = 1; i <= steps; i++) {
    ctx.lineTo(leftPoints[i].x, leftPoints[i].y);
  }
  for (let i = steps; i >= 0; i--) {
    ctx.lineTo(rightPoints[i].x, rightPoints[i].y);
  }
  ctx.closePath();
  ctx.fill();

  // Draw Inner Colored Stripe with Neon Glow (Translucent for see-through readability)
  ctx.fillStyle = ns.holdActive ? "#FFFFFF" : noteColor;
  ctx.globalAlpha = ns.holdActive ? 0.85 : 0.50;
  ctx.shadowColor = noteColor;
  ctx.shadowBlur = ns.holdActive ? 22 : 12;
  ctx.beginPath();
  ctx.moveTo(lerp(leftPoints[0].x, rightPoints[0].x, 0.22), lerp(leftPoints[0].y, rightPoints[0].y, 0.22));
  for (let i = 1; i <= steps; i++) {
    ctx.lineTo(lerp(leftPoints[i].x, rightPoints[i].x, 0.22), lerp(leftPoints[i].y, rightPoints[i].y, 0.22));
  }
  for (let i = steps; i >= 0; i--) {
    ctx.lineTo(lerp(leftPoints[i].x, rightPoints[i].x, 0.78), lerp(leftPoints[i].y, rightPoints[i].y, 0.78));
  }
  ctx.closePath();
  ctx.fill();

  // Active High-Voltage Electric Lightning Arc along Center of Ribbon
  if (ns.holdActive) {
    ctx.save();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2.5;
    ctx.shadowColor = noteColor;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const midX = lerp(leftPoints[i].x, rightPoints[i].x, 0.5);
      const midY = lerp(leftPoints[i].y, rightPoints[i].y, 0.5);
      const jitter = Math.sin(t * 36 + i * 2.5) * 4.0;
      if (i === 0) ctx.moveTo(midX + jitter, midY);
      else ctx.lineTo(midX + jitter, midY);
    }
    ctx.stroke();

    // Secondary energetic plasma streamer
    ctx.strokeStyle = noteColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const midX = lerp(leftPoints[i].x, rightPoints[i].x, 0.5);
      const midY = lerp(leftPoints[i].y, rightPoints[i].y, 0.5);
      const jitter2 = Math.cos(t * 52 + i * 3.2) * 2.8;
      if (i === 0) ctx.moveTo(midX + jitter2, midY);
      else ctx.lineTo(midX + jitter2, midY);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Outer Neon Laser Edges (Active holds or 3D POV Modes)
  if (ns.holdActive || povMode === 'cyber_tunnel' || povMode === 'corkscrew' || povMode === 'rollercoaster') {
    ctx.strokeStyle = ns.holdActive ? "#FFFFFF" : noteColor;
    ctx.lineWidth = ns.holdActive ? 3.5 : 2.5;
    ctx.shadowColor = noteColor;
    ctx.shadowBlur = ns.holdActive ? 22 : 16;
    ctx.beginPath();
    ctx.moveTo(leftPoints[0].x, leftPoints[0].y);
    for (let i = 1; i <= steps; i++) {
      ctx.lineTo(leftPoints[i].x, leftPoints[i].y);
    }
    ctx.moveTo(rightPoints[0].x, rightPoints[0].y);
    for (let i = 1; i <= steps; i++) {
      ctx.lineTo(rightPoints[i].x, rightPoints[i].y);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function prerenderStaticTrack(
  W: number,
  H: number,
  dpr: number,
  difficultyLevel: number,
  laneColors: [string, string, string],
  gameTrack: string = 'classic',
  povMode: PovMode = 'classic',
  stage: number = 1
): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = W * dpr;
  off.height = H * dpr;
  const ctx = off.getContext("2d");
  if (!ctx) return off;

  ctx.scale(dpr, dpr);

  const geom = getStageGeometry(W, H);
  const hitY = geom.hitY;
  const isCyberStage = povMode === 'cyber_tunnel' && (stage === 3 || stage === 5);
  const topRatio = isCyberStage ? 0.18 : HW_TOP;
  const botRatio = isCyberStage ? 0.86 : HW_BOT;
  const hwTop = hwAtProgress(0, W, topRatio, botRatio, H);
  const hwBot = hwAtProgress(1, W, topRatio, botRatio, H);

  const hillCx = W / 2;
  const hillCy = -hitY * 0.09;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(hwTop.left, 0);
  ctx.quadraticCurveTo(hillCx, hillCy, hwTop.right, 0);
  ctx.lineTo(hwBot.right, hitY);
  ctx.lineTo(hwBot.left, hitY);
  ctx.closePath();
  ctx.clip();

  // Draw distinct lane background colors based on selected gameTrack
  for (let i = 0; i < LANE_COUNT; i++) {
    const { x: lx0, w: lw0 } = laneAt(i, 0, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
    const { x: lx1, w: lw1 } = laneAt(i, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
    
    const laneGrad = ctx.createLinearGradient(0, 0, 0, hitY);
    if (gameTrack === 'transparent') {
      // Ultra-clean Ghost Glass (Transparent floor showing background visuals)
      laneGrad.addColorStop(0, "rgba(0, 0, 0, 0.02)");
      laneGrad.addColorStop(0.5, "rgba(10, 10, 20, 0.05)");
      laneGrad.addColorStop(1, "rgba(255, 255, 255, 0.08)");
    } else if (gameTrack === 'cyber_matrix') {
      // Cyber Matrix Wireframe (Avant-Garde Terminal Green)
      laneGrad.addColorStop(0, "rgba(0, 12, 5, 0.5)");
      laneGrad.addColorStop(0.5, "rgba(0, 25, 10, 0.7)");
      laneGrad.addColorStop(1, "rgba(0, 45, 18, 0.85)");
    } else if (gameTrack === 'neon_hyperdrive') {
      // Hyperdrive Synthwave (Neon Purple / Hot Cyan)
      laneGrad.addColorStop(0, "rgba(18, 2, 30, 0.55)");
      laneGrad.addColorStop(0.5, "rgba(35, 5, 50, 0.75)");
      laneGrad.addColorStop(1, "rgba(60, 10, 80, 0.9)");
    } else if (gameTrack === 'sacred_visualizer' || gameTrack === 'slideshow') {
      // Dark Overlay Glass for Visualizers
      laneGrad.addColorStop(0, "rgba(5, 5, 12, 0.3)");
      laneGrad.addColorStop(0.5, "rgba(12, 12, 25, 0.5)");
      laneGrad.addColorStop(1, "rgba(20, 20, 38, 0.7)");
    } else {
      // Classic Silver Gradient
      laneGrad.addColorStop(0, "#0a0a0c");
      laneGrad.addColorStop(0.35, "#18181c");
      laneGrad.addColorStop(0.7, "#3b3b42");
      laneGrad.addColorStop(1, "#5f5f66");
    }
    
    ctx.fillStyle = laneGrad;
    ctx.beginPath();
    ctx.moveTo(lx0, 0);
    ctx.lineTo(lx0 + lw0, 0);
    ctx.lineTo(lx1 + lw1, hitY);
    ctx.lineTo(lx1, hitY);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle perspective horizontal grid lines
  const gridRows = (gameTrack === 'cyber_matrix' || gameTrack === 'neon_hyperdrive') ? 24 : 16;
  for (let row = 0; row <= gridRows; row++) {
    const ry = (row / gridRows) * hitY;
    const rp = ry / hitY;
    const { left, right } = hwAtProgress(rp, W, HW_TOP, HW_BOT, H);
    
    if (gameTrack === 'cyber_matrix') {
      ctx.strokeStyle = `rgba(57, 255, 20, ${0.05 + rp * 0.25})`;
      ctx.lineWidth = 1;
    } else if (gameTrack === 'neon_hyperdrive') {
      ctx.strokeStyle = `rgba(0, 229, 255, ${0.05 + rp * 0.28})`;
      ctx.lineWidth = 1.2;
    } else if (gameTrack === 'transparent') {
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.01 + rp * 0.04})`;
      ctx.lineWidth = 0.8;
    } else {
      ctx.strokeStyle = `rgba(255,248,235,${0.01 + rp * 0.025})`;
      ctx.lineWidth = 1;
    }

    ctx.beginPath();
    ctx.moveTo(left, ry);
    ctx.lineTo(right, ry);
    ctx.stroke();
  }

  // Lane groove dividers — double-line with glow
  for (let l = 1; l < LANE_COUNT; l++) {
    const topPos = laneAt(l, 0, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
    const botPos = laneAt(l, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);

    if (gameTrack === 'cyber_matrix') {
      ctx.strokeStyle = "rgba(0, 30, 10, 0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();

      const divGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      divGrad.addColorStop(0, "rgba(57, 255, 20, 0.1)");
      divGrad.addColorStop(0.5, "rgba(57, 255, 20, 0.5)");
      divGrad.addColorStop(1, "rgba(57, 255, 20, 0.85)");
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();
    } else if (gameTrack === 'neon_hyperdrive') {
      ctx.strokeStyle = "rgba(20, 0, 30, 0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();

      const divGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      divGrad.addColorStop(0, "rgba(255, 20, 147, 0.1)");
      divGrad.addColorStop(0.5, "rgba(255, 20, 147, 0.6)");
      divGrad.addColorStop(1, "rgba(255, 20, 147, 0.9)");
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();
    } else if (gameTrack === 'transparent') {
      ctx.strokeStyle = "rgba(0, 0, 0, 0.4)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();

      const divGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      divGrad.addColorStop(0, "rgba(255, 255, 255, 0.05)");
      divGrad.addColorStop(0.7, "rgba(255, 255, 255, 0.25)");
      divGrad.addColorStop(1, "rgba(255, 255, 255, 0.4)");
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(topPos.x, 0);
      ctx.lineTo(botPos.x, hitY);
      ctx.stroke();

      const divGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      divGrad.addColorStop(0, "rgba(255,255,255,0.0)");
      divGrad.addColorStop(0.5, "rgba(255,255,255,0.08)");
      divGrad.addColorStop(1, "rgba(255,255,255,0.14)");
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(topPos.x + 1.5, 0);
      ctx.lineTo(botPos.x + 1.5, hitY);
      ctx.stroke();
    }
  }

  ctx.restore();
  return off;
}

function getSongIntroTheme(laneColors: [string, string, string]) {
  const c0 = laneColors[0] || "#FF1493";
  const c1 = laneColors[1] || "#00E5FF";
  const c2 = laneColors[2] || "#39FF14";

  return {
    subLabelColor: c1,
    subLabelGlow: `0 0 16px ${c1}`,
    titleGradient: `linear-gradient(135deg, #FFFFFF 0%, ${c0} 35%, ${c1} 70%, ${c2} 100%)`,
    titleFilter: `drop-shadow(0 0 35px ${c0}) drop-shadow(0 0 65px ${c1})`,
    goGradient: `linear-gradient(135deg, #FFFFFF 0%, ${c2} 40%, ${c1} 70%, ${c0} 100%)`,
    goFilter: `drop-shadow(0 0 45px ${c2}) drop-shadow(0 0 90px ${c1})`,
  };
}

function getAccuracy(pp: number, p: number, g: number, m: number) {
  const tot = pp + p + g + m;
  return tot > 0 ? Math.round(((pp + p * 0.9 + g * 0.5) / tot) * 100) : 0;
}
function getMedal(pp: number, p: number, g: number, m: number) {
  const a = getAccuracy(pp, p, g, m);
  return a >= 93
    ? "PLATINUM"
    : a >= 80
      ? "GOLD"
      : a >= 60
        ? "SILVER"
        : a >= 40
          ? "BRONZE"
          : "NONE";
}

// ── rewind sound (Sample based) ──────────────────────────
function playRewindSound() {
  audioManager.playSfx("rewind", 0.8);
}

// ── interfaces ───────────────────────────────────────────────────
interface NoteState {
  note: Note;
  hit: boolean;
  missed: boolean;
  holdActive: boolean;
  holdProgress: number;
  currentLane: number; // For slide notes: tracking which lane the player is currently holding
  originLane: number;  // The lane that started this hold interaction
  visualLane: number;  // For slide notes: tracking smoothly animated visual lane position
  autoplayedBySurge?: boolean;
  touchId?: number;    // Associates this hold note with the active touch event tracking it
  lastHapticTs?: number;
}
interface LanePress {
  pressed: boolean;
  touchId?: number;
  isArrow?: string | null;
}
interface PUState {
  active: PUType | null;
  endTime: number;
  startTime: number;
  multiplier: number;
  color: string;
  label: string;
  duration: number;
  triggered: Set<number>;
  cycle: number;
}
interface HitParticle {
  vx: number;
  vy: number;
  size: number;
  isSwipeLine?: boolean;
  x?: number;
  y?: number;
  color?: string;
  alpha?: number;
}
interface HitEffect {
  lane: number;
  startMs: number;
  cx: number;
  cy: number;
  color: string;
  kind: "PERFECT+" | "PERFECT" | "GOOD" | "SHIELDED" | "MISS";
  particles: HitParticle[];
  laneW?: number;
  shards?: HitShard[];
}
interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
}

// ── component ────────────────────────────────────────────────────
// ── animated score counter ────────────────────────────────────────
function useAnimatedCount(target: number) {
  const [val, setVal] = useState(0);
  const frameRef = useRef(0);
  const baseRef = useRef({ from: 0, to: 0, t0: 0 });
  useEffect(() => {
    cancelAnimationFrame(frameRef.current);
    const from = baseRef.current.to ?? val;
    baseRef.current = { from, to: target, t0: performance.now() };
    const dur = Math.min(250, Math.max(60, Math.abs(target - from) * 0.08));
    const tick = () => {
      const { from, to, t0 } = baseRef.current;
      const pct = Math.min(1, (performance.now() - t0) / dur);
      const ease = 1 - (1 - pct) ** 3;
      setVal(Math.round(from + (to - from) * ease));
      if (pct < 1) frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameRef.current);
  }, [target]);
  return val;
}

const AnimatedScore = memo(({ score }: { score: number }) => {
  const animatedVal = useAnimatedCount(score);
  return <>{animatedVal.toLocaleString()}</>;
});

// In-song HUD palette: stage colors follow the stage rail, multiplier colors step up ×1 → ×5.
const HUD_MULT_STEPS = [25, 50, 75, 100];

// ── procedural chart generator for empty beatmaps ────────────────
export function isHoldNote(note: { type?: NoteType | string; holdDuration?: number } | null | undefined): boolean {
  if (!note) return false;
  return (
    note.type === "hold" ||
    note.type === "hold-swipe" ||
    note.type === "slide" ||
    note.type === "zigzag" ||
    (typeof note.holdDuration === "number" && note.holdDuration > 0)
  );
}

interface Stage {
  stage: number;
  name: string;
  startTime: number;
  endTime: number;
  difficulty: string;
  noteCount: number;
}

function stageifyNotes(notes: Note[], duration: number, bpm: number, difficultyLevel = 5): { notes: Note[], stages: Stage[] } {
  const beatDuration = 60 / bpm;

  // Stage boundaries: 15% / 20% / 25% / 20% / 20%
  const STAGE_PERCENTS = [0, 0.15, 0.35, 0.60, 0.80, 1.0];
  const stageBounds = [
    { stage: 1, name: "Stage 1",      startTime: duration * STAGE_PERCENTS[0], endTime: duration * STAGE_PERCENTS[1], difficulty: "EASY",   noteCount: 0 },
    { stage: 2, name: "Stage 2",      startTime: duration * STAGE_PERCENTS[1], endTime: duration * STAGE_PERCENTS[2], difficulty: "MEDIUM", noteCount: 0 },
    { stage: 3, name: "Stage 3",      startTime: duration * STAGE_PERCENTS[2], endTime: duration * STAGE_PERCENTS[3], difficulty: "HARD",   noteCount: 0 },
    { stage: 4, name: "Stage 4",      startTime: duration * STAGE_PERCENTS[3], endTime: duration * STAGE_PERCENTS[4], difficulty: "BRUTAL", noteCount: 0 },
    { stage: 5, name: "FINAL STAGE",  startTime: duration * STAGE_PERCENTS[4], endTime: duration * STAGE_PERCENTS[5], difficulty: "BRUTAL", noteCount: 0 }
  ];

  // Transition boundaries between stages
  const boundaries = STAGE_PERCENTS.slice(1, -1).map(p => duration * p);

  // BPM-relative transition gap (4 beats)
  const gapDuration = 4 * beatDuration;

  // Mechanic allowlists per stage
  const ALLOWED: Record<number, Set<string>> = {
    1: new Set(['tap']),
    2: new Set(['tap', 'hold', 'hold-swipe', 'slide', 'zigzag']),
    3: new Set(['tap', 'hold', 'hold-swipe', 'slide', 'zigzag', 'swipe', 'accent']),
    4: new Set(['tap', 'hold', 'hold-swipe', 'slide', 'zigzag', 'swipe', 'accent', 'remix', 'break', 'lift', 'mine']),
    5: new Set(['tap', 'hold', 'hold-swipe', 'slide', 'zigzag', 'swipe', 'accent', 'remix', 'break', 'lift', 'mine']),
  };

  // Min spacing per stage (multiplier of beatDuration) — tightest at stage end
  const MIN_SPACING = [0.85, 0.45, 0.22, 0.15, 0.08];
  const DENSITY_RAMP = 1.5; // spacing is 1.5× wider at stage start

  const processed: Note[] = [];
  const lastTime: Record<number, number> = { 1: -999, 2: -999, 3: -999, 4: -999, 5: -999 };

  const sorted = [...notes].sort((a, b) => a.time - b.time);

  for (const note of sorted) {
    // Skip notes in BPM-relative transition gaps
    const inGap = boundaries.some(b => note.time >= b - 0.1 && note.time <= b + gapDuration);
    if (inGap) continue;

    // Determine stage
    let stage = 5;
    for (const sb of stageBounds) {
      if (note.time >= sb.startTime && note.time < sb.endTime) {
        stage = sb.stage;
        break;
      }
    }

    const clone: Note = { ...note, stage };
    const allowed = ALLOWED[stage];

    // Gate mines: only Stage 4+ AND difficultyLevel >= 7
    if (clone.type === 'mine') {
      if (stage < 4 || difficultyLevel < 7) continue;
    }
    // Downgrade unsupported types
    else if (!allowed.has(clone.type as string)) {
      if (clone.type === 'swipe') {
        clone.type = 'tap';
        delete clone.swipeDirection;
      } else if (isHoldNote(clone) && !allowed.has('hold')) {
        clone.type = 'tap';
        delete clone.holdDuration;
        delete clone.targetLane;
        delete clone.swipeDirection;
      } else if (['remix', 'break', 'accent', 'lift'].includes(clone.type as string)) {
        clone.type = 'tap';
        delete clone.swipeDirection;
        delete clone.holdDuration;
        delete clone.targetLane;
      }
    }

    // Stage 1: strictly tap notes only (no holds, slides, or swipes; holds introduced in stage 2-5)
    if (stage === 1) {
      clone.type = 'tap';
      delete clone.holdDuration;
      delete clone.targetLane;
      delete clone.swipeDirection;
    }
    // Stage 2: strip swipe fields
    if (stage === 2) {
      delete clone.swipeDirection;
    }

    // Intra-stage density ramp: wider spacing at stage start, tighter at end
    const sb = stageBounds[stage - 1];
    const progress = Math.max(0, Math.min(1, (note.time - sb.startTime) / Math.max(0.1, sb.endTime - sb.startTime)));
    const baseSpacing = MIN_SPACING[stage - 1] * beatDuration;
    const startSpacing = baseSpacing * DENSITY_RAMP;
    const minSpacing = startSpacing + (baseSpacing - startSpacing) * progress;

    if (note.time - lastTime[stage] < minSpacing) continue;

    // Prevent duplicate or overlapping hit-window notes in the exact same lane across ALL stages (180ms minimum spacing)
    const duplicateInLane = processed.some(n => n.lane === clone.lane && Math.abs(n.time - clone.time) < 0.18);
    if (duplicateInLane) continue;

    // Collision guard: prevent notes spawning on a lane occupied by an active hold or slide note
    const collidesWithHold = processed.some(existing => {
      const dur = existing.holdDuration || (isHoldNote(existing) ? 0.5 : 0);
      if (dur <= 0) return false;
      const holdStart = existing.time;
      const holdEnd = existing.time + dur;
      const targetL = existing.targetLane !== undefined ? existing.targetLane : existing.lane;
      if (clone.time >= holdStart - 0.05 && clone.time <= holdEnd + 0.08) {
        if (clone.lane === existing.lane || clone.lane === targetL) {
          return true;
        }
      }
      return false;
    });
    if (collidesWithHold) continue;

    // If clone is a hold note, ensure it does not overlap existing notes on its lane or target lane
    const cloneDur = clone.holdDuration || (isHoldNote(clone) ? 0.5 : 0);
    if (cloneDur > 0) {
      const cloneTargetL = clone.targetLane !== undefined ? clone.targetLane : clone.lane;
      const conflictsWithExisting = processed.some(existing => {
        if (existing.time >= clone.time - 0.05 && existing.time <= clone.time + cloneDur + 0.08) {
          if (existing.lane === clone.lane || existing.lane === cloneTargetL) {
            return true;
          }
        }
        return false;
      });
      if (conflictsWithExisting) continue;
    }

    // Prevent simultaneous notes in stages 1-3
    if (stage <= 3) {
      if (processed.some(n => Math.abs(n.time - clone.time) < 0.02)) continue;
    }

    processed.push(clone);
    lastTime[stage] = note.time;
  }

  const finalNotes = processed.map((note, index) => ({
    ...note,
    id: index
  }));

  const stagesWithCounts = stageBounds.map(sb => ({
    ...sb,
    noteCount: finalNotes.filter(n => n.stage === sb.stage).length,
  }));

  return { notes: finalNotes, stages: stagesWithCounts };
}

type PatternType = 'stair_up' | 'stair_down' | 'trill_outer' | 'trill_left' | 'trill_right' | 'wave' | 'jack' | 'dual_outer' | 'dual_left' | 'dual_right' | 'single_tap' | 'hold_rail' | 'slide_hold';

interface PatternStep {
  lanes: number[];
  type?: NoteType;
  holdDuration?: number;
  targetLane?: number;
  swipeDirection?: 'up' | 'down' | 'left' | 'right';
  stepBeatOffset: number;
}

function getPatternSequence(
  pattern: PatternType, 
  bpm: number, 
  difficulty: number, 
  lastLane: number
): PatternStep[] {
  const beatDur = 60 / bpm;
  switch (pattern) {
    case 'stair_up':
      return [
        { lanes: [0], stepBeatOffset: 0 },
        { lanes: [1], stepBeatOffset: 1 },
        { lanes: [2], stepBeatOffset: 2 }
      ];
    case 'stair_down':
      return [
        { lanes: [2], stepBeatOffset: 0 },
        { lanes: [1], stepBeatOffset: 1 },
        { lanes: [0], stepBeatOffset: 2 }
      ];
    case 'trill_outer':
      return [
        { lanes: [0], stepBeatOffset: 0 },
        { lanes: [2], stepBeatOffset: 0.75 },
        { lanes: [0], stepBeatOffset: 1.5 },
        { lanes: [2], stepBeatOffset: 2.25 }
      ];
    case 'trill_left':
      return [
        { lanes: [0], stepBeatOffset: 0 },
        { lanes: [1], stepBeatOffset: 0.75 },
        { lanes: [0], stepBeatOffset: 1.5 },
        { lanes: [1], stepBeatOffset: 2.25 }
      ];
    case 'trill_right':
      return [
        { lanes: [1], stepBeatOffset: 0 },
        { lanes: [2], stepBeatOffset: 0.75 },
        { lanes: [1], stepBeatOffset: 1.5 },
        { lanes: [2], stepBeatOffset: 2.25 }
      ];
    case 'wave':
      return [
        { lanes: [0], stepBeatOffset: 0 },
        { lanes: [1], stepBeatOffset: 1 },
        { lanes: [2], stepBeatOffset: 2 },
        { lanes: [1], stepBeatOffset: 3 },
        { lanes: [0], stepBeatOffset: 4 }
      ];
    case 'jack': {
      const jackLane = Math.max(0, Math.min(2, lastLane));
      return [
        { lanes: [jackLane], stepBeatOffset: 0 },
        { lanes: [jackLane], stepBeatOffset: 1 },
        { lanes: [jackLane], stepBeatOffset: 2 }
      ];
    }
    case 'dual_outer':
      return [
        { lanes: [0, 2], type: difficulty >= 7 ? 'break' : 'tap', stepBeatOffset: 0 }
      ];
    case 'dual_left':
      return [
        { lanes: [0, 1], type: 'tap', stepBeatOffset: 0 }
      ];
    case 'dual_right':
      return [
        { lanes: [1, 2], type: 'tap', stepBeatOffset: 0 }
      ];
    case 'slide_hold': {
      const fromLane = lastLane === 0 ? 0 : lastLane === 2 ? 2 : 0;
      const toLane = fromLane === 0 ? 2 : 0;
      return [
        { 
          lanes: [fromLane], 
          type: 'hold', 
          holdDuration: beatDur * 2.5, 
          targetLane: toLane,
          swipeDirection: toLane > fromLane ? 'right' as const : 'left' as const,
          stepBeatOffset: 0 
        }
      ];
    }
    case 'hold_rail':
      return [
        { 
          lanes: [lastLane], 
          type: 'hold', 
          holdDuration: beatDur * 2, 
          swipeDirection: undefined,
          stepBeatOffset: 0 
        }
      ];
    default:
      return [
        { lanes: [lastLane], stepBeatOffset: 0 }
      ];
  }
}

function generateProceduralChart(song: any): Note[] {
  const bpm = song.bpm || 120;
  const beatDuration = 60 / bpm;
  const duration = song.duration || 180;
  const difficulty = song.difficultyLevel || 5;

  const notes: Note[] = [];
  let time = 3.5; // Start notes after 3.5 seconds to let the player prepare
  let id = 0;
  let lastLane = 1;

  // Determine effective chart end time (leave 3.5s buffer before audio ends)
  const maxChartTime = Math.max(10, duration - 3.5);

  let patternQueue: { lane: number; type: NoteType; holdDuration?: number; targetLane?: number; swipeDirection?: 'up'|'down'|'left'|'right'; timeOffset: number }[] = [];

  while (time < maxChartTime) {
    const progress = time / duration;
    
    // Dynamic difficulty & section parameters
    const isIntro = progress < 0.15;
    const isBridge = progress >= 0.65 && progress < 0.80;
    const isChorus = (progress >= 0.40 && progress < 0.65) || progress >= 0.85;

    let stepMultiplier = 2; // Default: every 2 beats
    if (difficulty >= 9) stepMultiplier = 0.5; // Half beats
    else if (difficulty >= 7) stepMultiplier = 1;  // Every beat
    else if (difficulty >= 4) stepMultiplier = 1.5;
    else stepMultiplier = 3; // Easy

    if (isIntro) stepMultiplier *= 1.5;
    else if (isBridge) stepMultiplier *= 1.25;
    else if (isChorus) stepMultiplier *= 0.75;

    stepMultiplier = Math.max(0.5, stepMultiplier);

    // Populate pattern queue if empty
    if (patternQueue.length === 0) {
      const roll = Math.floor((time * 17 + id * 11) % 100);
      let selectedPattern: PatternType = 'single_tap';

      if (isIntro) {
        if (roll < 45) selectedPattern = 'stair_up';
        else if (roll < 90) selectedPattern = 'stair_down';
        else selectedPattern = 'single_tap';
      } else if (isChorus) {
        if (difficulty >= 5 && roll < 20) selectedPattern = 'trill_outer';
        else if (difficulty >= 4 && roll < 35) selectedPattern = 'stair_up';
        else if (difficulty >= 4 && roll < 50) selectedPattern = 'stair_down';
        else if (difficulty >= 5 && roll < 65) selectedPattern = 'wave';
        else if (difficulty >= 4 && roll < 80) selectedPattern = 'dual_outer';
        else if (difficulty >= 6 && roll < 90) selectedPattern = 'slide_hold';
        else selectedPattern = 'trill_left';
      } else if (isBridge) {
        if (roll < 40) selectedPattern = 'wave';
        else if (roll < 70) selectedPattern = 'hold_rail';
        else selectedPattern = 'stair_down';
      } else { // Verse / Normal
        if (roll < 25) selectedPattern = 'stair_up';
        else if (roll < 50) selectedPattern = 'stair_down';
        else if (difficulty >= 4 && roll < 70) selectedPattern = 'jack';
        else if (difficulty >= 5 && roll < 85) selectedPattern = 'trill_right';
        else selectedPattern = 'hold_rail';
      }

      const steps = getPatternSequence(selectedPattern, bpm, difficulty, lastLane);
      for (const s of steps) {
        for (const l of s.lanes) {
          patternQueue.push({
            lane: l,
            type: (s.type as NoteType) || 'tap',
            holdDuration: s.holdDuration,
            targetLane: s.targetLane,
            swipeDirection: s.swipeDirection,
            timeOffset: s.stepBeatOffset * beatDuration
          });
        }
      }
    }

    // Dequeue note(s) at current step time
    if (patternQueue.length > 0) {
      const nextStep = patternQueue.shift()!;
      const noteTime = parseFloat((time + nextStep.timeOffset).toFixed(3));

      if (noteTime < maxChartTime) {
        notes.push({
          id: id++,
          time: noteTime,
          lane: nextStep.lane,
          type: nextStep.type,
          holdDuration: nextStep.holdDuration ? parseFloat(nextStep.holdDuration.toFixed(3)) : undefined,
          targetLane: nextStep.targetLane,
          swipeDirection: nextStep.swipeDirection
        });
        lastLane = nextStep.lane;
      }
    }

    time += stepMultiplier * beatDuration;
  }

  const stageified = stageifyNotes(notes, duration, bpm, difficulty);
  song.stages = stageified.stages;
  console.log(`[Procedural Generator] Generated chart for ${song.title}: ${stageified.notes.length} notes (stages applied), difficulty ${difficulty}`);
  return stageified.notes;
}

// ── Chart Master (v6): audio-driven chart generation at runtime ──
// Used when a song has no baked chart (or no baked Deluxe chart). Same
// generator as scripts/bake_master_charts.ts, so runtime and baked charts match.
async function generateAudioForgeChart(song: any, opts: { deluxe?: boolean } = {}): Promise<Note[]> {
  const audioUrl = song.audioUrl;
  if (!audioUrl) {
    throw new Error("No audioUrl found for song");
  }

  console.log(`[Chart Master] Analysing audio: ${audioUrl}`);

  const candidates = getCandidateAudioUrls(audioUrl, song.day);
  let response: Response | null = null;
  for (const c of candidates) {
    try {
      const res = await fetch(c);
      if (res.ok) {
        response = res;
        break;
      }
    } catch {}
  }
  if (!response || !response.ok) {
    throw new Error(`Fetch failed for audio candidates`);
  }
  const arrayBuffer = await response.arrayBuffer();

  // decodeAudioData resamples to the context rate; downmix to mono ourselves
  const offlineCtx = new (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)(
    1,
    ANALYSIS_SAMPLE_RATE,
    ANALYSIS_SAMPLE_RATE
  );
  const audioBuffer = await offlineCtx.decodeAudioData(arrayBuffer);
  const pcm = new Float32Array(audioBuffer.length);
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) pcm[i] += data[i] / audioBuffer.numberOfChannels;
  }

  const result = generateMasterChart(pcm, audioBuffer.sampleRate, {
    bpm: song.bpm || 120,
    duration: audioBuffer.duration,
    // Deluxe songs already carry the +2 difficulty; the generator adds its own
    difficultyLevel: opts.deluxe ? Math.max(1, (song.difficultyLevel || 7) - 2) : (song.difficultyLevel || 5),
    day: song.day,
    deluxe: opts.deluxe,
  });

  if (result.notes.length < 10) {
    if (opts.deluxe) throw new Error(`Deluxe chart too sparse (${result.notes.length} notes)`);
    console.warn(`[Chart Master] Only ${result.notes.length} notes generated. Falling back to math generation.`);
    return generateProceduralChart(song);
  }

  song.stages = result.stages;
  song.chartVersion = opts.deluxe ? CHART_MASTER_DELUXE_VERSION : CHART_MASTER_VERSION;
  console.log(`[Chart Master] ${result.notes.length} notes · ${result.report.bpm} BPM · POV drops at ${result.report.povTimes.join('s, ')}s · ${result.report.ms}ms`);
  return result.notes;
}

function createTutorialNotesForStep(step: TutorialStepType, bpm: number, startT: number, startId = 0): Note[] {
  const beatDur = 60 / (bpm || 120);
  const interval = Math.max(2.6, beatDur * 4);
  const notes: Note[] = [];

  for (let i = 0; i < 6; i++) {
    const time = startT + i * interval;
    if (step === 'tap') {
      notes.push({
        id: startId + i,
        time,
        lane: i % 2 === 0 ? 1 : (i % 4 === 1 ? 0 : 2),
        type: 'tap',
      });
    } else if (step === 'hold') {
      notes.push({
        id: startId + i,
        time,
        lane: 1,
        type: 'hold',
        holdDuration: Math.max(1.6, beatDur * 3),
      });
    } else if (step === 'swipe') {
      const dirs: ('up' | 'left' | 'right')[] = ['up', 'left', 'right', 'up', 'left', 'right'];
      notes.push({
        id: startId + i,
        time,
        lane: 1,
        type: 'swipe',
        swipeDirection: dirs[i % dirs.length],
      });
    } else if (step === 'hold-swipe') {
      notes.push({
        id: startId + i,
        time,
        lane: 1,
        type: 'hold-swipe',
        holdDuration: Math.max(1.6, beatDur * 3),
        swipeDirection: 'up',
      });
    } else if (step === 'slide') {
      // Alternate lanes: 0 -> 2, 2 -> 0, 1 -> 2, etc.
      const fromLane = i % 2 === 0 ? 0 : 2;
      const toLane = i % 2 === 0 ? 2 : 0;
      notes.push({
        id: startId + i,
        time,
        lane: fromLane,
        targetLane: toLane,
        type: 'slide',
        holdDuration: Math.max(1.8, beatDur * 3.5),
      });
    } else if (step === 'remix') {
      notes.push({
        id: startId + i,
        time,
        lane: 1,
        type: 'remix',
        remixEffect: 'vocals_isolate',
      });
    } else if (step === 'lift') {
      notes.push({
        id: startId + i,
        time,
        lane: 1,
        type: 'lift',
        swipeDirection: 'up',
      });
    }
  }
  return notes;
}

// ── game options (shared with /options page via @/lib/options) ────

export default function Game() {
  const { songId } = useParams<{ songId: string }>();
  const [, setLocation] = useLocation();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Poetic Lines words sit on their own see-through canvas above the track and HUD.
  const lyricOverlayRef = useRef<HTMLCanvasElement | null>(null);
  // PERF: the overlay's CSS size comes from a ResizeObserver, so the draw loop never
  // reads clientWidth/clientHeight (that forced a layout every frame after HUD DOM writes).
  const lyricOverlaySizeRef = useRef({ w: 0, h: 0 });
  const lyricOverlayObserver = useRef<ResizeObserver | null>(null);
  const setLyricOverlayEl = useCallback((el: HTMLCanvasElement | null) => {
    lyricOverlayObserver.current?.disconnect();
    lyricOverlayObserver.current = null;
    lyricOverlayRef.current = el;
    if (!el) return;
    lyricOverlaySizeRef.current = { w: el.clientWidth, h: el.clientHeight };
    const ro = new ResizeObserver(() => {
      lyricOverlaySizeRef.current = { w: el.clientWidth, h: el.clientHeight };
    });
    ro.observe(el);
    lyricOverlayObserver.current = ro;
  }, []);
  // The Beta top bar floats over the canvas; its dials sit just below it.
  const [betaBarH, setBetaBarH] = useState(0);
  const betaBarObserver = useRef<ResizeObserver | null>(null);
  const betaBarRef = useCallback((el: HTMLDivElement | null) => {
    betaBarObserver.current?.disconnect();
    betaBarObserver.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setBetaBarH(el.offsetHeight));
    ro.observe(el);
    betaBarObserver.current = ro;
  }, []);
  const canvasWrapperRef = useRef<HTMLDivElement>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const noteTrailsRef = useRef<{ id: string; x: number; y: number; color: string; size: number; alpha: number; birthTime: number }[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackLyricsRef = useRef<{ day: number; lines: TimedLine[] }>({ day: 0, lines: [] });
  // Stanza + Oracle HUD: inks the lyric line and picks the coaching whisper (see ./verseHud.ts).
  const verseHudRef = useRef<VerseHud>(null as unknown as VerseHud);
  if (!verseHudRef.current) verseHudRef.current = new VerseHud();
  const audioObjectUrlRef = useRef<string | null>(null);
  const audioOffsetRef = useRef(0);
  const laneColorsRef = useRef<[string, string, string]>(["#FF1493", "#00E5FF", "#39FF14"]);
  const laneKeysRef = useRef<[string, string, string]>(["a", "s", "d"]);
  const laneAltKeysRef = useRef<[string, string, string]>(["", "", ""]);
  const rafRef = useRef<number>(0);
  const notesRef = useRef<NoteState[]>([]);
  const laneRef = useRef<LanePress[]>([
    { pressed: false, isArrow: null },
    { pressed: false, isArrow: null },
    { pressed: false, isArrow: null },
  ]);
  const gsRef = useRef<GameState>({
    score: 0,
    combo: 0,
    maxCombo: 0,
    perfectPlus: 0,
    perfects: 0,
    goods: 0,
    misses: 0,
    progress: 0,
  });
  const jRef = useRef<JudgmentDisplay[]>([]);
  const jCounter = useRef(0);
  const lastLaneHitRef = useRef<Record<number, { ts: number; type: string }>>({});
  const judgmentOverlayRef = useRef<HTMLDivElement | null>(null);
  const judgmentBannerRef = useRef<HTMLDivElement | null>(null);
  const judgmentStreamRef = useRef<HTMLDivElement | null>(null);
  const lyricAvoidRef = useRef<{ at: number; rects: LyricAvoidRect[] }>({ at: -1e9, rects: [] });
  const measureLyricAvoid = (boxEl: Element, nowMs: number) => measureLyricAvoidInto(lyricAvoidRef.current, boxEl, nowMs);
  const lastInputModalityRef = useRef<'touch' | 'mouse' | 'key' | 'gamepad'>(
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0) ? 'touch' : 'key'
  );
  const tutorialJudgmentHandlerRef = useRef<((newJ: JudgmentDisplay) => void) | null>(null);

  const addJudgment = useCallback((newJ: JudgmentDisplay) => {
    const now = Date.now();
    let write = 0;
    const arr = jRef.current;
    for (let i = 0; i < arr.length; i++) {
      if (now - arr[i].ts < 450) {
        arr[write++] = arr[i];
      }
    }
    arr.length = write;
    arr.push(newJ);
    lastLaneHitRef.current[newJ.lane] = { ts: newJ.ts, type: newJ.type };
    tutorialJudgmentHandlerRef.current?.(newJ);

    // Zero-overhead direct DOM injection for 120Hz buttery smooth compositor animation
    if (optsRef.current?.judgmentText) {
      if (judgmentOverlayRef.current) {
        const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
        const canvasW = canvasRef.current?.width ? canvasRef.current.width / dpr : 0;
        const canvasH = canvasRef.current?.height ? canvasRef.current.height / dpr : 0;
        if (canvasW > 0 && canvasH > 0) {
          const geom = getStageGeometry(canvasW, canvasH);
          const hwBot = hwAtProgress(1, canvasW, HW_TOP, HW_BOT, canvasH);
          const laneW = hwBot.width / LANE_COUNT;
          let targetX = hwBot.left + (newJ.lane + 0.5) * laneW;

          // If touch is enabled or mouse click: offset to the right for middle/left, offset to the left for far right
          const isPointer = lastInputModalityRef.current === 'touch' || lastInputModalityRef.current === 'mouse' || (typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0));
          if (isPointer) {
            if (newJ.lane <= 1) {
              targetX += laneW * 0.42;
            } else {
              targetX -= laneW * 0.42;
            }
          }

          const targetPct = (targetX / canvasW) * 100;
          const targetYPct = (geom.hitY / canvasH) * 100 - 7;

          const popEl = document.createElement('div');
          popEl.className = 'absolute pointer-events-none judgment-pop';
          popEl.style.left = `${targetPct}%`;
          popEl.style.top = `${targetYPct}%`;
          popEl.innerHTML = getJudgmentBadgeSvgHtml(newJ.type, newJ.type === 'PERFECT+' ? 1.08 : 0.95, newJ.id, optsRef.current.hudStyle ?? 'neon');
          
          judgmentOverlayRef.current.appendChild(popEl);
          popEl.addEventListener('animationend', () => {
            if (popEl.parentNode) popEl.remove();
          }, { once: true });
          setTimeout(() => {
            if (popEl.parentNode) popEl.remove();
          }, 500);
        }
      }

      // Right-side vertical judgment stream feed (Last 20 judgments, bottom-to-top)
      if (judgmentStreamRef.current) {
        const streamContainer = judgmentStreamRef.current;
        const itemEl = document.createElement('div');
        itemEl.className = 'judgment-stream-item shrink-0';
        itemEl.innerHTML = getJudgmentStreamItemHtml(newJ.type, newJ.lane, optsRef.current.hudStyle ?? 'neon');

        streamContainer.appendChild(itemEl);

        // Keep strictly up to 20 items in the vertical stream
        while (streamContainer.children.length > 20) {
          if (streamContainer.firstChild) {
            streamContainer.removeChild(streamContainer.firstChild);
          }
        }
      }
    }
  }, []);
  const songRef = useRef<GameSong | null>(null);
  /** Stage start times for the loaded song (chart-defined, else the fixed split). */
  const stageStartsRef = useRef<number[]>(getStageStarts(null));
  const modifierRef = useRef<'vocal_isolation' | 'bass_realm' | 'corrupted_signal' | 'none'>('none');
  const [activeModifier, setActiveModifier] = useState<'vocal_isolation' | 'bass_realm' | 'corrupted_signal' | 'none'>('none');
  const phaseRef = useRef<
    | "loading"
    | "buffering"
    | "countdown"
    | "playing"
    | "finished"
    | "continue"
    | "rewinding"
    | "audioError"
    | "loadError"
    | "locked"
    | "unmounted"
  >("loading");
  const puRef = useRef<PUState>({
    active: null,
    endTime: 0,
    startTime: 0,
    multiplier: 1,
    color: "#fff",
    label: "",
    duration: 0,
    triggered: new Set(),
    cycle: 0,
  });
  const hitFxRef = useRef<HitEffect[]>([]);
  const celebrationsRef = useRef<Celebration[]>([]);
  const shieldChargesRef = useRef<number>(0);
  const lastMissTimeRef = useRef<number>(0);
  const lastMissLaneTimeRef = useRef<number[]>([0, 0, 0]);
  
  // Visual polish tracking refs
  interface MilestoneEffect {
    combo: number;
    startMs: number;
    color: string;
  }
  const lastTapTimeRef = useRef<number[]>([0, 0, 0]);
  const lastMilestoneRef = useRef<number>(0);
  const tunnelComboFlashRef = useRef<{ lastCombo: number; flashStartMs: number }>({ lastCombo: 0, flashStartMs: 0 });
  const milestoneFxRef = useRef<MilestoneEffect[]>([]);
  const remixFlashUntilRef = useRef<number>(0);
  // Secret warp notes: banner shown on hit, and whether clearing the song opens the runner level
  const warpBannerRef = useRef<{ text: string; until: number; instant: boolean } | null>(null);
  const warpClearUnlockedRef = useRef(false);
  /** An instant warp was hit; if the song ends before it fires, finishGame takes the warp instead. */
  const instantWarpPendingRef = useRef(false);
  const activateWarpRef = useRef<(type: WarpType) => void>(() => {});
  /** Snapshot to pick the song back up from after SIGNAL SIEGE (undefined = not read yet). */
  const warpResumeRef = useRef<WarpResumeSnapshot | null | undefined>(undefined);
  /** Song time playback starts from: 0, or the lead-in before a warp resume point. */
  const playbackStartRef = useRef(0);
  const remixEffectNameRef = useRef<string | null>(null);

  const continueUsedRef = useRef<number>(0); // how many continues the player has used (max 3)
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  const coverBlurRef = useRef<HTMLCanvasElement | null>(null);
  const scanPatternRef = useRef<CanvasPattern | null>(null);
  const lastMedalRef = useRef<string>("NONE");
  const ambientParticlesRef = useRef<AmbientParticle[]>([]);
  const tunnelParticlesRef = useRef<{z: number; size: number; speed: number; ang: number; rad: number}[]>([]);
  const lastFrameTimeRef = useRef<number>(performance.now());
  const medalStampRef = useRef<{ medal: string; startT: number } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gameplayAnalyserRef = useRef<AnalyserNode | null>(null);
  const gameplayAnalyserDataRef = useRef<Uint8Array | null>(null);
  const recordedTelemetryRef = useRef<{ noteId: number; time: number; judgment: string; offset: number; lane: number; type: string }[]>([]);
  const ghostTelemetryRef = useRef<any[] | null>(null);
  const ghostIndexRef = useRef<number>(0);
  const ghostActiveKeysRef = useRef<boolean[]>([false, false, false]);
  const ghostJudgmentsRef = useRef<{ id: number; type: string; lane: number; ts: number }[]>([]);
  const ghostJCounter = useRef(0);
  const gameplaySlideshowFloatersRef = useRef<any[]>([]);
  const slideshowSlidesRef = useRef<any[]>([]);
  const currentSlideIdxRef = useRef<number>(0);
  const nextSlideIdxRef = useRef<number>(-1);
  const slideTimeRef = useRef<number>(0);
  const fadeAlphaRef = useRef<number>(1);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const masterCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const lastRenderWallTimeRef = useRef<number>(0);
  // Auto quality: the graphics level actually rendered this frame (never above the player's setting).
  const adaptiveQualityRef = useRef(new AdaptiveQuality());
  const adaptiveSongRef = useRef<unknown>(null);
  const effGfxRef = useRef<GfxLevel>('high');
  const audioFiltersRef = useRef<BiquadFilterNode[]>([]);
  const laneGainsRef = useRef<GainNode[]>([]);
  const laneSilenced = useRef<boolean[]>([false, false, false]);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laneRestoreTimers = useRef<ReturnType<typeof setTimeout>[]>(
    [] as ReturnType<typeof setTimeout>[],
  );
  const missCountRef = useRef(0); // misses accumulated this attempt (triggers continue at 3)
  // Monthly build run mode (intro / relaxed / standard) and its tuning, set when the song loads.
  const runModeRef = useRef<RunMode>('standard');
  const [runModeState, setRunModeState] = useState<RunMode>('standard');
  /** Fractional strikes: Relaxed and the first run take half a strike per miss. */
  const strikeDebtRef = useRef(0);
  /** Assist turned on this run (out of strikes in a protected mode: the song plays on). */
  const assistedRef = useRef(false);
  /** Chapter Album opened from the pause menu. */
  const [albumOpen, setAlbumOpen] = useState(false);
  const albumOpenRef = useRef(false);
  albumOpenRef.current = albumOpen;
  /** Song times of lane presses this run, for the participation check. */
  const pressTimesRef = useRef<number[]>([]);
  const firstNoteTimeRef = useRef<number>(Infinity);
  const funnelRef = useRef({ firstNote: false, firstInput: false, playWall: 0 });
  const rewindToRef = useRef(0);
  const rewindAnimRef = useRef<{ wallStart: number; fromT: number; toT: number } | null>(null);
  // PERF: M9 — frame-synced rewind completion data (replaces setTimeout)
  const rewindCompletionRef = useRef<{
    rewindTo: number;
    audio: HTMLAudioElement | null;
    restoreLane: (lane: number) => void;
  } | null>(null);
  const rewindGraceUntilWallRef = useRef<number>(0);
  const rewindGraceUntilSongTimeRef = useRef<number>(0);
  const drawRef = useRef<(() => void) | null>(null);
  const continueTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishGameTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abandonTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  
  const isTutorialRef = useRef(new URLSearchParams(window.location.search).get("tutorial") === "true");
  const isTutorial = isTutorialRef.current;
  const activeTutorial = isTutorial;

  // ── Curriculum-Driven Tutorial State ──
  const TUTORIAL_STEPS: TutorialStepType[] = [
    'tap',
    'hold',
    'swipe',
    'hold-swipe',
    'slide',
    'remix',
    'lift',
  ];
  const REQUIRED_SUCCESSES_PER_STEP = 3;
  const [tutStepIndex, setTutStepIndex] = useState(0);
  const tutStepIndexRef = useRef(0);
  const [tutSuccessCount, setTutSuccessCount] = useState(0);
  const tutSuccessCountRef = useRef(0);
  const [tutChancesLeft, setTutChancesLeft] = useState(3);
  const tutChancesLeftRef = useRef(3);
  const [tutLastHitResult, setTutLastHitResult] = useState<'success' | 'miss' | null>(null);
  const [tutShowRewindModal, setTutShowRewindModal] = useState(false);
  const [tutShowHealthModal, setTutShowHealthModal] = useState(false);
  const [tutStage1Cleared, setTutStage1Cleared] = useState(false);
  const tutStage1ClearedRef = useRef(false);
  const isTutorialRewindingLessonRef = useRef(false);

  const [isTutorialHelpOpen, setIsTutorialHelpOpen] = useState(false);
  const isTutorialHelpOpenRef = useRef(false);

  const [retryCount, setRetryCount] = useState(0);
  // Ownership gate: the song that failed the card-ownership check + where to send the user back
  const [lockedSong, setLockedSong] = useState<GameSong | null>(null);
  const [lockedOrigin, setLockedOrigin] = useState("/songs");
  const [claimingCard, setClaimingCard] = useState(false);
  const [phase, setPhase] = useState<typeof phaseRef.current>("loading");
  const [countdown, setCountdown] = useState(3);
  const [displayGs, setDisplayGs] = useState<GameState>(gsRef.current);
  const [bufferPct, setBufferPct] = useState(0);
  const [loadMsg, setLoadMsg] = useState("FETCHING TRANSMISSION...");
  const [loadState, setLoadState] = useState<TransmissionLoadState>({
    step: 1,
    stepLabel: "FETCHING TRANSMISSION METADATA",
    detailMsg: "Finding the track…",
    bytesLoaded: 0,
    bytesTotal: 0,
    speedBps: 0,
    etaSeconds: 0,
    pct: 8,
    isStreaming: false,
    logs: [" [SYS] Connecting to transmission gateway..."],
  });


  // ── Frame-Perfect Video Recorder State (DEV SERVER ONLY) ──
  const isExportVideoRef = useRef<boolean>(
    Boolean(import.meta.env.DEV) && (
      new URLSearchParams(window.location.search).get("export") === "video" ||
      sessionStorage.getItem(`export_video_${songId}`) === "true"
    )
  );
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingProgress, setRecordingProgress] = useState(0);
  const [frameCount, setFrameCount] = useState(0);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoMimeType, setVideoMimeType] = useState<string>("video/mp4");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const frameCounterRef = useRef<number>(0);

  const [currentStage, setCurrentStage] = useState(1);
  const [stageStingerNumber, setStageStingerNumber] = useState<number | null>(null);
  const [stageStingerPhase, setStageStingerPhase] = useState<'cleared' | 'start' | 'transmission_complete'>('cleared');
  // While the stage stinger is up, HUD combo counters / power-up pills step aside so they
  // never sit on top of it (all HUD styles; selectors in neonHud.css).
  useEffect(() => {
    if (!stageStingerNumber) return;
    document.body.classList.add('pim-stinger');
    return () => document.body.classList.remove('pim-stinger');
  }, [stageStingerNumber]);
  const [isStageFadingOut, setIsStageFadingOut] = useState(false);
  const lastDetectedStageRef = useRef(1);
  const stingerTimeout1Ref = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stingerTimeout2Ref = useRef<ReturnType<typeof setTimeout> | null>(null);
  const puPanelRef = useRef<HTMLDivElement | null>(null);
  const puTextRef = useRef<HTMLDivElement | null>(null);
  const puBarRef = useRef<HTMLDivElement | null>(null);
  const resolvePendingPromiseRef = useRef<(() => void) | null>(null);
  const usePointerEventsRef = useRef(typeof window !== 'undefined' && 'PointerEvent' in window);
  const activeVisibleNotesRef = useRef<NoteState[]>([]);
  const noteWindowStartRef = useRef(0);
  const unresolvedNotesCountRef = useRef(0);
  const lastNoteTimeRef = useRef(0);
  const progressPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollGamepadRef = useRef<((t: number) => void) | null>(null);

  const prevPuStateRef = useRef<{
    label: string;
    color: string;
    multiplier: number;
    progress: number;
    visible: boolean;
  }>({
    label: "",
    color: "",
    multiplier: 0,
    progress: -1,
    visible: false,
  });

  const puTimerBarRef = useRef<HTMLDivElement | null>(null); // console rail / stanza power-up timer
  const puCircleRef = useRef<SVGCircleElement | null>(null); // beta HUD power-up ring
  const puPillRef = useRef<HTMLDivElement | null>(null);
  const puPillTextRef = useRef<HTMLSpanElement | null>(null);
  const puPillDotRef = useRef<HTMLSpanElement | null>(null);
  const puPillPingRef = useRef<HTMLSpanElement | null>(null);

  // ── Healing Hold Gauge (Top-Left Meter, Fills on Holds to Restore Misses) ──
  const healingGaugeRef = useRef<number>(0);
  const healingHealedFlashMsRef = useRef<number>(0);
  const healingActiveHoldLaneRef = useRef<number | null>(null);
  const healingGaugeFillRef = useRef<HTMLDivElement | null>(null);
  const healingGaugeLabelRef = useRef<HTMLSpanElement | null>(null);
  const healingGaugeHzRef = useRef<HTMLSpanElement | null>(null);
  const healingGaugeBoxRef = useRef<HTMLDivElement | null>(null);
  const healingBannerRef = useRef<HTMLDivElement | null>(null);

  const updateHealingGaugeDOM = useCallback((
    val: number,
    isHolding: boolean,
    holdLane: number | null,
    flashRestored: boolean
  ) => {
    if (!healingGaugeBoxRef.current) return;

    const pct = Math.max(0, Math.min(100, val * 100));
    const isFull = val >= 1.0;
    const freq = holdLane !== null ? (HEALING_LANE_FREQUENCIES[holdLane] ?? 132.0) : 132.0;

    if (healingGaugeFillRef.current) {
      healingGaugeFillRef.current.style.width = `${pct}%`;
      healingGaugeFillRef.current.style.background = isFull 
        ? 'linear-gradient(90deg, #00E5FF 0%, #39FF14 50%, #FFD700 100%)'
        : 'linear-gradient(90deg, #00E5FF 0%, #39FF14 100%)';
      healingGaugeFillRef.current.style.boxShadow = isHolding || isFull
        ? `0 0 16px ${isFull ? '#39FF14' : '#00E5FF'}`
        : 'none';
    }

    if (healingGaugeLabelRef.current) {
      healingGaugeLabelRef.current.textContent = isFull ? '100%' : isHolding ? 'HEALING' : 'HEAL';
      healingGaugeLabelRef.current.style.color = isFull ? '#39FF14' : isHolding ? '#00E5FF' : 'rgba(255,255,255,0.6)';
    }

    if (healingGaugeHzRef.current) {
      healingGaugeHzRef.current.textContent = isHolding ? `${Math.round(freq)}Hz` : `${Math.round(pct)}%`;
      healingGaugeHzRef.current.style.color = isHolding ? '#00E5FF' : 'rgba(255,255,255,0.4)';
    }

    if (healingGaugeBoxRef.current) {
      healingGaugeBoxRef.current.style.borderColor = isFull
        ? '#39FF14'
        : isHolding
          ? 'rgba(0, 229, 255, 0.7)'
          : 'rgba(255, 255, 255, 0.18)';
      healingGaugeBoxRef.current.style.boxShadow = isFull
        ? '0 0 20px rgba(57, 255, 20, 0.5), inset 0 0 10px rgba(57, 255, 20, 0.2)'
        : isHolding
          ? '0 0 15px rgba(0, 229, 255, 0.35), inset 0 0 8px rgba(0, 229, 255, 0.15)'
          : '0 4px 12px rgba(0, 0, 0, 0.6)';
    }

    if (healingBannerRef.current) {
      if (flashRestored) {
        const healedAge = Date.now() - healingHealedFlashMsRef.current;
        const prog = Math.min(1, healedAge / 1600);
        healingBannerRef.current.style.display = 'flex';
        healingBannerRef.current.style.opacity = String(Math.max(0, 1 - prog));
        healingBannerRef.current.style.transform = `translateY(-${prog * 20}px)`;
      } else {
        healingBannerRef.current.style.display = 'none';
      }
    }
  }, []);

  const updatePuDisplayDOM = useCallback((
    displayData: {
      label: string;
      color: string;
      multiplier: number;
      progress: number;
    } | null
  ) => {
    // PERF: Direct DOM mutation instead of React setState to eliminate 60fps re-renders during special moves
    if (!displayData) {
      if (puTimerBarRef.current) puTimerBarRef.current.style.display = "none";
      if (puCircleRef.current) puCircleRef.current.style.display = "none";
      if (puPillRef.current) puPillRef.current.style.display = "none";
      return;
    }

    if (puTimerBarRef.current) {
      puTimerBarRef.current.style.display = "block";
      puTimerBarRef.current.style.background = displayData.color;
      puTimerBarRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, displayData.progress ?? 0))})`;
      puTimerBarRef.current.style.boxShadow = `0 0 10px ${displayData.color}`;
    }
    if (puCircleRef.current) {
      puCircleRef.current.style.display = "block";
      puCircleRef.current.style.stroke = displayData.color;
      puCircleRef.current.style.strokeDashoffset = String(
        2 * Math.PI * 60 * (1 - Math.max(0, Math.min(1, displayData.progress ?? 0)))
      );
      puCircleRef.current.style.filter = `drop-shadow(0 0 12px ${displayData.color})`;
    }

    if (puPillRef.current) {
      puPillRef.current.style.display = "inline-flex";
      puPillRef.current.style.borderColor = `${displayData.color}45`;
      puPillRef.current.style.boxShadow = `0 0 20px ${displayData.color}35`;
      puPillRef.current.style.color = displayData.color;
    }
    if (puPillTextRef.current) {
      puPillTextRef.current.textContent = displayData.label;
    }
    if (puPillDotRef.current) {
      puPillDotRef.current.style.background = displayData.color;
    }
    if (puPillPingRef.current) {
      puPillPingRef.current.style.background = displayData.color;
    }
  }, []);

  const resetPuDisplayDOM = useCallback(() => {
    updatePuDisplayDOM(null);
  }, [updatePuDisplayDOM]);
  const [missCount, setMissCount] = useState(0);
  const [continueCountdown, setContinueCountdown] = useState(10);
  const [opts, setOpts] = useState<GameOpts>(loadOpts);
  const optsRef = useRef(opts);
  useEffect(() => { optsRef.current = opts; }, [opts]);
  // Note art: its own setting, or the skin that belongs to the HUD style.
  useEffect(() => {
    setNoteSkin(resolveNoteSkin(opts.noteSkin, opts.hudStyle));
    return () => setNoteSkin(null);
  }, [opts.hudStyle, opts.noteSkin]);

  // ── 6-Archetype Track Geometry & Stage Color Primer Engine ──
  const activeArchetypeRef = useRef<TrackArchetype>('cyber_tunnel');
  // Song time of the last rendered frame, so hit effects can find the moving 3D strike targets.
  const povFxClockRef = useRef(0);
  const [activeArchetype, setActiveArchetype] = useState<TrackArchetype>('cyber_tunnel');

  // ── POV Perspective Engine State ──
  const unlockedCheats = useVaultStore((state) => state.unlockedCheats);
  const isPovUnlocked = Boolean(unlockedCheats?.povChanger) || (typeof localStorage !== 'undefined' && localStorage.getItem("opt_unlocked_pov") === "true");

  const [activePovMode, setActivePovMode] = useState<PovMode>(opts.povMode || 'classic');
  const activePovModeRef = useRef(activePovMode);
  // The lock only counts while the POV changer is unlocked: otherwise its button is
  // hidden, and a lock saved earlier would freeze the stage camera with no way to undo it.
  const [isPovLocked, setIsPovLocked] = useState<boolean>(() => {
    return isPovUnlocked && typeof localStorage !== 'undefined' && localStorage.getItem('opt_povLocked') === 'true';
  });
  const isPovLockedRef = useRef(isPovLocked);
  const [povToast, setPovToast] = useState<{ mode: string; time: number } | null>(null);

  useEffect(() => {
    activePovModeRef.current = activePovMode;
  }, [activePovMode]);

  useEffect(() => {
    isPovLockedRef.current = isPovLocked;
  }, [isPovLocked]);

  useEffect(() => {
    if (opts.povMode) {
      setActivePovMode(opts.povMode);
      activePovModeRef.current = opts.povMode;
    }
  }, [opts.povMode]);

  const togglePovLock = useCallback(() => {
    const nextLocked = !isPovLockedRef.current;
    setIsPovLocked(nextLocked);
    isPovLockedRef.current = nextLocked;
    try {
      localStorage.setItem('opt_povLocked', String(nextLocked));
    } catch {}
    audioManager.playSfx('tap_nav', 0.15);
    setPovToast({
      mode: nextLocked ? 'PERSPECTIVE LOCKED 🔒' : 'PERSPECTIVE UNLOCKED 🔓',
      time: Date.now(),
    });
  }, []);

  const povTransitionRef = useRef<{
    startTime: number;
    duration: number;
    fromMode: PovMode;
    toMode: PovMode;
    warpAlpha: number;
  }>({
    startTime: 0,
    duration: 600,
    fromMode: opts.povMode || 'classic',
    toMode: opts.povMode || 'classic',
    warpAlpha: 0,
  });

  const POV_CONFIGS: Record<PovMode, { icon: string; short: string; full: string }> = {
    classic: { icon: '📐', short: '2.5D CLASSIC', full: '2.5D CLASSIC HIGHWAY' },
    flat_2d: { icon: '🎹', short: 'ORTHO 2D', full: 'ORTHOGRAPHIC 2D HIGHWAY' },
    canyon_run: { icon: '🏜️', short: 'CANYON RUN', full: 'DESERT CANYON RUN' },
    aurora_bridge: { icon: '🌉', short: 'AURORA BRIDGE', full: 'AURORA GLASS BRIDGE' },
    horizontal_drift: { icon: '⏩', short: 'SIDE DRIFT', full: 'HORIZONTAL SIDE-SCROLLER' },
    cyber_tunnel: { icon: '🌀', short: '3D TUNNEL', full: '3D CYBER TUNNEL VORTEX' },
    corkscrew: { icon: '🌪️', short: 'CORKSCREW', full: '3D CORKSCREW HELICAL SLIDE' },
    rollercoaster: { icon: '🎢', short: 'WAVE COASTER', full: '3D WAVE ROLLERCOASTER' },
    matrix_split: { icon: '🔀', short: 'SPLIT MATRIX', full: 'SPLIT HORIZON MATRIX' },
    cockpit_hud: { icon: '🏎️', short: 'PILOT HUD', full: 'STARFIGHTER COCKPIT HUD' },
    hyper_prism: { icon: '🪞', short: 'HYPER PRISM', full: 'PRISMATIC KALEIDOSCOPE' },
    dna_helix: { icon: '🧬', short: 'DNA HELIX', full: 'DNA DOUBLE-HELIX STRANDS' },
    vertigo_drop: { icon: '🏙️', short: 'VERTIGO DROP', full: 'SKYSCRAPER FREEFALL VERTIGO' },
    singularity_void: { icon: '🪐', short: 'SINGULARITY', full: 'SINGULARITY EVENT HORIZON' },
    ground_zero: { icon: '🚗', short: 'GROUND ZERO', full: 'ASPHALT GROUND ZERO BUMPER' },
    orbital_halo: { icon: '🌌', short: 'STARGATE HALO', full: 'CELESTIAL STARGATE HALO' },
    mobius_loop: { icon: '♾️', short: 'MÖBIUS LOOP', full: 'MÖBIUS INFINITY LOOP' },
    dynamic_stage: { icon: '🎥', short: 'DYNAMIC STAGE', full: 'DYNAMIC STAGE CAM' },
  };

  const cyclePovMode = useCallback(() => {
    const isUnlocked = Boolean(useVaultStore.getState().unlockedCheats?.povChanger) || (typeof localStorage !== 'undefined' && localStorage.getItem("opt_unlocked_pov") === "true");
    if (!isUnlocked) return;

    const modes: PovMode[] = [
      'classic',
      'flat_2d',
      'horizontal_drift',
      'cyber_tunnel',
      'corkscrew',
      'rollercoaster',
      'matrix_split',
      'cockpit_hud',
      'hyper_prism',
      'dna_helix',
      'vertigo_drop',
      'singularity_void',
      'ground_zero',
      'orbital_halo',
      'mobius_loop',
      'canyon_run',
      'aurora_bridge',
      'dynamic_stage'
    ];
    const currentIdx = modes.indexOf(activePovModeRef.current);
    const nextMode = modes[(currentIdx + 1) % modes.length];
    
    povTransitionRef.current = {
      startTime: Date.now(),
      duration: 600,
      fromMode: activePovModeRef.current,
      toMode: nextMode,
      warpAlpha: 1.0,
    };
    
    setActivePovMode(nextMode);
    activePovModeRef.current = nextMode;
    if (offscreenCanvasRef.current) {
      disposeCanvas(offscreenCanvasRef.current);
      offscreenCanvasRef.current = null; // Reset offscreen canvas cache to regenerate track geometry
    }
    audioManager.playSfx('menu_confirm', 0.18);

    const label = POV_CONFIGS[nextMode]?.full || nextMode.toUpperCase();
    setPovToast({ mode: label, time: Date.now() });
  }, []);

  const cycleArchetype = useCallback(() => {
    const list: TrackArchetype[] = ['corkscrew_slide', 'cyber_tunnel', 'wave_coaster', 'matrix_split'];
    const currIdx = list.indexOf(activeArchetypeRef.current);
    const nextIdx = (currIdx + 1) % list.length;
    const nextArch = list[nextIdx];
    activeArchetypeRef.current = nextArch;
    setActiveArchetype(nextArch);
    audioManager.playSfx('tap_nav', 0.15);
    setPovToast({
      mode: `DEV ARCHETYPE: ${ARCHETYPE_METAS[nextArch].name.toUpperCase()}`,
      time: Date.now(),
    });
    console.log(`[Dev Mode] Switched track archetype geometry to '${nextArch}' (${ARCHETYPE_METAS[nextArch].name})`);
  }, []);

  // Load and segment slideshow images for track customization
  useEffect(() => {
    if (opts.gameTrack !== 'slideshow') return;

    let active = true;

    const fetchAndSegment = async () => {
      const createdSlides: any[] = [];
      try {
        let imageUrls = staticImages.length > 0 ? [...staticImages] : ['/data/slideshow/cyber_dancer.jpg', '/data/slideshow/cyber_headphones.jpg', '/data/slideshow/cyber_dj.jpg'];
        
        const freeStella = localStorage.getItem('opt_free_stella_unlocked') === 'true';
        const purchasedString = localStorage.getItem('opt_purchased_stunners') || '[]';
        const purchasedList: string[] = JSON.parse(purchasedString);

        const filtered = imageUrls.filter((url: string) => {
          const isStella = /stella/i.test(url);
          if (!isStella) return true;
          if (freeStella) return true;
          return purchasedList.some((pUrl: string) => url.includes(pUrl) || pUrl.includes(url));
        });

        if (filtered.length > 0) {
          imageUrls = filtered;
        } else {
          imageUrls = ['/data/slideshow/cyber_dancer.jpg', '/data/slideshow/cyber_headphones.jpg', '/data/slideshow/cyber_dj.jpg'];
        }

        try {
          const res = await fetch('http://localhost:3002/api/slideshow-images')
            .catch(() => fetch('/api/slideshow-images'))
            .catch(() => null);
          if (res && res.ok) {
            const files = await res.json();
            if (files && files.length > 0) {
              imageUrls = files.filter((url: string) => {
                const isStella = /stella/i.test(url);
                if (!isStella) return true;
                if (freeStella) return true;
                return purchasedList.some((pUrl: string) => url.includes(pUrl) || pUrl.includes(url));
              });
            }
          }
        } catch (e) {
          console.warn('[GamePlay Slideshow] API offline, using fallback assets');
        }

        const colors = ['#00F0FF', '#39FF14', '#FF1493', '#FFD700', '#FF5500'];

        for (let idx = 0; idx < imageUrls.length; idx++) {
          const url = imageUrls[idx];
          let img = new Image();
          img.crossOrigin = 'anonymous';
          const sep = url.includes('?') ? '&' : '?';
          img.src = `${url}${sep}cors=1`;

          let loadOk = await new Promise<boolean>((resolve) => {
            img.onload = () => resolve(true);
            img.onerror = () => resolve(false);
          });

          let isTainted = false;
          // Fallback without crossOrigin if CORS rejected the request so it can still display
          if (!loadOk && active) {
            img = new Image();
            img.src = url;
            isTainted = true;
            await new Promise<void>((resolve) => {
              img.onload = () => resolve();
              img.onerror = () => resolve();
            });
          }

          if (!active) {
            createdSlides.forEach(s => disposeCanvas(s?.canvas));
            return;
          }
          if (img.naturalWidth === 0) continue;

          const w = img.naturalWidth;
          const h = img.naturalHeight;
          const tempCanvas = document.createElement('canvas');
          const targetH = 450;
          const targetW = Math.round((w / h) * targetH);
          tempCanvas.width = targetW;
          tempCanvas.height = targetH;
          const tCtx = tempCanvas.getContext('2d')!;
          tCtx.drawImage(img, 0, 0, targetW, targetH);
          if (!isTainted) {
            refineAndBlendEdges(tempCanvas, 32);
          }

          createdSlides.push({
            canvas: tempCanvas,
            width: targetW,
            height: targetH,
            glowColor: colors[idx % colors.length]
          });
        }

        if (active) {
          // Dispose previous slide canvases before assigning new ones
          if (slideshowSlidesRef.current) {
            slideshowSlidesRef.current.forEach(s => disposeCanvas(s?.canvas));
          }
          slideshowSlidesRef.current = createdSlides;
          currentSlideIdxRef.current = 0;
          nextSlideIdxRef.current = -1;
          slideTimeRef.current = 0;
          fadeAlphaRef.current = 1;
        } else {
          createdSlides.forEach(s => disposeCanvas(s?.canvas));
        }
      } catch (e) {
        createdSlides.forEach(s => disposeCanvas(s?.canvas));
        console.error('[GamePlay Slideshow Loader] Cutout generation failed:', e);
      }
    };

    fetchAndSegment();

    return () => {
      active = false;
    };
  }, [opts.gameTrack]);

  // Regenerate static track offscreen cache and re-scale canvas when options change
  useEffect(() => {
    optsRef.current = opts;
    if (opts.noteTheme !== 'artwork') {
      laneColorsRef.current = opts.laneColors;
    }
    const canvas = canvasRef.current;
    const wrapper = canvasWrapperRef.current;
    if (canvas && wrapper && wrapper.clientWidth > 0 && wrapper.clientHeight > 0) {
      const W = wrapper.clientWidth;
      const H = wrapper.clientHeight;
      const dpr = getEffectiveDpr(opts.renderResolution);
      const canvasWidth = Math.max(320, Math.floor(W * dpr));
      const canvasHeight = Math.max(240, Math.floor(H * dpr));
      if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        canvas.style.width = `${W}px`;
        canvas.style.height = `${H}px`;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.resetTransform();
          ctx.scale(dpr, dpr);
        }
      }
      const diffLevel = songRef.current?.difficultyLevel ?? 5;
      disposeCanvas(offscreenCanvasRef.current);
      offscreenCanvasRef.current = prerenderStaticTrack(
        W,
        H,
        dpr,
        diffLevel,
        laneColorsRef.current,
        opts.gameTrack,
        activePovModeRef.current
      );
    }
  }, [opts]);
  // Keep mutable refs current every render so draw/handlers always see latest values
  // without needing to be listed as useCallback dependencies.
  audioOffsetRef.current = opts.audioOffset;
  if (opts.noteTheme !== 'artwork') {
    laneColorsRef.current = opts.laneColors;
  }
  laneKeysRef.current = opts.laneKeys;
  laneAltKeysRef.current = opts.laneAltKeys;
  const [showOptions, setShowOptions] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [maxPossibleScore, setMaxPossibleScore] = useState(1);
  const maxPossibleScoreRef = useRef(1);
  const triggeredThresholdsRef = useRef<{ [key: number]: boolean }>({ 50: false, 75: false, 90: false });
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  useEffect(() => {
    const handler = () => {
      setOpts(loadOpts());
    };
    window.addEventListener("cheat_code_activated", handler);
    return () => window.removeEventListener("cheat_code_activated", handler);
  }, []);

  // Sync opts state with useVaultStore settings and options modal state changes
  const storeSettings = useVaultStore((state) => state.settings);
  const optionsModalOpen = useVaultStore((state) => state.optionsModalOpen);
  useEffect(() => {
    setOpts(loadOpts());
  }, [storeSettings, optionsModalOpen]);

  useLayoutEffect(() => {
    if (puPanelRef.current) {
      puPanelRef.current.style.display = "none";
    }
    if (puTextRef.current) {
      Object.assign(puTextRef.current.style, {
        color: "#E5B800",
        border: "2px solid #E5B800",
        background: "#E5B80018",
        textShadow: "0 0 20px #E5B800",
        boxShadow: "0 0 30px #E5B80040",
        clipPath: "polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)",
      });
    }
    if (puBarRef.current) {
      Object.assign(puBarRef.current.style, {
        width: "0%",
        background: "#E5B800",
      });
    }
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  };

  useEffect(() => {
    // Pre-load all gameplay-critical SFX for zero-latency playback
    audioManager.loadSfx("rewind");
    audioManager.loadSfx("gmeover");
    audioManager.loadSfx("outof_continues");
    audioManager.loadSfx("gameover_countdown");
    audioManager.loadSfx("hidden_secret_found");
    audioManager.loadSfx("song_completion");
    audioManager.loadSfx("select_start_song");
    audioManager.loadSfx("pause_2");
    audioManager.loadSfx("fusion");
  }, []);

  const lastSyncTimeRef = useRef(0);
  const lastReactSyncRef = useRef(0);
  // Direct DOM refs for high-frequency HUD updates (avoids React re-renders)
  const comboTextRef = useRef<HTMLSpanElement | null>(null);
  const accuracyTextRef = useRef<HTMLSpanElement | null>(null);
  const syncDisplay = useCallback(() => {
    const now = performance.now();
    if (now - lastSyncTimeRef.current >= 33) {
      lastSyncTimeRef.current = now;
      // PERF: Direct DOM mutation instead of React setState to avoid
      // re-rendering the entire 12,000-line component 30x/sec.
      // displayGs/displayJudge React state is still set at lower frequency
      // for non-HUD consumers (pause screen, results, etc.)
      const gs = gsRef.current;
      if (comboTextRef.current) comboTextRef.current.textContent = String(gs.combo);
      if (accuracyTextRef.current) {
        const tot = gs.perfectPlus + gs.perfects + gs.goods + gs.misses;
        const acc = tot > 0 ? ((gs.perfectPlus + gs.perfects * 0.9 + gs.goods * 0.5) / tot) * 100 : 0;
        accuracyTextRef.current.textContent = acc.toFixed(1) + '%';
      }
    }
    // Sync React state at ~10Hz (100ms) for HUD consumers (AnimatedScore, multiplier, progress ring)
    if (now - lastReactSyncRef.current >= 100) {
      lastReactSyncRef.current = now;
      setDisplayGs({ ...gsRef.current });
      // Prune expired judgments older than 450ms
      let write = 0;
      const arr = jRef.current;
      for (let i = 0; i < arr.length; i++) {
        if (now - arr[i].ts < 450) {
          arr[write++] = arr[i];
        }
      }
      arr.length = write;
    }
  }, []);
  // audioOffset (ms) compensates for speaker latency: subtract it so hits land in time
  // with what the player hears rather than what the audio clock reports.
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const introStartTimeRef = useRef<number | null>(null);

  // ── High-Precision Interpolated Audio Clock (Eliminates HTML5 Audio Buffer Jitter) ──
  const lastAudioCurrentTimeRef = useRef<number>(0);
  const lastAudioWallTimeRef = useRef<number>(0);
  const isAudioClockCalibratedRef = useRef<boolean>(false);

  const getT = useCallback(() => {
    if (phaseRef.current === "countdown" || phaseRef.current === "loading") {
      if (introStartTimeRef.current === null) {
        introStartTimeRef.current = performance.now();
      }
      return (performance.now() - introStartTimeRef.current) / 1000;
    }
    introStartTimeRef.current = null;

    const audio = audioRef.current;
    if (!audio) return 0;

    const rawT = audio.currentTime;
    const nowWall = performance.now();

    if (audio.paused || !isAudioClockCalibratedRef.current) {
      lastAudioCurrentTimeRef.current = rawT;
      lastAudioWallTimeRef.current = nowWall;
      isAudioClockCalibratedRef.current = !audio.paused;
      return rawT - audioOffsetRef.current / 1000;
    }

    // Check if audio element advanced its native buffer clock
    if (rawT !== lastAudioCurrentTimeRef.current) {
      lastAudioCurrentTimeRef.current = rawT;
      lastAudioWallTimeRef.current = nowWall;
      return rawT - audioOffsetRef.current / 1000;
    }

    // Interpolate high-precision fractional seconds between native audio buffer updates
    const elapsedSinceBuffer = (nowWall - lastAudioWallTimeRef.current) / 1000;
    // Bound interpolation to max 0.08s to prevent runaway if audio stalls
    const interpolatedT = lastAudioCurrentTimeRef.current + Math.min(0.08, Math.max(0, elapsedSinceBuffer));

    return interpolatedT - audioOffsetRef.current / 1000;
  }, []);

  const calcScore = useCallback(
    (combo: number, j: "PERFECT+" | "PERFECT" | "GOOD") => {
      const pu = puRef.current;
      const puMul = pu.active && getT() < pu.endTime ? pu.multiplier : 1;
      const diff = songRef.current?.difficultyLevel ?? 5;

      let comboMul = 1;
      if (diff <= 3) {
        // LIGHT (Level 1-3): Max 3x
        comboMul = combo < 10 ? 1 : combo < 25 ? 1.5 : combo < 50 ? 2 : 3;
      } else if (diff <= 6) {
        // DARK (Level 4-6): Max 4x
        comboMul = combo < 10 ? 1 : combo < 25 ? 1.5 : combo < 50 ? 2 : combo < 75 ? 3 : 4;
      } else {
        // VOID (Level 7-10): Max 5x
        comboMul = combo < 10 ? 1 : combo < 25 ? 1.5 : combo < 50 ? 2 : combo < 75 ? 3 : combo < 100 ? 4 : 5;
      }

      const base = j === "PERFECT+" ? 500 : j === "PERFECT" ? 300 : 150;
      return Math.round(base * puMul * comboMul);
    },
    [getT],
  );

  const checkPowerUps = useCallback(
    (combo: number) => {
      const pu = puRef.current;
      const t = getT();
      for (const pw of POWER_UPS) {
        if (combo >= pw.threshold && !pu.triggered.has(pw.threshold)) {
          pu.triggered.add(pw.threshold);
          const finalMultiplier = pw.multiplier + (pu.cycle || 0);
          const finalLabel = pw.type === "SIGNAL_LOCK" 
            ? "SIGNAL LOCK (SHIELD x2)" 
            : (pu.cycle > 0 ? `${pw.label} Lvl ${1 + pu.cycle}` : pw.label);

          Object.assign(pu, {
            active: pw.type,
            endTime: t + pw.duration,
            startTime: t,
            multiplier: finalMultiplier,
            color: pw.color,
            label: finalLabel,
            duration: pw.duration,
          });
          updatePuDisplayDOM({
            label: finalLabel,
            color: pw.color,
            multiplier: finalMultiplier,
            progress: 1,
          });
          const code = pw.type === "FEVER" ? 1 : pw.type === "SURGE" ? 2 : pw.type === "SIGNAL_LOCK" ? 3 : 0;
          gameSenseService.sendPowerup(code);
          if (pw.type === "SIGNAL_LOCK") {
            shieldChargesRef.current = 2;
            audioManager.playSfx("powerup_t1", 0.85);
            haptics.judgment('SIGNAL_LOCK');
          } else if (pw.type === "SURGE") {
            audioManager.playSfx("powerup_t2", 0.85);
            haptics.judgment('SURGE');
          } else if (pw.type === "FEVER") {
            audioManager.playSfx("powerup_t1", 0.80);
            haptics.judgment('FEVER');
          } else {
            audioManager.playSfx("powerup_t3", 0.90);
            haptics.heavyTap();
          }
          break;
        }
      }

      // Check score threshold triggers (L1: moved from render-phase to state updates)
      const maxPossibleScore = maxPossibleScoreRef.current;
      const score = gsRef.current.score;
      if (maxPossibleScore > 0) {
        const pct = (score / maxPossibleScore) * 100;
        const tt = triggeredThresholdsRef.current;
        if (pct >= 50 && !tt[50]) { tt[50] = true; audioManager.playSfx("hidden_secret_found", 0.5); }
        if (pct >= 75 && !tt[75]) { tt[75] = true; audioManager.playSfx("hidden_secret_found", 0.5); }
        if (pct >= 90 && !tt[90]) { tt[90] = true; audioManager.playSfx("hidden_secret_found", 0.5); }
      }
    },
    [getT],
  );

  const triggerHitFx = useCallback(
    (lane: number, kind: "PERFECT+" | "PERFECT" | "GOOD" | "SHIELDED" | "MISS", customY?: number, swipeDir?: Note['swipeDirection'], noteType?: Note['type']) => {
      const canvas = canvasRef.current;
      if (!canvas || (kind === "MISS" && noteType !== 'mine')) return;
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const geom = getStageGeometry(W, H);
      const { x: lx, w: lw } = laneAt(lane, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
      // In 3D POVs the strike target is wherever the projection lands, not the classic lane foot.
      const fxPov = activePovModeRef.current;
      const fxStage = lastDetectedStageRef.current;
      const fxTarget = fxPov !== 'classic' && !usesFlatHighway(fxPov) && (fxPov !== 'dynamic_stage' || fxStage >= 3)
        ? getArchetypeProjection(Math.max(0, Math.min(2, Math.round(lane))), 1, W, H, activeArchetypeRef.current, fxStage, povFxClockRef.current, fxPov)
        : null;
      const hitY = fxTarget ? fxTarget.y : geom.hitY;
      const cx = fxTarget ? fxTarget.x + fxTarget.w / 2 : lx + lw / 2;
      const color =
        kind === "SHIELDED"
          ? "#00FFDD"
          : getDifficultyLaneColor(laneColorsRef.current[Math.max(0, Math.min(2, Math.round(lane)))] || "#00E5FF", songRef.current?.difficultyLevel ?? 5, Math.max(0, Math.min(2, Math.round(lane))));

      const rawCount =
        kind === "SHIELDED"
          ? 20
          : kind === "PERFECT+"
            ? 18
            : kind === "PERFECT"
              ? 13
              : 9;

      let particleDensity = optsRef.current?.particleDensity || 'full';
      if (effGfxRef.current === 'low') particleDensity = 'minimal';
      else if (effGfxRef.current === 'medium') particleDensity = 'half';

      const count = particleDensity === 'minimal'
        ? Math.min(3, Math.ceil(rawCount * 0.25))
        : particleDensity === 'half'
          ? Math.ceil(rawCount * 0.5)
          : rawCount;

      // A touched mine gets only its explosion, not a hit pop
      if (noteType === 'mine') {
        if (particleDensity !== 'minimal') {
          spawnCelebration(celebrationsRef.current, 'mine', cx, customY !== undefined ? customY : hitY, Date.now(), particleDensity === 'half' ? 0.5 : 1);
        }
        return;
      }

      let swipeAngle: number | null = null;
      if (swipeDir) {
        if (swipeDir === 'up') swipeAngle = -Math.PI / 2;
        else if (swipeDir === 'down') swipeAngle = Math.PI / 2;
        else if (swipeDir === 'left') swipeAngle = Math.PI;
        else if (swipeDir === 'right') swipeAngle = 0;
        else if (swipeDir === 'up-left') swipeAngle = -Math.PI * 0.75;
        else if (swipeDir === 'up-right') swipeAngle = -Math.PI * 0.25;
        else if (swipeDir === 'down-left') swipeAngle = Math.PI * 0.75;
        else if (swipeDir === 'down-right') swipeAngle = Math.PI * 0.25;
      }

      const particles: HitParticle[] = [];
      for (let i = 0; i < count; i++) {
        let angle: number;
        let speed: number;
        let isSwipeLine = false;

        if (swipeAngle !== null) {
          angle = swipeAngle + (Math.random() - 0.5) * 0.45;
          speed = 220 + Math.random() * 220;
          isSwipeLine = true;
        } else {
          angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * (kind === "SHIELDED" ? 0.4 : 0.6);
          speed = kind === "SHIELDED" ? 120 + Math.random() * 200 : 90 + Math.random() * 160;
        }

        particles.push({
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (swipeAngle !== null ? 0 : (kind === "SHIELDED" ? 40 : 80)),
          size: (kind === "SHIELDED" ? 3 : 2.5) + Math.random() * 4.5,
          isSwipeLine,
        });
      }
      if (hitFxRef.current.length > 12) {
        hitFxRef.current.shift();
      }
      hitFxRef.current.push({
        lane,
        startMs: Date.now(),
        cx,
        cy: customY !== undefined ? customY : hitY,
        color,
        kind,
        particles,
        laneW: lw,
        shards: particleDensity === 'minimal' ? undefined : makeHitShards(kind, particleDensity === 'half' ? 6 : 12),
      });

      // Break (drop), accent (beat), remix, warp and lift notes get their own celebration on top
      if ((noteType === 'break' || noteType === 'accent' || noteType === 'remix' || noteType === 'warp' || noteType === 'warp-clear' || noteType === 'lift') && kind !== 'SHIELDED' && particleDensity !== 'minimal') {
        spawnCelebration(celebrationsRef.current, noteType, cx, customY !== undefined ? customY : hitY, Date.now(), particleDensity === 'half' ? 0.5 : 1);
      }
    },
    [],
  );

  const getTargetGainForLane = useCallback((lane: number) => {
    const mod = modifierRef.current;
    if (mod === 'vocal_isolation') {
      if (lane === 0) return 0.15;
      if (lane === 1) return 2.2;
      if (lane === 2) return 0.15;
    } else if (mod === 'bass_realm') {
      if (lane === 0) return 2.6;
      if (lane === 1) return 0.25;
      if (lane === 2) return 0.25;
    }
    return 1.0;
  }, []);

  const muteLane = useCallback((lane: number) => {
    const ctx = audioCtxRef.current;
    const gain = laneGainsRef.current[lane];
    if (!ctx || !gain || laneSilenced.current[lane]) return;
    laneSilenced.current[lane] = true;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.04, ctx.currentTime + 0.12);
    clearTimeout(laneRestoreTimers.current[lane]);
    laneRestoreTimers.current[lane] = setTimeout(() => {
      laneSilenced.current[lane] = false;
      const c = audioCtxRef.current;
      const g = laneGainsRef.current[lane];
      if (!c || !g) return;
      g.gain.cancelScheduledValues(c.currentTime);
      g.gain.setValueAtTime(g.gain.value, c.currentTime);
      g.gain.linearRampToValueAtTime(getTargetGainForLane(lane), c.currentTime + 0.4);
    }, 3500);
  }, [getTargetGainForLane]);

  const restoreLane = useCallback((lane: number) => {
    if (!laneSilenced.current[lane]) return;
    laneSilenced.current[lane] = false;
    clearTimeout(laneRestoreTimers.current[lane]);
    const ctx = audioCtxRef.current;
    const gain = laneGainsRef.current[lane];
    if (!ctx || !gain) return;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(getTargetGainForLane(lane), ctx.currentTime + 0.25);
  }, [getTargetGainForLane]);

  // First-run tips read the chart and the hit count through these (stable, ref-backed).
  const coachNotes = useCallback(() => notesRef.current.map(ns => ({ time: ns.note.time, hold: (ns.note.holdDuration ?? 0) > 0 })), []);
  const coachHits = useCallback(() => { const g = gsRef.current; return g.perfectPlus + g.perfects + g.goods; }, []);

  /** A miss costs a strike, or half of one in Relaxed and on the first run. */
  function addStrike() {
    const w = PLAYGAMA_MONTH ? MODE_TUNING[runModeRef.current].strikeWeight : 1;
    strikeDebtRef.current += w;
    if (strikeDebtRef.current >= 0.999) {
      strikeDebtRef.current -= 1;
      missCountRef.current++;
    }
  }

  const hitLane = useCallback(
    (lane: number, direction?: Note['swipeDirection'], touchId?: number) => {
      if (phaseRef.current !== "playing") return;
      if (PLAYGAMA_MONTH && !isTutorialRef.current) {
        const pt = getT();
        pressTimesRef.current.push(pt);
        if (!funnelRef.current.firstInput) {
          funnelRef.current.firstInput = true;
          trackFunnel('first_input', { song: songRef.current?.id, mode: runModeRef.current, song_time_ms: Math.round(pt * 1000), from_play_ms: msSincePlayPressed() });
        }
      }
      if (touchId !== undefined) {
        lastInputModalityRef.current = 'touch';
      }
      restoreLane(lane);
      const t = getT();
      // PERF: O(window) search starting from sliding window pointer with zero array allocations (M10)
      const allNotes = notesRef.current;
      const dl = songRef.current?.difficultyLevel ?? 5;
      const tp = songRef.current?.timingProfile;
      const maxDiff = missWindow(dl);
      let ns: NoteState | null = null;
      let minDiff = Infinity;
      const startIdx = noteWindowStartRef.current;
      for (let i = startIdx; i < allNotes.length; i++) {
        const candidate = allNotes[i];
        if (candidate.hit || candidate.missed || candidate.holdActive) continue;
        if (candidate.note.time - t > maxDiff + 0.15) break; // Past hit window
        if (candidate.note.lane === lane) {
          const d = isExportVideoRef.current ? 0 : Math.abs(candidate.note.time - t);
          if (d <= maxDiff) {
            const isCleanHit = isExportVideoRef.current || d <= goodWindow(dl, tp);
            // FIFO Priority: Earliest unhit note in this lane takes priority so earlier notes are never skipped!
            if (isCleanHit) {
              if (!ns || candidate.note.time < ns.note.time) {
                minDiff = d;
                ns = candidate;
                break; // Found earliest hittable note in this lane
              }
            } else if (!ns && d < minDiff) {
              minDiff = d;
              ns = candidate;
            }
          }
        }
      }
      if (!ns) return;
      const diff = minDiff;

      // Swipe check: swipe notes, lift notes, or notes with required swipeDirection ignore plain tap-down inputs
      const reqSwipeDir = ns.note.swipeDirection || (ns.note.type === "lift" ? "up" : undefined);
      const isSwipeNote = !isHoldNote(ns.note) && (ns.note.type === "swipe" || ns.note.type === "lift" || reqSwipeDir !== undefined);
      if (isSwipeNote) {
        if (!direction) return; // Plain tap-down does not complete a swipe/lift note
        if (reqSwipeDir && !isDirectionMatch(reqSwipeDir, direction)) return;
      }

      const isFever = puRef.current.active === "FEVER" && t < puRef.current.endTime;
      let j: "PERFECT+" | "PERFECT" | "GOOD" | null =
        diff <= perfectPlusWindow(dl, tp)
          ? "PERFECT+"
          : diff <= perfectWindow(dl, tp)
            ? "PERFECT"
            : diff <= goodWindow(dl, tp)
              ? "GOOD"
              : null;
      if (j === "PERFECT" && isFever) {
        j = "PERFECT+";
      }
      if (!j) return;

      if (ns.note.type === "mine") {
        ns.hit = true;
        ns.missed = true;
        unresolvedNotesCountRef.current--;
        const gs = gsRef.current;
        gs.score = Math.max(0, gs.score - 500);
        gs.combo = 0;
        gs.misses++;
        audioManager.playSfx("mine_explosion", 0.85);
        haptics.judgment('MINE', lane);
        addJudgment({ type: "MISS", lane, id: ++jCounter.current, ts: Date.now() });
        triggerHitFx(lane, "MISS", undefined, undefined, 'mine');
        syncDisplay();
        return;
      }

      recordedTelemetryRef.current.push({
        noteId: ns.note.id,
        time: t,
        judgment: j,
        offset: t - ns.note.time,
        lane: lane,
        type: ns.note.type
      });

      // Dynamic Live Auto-Sync: Micro-adjust audio offset toward natural hit timing
      if (optsRef.current.autoLatencyAdjust && Math.abs(t - ns.note.time) < 0.12) {
        const offsetMs = (t - ns.note.time) * 1000;
        audioOffsetRef.current += offsetMs * 0.04;
        audioOffsetRef.current = Math.max(-200, Math.min(300, audioOffsetRef.current));
      }

      const isHoldType = isHoldNote(ns.note);
      if (isHoldType) {
        ns.holdActive = true;
        ns.currentLane = lane;
        ns.originLane = lane;
        ns.touchId = touchId;
        ns.lastHapticTs = Date.now();
        audioManager.startHoldTone(ns.note.id, lane);
      } else {
        ns.hit = true;
        unresolvedNotesCountRef.current--;
      }

      const gs = gsRef.current;
      gs.score += calcScore(gs.combo, j);

      if (ns.note.type === "remix") {
        const fxName = audioManager.triggerRemixStemEffect(ns.note.remixEffect || "vocals_isolate", 5.0);
        remixEffectNameRef.current = fxName.toUpperCase().replace('_', ' ');
        remixFlashUntilRef.current = Date.now() + 5000;
        gs.score += 1000;

        // ── ACTUAL STEM GAIN MODULATION via laneGainsRef crossover bands ──
        // Lane 0 = lowpass (bass), Lane 1 = bandpass (mids/vocals), Lane 2 = highpass (treble/leads)
        const ctx = audioCtxRef.current;
        if (ctx && laneGainsRef.current.length === 3) {
          const now = ctx.currentTime;
          const rampIn = 0.15; // smooth ramp-in seconds
          const stemDuration = 5.0;
          const stemGains: [number, number, number] = (() => {
            switch (fxName) {
              case 'vocals_isolate': return [0.08, 2.4, 0.08]; // solo mids
              case 'bass_boost':     return [2.8, 0.2, 0.15];  // solo bass
              case 'drums_mute':     return [0.05, 1.2, 1.2];  // cut bass (drums live in low-end)
              case 'lead_solo':      return [0.1, 0.15, 2.6];  // solo treble
              default:               return [1.0, 1.0, 1.0];
            }
          })();
          laneGainsRef.current.forEach((g, i) => {
            g.gain.cancelScheduledValues(now);
            g.gain.setValueAtTime(g.gain.value, now);
            g.gain.linearRampToValueAtTime(stemGains[i], now + rampIn);
            // Schedule restore back to normal after duration
            g.gain.setValueAtTime(stemGains[i], now + stemDuration - 0.3);
            g.gain.linearRampToValueAtTime(getTargetGainForLane(i), now + stemDuration);
          });
        }
      } else if (ns.note.type === "break") {
        audioManager.playSfx("diamond", 0.8);
        gs.score += 1200;
      } else if (ns.note.type === "accent") {
        gs.score += 800;
      } else if (ns.note.type === "warp" || ns.note.type === "warp-clear") {
        gs.score += WARP_SCORE_BONUS;
        activateWarpRef.current(ns.note.type);
      }

      gs.combo++;
      gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
      gameSenseService.sendHit();
      gameSenseService.sendCombo(gs.combo);
      if (!isHoldType) {
        if (j === "PERFECT+") {
          gs.perfectPlus++;
          audioManager.playSfx("tap_perfect", 0.35);
        }
        else if (j === "PERFECT") {
          gs.perfects++;
          audioManager.playSfx("tap_perfect", 0.25);
        }
        else {
          gs.goods++;
          audioManager.playSfx("tap_nav", 0.15);
        }
      } else {
        // Hold/Slide note head: register score and judgment without jarring tap SFX
        if (j === "PERFECT+") gs.perfectPlus++;
        else if (j === "PERFECT") gs.perfects++;
        else gs.goods++;
      }
      if (ns.note.type === "swipe" || ns.note.swipeDirection) {
        audioManager.playSfx("swipe", 0.45);
        haptics.doubleTap();
      } else {
        haptics.judgment(j as any, lane);
      }
      checkPowerUps(gs.combo);

      addJudgment({ type: j, lane, id: ++jCounter.current, ts: Date.now(), partial: isHoldType });

      // ── Hit explosion effect ──
      triggerHitFx(lane, j, undefined, direction || ns.note.swipeDirection, ns.note.type);

      syncDisplay();
    },
    [getT, calcScore, checkPowerUps, syncDisplay, restoreLane, triggerHitFx, addJudgment],
  );

  const completeHoldNote = useCallback(
    (ns: NoteState) => {
      if (ns.hit) return;
      const isSurge = puRef.current.active === "SURGE" && getT() < puRef.current.endTime;
      if (isSurge || ns.autoplayedBySurge) return;
      audioManager.stopHoldTone(ns.note.id);

      // If it requires a swipe-release, releasing it without swiping is a miss!
      if (ns.note.swipeDirection) {
        const inRewindGrace = performance.now() < rewindGraceUntilWallRef.current || (rewindGraceUntilSongTimeRef.current > 0 && getT() < rewindGraceUntilSongTimeRef.current);
        if (inRewindGrace) {
          ns.holdActive = false;
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          audioManager.stopHoldTone(ns.note.id);
          return;
        }

        ns.holdActive = false;
        ns.missed = true;
        unresolvedNotesCountRef.current--;
        recordedTelemetryRef.current.push({
          noteId: ns.note.id,
          time: getT(),
          judgment: "MISS",
          offset: 0,
          lane: ns.note.lane,
          type: "hold"
        });
        lastMissLaneTimeRef.current[ns.note.lane] = Date.now();
        const gsx = gsRef.current;
        gsx.combo = 0;
        gsx.misses++;
        puRef.current.active = null;
        puRef.current.endTime = 0;
        updatePuDisplayDOM(null);
        gameSenseService.sendPowerup(0);
        puRef.current.triggered.clear();
        haptics.judgment('MISS', ns.note.lane);

        addJudgment({ type: "MISS", lane: ns.note.lane, id: ++jCounter.current, ts: Date.now() });
        const now = Date.now();
        if (now - lastMissTimeRef.current > 350) {
          addStrike();
          lastMissTimeRef.current = now;
        }
        setMissCount(missCountRef.current);
        if (triggerGameFail()) return;

        muteLane(ns.note.lane);
        syncDisplay();
        return;
      }

      // If it's a slide note, it must end in the targetLane
      if (ns.note.targetLane !== undefined && ns.currentLane !== ns.note.targetLane) {
        const isSignalLock = puRef.current.active === "SIGNAL_LOCK" && getT() < puRef.current.endTime && shieldChargesRef.current > 0;
        if (isSignalLock) {
          shieldChargesRef.current--;
          const activeLabel = `SIGNAL LOCK (SHIELD x${shieldChargesRef.current})`;
          puRef.current.label = activeLabel;
          updatePuDisplayDOM({
            label: activeLabel,
            color: puRef.current.color,
            multiplier: puRef.current.multiplier,
            progress: (puRef.current.endTime - getT()) / puRef.current.duration,
          });
          if (shieldChargesRef.current <= 0) {
            puRef.current.endTime = 0;
            puRef.current.active = null;
            updatePuDisplayDOM(null);
            gameSenseService.sendPowerup(0);
          }
          audioManager.playSfx("tap_nav", 0.35);
          triggerHitFx(ns.currentLane, "SHIELDED");

          // Treat as HIT with GOOD
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          ns.holdActive = false;
          recordedTelemetryRef.current.push({
            noteId: ns.note.id,
            time: getT(),
            judgment: "SHIELDED",
            offset: 0,
            lane: ns.currentLane,
            type: "hold"
          });
          const gs = gsRef.current;
          gs.score += calcScore(gs.combo, "GOOD");
          gs.combo++;
          gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
          gameSenseService.sendHit();
          gameSenseService.sendCombo(gs.combo);
          gs.goods++;
          checkPowerUps(gs.combo);
          addJudgment({ type: "SHIELDED", lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
          syncDisplay();
          return;
        } else {
          // Did not finish the slide
          ns.holdActive = false;
          ns.missed = true;
          unresolvedNotesCountRef.current--;
          recordedTelemetryRef.current.push({
            noteId: ns.note.id,
            time: getT(),
            judgment: "MISS",
            offset: 0,
            lane: ns.note.lane,
            type: "hold"
          });
          lastMissLaneTimeRef.current[ns.note.lane] = Date.now();
          const gsx = gsRef.current;
          gsx.combo = 0;
          gsx.misses++;
          gameSenseService.sendMiss();
          gameSenseService.sendCombo(0);
          // Deactivate power up on combo break
          puRef.current.active = null;
          puRef.current.endTime = 0;
          updatePuDisplayDOM(null);
          gameSenseService.sendPowerup(0);
          puRef.current.triggered.clear();
          haptics.error();

          addJudgment({ type: "MISS", lane: ns.note.lane, id: ++jCounter.current, ts: Date.now() });

          const now = Date.now();
          if (now - lastMissTimeRef.current > 350) {
            addStrike();
            lastMissTimeRef.current = now;
          }
          setMissCount(missCountRef.current);

          muteLane(ns.note.lane);
          syncDisplay();
          
          if (triggerGameFail()) return;
          return;
        }
      }

      if (ns.note.swipeDirection) {
        // Did not swipe! This is a miss!
        ns.holdActive = false;
        ns.missed = true;
        unresolvedNotesCountRef.current--;
        recordedTelemetryRef.current.push({
          noteId: ns.note.id,
          time: getT(),
          judgment: "MISS",
          offset: 0,
          lane: ns.note.lane,
          type: "hold"
        });
        const gsx = gsRef.current;
        gsx.combo = 0;
        gsx.misses++;
        puRef.current.active = null;
        puRef.current.endTime = 0;
        updatePuDisplayDOM(null);
        gameSenseService.sendPowerup(0);
        puRef.current.triggered.clear();
        haptics.error();

        addJudgment({ type: "MISS", lane: ns.note.lane, id: ++jCounter.current, ts: Date.now() });

        const now = Date.now();
        if (now - lastMissTimeRef.current > 350) {
          addStrike();
          lastMissTimeRef.current = now;
        }
        setMissCount(missCountRef.current);
        gameSenseService.sendMiss();
        gameSenseService.sendCombo(0);
        gameSenseService.sendHealth(3 - missCountRef.current);

        muteLane(ns.note.lane);
        syncDisplay();
        
        if (triggerGameFail()) return;
        return;
      }

      ns.hit = true;
      unresolvedNotesCountRef.current--;
      ns.holdActive = false;
      if (ns.holdProgress > 0.6) {
        const gs = gsRef.current;
        gs.score += calcScore(gs.combo, "PERFECT+");
        gs.combo++;
        gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
        gameSenseService.sendHit();
        gameSenseService.sendCombo(gs.combo);
        gs.perfectPlus++;
        checkPowerUps(gs.combo);
        haptics.mediumTap();
        audioManager.playSfx("tap_nav", 0.15);

        // Calculate visual tail Y position (top) at release time to center the explosion
        const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
        const W = (canvasRef.current?.width ?? 800) / dpr;
        const H = (canvasRef.current?.height ?? 600) / dpr;
        const hitY = getStageGeometry(W, H).hitY;
        const AT = approachTime(songRef.current?.difficultyLevel ?? 5);
        const spawnT = ns.note.time - AT;
        const prog = (getT() - spawnT) / AT;
        const holdDur = ns.note.holdDuration || 0.5;
        const headP = Math.max(0, prog - holdDur / AT);
        const headY = headP * hitY;
        const top = lerp(headY, hitY, ns.holdProgress);

        triggerHitFx(ns.currentLane, "PERFECT+", top);

        addJudgment({ type: "PERFECT+", lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
      } else if (ns.holdProgress >= 0.25) {
        const gs = gsRef.current;
        gs.score += calcScore(gs.combo, "GOOD");
        gs.combo++;
        gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
        gameSenseService.sendHit();
        gameSenseService.sendCombo(gs.combo);
        gs.goods++;
        checkPowerUps(gs.combo);
        haptics.lightTap();
        audioManager.playSfx("tap_nav", 0.15);
        addJudgment({ type: "GOOD", lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
      } else {
        // Hold dropped before 25%: count as MISS
        ns.hit = false;
        ns.missed = true;
        const gs = gsRef.current;
        gs.combo = 0;
        gs.misses++;
        puRef.current.active = null;
        puRef.current.endTime = 0;
        updatePuDisplayDOM(null);
        gameSenseService.sendPowerup(0);
        gameSenseService.sendMiss();
        gameSenseService.sendCombo(0);
        puRef.current.triggered.clear();
        haptics.error();
        muteLane(ns.note.lane);
        addJudgment({ type: "MISS", lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
        triggerGameFail();
      }
      syncDisplay();
    },
    [getT, calcScore, checkPowerUps, syncDisplay, muteLane, triggerHitFx, addJudgment],
  );

  const releaseLane = useCallback(
    (lane: number) => {
      if (phaseRef.current !== "playing") return;
      // PERF: Search from noteWindowStartRef instead of entire song (M10)
      const allNotes = notesRef.current;
      let ns: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const isHold = isHoldNote(n.note);
        if (isHold && n.holdActive && (Math.round(n.currentLane) === lane || n.note.lane === lane || n.note.targetLane === lane) && !n.hit) {
          ns = n;
          break;
        }
      }
      if (ns) {
        completeHoldNote(ns);
      }

      // Check candidate LIFT notes on this lane (release on beat timing from controller, keyboard, or touch)
      const t = getT();
      const tp = songRef.current?.timingProfile;
      const dl = songRef.current?.difficultyLevel ?? 5;
      const gw = goodWindow(dl, tp);
      let liftCandidate: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const bonusSec = (n.note.releaseWindowBonusMs || 0) / 1000;
        if (n.note.time - t > gw + bonusSec) break;
        if (n.note.type === "lift" && !n.hit && !n.missed && Math.abs(n.note.time - t) <= (gw + bonusSec) && (n.note.lane === lane || Math.round(n.currentLane) === lane)) {
          liftCandidate = n;
          break;
        }
      }

      if (liftCandidate) {
        liftCandidate.hit = true;
        unresolvedNotesCountRef.current--;
        const diff = Math.abs(liftCandidate.note.time - t);
        const bonusSec = (liftCandidate.note.releaseWindowBonusMs || 0) / 1000;
        const j: "PERFECT+" | "PERFECT" | "GOOD" =
          diff <= (perfectPlusWindow(dl, tp) + bonusSec)
            ? "PERFECT+"
            : diff <= (perfectWindow(dl, tp) + bonusSec)
              ? "PERFECT"
              : "GOOD";
        const gs = gsRef.current;
        gs.score += calcScore(gs.combo, j);
        gs.combo++;
        gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
        if (j === "PERFECT+") gs.perfectPlus++;
        else if (j === "PERFECT") gs.perfects++;
        else gs.goods++;

        audioManager.playSfx("tap_nav", 0.25);
        triggerHitFx(liftCandidate.currentLane, j, undefined, 'up', 'lift');
        addJudgment({ type: j, lane: liftCandidate.currentLane, id: ++jCounter.current, ts: Date.now() });
        syncDisplay();

        recordedTelemetryRef.current.push({
          noteId: liftCandidate.note.id,
          time: t,
          judgment: j,
          offset: t - liftCandidate.note.time,
          lane: liftCandidate.currentLane,
          type: "lift"
        });
      }
    },
    [completeHoldNote, getT, triggerHitFx, addJudgment, syncDisplay, calcScore],
  );

  const hitSwipeRelease = useCallback(
    (ns: NoteState, swipeDir: Note['swipeDirection']) => {
      if (phaseRef.current !== "playing" || ns.hit || !ns.holdActive) return;

      const t = getT();
      const holdDur = ns.note.holdDuration || 0.5;
      const releaseTargetTime = ns.note.time + holdDur;
      const diff = Math.abs(releaseTargetTime - t);
      const diffLevel = songRef.current?.difficultyLevel ?? 5;
      const tp = songRef.current?.timingProfile;
      const bonusSec = (ns.note.releaseWindowBonusMs || 0) / 1000;

      const ppW = perfectPlusWindow(diffLevel, tp) + bonusSec;
      const pW = perfectWindow(diffLevel, tp) + bonusSec;
      const gW = goodWindow(diffLevel, tp) + bonusSec;
      const mW = missWindow(diffLevel, tp) + bonusSec;

      let j: JudgmentDisplay["type"];
      if (diff <= ppW) j = "PERFECT+";
      else if (diff <= pW) j = "PERFECT";
      else if (diff <= gW) j = "GOOD";
      else if (diff <= mW) j = "GOOD";
      else j = "MISS";

      ns.hit = true;
      unresolvedNotesCountRef.current--;
      ns.holdActive = false;
      audioManager.stopHoldTone(ns.note.id);

      recordedTelemetryRef.current.push({
        noteId: ns.note.id,
        time: t,
        judgment: j,
        offset: t - releaseTargetTime,
        lane: ns.currentLane,
        type: "swipe_release"
      });

      const gs = gsRef.current;
      gs.score += calcScore(gs.combo, j);

      if (j === "MISS") {
        gs.combo = 0;
        gs.misses++;
        puRef.current.active = null;
        puRef.current.endTime = 0;
        updatePuDisplayDOM(null);
        gameSenseService.sendPowerup(0);
        puRef.current.triggered.clear();
        haptics.error();
        muteLane(ns.note.lane);
      } else {
        gs.combo++;
        gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
        gameSenseService.sendHit();
        gameSenseService.sendCombo(gs.combo);
        if (j === "PERFECT+") {
          gs.perfectPlus++;
          audioManager.playSfx("swipe", 0.7);
        } else if (j === "PERFECT") {
          gs.perfects++;
          audioManager.playSfx("swipe", 0.65);
        } else {
          gs.goods++;
          audioManager.playSfx("swipe", 0.5);
        }
      }

      checkPowerUps(gs.combo);
      haptics.doubleTap();

      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = (canvasRef.current?.width ?? 800) / dpr;
      const H = (canvasRef.current?.height ?? 600) / dpr;
      const hitY = getStageGeometry(W, H).hitY;
      triggerHitFx(ns.currentLane, j, hitY, swipeDir);

      addJudgment({ type: j, lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
      syncDisplay();
    },
    [getT, calcScore, checkPowerUps, syncDisplay, triggerHitFx, muteLane, addJudgment],
  );

  const moveHold = useCallback(
    (fromLane: number, toLane: number) => {
      if (phaseRef.current !== "playing") return;
      // PERF: Search from noteWindowStartRef instead of entire song (M10)
      const allNotes = notesRef.current;
      let ns: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const isHold = isHoldNote(n.note);
        if (isHold && n.holdActive && (n.currentLane === fromLane || n.note.lane === fromLane) && !n.hit) {
          ns = n;
          break;
        }
      }
      if (!ns) return;

      // Move the interaction to the new lane if it's a slide note
      if (ns.note.targetLane !== undefined && !ns.hit) {
        const reachedTarget = toLane === ns.note.targetLane && ns.currentLane !== ns.note.targetLane;
        ns.currentLane = toLane;

        if (reachedTarget) {
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          ns.holdActive = false;
          ns.holdProgress = 1.0;
          audioManager.stopHoldTone(ns.note.id); // Stop tone immediately on reached target

          const gs = gsRef.current;
          gs.score += calcScore(gs.combo, "PERFECT+");
          gs.combo++;
          gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
          gameSenseService.sendHit();
          gameSenseService.sendCombo(gs.combo);
          gs.perfectPlus++;
          checkPowerUps(gs.combo);
          haptics.mediumTap();

          // ── Slide success particle effect ──
          const canvas = canvasRef.current;
          if (canvas) {
            const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
            const W = canvas.width / dpr;
            const H = canvas.height / dpr;
            const hitY = getStageGeometry(W, H).hitY;
            const { x: lx, w: lw } = laneAt(toLane, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
            const cx = lx + lw / 2;
            const lc = getDifficultyLaneColor(laneColorsRef.current[toLane], songRef.current?.difficultyLevel ?? 5, toLane);
            const particles: HitParticle[] = [];
            for (let i = 0; i < 8; i++) {
              const angle = (Math.random() - 0.5) * Math.PI;
              const speed = 40 + Math.random() * 60;
              particles.push({
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 30,
                x: cx,
                y: hitY,
                radius: 3 + Math.random() * 3,
                color: lc,
                alpha: 1,
                life: 0.25,
                maxLife: 0.25,
              });
            }
            if (hitFxRef.current.length > 12) {
              hitFxRef.current.shift();
            }
            hitFxRef.current.push({
              lane: toLane,
              startMs: Date.now(),
              cx,
              cy: hitY,
              color: lc,
              kind: "PERFECT+",
              particles,
            });
          }

          addJudgment({ type: "PERFECT+", lane: toLane, id: ++jCounter.current, ts: Date.now() });
          syncDisplay();
        }
      }
    },
    [addJudgment, calcScore, checkPowerUps, syncDisplay],
  );

  const finishGame = useCallback((failed = false) => {
    if (phaseRef.current === "finished") return;
    const endSongTime = audioRef.current?.currentTime ?? 0;
    phaseRef.current = "finished";
    setPhase("finished");
    setDisplayGs({ ...gsRef.current });
    cancelAnimationFrame(rafRef.current);
    audioRef.current?.pause();
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }

    if (optsRef.current.autoLatencyAdjust) {
      const autoOffsetMs = Math.round(audioOffsetRef.current);
      localStorage.setItem("opt_audioOffset", String(autoOffsetMs));
    }

    const gs = gsRef.current;
    // Medal calculated on complete/clear, even if continues were used
    const continuesUsed = continueUsedRef.current;
    const medal = failed ? "NONE" : getMedal(gs.perfectPlus, gs.perfects, gs.goods, gs.misses);

    if (!failed) {
      audioManager.playSfx("song_completion", 0.9);
      audioManager.playSfx("overdrive_activate", 0.7);
      haptics.fusionSuccess();

      // Trigger final "TRANSMISSION COMPLETE" banner stinger
      if (stingerTimeout1Ref.current) clearTimeout(stingerTimeout1Ref.current);
      if (stingerTimeout2Ref.current) clearTimeout(stingerTimeout2Ref.current);
      setStageStingerNumber(6);
      setStageStingerPhase('transmission_complete');
    } else {
      haptics.error();
    }

    // A Chart Master Deluxe run keeps its own best and medal, apart from the track's.
    const saveId = songRef.current ? (songRef.current.deluxe ? `${songRef.current.id}_deluxe` : songRef.current.id) : '';
    // Monthly build: whether this run is the stage's first clear, read before
    // the save below so the results screen can call it out.
    const wasCleared = !!saveId && (
      (getMedalForSong(saveId) || '') !== '' || getHighScore(saveId) > 0 || hasModeFinish(saveId)
    );
    const wasPlatinum = !!saveId && getMedalForSong(saveId) === 'PLATINUM';
    // Monthly build: only Standard runs set medals, the track's best and the leaderboard total.
    const runMode = runModeRef.current;
    const ranked = !PLAYGAMA_MONTH || runMode === 'standard';
    const assisted = assistedRef.current;
    // Participation (spec section 7): scorable notes the player hit or at least tried for.
    const scorable = notesRef.current.filter(ns => ns.note.type !== 'mine' && (ns.note.type as string) !== 'ghost');
    const presses = pressTimesRef.current;
    const attempted = scorable.filter(ns => ns.hit || presses.some(pt => Math.abs(pt - ns.note.time) <= 0.6)).length;
    const participation = scorable.length ? attempted / scorable.length : 0;
    const judgedNotes = gs.perfectPlus + gs.perfects + gs.goods + gs.misses;
    const runAccuracy = judgedNotes > 0 ? ((gs.perfectPlus + gs.perfects) / judgedNotes) * 100 : 0;
    let chapterFirstFinish = false;

    // Save progress with error handling (the monthly build's tutorial node keeps no score)
    try {
      if (PLAYGAMA_MONTH && songRef.current && !failed && !isTutorial) {
        chapterFirstFinish = recordFinish(saveId, runMode, {
          score: gs.score, accuracy: parseFloat(runAccuracy.toFixed(2)), medal: ranked ? medal : 'NONE', assisted,
        });
      }
      if (songRef.current && !failed && !(PLAYGAMA_MONTH && isTutorial) && ranked) {
        const totalNotes = gs.perfectPlus + gs.perfects + gs.goods + gs.misses;
        const accuracy = totalNotes > 0 ? ((gs.perfectPlus + gs.perfects) / totalNotes) * 100 : 0;
        const rewardOpts = loadOpts();
        const isRewardEligible = rewardOpts.noteGenerationSource === 'auto' || !rewardOpts.noteGenerationSource;
        if (isRewardEligible) {
          saveHighScore(
            saveId,
            gs.score,
            parseFloat(accuracy.toFixed(2)),
            gs.maxCombo,
            medal,
            { events: recordedTelemetryRef.current }
          );
        } else {
          console.log(`[GamePlay] Score not saved — playing in ${rewardOpts.noteGenerationSource} mode (practice)`);
          // Save locally for personal tracking only
          try {
            localStorage.setItem(`practice_score_${saveId}_${rewardOpts.noteGenerationSource}`, JSON.stringify({ score: gs.score, accuracy: parseFloat(accuracy.toFixed(2)), maxCombo: gs.maxCombo, medal }));
          } catch (e) { /* ignore storage errors */ }
        }
        saveMedal(saveId, medal);
        saveScoreHistory(saveId, gs.score);
      }

      // Chapter Album (album builds): packs and stamps for this run, saved before results show them.
      let albumResult: Record<string, unknown> | undefined;
      if (ALBUM_ON && songRef.current && !isTutorial) {
        const reward = rewardRun({
          runId: `${saveId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          songId: songRef.current.id,
          failed,
          participation,
          mode: runMode,
          assisted,
          medal: ranked ? medal : 'NONE',
          deluxe: !!songRef.current.deluxe,
        });
        if (reward) {
          albumResult = {
            packs: reward.packs.map((p) => p.id),
            stamp: reward.stamp,
            stamps: reward.stamps,
            withheld: reward.withheld,
            saved: reward.saved,
          };
        }
      }

      // ── Aggregate per-lane accuracy from real telemetry ──
      const laneTelemetry: Record<number, { hits: number; perfectPlus: number; perfects: number; goods: number; misses: number }> = {};
      for (let li = 0; li < 3; li++) {
        laneTelemetry[li] = { hits: 0, perfectPlus: 0, perfects: 0, goods: 0, misses: 0 };
      }
      for (const ev of recordedTelemetryRef.current) {
        const lt = laneTelemetry[ev.lane];
        if (!lt) continue;
        lt.hits++;
        if (ev.judgment === 'PERFECT+') lt.perfectPlus++;
        else if (ev.judgment === 'PERFECT') lt.perfects++;
        else if (ev.judgment === 'GOOD') lt.goods++;
        else lt.misses++;
      }
      // Count misses per lane from notes that were missed (not in telemetry)
      for (const ns of notesRef.current) {
        if (ns.missed && !ns.hit && ns.note.type !== 'mine' && ns.note.type !== 'ghost') {
          const lt = laneTelemetry[ns.note.lane];
          if (lt) { lt.misses++; lt.hits++; }
        }
      }

      const sessionCover = typeof sessionStorage !== 'undefined'
        ? (sessionStorage.getItem(`active_cover_url_${songId}`) || sessionStorage.getItem('active_game_cover'))
        : null;
      const finalCover = songRef.current?.coverArt || sessionCover || (songRef.current as any)?.coverUrl;
      if (finalCover && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(`active_cover_url_${songId}`, finalCover);
      }

      sessionStorage.setItem(
        `result_${songId}`,
        JSON.stringify({
          score: gs.score,
          maxCombo: gs.maxCombo,
          perfectPlus: gs.perfectPlus,
          perfects: gs.perfects,
          goods: gs.goods,
          misses: gs.misses,
          medal: ranked ? medal : 'NONE',
          total: gs.perfectPlus + gs.perfects + gs.goods + gs.misses,
          failed,
          continuesUsed,
          laneTelemetry,
          coverUrl: finalCover,
          ...(PLAYGAMA_MONTH > 0 ? {
            firstClear: !failed && !wasCleared,
            firstPlatinum: ranked && medal === 'PLATINUM' && !wasPlatinum,
            mode: runMode,
            assisted,
            chapterFirstFinish,
            participation: Math.round(participation * 100),
            ...(albumResult ? { album: albumResult } : {}),
          } : {}),
        }),
      );
    } catch (err) {
      console.error("Failed to save game results:", err);
    }

    if (PLAYGAMA_MONTH && !isTutorial) {
      trackFunnel('run_ended', {
        song: songRef.current?.id, outcome: failed ? 'failed' : 'completed', mode: runMode, assisted,
        accuracy: Math.round(runAccuracy), participation: Math.round(participation * 100),
        score: gs.score, song_time_ms: Math.round(endSongTime * 1000),
        wall_ms: funnelRef.current.playWall ? Date.now() - funnelRef.current.playWall : null,
        first_finish: chapterFirstFinish,
      });
    }

    // Only navigate to results if not exporting video (or user closes export modal)
    if (!isExportVideoRef.current) {
      if (!failed) {
        // Show TRANSMISSION COMPLETE stinger, fade out stage, then navigate
        setTimeout(() => {
          if (phaseRef.current === "unmounted") return;
          setIsStageFadingOut(true);
        }, 1800);

        finishGameTimeoutRef.current = setTimeout(() => {
          if (phaseRef.current === "unmounted") return;
          if (isTutorial) {
            setLocation(`/tutorial?phase=results&score=${gs.score}`);
          } else if (instantWarpPendingRef.current && songId) {
            setLocation(secretLevelPath('shooter', songId, 'warp'));
          } else if (warpClearUnlockedRef.current && songId) {
            // Cleared a song with an unlocked warp: the secret runner level comes first
            setLocation(secretLevelPath('runner', songId, 'warp-clear'));
          } else {
            setLocation(`/results/${songId}`);
          }
        }, 2500);
      } else {
        finishGameTimeoutRef.current = setTimeout(() => {
          if (phaseRef.current === "unmounted") return;
          if (isTutorial) {
            setLocation(`/tutorial?phase=results&score=${gs.score}`);
          } else if (instantWarpPendingRef.current && songId) {
            setLocation(secretLevelPath('shooter', songId, 'warp'));
          } else {
            setLocation(`/results/${songId}`);
          }
        }, 300);
      }
    }
  }, [songId, setLocation, isTutorial]);

  // Secret warp hit: 'warp' leaves for the shooter level right away,
  // 'warp-clear' unlocks the runner level for when the song is cleared.
  activateWarpRef.current = (type: WarpType) => {
    collectWarpWhistle();
    audioManager.playSfx("hidden_secret_found", 0.9);
    haptics.fusionSuccess();
    if (type === 'warp') {
      warpBannerRef.current = { text: 'WARP!', until: Date.now() + INSTANT_WARP_DELAY_MS + 400, instant: true };
      instantWarpPendingRef.current = true;
      setTimeout(() => {
        // If the song already finished, finishGame routes to the warp instead
        if (phaseRef.current === "unmounted" || phaseRef.current === "finished" || !songId) return;
        phaseRef.current = "finished";
        cancelAnimationFrame(rafRef.current);
        audioRef.current?.pause();
        // Remember where the transmission stopped so it resumes there after the level
        saveWarpResume({
          songId,
          time: audioRef.current?.currentTime ?? getT(),
          search: window.location.search,
          gs: { ...gsRef.current },
          missCount: missCountRef.current,
          continuesUsed: continueUsedRef.current,
          shieldCharges: shieldChargesRef.current,
          powerUp: { ...puRef.current, triggered: [...puRef.current.triggered] },
          resolvedNotes: notesRef.current.filter(ns => ns.hit || ns.missed).map(ns => noteKey(ns.note)),
          telemetry: [...recordedTelemetryRef.current],
        });
        setLocation(secretLevelPath('shooter', songId, 'warp'));
      }, INSTANT_WARP_DELAY_MS);
    } else {
      warpClearUnlockedRef.current = true;
      warpBannerRef.current = { text: 'WARP UNLOCKED · CLEAR THE SONG', until: Date.now() + 3500, instant: false };
    }
  };

  // Ownership-gate claim funnel: claim today's free card, then re-run init to play.
  const handleClaimAndPlay = useCallback(async () => {
    if (!lockedSong || claimingCard) return;
    setClaimingCard(true);
    try {
      const card = await useVaultStore.getState().silentClaimDailyDrop(lockedSong.day);
      if (card || ownsCardForDay(useVaultStore.getState().collection, lockedSong.day)) {
        setLockedSong(null);
        phaseRef.current = "loading";
        setPhase("loading");
        setRetryCount((c) => c + 1); // re-trigger init
      }
    } catch (err) {
      console.error("[GamePlay] Claim-and-play failed:", err);
    } finally {
      setClaimingCard(false);
    }
  }, [lockedSong, claimingCard]);

  const doAbandon = useCallback(() => {
    if (phaseRef.current === "finished") return;
    audioManager.stopSfx("gameover_countdown");
    if (phaseRef.current === "continue") {
      finishGame(true);
      return;
    }
    phaseRef.current = "finished";
    cancelAnimationFrame(rafRef.current);
    audioRef.current?.pause();
    const elapsedTime = audioRef.current?.currentTime || 0;
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }

    // Log game abandon event
    const gs = gsRef.current;
    if (PLAYGAMA_MONTH && !isTutorialRef.current) {
      const judged = gs.perfectPlus + gs.perfects + gs.goods + gs.misses;
      trackFunnel('run_ended', {
        song: songRef.current?.id, outcome: 'quit', mode: runModeRef.current, assisted: assistedRef.current,
        accuracy: judged ? Math.round(((gs.perfectPlus + gs.perfects) / judged) * 100) : 0,
        score: gs.score, song_time_ms: Math.round(elapsedTime * 1000),
        wall_ms: funnelRef.current.playWall ? Date.now() - funnelRef.current.playWall : null,
      });
    }
    logAnalyticsEvent('game_abandon', {
      songId: songId,
      score: gs.score,
      maxCombo: gs.maxCombo,
      elapsedTime: Number(elapsedTime.toFixed(2))
    });

    const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
    const dest = origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign';
    abandonTimeoutRef.current = setTimeout(() => {
      if (phaseRef.current === "unmounted") return;
      setLocation(dest);
    }, 100);
  }, [songId, setLocation, finishGame]);

  function triggerGameFail(): boolean {
    const inRewindGrace = performance.now() < rewindGraceUntilWallRef.current || (rewindGraceUntilSongTimeRef.current > 0 && getT() < rewindGraceUntilSongTimeRef.current);
    if (inRewindGrace) return false;

    if (missCountRef.current >= 3 && optsRef.current.missSystem && !activeTutorial && PLAYGAMA_MONTH && MODE_TUNING[runModeRef.current].assist) {
      // Relaxed / first run: out of strikes turns Assist on and the song plays on.
      // Misses still count and still show; nothing is faked.
      missCountRef.current = 0;
      strikeDebtRef.current = 0;
      setMissCount(0);
      restoreLane(0);
      restoreLane(1);
      restoreLane(2);
      warpBannerRef.current = { text: t('ASSIST ON · KEEP PLAYING'), until: Date.now() + 2600, instant: false };
      if (!assistedRef.current) {
        assistedRef.current = true;
        const gs0 = gsRef.current;
        const judged = gs0.perfectPlus + gs0.perfects + gs0.goods + gs0.misses;
        trackFunnel('assist_activated', {
          song: songRef.current?.id, mode: runModeRef.current, stage: lastDetectedStageRef.current,
          song_time_ms: Math.round(getT() * 1000),
          accuracy: judged ? Math.round(((gs0.perfectPlus + gs0.perfects) / judged) * 100) : 0,
        });
      }
      return false;
    }
    if (missCountRef.current >= 3 && optsRef.current.missSystem && !activeTutorial) {
      audioManager.stopAllHoldTones();
      const audio = audioRef.current;
      if (audio) {
        rewindToRef.current = Math.max(0, audio.currentTime - 2.5);
        audio.pause();
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (continueUsedRef.current >= 3) {
        audioManager.playSfx("outof_continues", 0.85);
        finishGame(true);
      } else {
        phaseRef.current = "continue";
        setPhase("continue");
        audioManager.playSfx("gmeover", 0.7);
        laneRestoreTimers.current.forEach(clearTimeout);
        if (continueTimeoutRef.current) {
          clearTimeout(continueTimeoutRef.current);
          continueTimeoutRef.current = null;
        }
        if (finishGameTimeoutRef.current) {
          clearTimeout(finishGameTimeoutRef.current);
          finishGameTimeoutRef.current = null;
        }
        if (abandonTimeoutRef.current) {
          clearTimeout(abandonTimeoutRef.current);
          abandonTimeoutRef.current = null;
        }
      }
      return true;
    }
    return false;
  }

  const doReturn = useCallback(() => {
    if (phaseRef.current !== "continue") return; // guard against double-firing!
    audioManager.stopAllHoldTones();
    audioManager.stopSfx("gameover_countdown");
    playRewindSound();
    continueUsedRef.current++;

    // Log game continue telemetry event
    logAnalyticsEvent('game_continue', {
      songId: songId,
      continueIndex: continueUsedRef.current
    });

    haptics.fusionProgress();

    // Stop any existing draw loop first
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }

    const audio = audioRef.current;
    const rewindTo = rewindToRef.current;
    const fromT = audio?.currentTime ?? (rewindTo + 2.5);

    // Pre-seek audio element immediately so it is ready by the end of the 1.2s rewind animation
    if (audio) {
      audio.currentTime = rewindTo;
    }

    // Arm 1-second grace window after rewind so incoming/close notes don't immediately trigger misses
    rewindGraceUntilWallRef.current = performance.now() + 1200 + 1000;
    rewindGraceUntilSongTimeRef.current = rewindTo + 1.0;

    // Reset input states immediately so rewinding highway doesn't have ghost touches/keys
    laneRef.current.forEach((l) => {
      l.pressed = false;
      l.touchId = undefined;
      l.isArrow = null;
    });
    touchStartPos.current = {};

    // Reset sliding window pointer on rewind so notes in the rewind window are visible and searchable
    noteWindowStartRef.current = 0;

    // Restore note states in bounded rewind window: undo misses and reset in-flight active holds
    // CRITICAL: NEVER reset ns.hit to false! Successfully tapped notes must stay hit and not replenish!
    notesRef.current.forEach((ns) => {
      const holdDur = ns.note.holdDuration || (ns.note.type === "hold" || ns.note.type === "hold-swipe" ? 0.5 : 0);
      const holdEnd = ns.note.time + holdDur;
      const inRewindWindow = (ns.note.time >= rewindTo - 0.5 && ns.note.time <= fromT + 0.5) ||
                             (holdEnd >= rewindTo - 0.5 && ns.note.time <= fromT + 0.5);
      if (inRewindWindow) {
        if (ns.missed) {
          ns.missed = false;
          unresolvedNotesCountRef.current++;
          gsRef.current.misses = Math.max(0, gsRef.current.misses - 1);
        }
        if (ns.holdActive) {
          ns.holdActive = false;
          ns.holdProgress = 0;
          ns.autoplayedBySurge = false;
          ns.currentLane = ns.note.lane;
          ns.visualLane = ns.note.lane;
          ns.originLane = ns.note.lane;
          ns.touchId = undefined;
        }
      }
    });

    // Arm the backwards animation — draw loop reads this to compute fake time
    rewindAnimRef.current = { wallStart: performance.now(), fromT, toT: rewindTo };

    // Reset miss counter immediately (pips clear visually)
    missCountRef.current = 0;
    strikeDebtRef.current = 0;
    lastMissTimeRef.current = 0;
    setMissCount(0);
    gameSenseService.sendHealth(3);
    gameSenseService.sendCombo(0);

    // Start the rewind render loop NOW so highway plays backwards
    phaseRef.current = "rewinding";
    setPhase("rewinding");
    rafRef.current = requestAnimationFrame(() => drawRef.current?.());

    // PERF: Rewind completion is now driven by the draw loop instead of setTimeout (M9).
    // The draw loop checks rewindAnimRef.wallStart + 1200ms and calls completeRewind.
    // This eliminates race conditions from backgrounding, pausing, or unmounting during the 1.2s window.
    rewindCompletionRef.current = {
      rewindTo,
      audio,
      restoreLane,
    };
  }, [restoreLane]);

  // ── Tutorial Stage 1 Curriculum Handlers ──
  const scheduleNotesForStep = useCallback((step: TutorialStepType, startT: number) => {
    const bpm = songRef.current?.bpm || 120;
    const newNotes = createTutorialNotesForStep(step, bpm, startT, Date.now() % 100000);
    const pastHitNotes = notesRef.current.filter((ns) => ns.hit);
    const newNoteStates: NoteState[] = newNotes.map((n) => ({
      note: n,
      hit: false,
      missed: false,
      holdActive: false,
      holdProgress: 0,
      currentLane: n.lane,
      originLane: n.lane,
      visualLane: n.lane,
    }));
    notesRef.current = [...pastHitNotes, ...newNoteStates];
    unresolvedNotesCountRef.current = newNoteStates.length;
    lastNoteTimeRef.current = Math.max(...notesRef.current.map((ns) => ns.note.time));
    noteWindowStartRef.current = 0;
  }, []);

  const advanceTutorialStep = useCallback(() => {
    const nextIdx = tutStepIndexRef.current + 1;
    tutSuccessCountRef.current = 0;
    setTutSuccessCount(0);
    tutChancesLeftRef.current = 3;
    setTutChancesLeft(3);

    if (nextIdx >= TUTORIAL_STEPS.length) {
      tutStage1ClearedRef.current = true;
      setTutStage1Cleared(true);
      audioManager.playSfx("select_start_song", 0.9);
      setTimeout(() => {
        finishGame(false);
      }, 2200);
      return;
    }

    tutStepIndexRef.current = nextIdx;
    setTutStepIndex(nextIdx);

    const nextStep = TUTORIAL_STEPS[nextIdx];
    if (nextStep === 'hold') {
      audioRef.current?.pause();
      isTutorialHelpOpenRef.current = true;
      setTutShowHealthModal(true);
      return;
    }

    const currentT = audioRef.current?.currentTime ?? getT();
    scheduleNotesForStep(nextStep, currentT + 2.2);
  }, [finishGame, getT, scheduleNotesForStep]);

  const triggerTutorialRewind = useCallback(() => {
    audioManager.stopAllHoldTones();
    audioManager.stopSfx("gameover_countdown");
    playRewindSound();

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }

    const audio = audioRef.current;
    const currentT = audio?.currentTime ?? getT();
    const rewindTo = Math.max(0, currentT - 2.5);
    rewindToRef.current = rewindTo;
    const fromT = currentT;

    if (audio) {
      audio.currentTime = rewindTo;
    }

    rewindGraceUntilWallRef.current = performance.now() + 1200 + 1000;
    rewindGraceUntilSongTimeRef.current = rewindTo + 1.0;

    laneRef.current.forEach((l) => {
      l.pressed = false;
      l.touchId = undefined;
      l.isArrow = null;
    });
    touchStartPos.current = {};
    noteWindowStartRef.current = 0;

    notesRef.current.forEach((ns) => {
      const holdDur = ns.note.holdDuration || (ns.note.type === "hold" || ns.note.type === "hold-swipe" ? 0.5 : 0);
      const holdEnd = ns.note.time + holdDur;
      const inRewindWindow = (ns.note.time >= rewindTo - 0.5 && ns.note.time <= fromT + 0.5) ||
                             (holdEnd >= rewindTo - 0.5 && ns.note.time <= fromT + 0.5);
      if (inRewindWindow) {
        if (ns.missed) {
          ns.missed = false;
          unresolvedNotesCountRef.current++;
          gsRef.current.misses = Math.max(0, gsRef.current.misses - 1);
        }
        if (ns.holdActive) {
          ns.holdActive = false;
          ns.holdProgress = 0;
          ns.autoplayedBySurge = false;
          ns.currentLane = ns.note.lane;
          ns.visualLane = ns.note.lane;
          ns.originLane = ns.note.lane;
          ns.touchId = undefined;
        }
      }
    });

    const currentStep = TUTORIAL_STEPS[tutStepIndexRef.current];
    scheduleNotesForStep(currentStep, rewindTo + 2.0);

    rewindAnimRef.current = { wallStart: performance.now(), fromT, toT: rewindTo };
    missCountRef.current = 0;
    lastMissTimeRef.current = 0;
    setMissCount(0);
    tutChancesLeftRef.current = 3;
    setTutChancesLeft(3);

    isTutorialRewindingLessonRef.current = true;
    phaseRef.current = "rewinding";
    setPhase("rewinding");
    rafRef.current = requestAnimationFrame(() => drawRef.current?.());

    rewindCompletionRef.current = {
      rewindTo,
      audio,
      restoreLane,
    };
  }, [getT, restoreLane, scheduleNotesForStep]);

  const handleTutorialJudgment = useCallback((newJ: JudgmentDisplay) => {
    if (!activeTutorial || tutStage1ClearedRef.current) return;
    // Hold-type note heads fire their own judgment before the hold resolves;
    // only the resolving judgment counts, so one note = one success.
    if (newJ.partial) return;

    const isHit = newJ.type === 'PERFECT+' || newJ.type === 'PERFECT' || newJ.type === 'GOOD';
    const isMiss = newJ.type === 'MISS';

    if (isHit) {
      const nextCount = tutSuccessCountRef.current + 1;
      tutSuccessCountRef.current = nextCount;
      setTutSuccessCount(nextCount);
      setTutLastHitResult('success');
      audioManager.playSfx('select_start_song', 0.45);
      setTimeout(() => setTutLastHitResult(null), 1800);

      if (nextCount >= REQUIRED_SUCCESSES_PER_STEP) {
        advanceTutorialStep();
      } else {
        // Ensure continuous notes are available for remaining hits
        const audio = audioRef.current;
        const currentT = audio?.currentTime ?? getT();
        const unhitNotes = notesRef.current.filter((ns) => !ns.hit && !ns.missed && ns.note.time > currentT);
        if (unhitNotes.length < (REQUIRED_SUCCESSES_PER_STEP - nextCount)) {
          const currentStep = TUTORIAL_STEPS[tutStepIndexRef.current];
          scheduleNotesForStep(currentStep, currentT + 2.0);
        }
      }
    } else if (isMiss) {
      setTutLastHitResult('miss');
      setTimeout(() => setTutLastHitResult(null), 1800);
      const remaining = tutChancesLeftRef.current - 1;
      tutChancesLeftRef.current = Math.max(0, remaining);
      setTutChancesLeft(tutChancesLeftRef.current);

      if (tutChancesLeftRef.current <= 0) {
        triggerTutorialRewind();
      } else {
        // Ensure there are still notes coming if previous notes were consumed
        const audio = audioRef.current;
        const currentT = audio?.currentTime ?? getT();
        const unhitNotes = notesRef.current.filter((ns) => !ns.hit && !ns.missed && ns.note.time > currentT);
        if (unhitNotes.length < (REQUIRED_SUCCESSES_PER_STEP - tutSuccessCountRef.current)) {
          const currentStep = TUTORIAL_STEPS[tutStepIndexRef.current];
          scheduleNotesForStep(currentStep, currentT + 2.0);
        }
      }
    }
  }, [activeTutorial, advanceTutorialStep, getT, scheduleNotesForStep, triggerTutorialRewind]);

  useEffect(() => {
    tutorialJudgmentHandlerRef.current = handleTutorialJudgment;
  }, [handleTutorialJudgment]);

  const handleDismissRewindModal = useCallback(() => {
    setTutShowRewindModal(false);
    isTutorialHelpOpenRef.current = false;
    tutChancesLeftRef.current = 3;
    setTutChancesLeft(3);
    const audio = audioRef.current;
    if (audio) {
      audio.play().catch(() => {});
    }
    rafRef.current = requestAnimationFrame(() => drawRef.current?.());
  }, []);

  const handleDismissHealthModal = useCallback(() => {
    setTutShowHealthModal(false);
    isTutorialHelpOpenRef.current = false;
    const currentT = audioRef.current?.currentTime ?? getT();
    scheduleNotesForStep('hold', currentT + 2.2);
    const audio = audioRef.current;
    if (audio) {
      audio.play().catch(() => {});
    }
    rafRef.current = requestAnimationFrame(() => drawRef.current?.());
  }, [getT, scheduleNotesForStep]);

  // Auto-abandon countdown while continue screen is visible
  useEffect(() => {
    if (phase !== "continue") return;
    setContinueCountdown(10);
    // Play the tense countdown loop once on entry
    audioManager.playSfx("gameover_countdown", 0.55);
    let count = 10;
    const id = setInterval(() => {
      count--;
      setContinueCountdown(count);
      if (count <= 0) {
        clearInterval(id);
        audioManager.stopSfx("gameover_countdown");
        finishGame(true);
      }
    }, 1000);
    return () => {
      clearInterval(id);
      audioManager.stopSfx("gameover_countdown");
    };
  }, [phase, finishGame]);

  // ═══════════════════════════════════════════════════════════════
  //  DRAW LOOP
  // ═══════════════════════════════════════════════════════════════
  const draw = useCallback(() => {
    if (phaseRef.current === "unmounted") {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      return;
    }

    const canvas = canvasRef.current;
    const phase = phaseRef.current;
    if (!canvas || (phase !== "playing" && phase !== "rewinding" && phase !== "countdown") || pausedRef.current || isTutorialHelpOpenRef.current) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      return;
    }

    // Schedule next frame ONLY if loop is actively running
    rafRef.current = requestAnimationFrame(() => drawRef.current?.());

    // Framerate target throttle
    const nowWall = performance.now();
    const fpsTarget = optsRef.current?.fpsTarget || 'auto';
    let targetDelta = 0;
    if (fpsTarget === '30') targetDelta = 32.5; // ~30 FPS
    else if (fpsTarget === '60') targetDelta = 15.5; // ~60 FPS
    else if (fpsTarget === '120') targetDelta = 7.5; // ~120 FPS

    if (targetDelta > 0 && nowWall - lastRenderWallTimeRef.current < targetDelta) {
      return; // Throttle to target FPS
    }
    lastRenderWallTimeRef.current = nowWall;

    const ctx = canvas.getContext("2d");
    if (!ctx || !songRef.current) return;

    // Start every frame from a clean blend state. clearRect() doesn't reset it, so a
    // draw that throws mid-`lighter` would otherwise wash out every later frame.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // Auto quality: measure real frame times while playing and cap the graphics level
    // when frames run long. Everything below reads effGfxRef instead of the raw setting.
    {
      const o = optsRef.current;
      const aq = adaptiveQualityRef.current;
      if (adaptiveSongRef.current !== songRef.current) {
        adaptiveSongRef.current = songRef.current;
        aq.reset();
      }
      const userRank = gfxRank(o.gfxLevel);
      const autoOn = o.autoQuality !== false && !isExportVideoRef.current;
      if (autoOn && phaseRef.current === 'playing' && document.visibilityState === 'visible') {
        if (aq.frame(nowWall, userRank, targetDelta)) {
          const change = {
            from: effGfxRef.current,
            to: gfxAt(aq.effective(userRank)),
            setting: o.gfxLevel,
          };
          logAnalyticsEvent('auto_quality_change', change);
          trackFunnel('auto_quality_change', { ...change, song: songRef.current?.id });
        }
      } else {
        aq.pause();
      }
      effGfxRef.current = gfxAt(autoOn ? aq.effective(userRank) : userRank);
    }
    const effGfx = effGfxRef.current;

    // GFX level & bloom glow shadow blur optimization
    // PERF: enforced on the context, so every glow below (notes, POV scenes, FX) obeys the
    // setting. Before, this only zeroed the blur once and later draw sites set it again.
    const glowScale = shadowScaleFor(optsRef.current.legacyGraphics, optsRef.current.bloomGlow, effGfx);
    gateShadows(ctx, glowScale);
    const allowShadows = glowScale > 0;
    if (!allowShadows) {
      ctx.shadowColor = 'transparent';
    }
    // 3D note slabs: full on high, lighter on medium, flat on low/legacy.
    setNote3DQuality(
      optsRef.current.legacyGraphics || effGfx === 'low'
        ? 'off'
        : effGfx === 'medium' ? 'low' : 'high'
    );
    const song = songRef.current;
    // Task 4B: Adaptive BPM & note density lane breathing
    // During dense passages (bursts > 4 NPS), gently expand approach time to preserve readability
    const curPlaybackT = getT();
    let densityBreathingFactor = 1.0;
    if (notesRef.current && notesRef.current.length > 0) {
      // PERF: count from the live note window (notes are time-sorted) with no array allocation.
      const allN = notesRef.current;
      let activeWindowNotes = 0;
      for (let i = noteWindowStartRef.current; i < allN.length; i++) {
        const n = allN[i];
        const nt = n.note.time;
        if (nt > curPlaybackT + 1.5) break;
        if (!n.hit && !n.missed && nt >= curPlaybackT - 1.5) activeWindowNotes++;
      }
      const nps = activeWindowNotes / 3.0;
      densityBreathingFactor = Math.max(0.90, Math.min(1.15, 1.0 + (nps - 4.5) * 0.025));
    }
    const AT = approachTime(song.difficultyLevel ?? 5) * densityBreathingFactor;
    const isRewinding = phase === "rewinding";
    let t: number;
    if (isRewinding && rewindAnimRef.current) {
      const { wallStart, fromT, toT } = rewindAnimRef.current;
      const elapsed = (performance.now() - wallStart) / 1000;
      const p = Math.min(1, elapsed / 1.2);
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      t = fromT - (fromT - toT) * eased;

      // PERF: M9 — Complete rewind in the draw loop instead of setTimeout
      if (p >= 1 && rewindCompletionRef.current) {
        const rc = rewindCompletionRef.current;
        rewindCompletionRef.current = null;

        // Clear all lane pressed and touch states
        laneRef.current.forEach((l) => {
          l.pressed = false;
          l.touchId = undefined;
          l.isArrow = null;
        });
        touchStartPos.current = {};
        audioManager.stopAllHoldTones();
        gsRef.current.combo = 0;
        [0, 1, 2].forEach(rc.restoreLane);
        rewindAnimRef.current = null;
        // Reset ghost playback index
        if (ghostTelemetryRef.current) {
          const ghostEvents = ghostTelemetryRef.current;
          let newIdx = 0;
          while (newIdx < ghostEvents.length && ghostEvents[newIdx].time < rc.rewindTo) newIdx++;
          ghostIndexRef.current = newIdx;
          ghostJudgmentsRef.current.length = 0;
        }
        // Re-calibrate timebases
        const nowWall = performance.now();
        lastFrameTimeRef.current = nowWall;
        lastAudioCurrentTimeRef.current = rc.rewindTo;
        lastAudioWallTimeRef.current = nowWall;
        isAudioClockCalibratedRef.current = false;
        // Reset sliding window pointer on rewind
        noteWindowStartRef.current = 0;
        // Arm 1-second post-rewind grace window from the exact moment playback resumes
        rewindGraceUntilWallRef.current = performance.now() + 1000;
        rewindGraceUntilSongTimeRef.current = rc.rewindTo + 1.0;
        if (rc.audio) {
          rc.audio.currentTime = rc.rewindTo;
        }
        if (activeTutorial && isTutorialRewindingLessonRef.current) {
          isTutorialRewindingLessonRef.current = false;
          phaseRef.current = "playing";
          setPhase("playing");
          if (rc.audio) rc.audio.pause();
          isTutorialHelpOpenRef.current = true;
          setTutShowRewindModal(true);
          return;
        }
        if (rc.audio) {
          rc.audio.play().catch(() => {});
        }
        phaseRef.current = "playing";
        setPhase("playing");
      }
    } else {
      t = getT();
    }

    // Poll gamepad input synchronized on exact frame audio clock
    if (gamepadConnectedRef.current) {
      pollGamepadRef.current?.(t);
    }

    const audio = audioRef.current;
    if (audio && !pausedRef.current && phaseRef.current === "playing") {
      if (modifierRef.current === 'corrupted_signal') {
        audio.playbackRate = 1.0 + Math.sin(t * 2.0) * 0.04;
      } else {
        audio.playbackRate = 1.0;
      }
    }
    const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
    const W = canvas.width / dpr;
    const H = canvas.height / dpr;
    const pulse = 0.5 + 0.5 * Math.sin(t * 10); // 1.6Hz pulse for polish
    const geom = getStageGeometry(W, H);
    const hitY = geom.hitY;
    const nowMs = Date.now();
    const gs = gsRef.current;
    const pu = puRef.current;
    gs.progress = Math.min(1, t / song.duration);

    // Frame-Perfect Perfect Solver Bot execution & Frame Counter
    if (isExportVideoRef.current && phaseRef.current === "playing") {
      frameCounterRef.current++;
      if (frameCounterRef.current % 15 === 0) {
        setFrameCount(frameCounterRef.current);
        if (songRef.current && songRef.current.duration > 0 && !isNaN(songRef.current.duration)) {
          const prog = Math.min(100, Math.max(0, (t / songRef.current.duration) * 100));
          setRecordingProgress(isNaN(prog) ? 0 : Math.round(prog));
        }
      }
      notesRef.current.forEach((ns) => {
        if (ns.note.type === "mine" || ns.note.type === "ghost" || isWarpNote(ns.note)) return; // Skip hazard mines / ghost obstacles / secret warps
        if (!ns.hit && !ns.missed) {
          const isHold = isHoldNote(ns.note);

          if (isHold) {
            if (t >= ns.note.time && !ns.holdActive) {
              hitLane(ns.note.lane, ns.note.swipeDirection);
              if (laneRef.current[ns.note.lane]) {
                laneRef.current[ns.note.lane].pressed = true;
              }
            }
            if (ns.holdActive) {
              const holdDur = ns.note.holdDuration || 0.5;
              ns.holdProgress = Math.min(1, Math.max(0, (t - ns.note.time) / holdDur));
              if (ns.note.targetLane !== undefined) {
                const newLane = lerp(ns.note.lane, ns.note.targetLane, ns.holdProgress);
                const prevL = Math.round(ns.currentLane);
                const nextL = Math.round(newLane);
                if (prevL !== nextL) {
                  if (laneRef.current[prevL]) laneRef.current[prevL].pressed = false;
                  if (laneRef.current[nextL]) laneRef.current[nextL].pressed = true;
                }
                ns.currentLane = newLane;
              }
              if (t >= ns.note.time + holdDur) {
                const releaseSwipe = ns.note.swipeDirection || (ns.note.type === "hold-swipe" ? "up" : undefined);
                if (releaseSwipe) {
                  hitSwipeRelease(ns, releaseSwipe);
                } else {
                  if (ns.note.targetLane !== undefined) {
                    ns.currentLane = ns.note.targetLane;
                  }
                  completeHoldNote(ns);
                }
                const endL = Math.round(ns.currentLane);
                if (laneRef.current[endL]) {
                  laneRef.current[endL].pressed = false;
                }
              }
            }
          } else if (t >= ns.note.time) {
            // Determine required direction for swipe or green lift notes
            const reqDir =
              ns.note.swipeDirection ||
              (ns.note.type === "lift" ? "up" : ns.note.type === "swipe" ? "up" : undefined);

            hitLane(ns.note.lane, reqDir);

            if (laneRef.current[ns.note.lane]) {
              laneRef.current[ns.note.lane].pressed = true;
              setTimeout(() => {
                if (
                  laneRef.current[ns.note.lane] &&
                  !notesRef.current.some(
                    (n) => n.holdActive && Math.round(n.currentLane) === ns.note.lane
                  )
                ) {
                  laneRef.current[ns.note.lane].pressed = false;
                }
              }, 80);
            }
          }
        }
      });
    }

    // Update ghost competitor keys and timeline events
    if (ghostTelemetryRef.current) {
      const ghostEvents = ghostTelemetryRef.current;
      const ghostPressed = ghostActiveKeysRef.current;
      ghostPressed[0] = false; ghostPressed[1] = false; ghostPressed[2] = false;
      // PERF: Use sliding window instead of O(N) forEach over all ghost events
      const ghostLen = ghostEvents.length;
      for (let gi = ghostIndexRef.current > 0 ? ghostIndexRef.current - 1 : 0; gi < ghostLen; gi++) {
        const event = ghostEvents[gi];
        if (event.time > t + 0.5) break; // Past the relevant window
        if (isHoldNote(event) && event.judgment !== 'MISS') {
          const holdDur = event.holdDuration || 0.5;
          if (t >= event.time && t <= event.time + holdDur) {
            ghostPressed[event.lane] = true;
          }
        } else if (event.judgment !== 'MISS') {
          if (t >= event.time && t <= event.time + 0.08) {
            ghostPressed[event.lane] = true;
          }
        }
      }
      ghostActiveKeysRef.current = ghostPressed;

      // Update ghost index pointer and trigger floating judgments
      while (ghostIndexRef.current < ghostEvents.length) {
        const event = ghostEvents[ghostIndexRef.current];
        if (t >= event.time) {
          ghostIndexRef.current++;
          ghostJudgmentsRef.current.push({
            id: ++ghostJCounter.current,
            type: event.judgment,
            lane: event.lane,
            ts: Date.now()
          });
          if (ghostJudgmentsRef.current.length > 10) {
            ghostJudgmentsRef.current.shift();
          }
        } else {
          break;
        }
      }
    }

    // Stage transition tracking — follows the chart's own stage times when it
    // has them (Chart Master places stage 3 / 5 on the drops), so the POV
    // switch lands on the music; otherwise the fixed 15/35/60/80% split.
    const calculatedStage = stageAtTime(stageStartsRef.current, t);
      if (PLAYGAMA_MONTH && !funnelRef.current.firstNote && t >= firstNoteTimeRef.current && !activeTutorial) {
        funnelRef.current.firstNote = true;
        trackFunnel('first_note_reached', {
          song: songRef.current?.id, mode: runModeRef.current,
          from_play_ms: msSincePlayPressed(), since_launch_ms: sinceLaunch(),
        });
      }

    // Stanza + Oracle HUD (throttled to ~30Hz inside VerseHud).
    if ((optsRef.current.hudStyle ?? 'neon') === 'stanza') {
      const song = songRef.current;
      const verse = verseHudRef.current;
      const gsNow = gsRef.current;
      verse.setSource(
        trackLyricsRef.current.lines,
        notesRef.current,
        song?.title ?? '',
        stageStartsRef.current,
        song?.duration ?? 0,
      );
      const combo = gsNow.combo;
      verse.update({
        t,
        combo,
        baseMult: combo >= 100 ? 5 : combo >= 75 ? 4 : combo >= 50 ? 3 : combo >= 25 ? 2 : 1,
        shieldLeft: Math.max(0, 3 - missCountRef.current),
        heal: healingGaugeRef.current,
        healing: healingActiveHoldLaneRef.current !== null,
        misses: gsNow.misses,
        stage: calculatedStage,
        stageStarts: stageStartsRef.current,
        bpm: song?.bpm ?? 0,
        telemetry: recordedTelemetryRef.current,
        oracle: true,
      });
    }
      if (calculatedStage !== lastDetectedStageRef.current) {
        const prevStage = lastDetectedStageRef.current;
        lastDetectedStageRef.current = calculatedStage;
        setCurrentStage(calculatedStage);
        if (PLAYGAMA_MONTH && !activeTutorial && prevStage > 0 && calculatedStage > prevStage) {
          const gsS = gsRef.current;
          const judged = gsS.perfectPlus + gsS.perfects + gsS.goods + gsS.misses;
          trackFunnel('stage_reached', {
            song: songRef.current?.id, mode: runModeRef.current, stage: calculatedStage,
            song_time_ms: Math.round(t * 1000),
            accuracy: judged ? Math.round(((gsS.perfectPlus + gsS.perfects) / judged) * 100) : 0,
            strikes: missCountRef.current, assisted: assistedRef.current,
          });
        }

        // Stage-Integrated Dynamic POV Camera Auto-Switching
        // Stages 1, 2 and 4 use the player's chosen view (Options > View, classic by default);
        // stages 3 and 5 switch to the song's archetype camera. Every run mode, first runs included.
        if (!isPovLockedRef.current && optsRef.current.stagePovSwitch !== false && phaseRef.current === "playing" && prevStage > 0 && calculatedStage > prevStage) {
          const archetypePov: PovMode = selectSongPov(songRef.current, activeArchetypeRef.current);
          const baseView: PovMode = optsRef.current.povMode || 'classic';

          let targetPov: PovMode = baseView;
          if (calculatedStage === 3 || calculatedStage === 5) {
            targetPov = archetypePov;
          }

          if (targetPov !== activePovModeRef.current) {
            if (targetPov === 'cyber_tunnel' || (calculatedStage === 3 || calculatedStage === 5)) {
              audioManager.playSfx('tunnel_transition', 0.85);
            }
            povTransitionRef.current = {
              startTime: Date.now(),
              duration: 700,
              fromMode: activePovModeRef.current,
              toMode: targetPov,
              warpAlpha: 1.0,
            };
            setActivePovMode(targetPov);
            activePovModeRef.current = targetPov;
            if (offscreenCanvasRef.current) {
              disposeCanvas(offscreenCanvasRef.current);
              offscreenCanvasRef.current = null; // Reset offscreen track canvas to regenerate geometry for target POV!
            }
          }
        }

      // If player cleared the stage and triggered all power-ups, reset thresholds for the next level cycle
      if (prevStage > 0 && calculatedStage > prevStage) {
        const allPowerupsUsed = pu.triggered.has(20) && pu.triggered.has(40) && pu.triggered.has(60);
        if (allPowerupsUsed) {
          pu.cycle = (pu.cycle || 0) + 1;
          pu.triggered.clear();
          console.log(`[Powerup Sync] Stage clear detected. Incrementing powerup level cycle to ${pu.cycle}`);
        }
      }
      
      if (prevStage > 0 && calculatedStage > prevStage) {
        if (calculatedStage === 5) {
          audioManager.playSfx("overdrive_activate", 0.85);
        } else {
          audioManager.playSfx("inbetween", 0.80);
        }
        if (stingerTimeout1Ref.current) clearTimeout(stingerTimeout1Ref.current);
        if (stingerTimeout2Ref.current) clearTimeout(stingerTimeout2Ref.current);
        
        setStageStingerNumber(calculatedStage);
        setStageStingerPhase('cleared');
        
        stingerTimeout1Ref.current = setTimeout(() => {
          setStageStingerPhase('start');
        }, 2200);
        
        stingerTimeout2Ref.current = setTimeout(() => {
          setStageStingerNumber(null);
        }, 4200);
      }
    }

    // Track combo changes for tunnel POV flash effect
    if (gs.combo > tunnelComboFlashRef.current.lastCombo && gs.combo > 0) {
      tunnelComboFlashRef.current.flashStartMs = performance.now();
    }
    tunnelComboFlashRef.current.lastCombo = gs.combo;

    // Combo milestone tracking
    if (gs.combo === 0) {
      lastMilestoneRef.current = 0;
    } else if (gs.combo % 50 === 0 && gs.combo !== lastMilestoneRef.current) {
      lastMilestoneRef.current = gs.combo;
      milestoneFxRef.current.push({
        combo: gs.combo,
        startMs: performance.now(),
        color: gs.combo >= 100 ? "#39FF14" : "#E5B800",
      });
    }

    // Power-up display sync
    if (pu.active && t < pu.endTime) {
      updatePuDisplayDOM({
        label: pu.label,
        color: pu.color,
        multiplier: pu.multiplier,
        progress: (pu.endTime - t) / pu.duration,
      });
    } else if (pu.active && t >= pu.endTime) {
      pu.active = null;
      updatePuDisplayDOM(null);
      gameSenseService.sendPowerup(0);
    }

    const puActive = !!(pu.active && t < pu.endTime);
    const puColor = puActive ? pu.color : null;

    // ── 1. BACKGROUND ──────────────────────────────────────────
    // Canvas is transparent — CSS background system shows through beneath the silver track
    ctx.clearRect(0, 0, W, H);

    if (isExportVideoRef.current) {
      if (coverImgRef.current && coverImgRef.current.complete && coverImgRef.current.naturalWidth > 0) {
        ctx.drawImage(coverImgRef.current, 0, 0, W, H);
      } else {
        ctx.fillStyle = "#050402";
        ctx.fillRect(0, 0, W, H);
      }
      const bgGrad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.85);
      bgGrad.addColorStop(0, "rgba(5, 4, 2, 0.65)");
      bgGrad.addColorStop(0.8, "rgba(5, 4, 2, 0.92)");
      bgGrad.addColorStop(1, "rgba(5, 4, 2, 0.98)");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
    }

    // Poetic Lines (formerly the Lyric Cinema background): the colour wash stays beneath the
    // track; the words go on the overlay canvas so the POV changes and the HUD sit behind them.
    const poeticOn = activeLyricsMode(optsRef.current) === 'poetic';
    if (poeticOn) {
      drawLyricBackdrop(ctx, {
        W,
        H,
        t,
        lines: trackLyricsRef.current.lines,
        colors: laneColorsRef.current,
        animate: optsRef.current.bgAnimation,
        layer: 'backdrop',
      });
    }
    const lyricOverlay = poeticOn ? lyricOverlayRef.current : null;
    if (lyricOverlay) {
      const octx = lyricOverlay.getContext('2d');
      const oW = lyricOverlaySizeRef.current.w;
      const oH = lyricOverlaySizeRef.current.h;
      const pw = Math.round(oW * dpr);
      const ph = Math.round(oH * dpr);
      // The overlay is absolutely positioned, so resizing it never moves the layout.
      if (lyricOverlay.width !== pw || lyricOverlay.height !== ph) {
        lyricOverlay.width = pw;
        lyricOverlay.height = ph;
      }
      if (octx) {
        gateShadows(octx, glowScale);
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.clearRect(0, 0, pw, ph);
        if (poeticOn) {
          octx.setTransform(dpr, 0, 0, dpr, 0, 0);
          measureLyricAvoid(lyricOverlay, nowMs);
          const av = lyricAvoidRef.current;
          drawLyricBackdrop(octx, {
            W: oW,
            H: oH,
            t,
            lines: trackLyricsRef.current.lines,
            colors: laneColorsRef.current,
            animate: optsRef.current.bgAnimation,
            layer: 'text',
            avoid: av.rects,
          });
        }
      }
    }

    // Draw pre-rendered static tracks (Double-buffering optimization)
    if (!offscreenCanvasRef.current && W > 0 && H > 0) {
      const diffLevel = songRef.current?.difficultyLevel ?? 5;
      offscreenCanvasRef.current = prerenderStaticTrack(
        W,
        H,
        dpr,
        diffLevel,
        laneColorsRef.current,
        optsRef.current.gameTrack,
        activePovModeRef.current,
        calculatedStage
      );
    }
    const is3DPOVActive = activePovModeRef.current !== 'classic' && (activePovModeRef.current !== 'dynamic_stage' || calculatedStage >= 3);
    const isExperimentalArchetype = is3DPOVActive || ((calculatedStage === 3 || calculatedStage === 5) && activeArchetypeRef.current !== 'cyber_tunnel');
    if (offscreenCanvasRef.current && !isExperimentalArchetype) {
      ctx.drawImage(offscreenCanvasRef.current, 0, 0, W, H);
    }

    // ── Dynamic Lane Hit Glows Sweep (Subtle Ambient Illumination) ──
    // Drawn along the classic highway only; POV scenes light their own lane guides.
    const nowGlowMs = Date.now();
    for (let i = 0; i < (is3DPOVActive ? 0 : LANE_COUNT); i++) {
      const latest = lastLaneHitRef.current[i];
      if (latest && nowGlowMs - latest.ts < 500) {
        const age = (nowGlowMs - latest.ts) / 500;
        const opacity = (1 - age); // smooth decay factor (0 to 1)
        
        let baseColor = "#39FF14"; // Perfect+ emerald green
        if (latest.type === "PERFECT") {
          baseColor = "#FFD700"; // Perfect gold/yellow
        } else if (latest.type === "GOOD") {
          baseColor = "#00E5FF"; // Good blue
        } else if (latest.type === "MISS") {
          baseColor = "#FF1493"; // Miss magenta
        }

        const { x: lx0, w: lw0 } = laneAt(i, 0, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const { x: lx1, w: lw1 } = laneAt(i, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);

        ctx.save();
        const glowGrad = ctx.createLinearGradient(0, 0, 0, hitY);
        glowGrad.addColorStop(0, "transparent");
        glowGrad.addColorStop(0.4, colorWithAlpha(baseColor, 0.03 * opacity));
        glowGrad.addColorStop(0.85, colorWithAlpha(baseColor, 0.22 * opacity));
        glowGrad.addColorStop(1, colorWithAlpha(baseColor, 0.12 * opacity));

        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.moveTo(lx0, 0);
        ctx.lineTo(lx0 + lw0, 0);
        ctx.lineTo(lx1 + lw1, hitY);
        ctx.lineTo(lx1, hitY);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // ── Dynamic Lane Hold Resonance Beam (Illuminates entire highway lane while hold is active) ──
    const allNotesInHighway = notesRef.current;
    for (let i = 0; i < LANE_COUNT; i++) {
      let activeHoldInLane: NoteState | undefined;
      for (let ni = noteWindowStartRef.current; ni < allNotesInHighway.length; ni++) {
        const vn = allNotesInHighway[ni];
        if (vn.holdActive && Math.round(vn.visualLane ?? vn.currentLane) === i) {
          activeHoldInLane = vn;
          break;
        }
      }
      if (activeHoldInLane) {
        const laneCol = laneColorsRef.current?.[i] || "#00E5FF";
        const { x: lx0, w: lw0 } = laneAt(i, 0, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const { x: lx1, w: lw1 } = laneAt(i, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const pulse = 0.5 + 0.5 * Math.sin(t * 16);

        ctx.save();
        const beamGrad = ctx.createLinearGradient(0, 0, 0, hitY);
        beamGrad.addColorStop(0, "transparent");
        beamGrad.addColorStop(0.3, colorWithAlpha(laneCol, 0.08 * (0.8 + 0.2 * pulse)));
        beamGrad.addColorStop(0.7, colorWithAlpha(laneCol, 0.28 * (0.8 + 0.2 * pulse)));
        beamGrad.addColorStop(1, colorWithAlpha(laneCol, 0.45 * (0.8 + 0.2 * pulse)));

        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(lx0, 0);
        ctx.lineTo(lx0 + lw0, 0);
        ctx.lineTo(lx1 + lw1, hitY);
        ctx.lineTo(lx1, hitY);
        ctx.closePath();
        ctx.fill();

        // Laser scanline stripes rushing down the lane
        const stripePhase = (t * 4) % 1;
        for (let s = 0; s < 4; s++) {
          const sp = (stripePhase + s * 0.25) % 1;
          const sy = sp * hitY;
          const { x: sx, w: sw } = laneAt(i, sp, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
          ctx.strokeStyle = colorWithAlpha("#FFFFFF", 0.35 * (1 - sp));
          ctx.lineWidth = lerp(1.5, 3.5, sp);
          ctx.beginPath();
          ctx.moveTo(sx + sw * 0.15, sy);
          ctx.lineTo(sx + sw * 0.85, sy);
          ctx.stroke();
        }

        ctx.restore();
      }
    }

    // Draw Slideshow Cutouts on the track if selected in gameTrack options
    if (optsRef.current.gameTrack === 'slideshow' && slideshowSlidesRef.current.length > 0 && !optsRef.current.legacyGraphics) {
      ctx.save();
      
      const hwTop = hwAtProgress(0, W, HW_TOP, HW_BOT, H);
      const hwBot = hwAtProgress(1, W, HW_TOP, HW_BOT, H);
      
      // Clip to track boundary so it stays inside the track
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.quadraticCurveTo(W/2, -hitY * 0.09, hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.lineTo(hwBot.left, hitY);
      ctx.closePath();
      ctx.clip();

      const cx = W / 2;
      const cy = hitY * 0.5;

      const SLIDE_DURATION = 7.0; // 7 seconds per slide
      const TRANSITION_DURATION = 1.2; // 1.2 second cross-fade

      const slides = slideshowSlidesRef.current;
      const curSlideIdx = Math.floor(t / SLIDE_DURATION) % slides.length;
      const slideTime = t % SLIDE_DURATION;

      // Helper function to draw a slide with Ken Burns effect
      const drawSlide = (slide: any, alpha: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;

        const scaleX = (W * 0.6) / slide.width;
        const scaleY = hitY / slide.height;
        const baseScale = Math.max(scaleX, scaleY) * 1.15;

        // Slow orbital pan and zoom
        const panX = Math.sin(t * 0.35) * (slide.width * baseScale * 0.08);
        const panY = Math.cos(t * 0.28) * (slide.height * baseScale * 0.08);
        const zoom = baseScale * (1.0 + Math.sin(t * 0.22) * 0.05);

        ctx.translate(cx + panX, cy + panY);
        ctx.scale(zoom, zoom);

        // Subtle glow to stand out under the notes
        ctx.shadowBlur = 15;
        ctx.shadowColor = slide.glowColor;

        ctx.drawImage(slide.canvas, -slide.width / 2, -slide.height / 2, slide.width, slide.height);
        ctx.restore();
      };

      if (slideTime > SLIDE_DURATION - TRANSITION_DURATION) {
        // We are transitioning: cross-fade current and next slide
        const nextSlideIdx = (curSlideIdx + 1) % slides.length;
        const fadeProgress = (slideTime - (SLIDE_DURATION - TRANSITION_DURATION)) / TRANSITION_DURATION;

        drawSlide(slides[curSlideIdx], 1 - fadeProgress);
        drawSlide(slides[nextSlideIdx], fadeProgress);
      } else {
        // Just draw the current slide
        drawSlide(slides[curSlideIdx], 1.0);
      }

      ctx.restore();
    }

    // Draw Sacred Visualizer on the track if selected in gameTrack options
    if (optsRef.current.gameTrack === 'sacred_visualizer' && !optsRef.current.legacyGraphics) {
      const hwTop = hwAtProgress(0, W, HW_TOP, HW_BOT, H);
      const hwBot = hwAtProgress(1, W, HW_TOP, HW_BOT, H);
      const cyVis = hitY * 0.55;
      const cxVis = W / 2;
      const sizeVis = Math.min(W, hitY) * 0.45;

      let bass = 0;
      let mid = 0;
      let high = 0;
      
      const analyser = gameplayAnalyserRef.current;
      const data = gameplayAnalyserDataRef.current;
      if (analyser && data) {
        analyser.getByteFrequencyData(data);
        let bVal = 0, mVal = 0, hVal = 0;
        for (let i = 0; i < data.length; i++) {
          if (i < 10) bVal += data[i];
          else if (i < 50) mVal += data[i];
          else hVal += data[i];
        }
        bass = bVal / 10;
        mid = mVal / 40;
        high = hVal / (data.length - 50);
      } else {
        const timeSec = t;
        bass = 50 + Math.sin(timeSec * 8) * 25;
        mid = 45 + Math.cos(timeSec * 5) * 15;
        high = 30 + Math.sin(timeSec * 12) * 10;
      }

      const bassN = Math.min(1, bass / 255);
      const midN = Math.min(1, mid / 255);
      const highN = Math.min(1, high / 255);

      const bassScale = 1.0 + bassN * 0.12;
      const rotationAngle = t * 0.4 + midN * 0.3;
      const baseHue = (t * 24) % 360;

      const getColor = (offset: number, alpha: number) => {
        return `hsla(${(baseHue + offset) % 360}, 95%, 62%, ${alpha})`;
      };

      ctx.save();
      
      // Clip to track boundary so it stays inside the track
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.quadraticCurveTo(W/2, -hitY * 0.09, hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.lineTo(hwBot.left, hitY);
      ctx.closePath();
      ctx.clip();

      ctx.translate(cxVis, cyVis);
      ctx.scale(bassScale, bassScale);
      ctx.rotate(rotationAngle);
      ctx.shadowBlur = 12 + midN * 18;

      // Opacity level: vibrant spiritual geometry overlay beneath the notes
      const opacityVal = 0.38 + highN * 0.25;

      // Cycle shape based on calculatedStage
      const visualizerShape = 
        calculatedStage === 1 ? 'bipolar_torus' :
        calculatedStage === 2 ? 'flower_of_life' :
        calculatedStage === 3 ? 'lakshmi_star' :
        calculatedStage === 4 ? 'metatrons_cube' : 'sri_yantra';

      if (visualizerShape === 'flower_of_life') {
        const radius = sizeVis * 0.22;
        ctx.lineWidth = 1.0;
        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI) / 3;
          const ox = Math.cos(angle) * radius;
          const oy = Math.sin(angle) * radius;
          ctx.strokeStyle = getColor(i * 30, opacityVal);
          ctx.shadowColor = getColor(i * 30, opacityVal);
          ctx.beginPath();
          ctx.arc(ox, oy, radius, 0, Math.PI * 2);
          ctx.stroke();

          const outerAngle = angle + Math.PI / 6;
          const oox = Math.cos(outerAngle) * radius * Math.sqrt(3);
          const ooy = Math.sin(outerAngle) * radius * Math.sqrt(3);
          ctx.strokeStyle = getColor(i * 30 + 60, opacityVal);
          ctx.shadowColor = getColor(i * 30 + 60, opacityVal);
          ctx.beginPath();
          ctx.arc(oox, ooy, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.strokeStyle = getColor(0, opacityVal);
        ctx.shadowColor = getColor(0, opacityVal);
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();

      } else if (visualizerShape === 'sri_yantra') {
        const scaleFact = sizeVis * 0.85;
        ctx.lineWidth = 0.9;
        const drawYantraTriangle = (yCenter: number, r: number, pointingUp: boolean, hueOffset: number) => {
          ctx.strokeStyle = getColor(hueOffset, opacityVal);
          ctx.shadowColor = getColor(hueOffset, opacityVal);
          ctx.beginPath();
          const yTip = pointingUp ? yCenter - r : yCenter + r;
          const yBase = pointingUp ? yCenter + r * 0.5 : yCenter - r * 0.5;
          const xOffset = r * Math.sqrt(3) * 0.5;
          ctx.moveTo(0, yTip);
          ctx.lineTo(xOffset, yBase);
          ctx.lineTo(-xOffset, yBase);
          ctx.closePath();
          ctx.stroke();
        };

        drawYantraTriangle(0, scaleFact * 0.5, true, 0);
        drawYantraTriangle(0, scaleFact * 0.5, false, 40);
        drawYantraTriangle(-scaleFact * 0.05, scaleFact * 0.4, true, 80);
        drawYantraTriangle(scaleFact * 0.05, scaleFact * 0.4, false, 120);
        drawYantraTriangle(scaleFact * 0.03, scaleFact * 0.3, true, 160);
        drawYantraTriangle(-scaleFact * 0.03, scaleFact * 0.3, false, 200);

        ctx.strokeStyle = getColor(180, opacityVal);
        ctx.shadowColor = getColor(180, opacityVal);
        ctx.beginPath();
        ctx.arc(0, 0, scaleFact * 0.58, 0, Math.PI * 2);
        ctx.stroke();

      } else if (visualizerShape === 'metatrons_cube') {
        const rad = sizeVis * 0.22;
        const nodes: {x: number, y: number, color: string}[] = [];
        ctx.lineWidth = 0.7;

        nodes.push({ x: 0, y: 0, color: getColor(0, opacityVal) });
        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI) / 3;
          nodes.push({ x: Math.cos(angle) * rad, y: Math.sin(angle) * rad, color: getColor(i * 30, opacityVal) });
          nodes.push({ x: Math.cos(angle) * rad * 2, y: Math.sin(angle) * rad * 2, color: getColor(i * 30 + 60, opacityVal) });
        }

        for (let a = 0; a < nodes.length; a++) {
          for (let b = a + 1; b < nodes.length; b++) {
            ctx.strokeStyle = nodes[a].color.replace(String(opacityVal), String(opacityVal * 0.25));
            ctx.beginPath();
            ctx.moveTo(nodes[a].x, nodes[a].y);
            ctx.lineTo(nodes[b].x, nodes[b].y);
            ctx.stroke();
          }
        }

        nodes.forEach((n) => {
          ctx.strokeStyle = n.color;
          ctx.shadowColor = n.color;
          ctx.beginPath();
          ctx.arc(n.x, n.y, rad * 0.4, 0, Math.PI * 2);
          ctx.stroke();
        });

      } else if (visualizerShape === 'bipolar_torus') {
        const rad = sizeVis * 0.88;
        ctx.lineWidth = 0.9;
        const circlesCount = 8;
        for (let i = 1; i <= circlesCount; i++) {
          const ratio = i / circlesCount;
          const cyOffset = rad * (1 - ratio);
          const currentRad = rad * ratio;

          ctx.strokeStyle = getColor(i * 30, opacityVal);
          ctx.shadowColor = getColor(i * 30, opacityVal);

          ctx.beginPath();
          ctx.arc(0, -cyOffset, currentRad, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(0, cyOffset, currentRad, 0, Math.PI * 2);
          ctx.stroke();
        }

      } else if (visualizerShape === 'lakshmi_star') {
        const rad = sizeVis * 0.68;
        ctx.lineWidth = 1.0;
        const drawSquare = (angle: number, colorIdx: number) => {
          ctx.save();
          ctx.rotate(angle);
          ctx.strokeStyle = getColor(colorIdx, opacityVal);
          ctx.shadowColor = getColor(colorIdx, opacityVal);
          ctx.beginPath();
          ctx.rect(-rad * 0.5, -rad * 0.5, rad, rad);
          ctx.stroke();
          ctx.restore();
        };

        drawSquare(0, 0);
        drawSquare(Math.PI / 4, 80);

        ctx.strokeStyle = getColor(160, opacityVal);
        ctx.shadowColor = getColor(160, opacityVal);
        ctx.beginPath();
        ctx.arc(0, 0, rad * 0.3, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }

    // Save context for entire frame drawing (supports global translations / shake)
    ctx.save();

    if (modifierRef.current === 'corrupted_signal') {
      if (Math.random() < 0.07) {
        ctx.translate((Math.random() - 0.5) * 14, 0);
      }
    }

    // ── Miss screen jitter shake ──
    {
      // PERF: Hardcoded 3-lane min avoids .map() array + spread allocation per frame
      const _mlt = lastMissLaneTimeRef.current;
      const missAge = Math.min(nowMs - _mlt[0], nowMs - _mlt[1], nowMs - _mlt[2]);
      if (missAge < 280) {
        const strength = (1 - missAge / 280) * 9;
        ctx.translate(
          (Math.random() - 0.5) * strength,
          (Math.random() - 0.5) * strength * 0.5,
        );
      }
    }

    // Ambient particles update & draw
    const now = performance.now();
    const frameDt = Math.min(0.1, (now - lastFrameTimeRef.current) / 1000);
    lastFrameTimeRef.current = now;

    const diffLevel = song.difficultyLevel;
    const isVoid = diffLevel >= 7;
    const speedFactor = diffLevel <= 3 ? 0.6 : diffLevel <= 6 ? 1.0 : 1.5;
    const particleColor = diffLevel <= 3 ? "#00FFDD" : diffLevel <= 6 ? "#39FF14" : "#FF1493";

    const allowAmbient = optsRef.current.bgAnimation && effGfx !== 'low' && optsRef.current.particleDensity !== 'minimal' && !optsRef.current.legacyGraphics;
    if (allowAmbient) {
      ctx.save();
      for (const p of ambientParticlesRef.current) {
        // update positions
        p.x += p.vx * frameDt * speedFactor;
        p.y += p.vy * frameDt * speedFactor;

        // wrap boundaries
        if (p.y < 0) {
          p.y = H;
          p.x = Math.random() * W;
        }
        if (p.x < 0 || p.x > W) {
          p.x = Math.random() * W;
        }

        const a = p.alpha * (0.3 + 0.7 * Math.sin(t * 3 + p.x));
        // Outer glow circle
        ctx.fillStyle = particleColor;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.0, 0, Math.PI * 2);
        ctx.globalAlpha = a * 0.28;
        ctx.fill();

        // Core circle
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.9, 0, Math.PI * 2);
        ctx.fillStyle = isVoid ? "#ffffff" : particleColor;
        ctx.globalAlpha = a;
        ctx.fill();
      }
      ctx.restore();
    }

    // Draw Cyber Matrix or Hyperdrive Synthwave dynamic track pulse effects
    if (optsRef.current.gameTrack === 'cyber_matrix' && !optsRef.current.legacyGraphics) {
      ctx.save();
      const hwTopMat = hwAtProgress(0, W, HW_TOP, HW_BOT, H);
      const hwBotMat = hwAtProgress(1, W, HW_TOP, HW_BOT, H);
      ctx.beginPath();
      ctx.moveTo(hwTopMat.left, 0);
      ctx.quadraticCurveTo(W/2, -hitY * 0.09, hwTopMat.right, 0);
      ctx.lineTo(hwBotMat.right, hitY);
      ctx.lineTo(hwBotMat.left, hitY);
      ctx.closePath();
      ctx.clip();

      // Matrix Rain code drops along each lane
      const matrixChars = "0123456789ABCDEF⚡PIMVAULT";
      ctx.font = "bold 9px monospace";
      ctx.fillStyle = "rgba(57, 255, 20, 0.45)";
      for (let l = 0; l < LANE_COUNT; l++) {
        const dropSpeed = (l + 1) * 0.18;
        const progress = ((t * dropSpeed) % 1);
        const { x, w } = laneAt(l, progress, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const charY = progress * hitY;
        const char = matrixChars[Math.floor((t * 20 + l * 7) % matrixChars.length)];
        ctx.fillText(char, x + w / 2 - 4, charY);
      }
      ctx.restore();
    } else if (optsRef.current.gameTrack === 'neon_hyperdrive' && !optsRef.current.legacyGraphics) {
      ctx.save();
      const hwTopHyp = hwAtProgress(0, W, HW_TOP, HW_BOT, H);
      const hwBotHyp = hwAtProgress(1, W, HW_TOP, HW_BOT, H);
      ctx.beginPath();
      ctx.moveTo(hwTopHyp.left, 0);
      ctx.quadraticCurveTo(W/2, -hitY * 0.09, hwTopHyp.right, 0);
      ctx.lineTo(hwBotHyp.right, hitY);
      ctx.lineTo(hwBotHyp.left, hitY);
      ctx.closePath();
      ctx.clip();

      // Hyperdrive synthwave speed pulse beams
      const beamProgress = (t * 0.8) % 1;
      const beamY = beamProgress * hitY;
      const { left, right } = hwAtProgress(beamProgress, W, HW_TOP, HW_BOT, H);
      const beamGrad = ctx.createLinearGradient(0, Math.max(0, beamY - 15), 0, Math.min(hitY, beamY + 15));
      beamGrad.addColorStop(0, "rgba(0, 229, 255, 0.0)");
      beamGrad.addColorStop(0.5, "rgba(0, 229, 255, 0.45)");
      beamGrad.addColorStop(1, "rgba(255, 20, 147, 0.0)");
      ctx.fillStyle = beamGrad;
      ctx.fillRect(left, Math.max(0, beamY - 15), right - left, 30);
      ctx.restore();
    }

    // ── 3D POV PERSPECTIVE ENVIRONMENT & AMBIENT VISUALIZERS ──
    const curPovMode = activePovModeRef.current;
    povFxClockRef.current = t;
    const isCyberTunnelPov = curPovMode === 'cyber_tunnel';
    const isCorkscrewPov = curPovMode === 'corkscrew';
    const isRollercoasterPov = curPovMode === 'rollercoaster';
    const isMatrixSplitPov = curPovMode === 'matrix_split';
    const isDynamicStagePov = curPovMode === 'dynamic_stage';
    const is3DEnvironment = curPovMode !== 'classic' && (curPovMode !== 'dynamic_stage' || calculatedStage >= 3);

    if (is3DEnvironment) {
      ctx.save();
      const cx = W / 2;
      const vanishingY = hitY * 0.28; // 3D Horizon Vanishing Point
      const bpmVal = songRef.current?.bpm || 120;
      
      let tunnelOpacity = 1.0;
      let swirlSpeedMult = 1.0;

      const currentArch: TrackArchetype = isCorkscrewPov
        ? 'corkscrew_slide'
        : isRollercoasterPov
          ? 'wave_coaster'
          : isMatrixSplitPov
            ? 'matrix_split'
            : isCyberTunnelPov
              ? 'cyber_tunnel'
              : activeArchetypeRef.current;
      
      const archMeta = ARCHETYPE_METAS[currentArch] || ARCHETYPE_METAS['cyber_tunnel'];
      // Dynamically resolve Stage 4 Primer Color and Stage 5 Overdrive Color directly from album cover art!
      const primerColor = laneColorsRef.current?.[0] || archMeta.primerColor || '#00E5FF';
      const stage5Color = laneColorsRef.current?.[2] || laneColorsRef.current?.[1] || archMeta.stage5Color || '#FF007F';

      if (isDynamicStagePov && calculatedStage === 4) {
        tunnelOpacity = 0.0; // Stage 4: Dynamic Color Primer Void & Story Bridge
        ctx.save();
        
        // Moving gas-like primer haze centered around the Stage 4 track (using dynamic cover color #1)
        const trackHazeR = Math.min(W, 820) * 0.55;
        drawMovingGasAura(ctx, cx, hitY * 0.5, trackHazeR, primerColor, t, 0.85);

        // Story Bridge Pulsing Laser Grid Lines (clipped to track bounds and side drop shadows)
        ctx.strokeStyle = colorWithAlpha(primerColor, 0.35 + Math.pow(Math.sin(((t * (bpmVal / 60)) % 1) * Math.PI), 3) * 0.25);
        ctx.lineWidth = 1.5;
        const gridLines = 8;
        for (let g = 0; g < gridLines; g++) {
          const gY = lerp(vanishingY, H, (g / gridLines + (t * 0.4) % (1 / gridLines)));
          const { left, right } = hwAtProgress(g / gridLines, W, HW_TOP, HW_BOT, H);
          const shadowMargin = Math.min(18, (right - left) * 0.06);
          ctx.beginPath();
          ctx.moveTo(left - shadowMargin, gY);
          ctx.lineTo(right + shadowMargin, gY);
          ctx.stroke();
        }
        ctx.restore();
      } else if (calculatedStage === 5) {
        tunnelOpacity = 1.0; // Stage 5: Souped-Up Archetype Overdrive
        swirlSpeedMult = 2.4; // Hyperdrive speed!
      } else if (calculatedStage === 3) {
        swirlSpeedMult = 1.3;
      }

      const beatPulseVal = Math.pow(Math.sin(((t * (bpmVal / 60) * swirlSpeedMult) % 1) * Math.PI), 3);
      const swirlAngle = t * 0.9 * swirlSpeedMult; // Continuous rotational vortex swirl
      const isOverdrive = calculatedStage === 5 && swirlSpeedMult >= 2.0;

      // Scene input shared by POV signature scenes and the lane surfaces on archetype POVs.
      const buildPovSceneInput = (): PovSceneInput => {
        const sceneHitMs: (number | undefined)[] = [];
        const sceneHitType: (string | undefined)[] = [];
        const scenePressed: boolean[] = [];
        for (let i = 0; i < LANE_COUNT; i++) {
          sceneHitMs.push(lastLaneHitRef.current[i]?.ts);
          sceneHitType.push(lastLaneHitRef.current[i]?.type);
          scenePressed.push(Boolean(laneRef.current[i]?.pressed));
        }
        return {
          ctx,
          W,
          H,
          t,
          approachSec: AT,
          bpm: bpmVal,
          beat: beatPulseVal,
          stage: calculatedStage,
          archetype: activeArchetypeRef.current,
          laneColors: laneColorsRef.current,
          laneHitMs: sceneHitMs,
          laneHitType: sceneHitType,
          nowMs: Date.now(),
          pressed: scenePressed,
          energy: Math.min(1, gs.combo / 60),
          lite: effGfx === 'low' || effGfx === 'medium' || optsRef.current.legacyGraphics,
        };
      };

      if (tunnelOpacity > 0 && hasPovScene(curPovMode)) {
        // ── POV SIGNATURE SCENE: each camera has its own backdrop, palette and lane guides ──
        drawPovScene(curPovMode, buildPovSceneInput());
      } else if (tunnelOpacity > 0) {
        // ── ARCHETYPE 1: HORIZONTAL SIDE-SCROLLER (90° Canvas) ──
        if (currentArch === 'horizontal_drift') {
          // Dynamic Moving Gas Nebula Backdrop around Side-Scroller Track
          const sideMaxW = Math.min(W, 860);
          drawMovingGasAura(ctx, W / 2, H / 2, sideMaxW * 0.60, "#16052b", t, 0.95);

          // Wireframe Synthwave Sun at Left Horizon (X = -20, Y = H * 0.52)
          ctx.save();
          const sunX = -20;
          const sunY = H * 0.52;
          const sunR = Math.min(W, H) * 0.28;
          const sunGrad = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
          sunGrad.addColorStop(0, "#FFE600");
          sunGrad.addColorStop(0.5, "#FF2A85");
          sunGrad.addColorStop(1, "#7A00FF");
          ctx.fillStyle = sunGrad;
          ctx.shadowColor = "#FF2A85";
          ctx.shadowBlur = 35;
          ctx.beginPath();
          ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
          ctx.fill();

          // Sun Horizon Scanlines
          ctx.strokeStyle = "rgba(12, 3, 28, 0.85)";
          ctx.lineWidth = 3;
          for (let sY = sunY - sunR * 0.5; sY < sunY + sunR; sY += 9) {
            ctx.beginPath();
            ctx.moveTo(sunX - sunR, sY);
            ctx.lineTo(sunX + sunR, sY);
            ctx.stroke();
          }
          ctx.restore();

          // 3 Horizontal Lane Highway Ribbons: Lane 2 (Top/D) -> Lane 1 (Mid/S) -> Lane 0 (Bot/A)
          const strikeX = W * 0.82;
          const laneYMap = [H * 0.68, H * 0.52, H * 0.36];

          laneYMap.forEach((lY, lIdx) => {
            const laneCol = laneColorsRef.current[lIdx] || '#00E5FF';
            // Sleek Horizontal Lane Ribbon Body
            const laneGrad = ctx.createLinearGradient(0, lY, strikeX, lY);
            laneGrad.addColorStop(0, "rgba(5, 2, 18, 0.4)");
            laneGrad.addColorStop(0.5, colorWithAlpha(laneCol, 0.28));
            laneGrad.addColorStop(1, colorWithAlpha(laneCol, 0.65));
            ctx.fillStyle = laneGrad;
            ctx.fillRect(0, lY - 25, strikeX, 50);

            // Glowing Edge Laser Guardrails
            ctx.strokeStyle = colorWithAlpha(laneCol, 0.85);
            ctx.lineWidth = 2.5;
            ctx.shadowColor = laneCol;
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.moveTo(0, lY - 25);
            ctx.lineTo(strikeX, lY - 25);
            ctx.moveTo(0, lY + 25);
            ctx.lineTo(strikeX, lY + 25);
            ctx.stroke();
            ctx.shadowBlur = 0;

            // Animated Rightward Speed Arrow Chevrons along Lane Floor
            ctx.fillStyle = colorWithAlpha(laneCol, 0.35);
            const chevSpacing = 80;
            const chevOffset = (t * 220) % chevSpacing;
            for (let cx = chevOffset; cx < strikeX; cx += chevSpacing) {
              ctx.beginPath();
              ctx.moveTo(cx, lY - 12);
              ctx.lineTo(cx + 16, lY);
              ctx.lineTo(cx, lY + 12);
              ctx.lineTo(cx - 8, lY);
              ctx.closePath();
              ctx.fill();
            }
          });

          // Vertical Pulsing Target Laser Strike Bar
          ctx.save();
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 4.5;
          ctx.shadowColor = "#00E5FF";
          ctx.shadowBlur = 28;
          ctx.beginPath();
          ctx.moveTo(strikeX, H * 0.24);
          ctx.lineTo(strikeX, H * 0.80);
          ctx.stroke();

          // Laser Strike Bar Glow Halo
          ctx.strokeStyle = "rgba(0, 229, 255, 0.45)";
          ctx.lineWidth = 12;
          ctx.stroke();
          ctx.restore();

          // Vertical Grid Markers
          ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
          ctx.lineWidth = 1.5;
          const gridSpacing = 45;
          for (let gx = -(t * 140) % gridSpacing; gx < strikeX; gx += gridSpacing) {
            if (gx < 0) continue;
            ctx.beginPath();
            ctx.moveTo(gx, H * 0.28);
            ctx.lineTo(gx, H * 0.76);
            ctx.stroke();
          }
        }

        // ── ARCHETYPE 2: 360° RADIAL CYBER ORBIT ──
        else if (currentArch === 'radial_orbit') {
          const orbitCx = W / 2;
          const orbitCy = H * 0.48; // Centered vertically in playfield
          const radarRot = t * 0.65; // Continuous 360° radar rotation

          // Dynamic Moving Cosmic Gas Backdrop around Radial Orbit
          const orbitR = Math.min(W, H) * 0.65;
          drawMovingGasAura(ctx, orbitCx, orbitCy, orbitR, "#0a1432", t, 0.95);

          // Concentric Glowing Orbit Rings (1.5x Scale)
          const rOuter = Math.min(W, H) * 0.55; // Outer 1.5x spawn rim
          const rHit = Math.min(W, H) * 0.26; // Target hit button pad ring
          const rMin = Math.min(W, H) * 0.10;
          const ringRadii = [rMin, rHit, rHit + (rOuter - rHit) * 0.5, rOuter];

          ringRadii.forEach((r, idx) => {
            const laneCol = laneColorsRef.current[idx % 3] || '#00E5FF';
            ctx.strokeStyle = colorWithAlpha(laneCol, 0.4 + beatPulseVal * 0.25);
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(orbitCx, orbitCy, r, 0, Math.PI * 2);
            ctx.stroke();
          });

          // 3 Rotating Radial Spoke Beams & Precision Target Hit Zones
          const baseAngles = [(210 * Math.PI) / 180, (270 * Math.PI) / 180, (330 * Math.PI) / 180];
          baseAngles.forEach((baseAng, idx) => {
            const ang = baseAng + radarRot;
            const laneCol = laneColorsRef.current[idx] || '#00E5FF';
            
            // Rotating Spoke Beam from Center Hub outward to Outer Rim
            ctx.strokeStyle = colorWithAlpha(laneCol, 0.65);
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(orbitCx + Math.cos(ang) * (rMin * 0.6), orbitCy + Math.sin(ang) * (rMin * 0.6));
            ctx.lineTo(orbitCx + Math.cos(ang) * (rOuter * 1.1), orbitCy + Math.sin(ang) * (rOuter * 1.1));
            ctx.stroke();

            // Precise 1.5x Dual-Ring Target Hit Zone at rHit
            const bx = orbitCx + Math.cos(ang) * rHit;
            const by = orbitCy + Math.sin(ang) * rHit;
            
            ctx.save();
            // Outer Neon Halo Ring
            ctx.strokeStyle = laneCol;
            ctx.lineWidth = 4.0;
            ctx.shadowColor = laneCol;
            ctx.shadowBlur = 22;
            ctx.beginPath();
            ctx.arc(bx, by, 26, 0, Math.PI * 2);
            ctx.stroke();

            // Inner Precision Crosshair Circle
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(bx, by, 17, 0, Math.PI * 2);
            ctx.stroke();

            // Crosshair Ticks (+)
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(bx - 7, by); ctx.lineTo(bx + 7, by);
            ctx.moveTo(bx, by - 7); ctx.lineTo(bx, by + 7);
            ctx.stroke();

            // Key Label Badge (A / S / D)
            const keyLabel = idx === 0 ? 'A' : idx === 1 ? 'S' : 'D';
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '900 13px "Space Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (lastInputModalityRef.current !== 'touch') ctx.fillText(keyLabel, bx, by);
            ctx.restore();
          });

          // 360° Rotating Radar Sweep Scanner Beam
          ctx.save();
          ctx.translate(orbitCx, orbitCy);
          const sweepAngle = t * 1.8 + radarRot;
          const sweepGrad = ctx.createConicGradient(sweepAngle, 0, 0);
          sweepGrad.addColorStop(0, "rgba(0, 229, 255, 0.25)");
          sweepGrad.addColorStop(0.12, "rgba(0, 229, 255, 0.0)");
          sweepGrad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
          ctx.fillStyle = sweepGrad;
          ctx.beginPath();
          ctx.arc(0, 0, rHit * 1.15, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // ── ARCHETYPE 3: 3D TWISTING CORKSCREW SLIDE (Tighter Helical Tube + Extended 52% Runway) ──
        else if (currentArch === 'corkscrew_slide') {
          const corkW = Math.min(W, 840);
          const outerRadius = corkW * 0.55;
          const vanishingY = hitY * 0.18;
          const baseH = hitY - vanishingY;

          // Dynamic Moving Gas Nebula Backdrop around 3D Corkscrew Tube
          drawMovingGasAura(ctx, cx, vanishingY + baseH * 0.35, outerRadius, "#1c0830", t, 1.0);

          ctx.save();
          const mult = calculatedStage === 5 ? 1.6 : 1.0;

          // 1. Glowing Entry Mouth Ring (Top entrance at p = 0.12)
          const entryAngle = t * 1.6 * mult;
          const entryRadiusX = corkW * 0.05;
          const entryRadiusY = H * 0.02;
          const entryY = vanishingY + baseH * 0.10;

          ctx.strokeStyle = "rgba(255, 123, 0, 0.85)";
          ctx.lineWidth = 3.5;
          ctx.shadowColor = "#FF7B00";
          ctx.shadowBlur = 16;
          ctx.beginPath();
          ctx.ellipse(cx, entryY, entryRadiusX, entryRadiusY, 0, 0, Math.PI * 2);
          ctx.stroke();

          // 2. Tight 3D Helical Corkscrew Guide Rails (p: 0.12 -> 0.48)
          const helixSteps = 60;
          for (let rail = 0; rail < 3; rail++) {
            const laneOff = (rail - 1) * 16;
            const railColor = laneColorsRef.current[rail] || '#FF7B00';

            ctx.beginPath();
            for (let step = 0; step <= helixSteps; step++) {
              const u = step / helixSteps;
              const loopAngle = u * Math.PI * 4 + t * 1.6 * mult; // 2 complete loops
              const helixRadiusX = lerp(corkW * 0.05, corkW * 0.15, u);
              const helixRadiusY = lerp(H * 0.02, H * 0.065, u);
              const centerY = lerp(entryY, vanishingY + baseH * 0.42, u);

              const rx = cx + Math.cos(loopAngle) * helixRadiusX + laneOff * Math.cos(loopAngle);
              const ry = centerY + Math.sin(loopAngle) * helixRadiusY;

              if (step === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }

            ctx.strokeStyle = colorWithAlpha(railColor, 0.75);
            ctx.lineWidth = 2.5;
            ctx.shadowColor = railColor;
            ctx.shadowBlur = 12;
            ctx.stroke();
          }

          // 3. Glowing Exit Ejection Nozzle (Bottom exit at p = 0.48)
          const exitAngle = Math.PI * 4 + t * 1.6 * mult;
          const exitRadiusX = corkW * 0.15;
          const exitRadiusY = H * 0.065;
          const exitY = vanishingY + baseH * 0.42;

          ctx.strokeStyle = "rgba(255, 215, 0, 0.90)";
          ctx.lineWidth = 4.0;
          ctx.shadowColor = "#FFD700";
          ctx.shadowBlur = 20;
          ctx.beginPath();
          ctx.ellipse(cx, exitY, exitRadiusX, exitRadiusY, 0, 0, Math.PI * 2);
          ctx.stroke();

          // 4. Extended Laser Runway Tracks (p: 0.48 -> 1.00) leading straight into player's hit targets!
          for (let rail = 0; rail < 3; rail++) {
            const railColor = laneColorsRef.current[rail] || '#FF7B00';
            const { x: targetX, w: targetW } = laneAt(rail, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
            const targetCenterX = targetX + targetW / 2;
            const exitX = cx + Math.cos(exitAngle) * exitRadiusX + (rail - 1) * 16;

            ctx.beginPath();
            ctx.moveTo(exitX, exitY);
            ctx.bezierCurveTo(
              exitX + (targetCenterX - exitX) * 0.7, exitY + baseH * 0.20,
              targetCenterX, hitY - baseH * 0.15,
              targetCenterX, hitY
            );
            ctx.strokeStyle = colorWithAlpha(railColor, 0.35);
            ctx.lineWidth = 2.0;
            ctx.shadowColor = railColor;
            ctx.shadowBlur = 8;
            ctx.stroke();
          }

          // Ejection pulse particles popping out of the nozzle
          ctx.fillStyle = "#FFD700";
          for (let p = 0; p < 4; p++) {
            const pAngle = exitAngle + (p / 4) * Math.PI * 2;
            const px = cx + Math.cos(pAngle) * exitRadiusX;
            const py = exitY + Math.sin(pAngle) * exitRadiusY;
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.restore();
        }

        // ── ARCHETYPE 4: 3D UNDULATING WAVE ROLLERCOASTER (Tubular Coaster Rails + Cross-Ties) ──
        else if (currentArch === 'wave_coaster') {
          const coasterW = Math.min(W, 840);
          const mult = calculatedStage === 5 ? 1.6 : 1.0;
          const coasterTheme = calculatedStage === 5 ? "#FF0055" : "#00F5D4";

          // Dynamic Moving Gas Aura around Coaster Highway
          drawMovingGasAura(ctx, cx, hitY * 0.45, coasterW * 0.55, "#061324", t, 1.0);

          ctx.save();
          const waveSteps = 36;
          const tieSteps = 16;

          // 1. Vertical Coaster Pylons / Trestle Supports dropping into the abyss
          for (let step = 2; step < tieSteps; step += 3) {
            const p = step / tieSteps;
            const centerProj = getWaveCoasterPos(1, p, W, H, t, calculatedStage);
            const pylonX = centerProj.x + centerProj.w / 2;
            const pylonY = centerProj.y;

            if (pylonY < hitY - 40) {
              const pylonGrad = ctx.createLinearGradient(pylonX, pylonY, pylonX, H);
              pylonGrad.addColorStop(0, colorWithAlpha(coasterTheme, 0.45));
              pylonGrad.addColorStop(0.7, colorWithAlpha(coasterTheme, 0.10));
              pylonGrad.addColorStop(1, "transparent");

              ctx.strokeStyle = pylonGrad;
              ctx.lineWidth = 2.0;
              ctx.beginPath();
              ctx.moveTo(pylonX, pylonY);
              ctx.lineTo(pylonX, H * 0.95);
              ctx.stroke();
            }
          }

          // 2. Coaster Sleeper Cross-Ties (connecting lane rails horizontally)
          for (let step = 1; step <= tieSteps; step++) {
            const p = step / tieSteps;
            const leftProj = getWaveCoasterPos(0, p, W, H, t, calculatedStage);
            const rightProj = getWaveCoasterPos(2, p, W, H, t, calculatedStage);

            const x1 = leftProj.x;
            const y1 = leftProj.y + leftProj.h * 0.5;
            const x2 = rightProj.x + rightProj.w;
            const y2 = rightProj.y + rightProj.h * 0.5;

            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = colorWithAlpha(coasterTheme, lerp(0.20, 0.65, p));
            ctx.lineWidth = lerp(2.0, 4.5, p);
            ctx.shadowColor = coasterTheme;
            ctx.shadowBlur = lerp(4, 12, p);
            ctx.stroke();
          }

          // 3. Dual Tubular Steel Coaster Rails for all 3 lanes
          for (let lane = 0; lane < LANE_COUNT; lane++) {
            const railColor = laneColorsRef.current[lane] || coasterTheme;

            // Left rail of lane
            ctx.beginPath();
            for (let step = 0; step <= waveSteps; step++) {
              const p = step / waveSteps;
              const proj = getWaveCoasterPos(lane, p, W, H, t, calculatedStage);
              const rx = proj.x;
              const ry = proj.y + proj.h * 0.5;
              if (step === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }
            ctx.strokeStyle = colorWithAlpha(railColor, 0.85);
            ctx.lineWidth = 2.5;
            ctx.shadowColor = railColor;
            ctx.shadowBlur = 10;
            ctx.stroke();

            // Right rail of lane
            ctx.beginPath();
            for (let step = 0; step <= waveSteps; step++) {
              const p = step / waveSteps;
              const proj = getWaveCoasterPos(lane, p, W, H, t, calculatedStage);
              const rx = proj.x + proj.w;
              const ry = proj.y + proj.h * 0.5;
              if (step === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }
            ctx.strokeStyle = colorWithAlpha(railColor, 0.85);
            ctx.lineWidth = 2.5;
            ctx.shadowColor = railColor;
            ctx.shadowBlur = 10;
            ctx.stroke();
          }

          // 4. High-Speed Air Plunge Particles along coaster tracks
          ctx.fillStyle = coasterTheme;
          for (let sp = 0; sp < 6; sp++) {
            const rawP = ((t * 1.8 * mult + sp / 6) % 1);
            const p = ((rawP % 1) + 1) % 1; // Safe positive modulo [0, 1)
            const lanePick = sp % 3;
            const proj = getWaveCoasterPos(lanePick, p, W, H, t, calculatedStage);
            const sparkX = proj.x + proj.w * 0.5;
            const sparkY = proj.y + proj.h * 0.5;
            const sparkR = Math.max(0.1, lerp(1.5, 4.0, p));

            if (Number.isFinite(sparkX) && Number.isFinite(sparkY)) {
              ctx.beginPath();
              ctx.arc(sparkX, sparkY, sparkR, 0, Math.PI * 2);
              ctx.shadowColor = coasterTheme;
              ctx.shadowBlur = 8;
              ctx.fill();
            }
          }

          ctx.restore();
        }

        // ── ARCHETYPE 5: 3-RIBBON DETACHED SPLIT HORIZON MATRIX ──
        else if (currentArch === 'matrix_split') {
          const matrixW = Math.min(W, 840);
          drawMovingGasAura(ctx, cx, vanishingY + (hitY - vanishingY) * 0.5, matrixW * 0.60, "#04190c", t, 0.95);

          // 3 Separate Floating Ribbons
          ctx.save();
          for (let lane = 0; lane < LANE_COUNT; lane++) {
            const laneCol = laneColorsRef.current[lane] || '#39FF14';
            ctx.strokeStyle = colorWithAlpha(laneCol, 0.75);
            ctx.lineWidth = 3.0;
            ctx.shadowColor = laneCol;
            ctx.shadowBlur = 14;

            ctx.beginPath();
            for (let s = 0; s <= 20; s++) {
              const p = s / 20;
              const spread = (lane - 1) * (geom.stageW * 0.22 * Math.sin(p * Math.PI));
              const { x, w } = laneAt(lane, p, W, 0.25, 0.90, undefined, 1, 0, H);
              const lx = x + spread;
              const ly = p * hitY;
              if (s === 0) ctx.moveTo(lx, ly);
              else ctx.lineTo(lx, ly);
            }
            ctx.stroke();
          }
          ctx.restore();
        }

        // ── ARCHETYPE 6: 3D CYBER VORTEX TUNNEL (Default & Stage 3/5 POV) ──
        else {
          const tunnelW = Math.min(W, 840);
          const outerRadius = tunnelW * 0.65;
          const tunnelColor = isOverdrive ? stage5Color : "#0d0822";
          
          // Dynamic Undulating Gas Backdrop around 3D Cyber Tunnel (using dynamic cover color #3/#2)
          drawMovingGasAura(ctx, cx, vanishingY, outerRadius, tunnelColor, t, isOverdrive ? 1.2 : 0.95);

          // 1. Dynamic Radial Hyperspace Speed Lines radiating out toward player from vanishing center (cx, vanishingY)
          ctx.save();
          ctx.translate(cx, vanishingY);
          const lineCount = isOverdrive ? 24 : 16;
          const speedMult = isOverdrive ? 2.4 : 1.4;
          
          for (let i = 0; i < lineCount; i++) {
            const baseAng = (i / lineCount) * Math.PI * 2 + swirlAngle * 0.25;
            const lineP = ((t * 0.6 * speedMult + i / lineCount) % 1);
            
            // Scaled dynamically to tunnelW for desktop & widescreen displays
            const minR = tunnelW * 0.04;
            const maxR = tunnelW * 0.58;
            const innerR = minR + (maxR - minR) * Math.pow(lineP, 2);
            const outerR = Math.min(maxR, innerR + tunnelW * lerp(0.08, 0.22, lineP));
            const lineAlpha = (1.0 - Math.pow(lineP - 0.5, 2) * 4) * (0.45 + beatPulseVal * 0.35);
            
            const lc = laneColorsRef.current[i % 3] || (i % 2 === 0 ? "#00E5FF" : "#FF007F");

            ctx.beginPath();
            ctx.moveTo(Math.cos(baseAng) * innerR, Math.sin(baseAng) * (innerR * 0.62));
            ctx.lineTo(Math.cos(baseAng) * outerR, Math.sin(baseAng) * (outerR * 0.62));
            ctx.strokeStyle = colorWithAlpha(lc, Math.max(0, lineAlpha));
            ctx.lineWidth = lerp(1.2, 4.0, lineP);
            ctx.stroke();
          }
          ctx.restore();

          // 2. Dynamic 3D Concentric Depth Rings CONTINUOUSLY EXPANDING & WEAVING WITH THE NOTES
          const ringCount = 8;
          ctx.save();
          ctx.globalCompositeOperation = "screen";

          for (let idx = 0; idx < ringCount; idx++) {
            // Continuous forward movement towards the player in 3D depth space!
            const p_base = idx / ringCount;
            const ringP = ((p_base + (t * 0.35 * swirlSpeedMult)) % 1); // 0 (horizon) -> 1 (foreground)
            
            // 3D Perspective Scaling: accelerates exponentially as ring reaches camera foreground
            const perspectiveP = Math.pow(ringP, 1.4);
            const baseRingY = lerp(vanishingY, H * 0.58, perspectiveP);
            
            // ── Harmonic Tunnel Weave & Sway (Flows in lockstep with the notes!) ──
            const ringWarp = Math.sin(ringP * Math.PI); // Parabolic amplitude (0 at entrance, peaks mid-tunnel)
            const multVal = isOverdrive ? 2.0 : 1.0;
            const ringSwayX = Math.sin(t * 1.8 * multVal + ringP * 3.0) * (tunnelW * 0.028) * ringWarp;
            const ringUndulateY = Math.cos(t * 2.0 + ringP * 2.5) * (H * 0.016) * ringWarp;
            const ringTilt = (Math.cos(t * 1.8 + ringP * 3.0) * 0.12 + Math.sin(t * 0.9 * swirlSpeedMult + ringP * 4.0) * 0.08) * ringWarp;
            
            // Organic breathing resonance pulse
            const ringResonance = 1.0 + 0.06 * Math.sin(t * 4.0 + ringP * Math.PI * 2) * ringWarp;

            // Scaled dynamically to tunnelW for desktop & widescreen displays!
            const ringRadiusX = lerp(tunnelW * 0.05, tunnelW * 0.58, perspectiveP) * ringResonance;
            const ringRadiusY = lerp(H * 0.03, H * 0.42, perspectiveP) * ringResonance;
            
            // Fade in as ring emerges from horizon, fade out at foreground threshold
            const fadeAlpha = ringP < 0.15 ? ringP / 0.15 : (1.0 - Math.max(0, (ringP - 0.82) / 0.18));
            const ringAlpha = fadeAlpha * (0.38 + beatPulseVal * 0.42);

            const ringColor = laneColorsRef.current[idx % 3] || (idx % 2 === 0 ? "#00E5FF" : "#FF007F");
            const ringSwirl = swirlAngle + ringP * 2.0;

            ctx.save();
            ctx.translate(cx + ringSwayX, baseRingY + ringUndulateY);
            ctx.rotate(ringSwirl * 0.15 + ringTilt);

            const lineWidth = lerp(1.5, 6.0, perspectiveP);

            ctx.beginPath();
            ctx.ellipse(0, 0, ringRadiusX, ringRadiusY, 0, 0, Math.PI * 2);
            ctx.strokeStyle = colorWithAlpha(ringColor, Math.max(0, ringAlpha));
            ctx.lineWidth = lineWidth;
            ctx.shadowColor = ringColor;
            ctx.shadowBlur = lerp(4, 20, perspectiveP);
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();
        }

        // Particle Dust/Stars in the Tunnel/Space (scaled dynamically to tunnelW for widescreen)
        const tunnelW_p = Math.min(W, 840);
        if (tunnelParticlesRef.current.length === 0) {
          for (let i = 0; i < 30; i++) {
            tunnelParticlesRef.current.push({
              ang: Math.random() * Math.PI * 2,
              rad: 0.1 + Math.random() * 0.65, // normalized ratio
              z: Math.random(), // 0 (near) to 1 (far)
              speed: 0.002 + Math.random() * 0.005,
              size: 1 + Math.random() * 2.5
            });
          }
        }

        const pSpeedMult = swirlSpeedMult * 1.5;
        tunnelParticlesRef.current.forEach(p => {
          p.z -= p.speed * pSpeedMult;
          p.ang += 0.002 * swirlSpeedMult;
          if (p.z <= 0) {
            p.z = 1.0;
            p.rad = 0.1 + Math.random() * 0.65;
            p.ang = Math.random() * Math.PI * 2;
          }
          const pScale = 1.0 - p.z;
          const actualR = p.rad * tunnelW_p;
          const px = cx + Math.cos(p.ang) * actualR * pScale;
          const py = vanishingY + Math.sin(p.ang) * (actualR * 0.6) * pScale;
          
          ctx.beginPath();
          ctx.arc(px, py, p.size * pScale * 2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 255, 255, ${pScale * 0.8})`;
          ctx.fill();
        });

        // Stage 5 Edge Chromatic Aberration
        if (isOverdrive) {
           const edgeGlow = ctx.createLinearGradient(0, 0, W, 0);
           edgeGlow.addColorStop(0, "rgba(255, 0, 50, 0.15)");
           edgeGlow.addColorStop(0.1, "rgba(0, 0, 0, 0)");
           edgeGlow.addColorStop(0.9, "rgba(0, 0, 0, 0)");
           edgeGlow.addColorStop(1, "rgba(0, 100, 255, 0.15)");
           ctx.fillStyle = edgeGlow;
           ctx.fillRect(0, 0, W, H);
        }
      }

      // Archetype POVs (tunnel, corkscrew, coaster, split) get the same lane surfaces the scene POVs use.
      if (tunnelOpacity > 0 && !hasPovScene(curPovMode) && is3DEnvironment) {
        drawPovLanes(curPovMode, buildPovSceneInput());
      }

      // ── 3. 3D Circular Judgment Target Strike Zones (Deep Drop Shadows & Neon Rim Glow) ──
      const hwBot = hwAtProgress(1, W, HW_TOP, HW_BOT, H);
      const laneW = hwBot.width / LANE_COUNT;
      for (let lane = 0; lane < (usesFlatHighway(curPovMode) ? 0 : LANE_COUNT); lane++) {
        const targetProj = getArchetypeProjection(lane, 1, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
        const laneCenterX = targetProj.x + targetProj.w / 2;
        const laneCenterY = targetProj.y;
        const targetRadiusX = targetProj.w * 0.43;
        const targetRadiusY = targetRadiusX * 0.46;

        const isPressed = laneRef.current[lane]?.pressed;
        const laneColor = laneColorsRef.current[lane] || '#00E5FF';
        
        // Pulse scale
        const scalePulse = 1.0 + beatPulseVal * 0.05;
        const rx = targetRadiusX * scalePulse;
        const ry = targetRadiusY * scalePulse;

        ctx.save();
        ctx.translate(laneCenterX, laneCenterY);
        if (targetProj.rot !== 0) {
          ctx.rotate(targetProj.rot);
        }

        // Track floor drop shadow under target
        ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
        ctx.beginPath();
        ctx.ellipse(0, 4, rx * 1.05, ry * 1.05, 0, 0, Math.PI * 2);
        ctx.fill();

        // Rotating dashed outer ring
        ctx.save();
        ctx.rotate(t * 2);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 1.15, ry * 1.15, 0, 0, Math.PI * 2);
        ctx.strokeStyle = colorWithAlpha(laneColor, 0.4);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
        ctx.restore();

        // Outer glowing neon strike ring
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isPressed ? '#FFFFFF' : colorWithAlpha(laneColor, 0.95);
        ctx.lineWidth = isPressed ? 5.5 : 3.2;
        ctx.shadowColor = laneColor;
        ctx.shadowBlur = isPressed ? 32 : 16;
        ctx.stroke();

        // Inner target circle
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.55, ry * 0.55, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isPressed ? '#FFFFFF' : colorWithAlpha(laneColor, 0.7);
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // Center crosshair / pulse dot
        ctx.beginPath();
        ctx.arc(0, 0, isPressed ? 8 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = isPressed ? '#FFFFFF' : laneColor;
        ctx.shadowBlur = isPressed ? 20 : 8;
        ctx.fill();

        // Brief radial burst effect when pressed
        if (isPressed) {
           ctx.beginPath();
           ctx.ellipse(0, 0, rx * 1.3, ry * 1.3, 0, 0, Math.PI * 2);
           ctx.strokeStyle = colorWithAlpha(laneColor, 0.6);
           ctx.lineWidth = 2;
           ctx.stroke();
        }

        ctx.restore();
      }

      ctx.restore();
    }



    // ── POV Warp Speed Transition Overlay ──
    if (povTransitionRef.current.warpAlpha > 0) {
      const elapsed = Date.now() - povTransitionRef.current.startTime;
      const p = Math.min(1, elapsed / povTransitionRef.current.duration);
      povTransitionRef.current.warpAlpha = 1.0 - p;

      if (p < 1.0) {
        ctx.save();
        const flashAlpha = Math.sin(p * Math.PI) * 0.35;
        ctx.fillStyle = `rgba(0, 229, 255, ${flashAlpha})`;
        ctx.fillRect(0, 0, W, H);

        const numStreaks = 20;
        ctx.strokeStyle = `rgba(255, 255, 255, ${flashAlpha * 0.8})`;
        ctx.lineWidth = 2;
        for (let s = 0; s < numStreaks; s++) {
          const angle = (s / numStreaks) * Math.PI * 2;
          const r1 = lerp(10, 80, p);
          const r2 = lerp(100, W * 0.7, p);
          ctx.beginPath();
          ctx.moveTo(W / 2 + Math.cos(angle) * r1, hitY * 0.6 + Math.sin(angle) * r1);
          ctx.lineTo(W / 2 + Math.cos(angle) * r2, hitY * 0.6 + Math.sin(angle) * r2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Glitch/Shake viewport if VOID and high combo / power-up active
    let shakeX = 0;
    let shakeY = 0;
    if (isVoid && (puActive || gs.combo >= 40)) {
      if (Math.random() < 0.28) {
        shakeX = (Math.random() - 0.5) * 3.8;
        shakeY = (Math.random() - 0.5) * 3.8;
      }
    }
    if (shakeX !== 0 || shakeY !== 0) {
      ctx.translate(shakeX, shakeY);
    }

    // Full-screen effects (vignette, mood, scanlines) are now CSS overlays on the
    // outer wrapper — they cover the entire viewport uniformly so no column seam appears.

    const isCyberPOV = (isCyberTunnelPov || activeArchetypeRef.current === 'cyber_tunnel') && (calculatedStage === 3 || calculatedStage === 5);
    const isFlatHighway = usesFlatHighway(curPovMode);
    // Classic rails, speed lines and the hit beam trace the 2.5D highway; 3D POVs draw their own lane guides.
    const showClassicHighway = !is3DEnvironment || isFlatHighway;
    const trackTopRatio = isCyberPOV ? 0.18 : isFlatHighway ? HW_BOT : HW_TOP;
    const trackBotRatio = isCyberPOV ? 0.86 : HW_BOT;
    const hwTop = hwAtProgress(0, W, trackTopRatio, trackBotRatio, H);
    const hwBot = hwAtProgress(1, W, trackTopRatio, trackBotRatio, H);

    // ── 1z. CINEMATIC GRADE (./stageGrade): horizon bloom, vignette, grain over every
    // stage background and POV scene, under the lanes' own surface and the notes.
    {
      const bpmG = songRef.current?.bpm || 120;
      const beatG = Math.pow(Math.max(0, Math.cos(((t * bpmG) / 60) * Math.PI * 2)), 8);
      drawStageGrade({
        ctx,
        W,
        H,
        horizonY: hitY * (is3DEnvironment ? 0.28 : 0.12),
        beat: beatG,
        energy: Math.min(1, gsRef.current.combo / 60),
        colors: laneColorsRef.current,
        lite: effGfx === 'low' || optsRef.current.legacyGraphics,
      });
    }

    // ── 2. LANE TRACK SURFACE ───────────────────────────────────
    if (!offscreenCanvasRef.current) {
      // Fallback: draw static rails, tints, grid lines, dividers if offscreen cache is missing
      const hillCx = W / 2;
      const hillCy = -hitY * 0.09;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.quadraticCurveTo(hillCx, hillCy, hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.lineTo(hwBot.left, hitY);
      ctx.closePath();
      ctx.clip();

      const trackGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      trackGrad.addColorStop(0, "#08081a");
      trackGrad.addColorStop(0.35, "#0c0c22");
      trackGrad.addColorStop(0.7, "#10102a");
      trackGrad.addColorStop(1, "#141430");
      ctx.fillStyle = trackGrad;
      ctx.fillRect(0, 0, W, hitY);

      for (let i = 0; i < LANE_COUNT; i++) {
        const { x: lx0, w: lw0 } = laneAt(i, 0.3, W, trackTopRatio, trackBotRatio, undefined, 1, 0, H);
        const { x: lx1, w: lw1 } = laneAt(i, 1, W, trackTopRatio, trackBotRatio, undefined, 1, 0, H);
        const lc = getDifficultyLaneColor(laneColorsRef.current[i], songRef.current?.difficultyLevel ?? 5, i);
        const laneGrad = ctx.createLinearGradient(0, 0, 0, hitY);
        laneGrad.addColorStop(0, "transparent");
        laneGrad.addColorStop(0.6, colorWithAlpha(lc, 0.03));
        laneGrad.addColorStop(1, colorWithAlpha(lc, 0.07));
        ctx.fillStyle = laneGrad;
        ctx.beginPath();
        ctx.moveTo(lx0, hitY * 0.3);
        ctx.lineTo(lx0 + lw0, hitY * 0.3);
        ctx.lineTo(lx1 + lw1, hitY);
        ctx.lineTo(lx1, hitY);
        ctx.closePath();
        ctx.fill();
      }

      for (let row = 0; row <= 16; row++) {
        const ry = (row / 16) * hitY;
        const rp = ry / hitY;
        const { left, right } = hwAtProgress(rp, W, trackTopRatio, trackBotRatio, H);
        ctx.strokeStyle = `rgba(255,248,235,${0.01 + rp * 0.025})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, ry);
        ctx.lineTo(right, ry);
        ctx.stroke();
      }

      for (let l = 1; l < LANE_COUNT; l++) {
        const topPos = laneAt(l, 0, W, trackTopRatio, trackBotRatio, undefined, 1, 0, H);
        const botPos = laneAt(l, 1, W, trackTopRatio, trackBotRatio, undefined, 1, 0, H);
        ctx.strokeStyle = "rgba(0,0,0,0.85)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(topPos.x, 0);
        ctx.lineTo(botPos.x, hitY);
        ctx.stroke();
        const divGrad = ctx.createLinearGradient(0, 0, 0, hitY);
        divGrad.addColorStop(0, "rgba(255,255,255,0.0)");
        divGrad.addColorStop(0.5, "rgba(255,255,255,0.08)");
        divGrad.addColorStop(1, "rgba(255,255,255,0.14)");
        ctx.strokeStyle = divGrad;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(topPos.x + 1.5, 0);
        ctx.lineTo(botPos.x + 1.5, hitY);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (showClassicHighway) {
      // Draw dynamic speed lines (clipped to track guides)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.quadraticCurveTo(W / 2, -hitY * 0.09, hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.lineTo(hwBot.left, hitY);
      ctx.closePath();
      ctx.clip();

      const speedCycle = hitY * 0.18;
      const speedOff = (t * 0.8 * hitY) % speedCycle;
      for (let row = -1; row < 8; row++) {
        const sy1 = speedOff + row * speedCycle;
        const sy2 = sy1 + speedCycle * 0.35;
        if (sy2 < 0 || sy1 > hitY) continue;
        const sp1 = Math.max(0, Math.min(1, sy1 / hitY));
        const sp2 = Math.max(0, Math.min(1, sy2 / hitY));
        const { left: sl1, right: sr1 } = hwAtProgress(sp1, W, trackTopRatio, trackBotRatio, H);
        const { left: sl2, right: sr2 } = hwAtProgress(sp2, W, trackTopRatio, trackBotRatio, H);
        const speedAlpha = 0.012 + sp1 * 0.04;
        ctx.fillStyle = `rgba(255,248,235,${speedAlpha})`;
        ctx.beginPath();
        ctx.moveTo(sl1, sy1);
        ctx.lineTo(sr1, sy1);
        ctx.lineTo(sr2, sy2);
        ctx.lineTo(sl2, sy2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // ── HIT LINE BEAM ── neon horizontal bar at the hit zone
      const beamGrad = ctx.createLinearGradient(hwBot.left, 0, hwBot.right, 0);
      const beamColor = puColor ?? "rgba(255,248,235,0.7)";
      const beamPulse = 0.7 + 0.3 * Math.sin(t * 6);
      beamGrad.addColorStop(0, "transparent");
      beamGrad.addColorStop(0.15, beamColor);
      beamGrad.addColorStop(0.5, "rgba(255,255,255,0.9)");
      beamGrad.addColorStop(0.85, beamColor);
      beamGrad.addColorStop(1, "transparent");
      ctx.globalAlpha = beamPulse * 0.45;
      ctx.fillStyle = beamGrad;
      ctx.fillRect(hwBot.left, hitY - 2, hwBot.right - hwBot.left, 4);
      // Bloom glow under the beam
      ctx.globalAlpha = beamPulse * 0.12;
      ctx.shadowColor = puColor ?? "#fff";
      ctx.shadowBlur = 20;
      ctx.fillRect(hwBot.left, hitY - 1, hwBot.right - hwBot.left, 2);
      ctx.shadowBlur = 0; // reset shadow
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";

      ctx.restore();

      // ── 3. TRACK EDGE RAILS ─────────────────────────────────────
      // Neon rails with strong glow — unified with highway boundary
      const railColor = puColor ?? "rgba(255,248,235,0.55)";
      const railGlow = puColor ? colorWithAlpha(puColor, 0.8) : "rgba(255,248,235,0.25)";

      // Outer glow pass (thicker, blurred)
      ctx.save();
      ctx.shadowColor = puColor ?? "rgba(255,248,235,0.4)";
      ctx.shadowBlur = 16;
      const railGlowGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      railGlowGrad.addColorStop(0, "rgba(255,255,255,0.0)");
      railGlowGrad.addColorStop(0.3, railGlow);
      railGlowGrad.addColorStop(1, railColor);
      ctx.strokeStyle = railGlowGrad;
      ctx.lineWidth = 3;
      // Left rail
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.lineTo(hwBot.left, hitY);
      ctx.stroke();
      // Right rail
      ctx.beginPath();
      ctx.moveTo(hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.stroke();
      ctx.restore();

      // Inner bright core
      const railCoreGrad = ctx.createLinearGradient(0, 0, 0, hitY);
      railCoreGrad.addColorStop(0, "rgba(255,255,255,0.0)");
      railCoreGrad.addColorStop(0.5, "rgba(255,255,255,0.3)");
      railCoreGrad.addColorStop(1, "rgba(255,255,255,0.6)");
      ctx.strokeStyle = railCoreGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hwTop.left, 0);
      ctx.lineTo(hwBot.left, hitY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(hwTop.right, 0);
      ctx.lineTo(hwBot.right, hitY);
      ctx.stroke();
    }

    // ── 4. POWER-UP SCREEN EDGE GLOW ───────────────────────────
    if (puActive && puColor) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 7);
      const ei = Math.min(1, (pu.endTime - t) / 2) * pulse * 0.7;
      const alphaGlow = Math.max(0, Math.min(1, ei * 0.78));
      const eg1 = ctx.createLinearGradient(0, 0, 80, 0);
      eg1.addColorStop(0, colorWithAlpha(puColor, alphaGlow));
      eg1.addColorStop(1, "transparent");
      ctx.fillStyle = eg1;
      ctx.fillRect(0, 0, 80, H);
      const eg2 = ctx.createLinearGradient(W, 0, W - 80, 0);
      eg2.addColorStop(0, colorWithAlpha(puColor, alphaGlow));
      eg2.addColorStop(1, "transparent");
      ctx.fillStyle = eg2;
      ctx.fillRect(W - 80, 0, 80, H);
    }

    // ── 4.5. HIT ZONE BUTTONS (for 2.5D Classic POV mode) ──
    const show3DCircularTargets = is3DEnvironment && !isFlatHighway;
    if (!show3DCircularTargets) {
      const btnH = geom.btnH;
      const btnY = geom.btnY;
      // Clip to active track width so buttons never overflow the highway edges
      ctx.save();
      ctx.beginPath();
      ctx.rect(hwBot.left, 0, hwBot.right - hwBot.left, H);
      ctx.clip();
    for (let i = 0; i < LANE_COUNT; i++) {
      const { x, w } = laneAt(i, 1, W, isCyberPOV ? 0.18 : HW_TOP, isCyberPOV ? 0.86 : HW_BOT, undefined, 1, 0, H);
      const pressed = laneRef.current[i].pressed;
      const lc = getDifficultyLaneColor(laneColorsRef.current[i], songRef.current?.difficultyLevel ?? 5, i);
      const silenced = laneSilenced.current[i];
      const bx = x + 4;
      const bw = w - 8;
      const bTop = btnY + (pressed ? 2 : 0);

      // Calculate themed difficulty hue
      const diffLvl = songRef.current?.difficultyLevel ?? 5;
      const diffColor = diffLvl <= 3 ? "#00FFDD" : diffLvl >= 7 ? "#FF1493" : "#39FF14";
      const r = parseInt(diffColor.slice(1, 3), 16);
      const g = parseInt(diffColor.slice(3, 5), 16);
      const b = parseInt(diffColor.slice(5, 7), 16);

      // Key body — semi-transparent frosted glass tinted with difficulty hue
      const kGrad = ctx.createLinearGradient(bx, bTop, bx, bTop + btnH);
      if (pressed) {
        kGrad.addColorStop(0, "rgba(255, 255, 255, 0.42)");
        kGrad.addColorStop(0.3, "rgba(220, 215, 205, 0.35)");
        kGrad.addColorStop(0.7, `rgba(${r},${g},${b},0.32)`);
        kGrad.addColorStop(1, `rgba(${r},${g},${b},0.55)`);
      } else {
        kGrad.addColorStop(0, "rgba(255, 255, 255, 0.22)");
        kGrad.addColorStop(0.3, "rgba(240, 235, 225, 0.14)");
        kGrad.addColorStop(0.7, `rgba(${r},${g},${b},0.12)`);
        kGrad.addColorStop(1, `rgba(${r},${g},${b},0.28)`);
      }
      ctx.fillStyle = kGrad;
      ctx.beginPath();
      ctx.roundRect(bx, bTop, bw, btnH, 10);
      ctx.fill();

      // Frosted glass inner bevel highlights
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(bx, bTop, bw, btnH, 10);
      ctx.clip();
      
      // Draw top edge white highlight
      ctx.strokeStyle = pressed ? "rgba(255,255,255,0.7)" : "rgba(255,255,255,0.45)";
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(bx, bTop + btnH);
      ctx.lineTo(bx, bTop);
      ctx.lineTo(bx + bw, bTop);
      ctx.stroke();

      // Diagonal glass glare line across the button
      const btnGlareX = bx + (bw * 0.45);
      const glareGrad = ctx.createLinearGradient(btnGlareX, bTop, btnGlareX + 25, bTop + btnH);
      glareGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
      glareGrad.addColorStop(0.5, pressed ? "rgba(255, 255, 255, 0.16)" : "rgba(255, 255, 255, 0.09)");
      glareGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = glareGrad;
      ctx.beginPath();
      ctx.moveTo(bx, bTop);
      ctx.lineTo(bx + bw, bTop);
      ctx.lineTo(bx + bw, bTop + btnH);
      ctx.lineTo(bx, bTop + btnH);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Subtle border — tinted with difficulty hue
      ctx.strokeStyle = pressed
        ? `rgba(${r},${g},${b},0.55)`
        : `rgba(${r},${g},${b},0.22)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, bTop, bw, btnH, 10);
      ctx.stroke();

      // Draw Ghost Pressed Highlight overlay (Translucent Neon Cyan)
      if (ghostActiveKeysRef.current && ghostActiveKeysRef.current[i]) {
        ctx.strokeStyle = "rgba(0, 229, 255, 0.62)";
        ctx.lineWidth = 2.5;
        ctx.shadowColor = "#00E5FF";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.roundRect(bx, bTop, bw, btnH, 10);
        ctx.stroke();
        
        ctx.fillStyle = "rgba(0, 229, 255, 0.08)";
        ctx.beginPath();
        ctx.roundRect(bx, bTop, bw, btnH, 10);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Colored stripe — centered exactly on hitY
      const stripeH = Math.max(5, btnH * 0.06);
      const stripeTop = hitY - stripeH / 2 + (pressed ? 1 : 0);
      const stripeCol = silenced ? "rgba(70,68,65,0.55)" : lc;
      ctx.shadowColor = silenced ? "transparent" : lc;
      ctx.shadowBlur = pressed ? 18 : 10;
      ctx.fillStyle = stripeCol;
      ctx.globalAlpha = pressed ? 0.95 : silenced ? 0.35 : 0.78;
      ctx.beginPath();
      ctx.roundRect(bx + 4, stripeTop, bw - 8, stripeH, stripeH * 0.4);
      ctx.fill();
      // Bright core
      ctx.fillStyle = silenced ? "rgba(50,48,45,0.3)" : "rgba(255,255,255,0.5)";
      ctx.globalAlpha = pressed ? 0.75 : 0.55;
      ctx.beginPath();
      ctx.roundRect(
        bx + 7,
        stripeTop + stripeH * 0.15,
        bw - 14,
        stripeH * 0.38,
        stripeH * 0.2,
      );
      ctx.fill();

      // ── Inner radial glow (PIM style) ──
      if (pressed || !silenced) {
        ctx.save();
        const rg = ctx.createRadialGradient(bx + bw / 2, hitY, 0, bx + bw / 2, hitY, bw * 0.8);
        const rgAlpha = pressed ? 0.38 : 0.14 + pulse * 0.04;
        rg.addColorStop(0, colorWithAlpha(lc, rgAlpha));
        rg.addColorStop(1, colorWithAlpha(lc, 0));
        ctx.fillStyle = rg;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.roundRect(bx, bTop, bw, btnH, 10);
        ctx.fill();
        ctx.restore();
      }

      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";

      // Key label — below the baseline (lower half of key)
      // When a gamepad is connected show controller button glyphs instead of keyboard keys
      const GAMEPAD_LANE_GLYPHS: [string, string, string] = ['\u25A1', '\u25B3', '\u25CB']; // □ △ ○  (X, Y, B)
      const rawLabel = gamepadConnectedRef.current
        ? GAMEPAD_LANE_GLYPHS[i as 0 | 1 | 2]
        : laneAltKeysRef.current[i]
          ? `${keyLabel(laneKeysRef.current[i])} ${keyLabel(laneAltKeysRef.current[i])}`
          : keyLabel(laneKeysRef.current[i]);
      const fs = Math.max(12, Math.floor(btnH * (gamepadConnectedRef.current ? 0.17 : 0.13)));
      ctx.fillStyle = pressed ? "rgba(50,45,40,0.7)" : "rgba(42,37,32,0.45)";
      ctx.font = `bold ${fs}px "Space Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // Touch players tap the lanes: no keyboard hints (Playgama 1.4.7).
      if (gamepadConnectedRef.current || lastInputModalityRef.current !== 'touch') ctx.fillText(
        rawLabel,
        x + w / 2,
        hitY + (H - hitY) * 0.42 + (pressed ? 2 : 0),
      );

      // Muted overlay + ⊘ icon
      if (silenced) {
        ctx.fillStyle = "rgba(0,0,0,0.32)";
        ctx.beginPath();
        ctx.roundRect(bx, bTop, bw, btnH, 10);
        ctx.fill();
        const iconR = Math.min(bw, btnH) * 0.07;
        const iconX = bx + bw * 0.78;
        const iconY = hitY + (H - hitY) * 0.22;
        ctx.strokeStyle = "rgba(180,70,70,0.65)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(iconX, iconY, iconR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(iconX - iconR * 0.7, iconY + iconR * 0.7);
        ctx.lineTo(iconX + iconR * 0.7, iconY - iconR * 0.7);
        ctx.stroke();
      }
    }
    ctx.restore(); // end button clip
    }

    // ── 4b. NOTE PARTICLE TRAILS ────────────────────────────────
    const TRAIL_LIFETIME = 280; // ms
    let trailWrite = 0;
    for (let i = 0; i < noteTrailsRef.current.length; i++) {
      if (nowMs - noteTrailsRef.current[i].birthTime < TRAIL_LIFETIME) {
        noteTrailsRef.current[trailWrite++] = noteTrailsRef.current[i];
      }
    }
    noteTrailsRef.current.length = trailWrite;
    ctx.save();
    for (const p of noteTrailsRef.current) {
      const age = nowMs - p.birthTime;
      const progress = age / TRAIL_LIFETIME;
      const alpha = p.alpha * (1 - progress);
      const size = p.size * (1 - progress * 0.5);

      // Draw a subtle outer halo to simulate glow without using expensive shadowBlur
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y + progress * 24, size * 2.2, 0, Math.PI * 2);
      ctx.globalAlpha = alpha * 0.22;
      ctx.fill();

      // Main core particle
      ctx.beginPath();
      ctx.arc(p.x, p.y + progress * 24, size, 0, Math.PI * 2);
      ctx.globalAlpha = alpha;
      ctx.fill();
    }
    ctx.restore();

    // ── 4b. ON-TRACK LYRICS (painted on the track surface; notes render over) ──
    if (activeLyricsMode(optsRef.current) === 'track' && trackLyricsRef.current.lines.length > 0) {
      measureLyricAvoid(canvas, nowMs);
      drawTrackLyrics(ctx, {
        avoid: lyricAvoidRef.current.rects,
        W,
        H,
        t,
        lines: trackLyricsRef.current.lines,
        povMode: activePovModeRef.current,
        archetype: activeArchetypeRef.current,
        stage: calculatedStage,
        // Active-word highlight follows the track's cover-art lane colors.
        highlightColor: laneColorsRef.current[1],
        // Same colouring as Poetic Lines: sung / sung-now / still to come.
        colors: laneColorsRef.current,
      });
    }

    // ── 4z. HIT LIGHT PILLARS (under the notes) ──
    // Additive light drawn over the tiles washes their dark faces out to grey, so the
    // pillars go down before the notes and trace each lane's projected path.
    for (const e of hitFxRef.current) {
      const t01 = (nowMs - e.startMs) / 520;
      if (t01 < 0 || t01 >= 0.55 || (e.kind !== 'PERFECT+' && e.kind !== 'PERFECT')) continue;
      const reach = hitPillarReach(t01);
      const path: { x: number; y: number; w: number }[] = [];
      for (let k = 0; k <= 8; k++) {
        const pp = getArchetypeProjection(e.lane, lerp(1, reach, k / 8), W, H, activeArchetypeRef.current, calculatedStage, t, curPovMode);
        if (!Number.isFinite(pp.x) || !Number.isFinite(pp.y) || !Number.isFinite(pp.w)) break;
        path.push({ x: pp.x + pp.w / 2, y: pp.y, w: pp.w });
      }
      drawHitPillar3D(ctx, e, t01, path);
    }

    // ── 5. HIGH-PERFORMANCE NOTES RENDERING (Active Visible Slice) ──
    // Skip note rendering during intro stingers so the rolling highway remains completely clean
    if (phaseRef.current === "countdown") return;

    let dirty = false;
    const allNotes = notesRef.current;
    const minActiveTime = t - Math.max(1.2, AT * 0.8);
    const maxActiveTime = t + AT + 0.3;
    const activeVisibleNotes = activeVisibleNotesRef.current;
    activeVisibleNotes.length = 0;
    let anyHoldActive = false;
    let activeHoldLane: number | null = null;

    // PERF: Advance sliding window pointer past notes that are fully in the past
    // so we never re-scan thousands of already-resolved notes each frame
    while (noteWindowStartRef.current < allNotes.length) {
      const ns = allNotes[noteWindowStartRef.current];
      if (ns.hit || ns.missed) {
        const holdDur = ns.note.holdDuration || 0.5;
        if (ns.note.time + holdDur < minActiveTime) {
          noteWindowStartRef.current++;
          continue;
        }
      }
      break;
    }

    // Collect ONLY the active visible notes on screen (typically 3-15 notes max)
    for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
      const ns = allNotes[i];
      if (ns.hit) continue;
      const nTime = ns.note.time;
      const holdDur = ns.note.holdDuration || 0.5;
      if (nTime + holdDur < minActiveTime) continue; // Note is in the past
      if (nTime - AT > maxActiveTime) break; // Subsequent notes are far in the future
      activeVisibleNotes.push(ns);
    }

    // Motion trails: decided once per frame from the effective (auto-quality) level.
    const trailLook = motionTrailLook(effGfx, !!optsRef.current.legacyGraphics, optsRef.current?.particleDensity || 'full');
    const trailDir = isRewinding ? -1 : 1;

    // Render back-to-front Z-order (farthest notes at horizon first, closest notes near hit line last)
    for (let idx = activeVisibleNotes.length - 1; idx >= 0; idx--) {
      const ns = activeVisibleNotes[idx];
      if (ns.hit) continue;
      const { note } = ns;
      const spawnT = note.time - AT;
      const prog = (t - spawnT) / AT;
      const maxMissProg = (H - 45) / hitY;
      if (!isRewinding && ns.missed && prog >= maxMissProg) continue;

      const lc = getDifficultyLaneColor(laneColorsRef.current[note.lane], songRef.current?.difficultyLevel ?? 5, note.lane);
      let noteY = prog * hitY;

      if (ns.visualLane === undefined) {
        ns.visualLane = ns.currentLane;
      }
      if (Math.abs(ns.visualLane - ns.currentLane) > 0.001) {
        ns.visualLane = lerp(ns.visualLane, ns.currentLane, 0.18);
      } else {
        ns.visualLane = ns.currentLane;
      }

      const isSurge = puRef.current.active === "SURGE" && t < puRef.current.endTime;
      const isHoldNoteType = activeTutorial
        ? isHoldNote(note)
        : (isHoldNote(note) && (note.stage ? note.stage > 1 : calculatedStage > 1));
      if (isHoldNoteType && !ns.hit && !ns.missed && !ns.holdActive && isSurge && t >= note.time) {
        ns.holdActive = true;
        ns.autoplayedBySurge = true;
        ns.currentLane = note.lane;
        ns.originLane = note.lane;
        ns.lastHapticTs = Date.now();
        audioManager.startHoldTone(ns.note.id, note.lane);
      }

      if (ns.holdActive) {
        anyHoldActive = true;
        activeHoldLane = Math.round(ns.visualLane ?? ns.currentLane ?? note.lane);
        if (isSurge) {
          ns.autoplayedBySurge = true;
        }
        ns.holdProgress = Math.min(
          1,
          (t - note.time) / (note.holdDuration || 0.5),
        );
        if (isSurge && note.targetLane !== undefined) {
          ns.currentLane = note.lane + (note.targetLane - note.lane) * ns.holdProgress;
        }
      }

      const isPressed = ns.touchId !== undefined
        ? touchStartPos.current[ns.touchId] !== undefined
        : laneRef.current[Math.round(ns.currentLane)]?.pressed;

      if (ns.holdActive && ns.holdProgress >= 1 && (isSurge || ns.autoplayedBySurge || isPressed)) {
        if (note.swipeDirection && !isSurge && !ns.autoplayedBySurge) {
          // Swipe-release hold note: wait for the swipe input. Do not auto-hit.
        } else {
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          ns.holdActive = false;
          audioManager.stopHoldTone(ns.note.id);
          const gs = gsRef.current;
          gs.score += calcScore(gs.combo, "PERFECT+");
          gs.combo++;
          gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
          gameSenseService.sendHit();
          gameSenseService.sendCombo(gs.combo);
          gs.perfectPlus++;
          checkPowerUps(gs.combo);
          haptics.mediumTap();
          triggerHitFx(ns.currentLane, "PERFECT+", hitY, note.swipeDirection);

          addJudgment({ type: "PERFECT+", lane: ns.currentLane, id: ++jCounter.current, ts: Date.now() });
          dirty = true;
        }
      }

      if (ns.hit) continue;
      if (ns.missed) continue; // Guard: already marked missed (e.g. hold released early), don't double-count

      if (note.type === "mine") {
        const MW = missWindow(songRef.current?.difficultyLevel ?? 5);
        if (t > note.time + MW) {
          ns.hit = true; // Safely avoided the mine!
          unresolvedNotesCountRef.current--;
          continue;
        }
      }

      // Miss detection — skip entirely during rewind (notes travel backwards; no new misses)
      if (!isRewinding && phaseRef.current === "playing") {
        const MW = missWindow(songRef.current?.difficultyLevel ?? 5);
        const inRewindGrace = performance.now() < rewindGraceUntilWallRef.current || (rewindGraceUntilSongTimeRef.current > 0 && t < rewindGraceUntilSongTimeRef.current);
        // 40ms safety margin to accommodate frame rate jitter and prevent edge-tap race misses
        const isPastStrike = t > note.time + MW + 0.040;

        // A missed warp note just slips away: no miss, no combo break
        if (isWarpNote(note) && isPastStrike) {
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          continue;
        }

        if (inRewindGrace && isPastStrike) {
          // 1-second post-rewind grace window: notes in the past or immediately following the rewind
          // pass safely without counting as misses, preventing cascading failure after continue.
          ns.hit = true;
          unresolvedNotesCountRef.current--;
          continue;
        }

        const recentTap = (Date.now() - (lastTapTimeRef.current[note.lane] || 0)) < 100;
        const isMissed =
          (!ns.holdActive && isPastStrike && !recentTap);

        if (isMissed) {
          const isSignalLock = puRef.current.active === "SIGNAL_LOCK" && t < puRef.current.endTime && shieldChargesRef.current > 0;
          if (isSignalLock) {
            shieldChargesRef.current--;
            const activeLabel = `SIGNAL LOCK (SHIELD x${shieldChargesRef.current})`;
            puRef.current.label = activeLabel;
            updatePuDisplayDOM({
              label: activeLabel,
              color: puRef.current.color,
              multiplier: puRef.current.multiplier,
              progress: (puRef.current.endTime - t) / puRef.current.duration,
            });
            if (shieldChargesRef.current <= 0) {
              puRef.current.endTime = 0;
              puRef.current.active = null;
              updatePuDisplayDOM(null);
              gameSenseService.sendPowerup(0);
            }
            audioManager.playSfx("tap_nav", 0.35);
            triggerHitFx(note.lane, "SHIELDED");

            ns.hit = true;
            unresolvedNotesCountRef.current--;
            const gsx = gsRef.current;
            gsx.score += calcScore(gsx.combo, "GOOD");
            gsx.combo++;
            gsx.maxCombo = Math.max(gsx.maxCombo, gsx.combo);
            gameSenseService.sendHit();
            gameSenseService.sendCombo(gsx.combo);
            gsx.goods++;
            checkPowerUps(gsx.combo);
            addJudgment({
              type: "SHIELDED",
              lane: note.lane,
              id: ++jCounter.current,
              ts: Date.now(),
            });
            recordedTelemetryRef.current.push({
              noteId: note.id,
              time: t,
              judgment: "SHIELDED",
              offset: t - note.time,
              lane: note.lane,
              type: note.type
            });
            dirty = true;
            syncDisplay();
          } else {
            ns.missed = true;
            unresolvedNotesCountRef.current--;
            recordedTelemetryRef.current.push({
              noteId: note.id,
              time: note.time,
              judgment: "MISS",
              offset: 0,
              lane: note.lane,
              type: note.type
            });
            lastMissLaneTimeRef.current[note.lane] = Date.now();
            const gsx = gsRef.current;
            gsx.combo = 0;
            gsx.misses++;
            gameSenseService.sendMiss();
            gameSenseService.sendCombo(0);
            // Deactivate power up on combo break
            puRef.current.active = null;
            puRef.current.endTime = 0;
            updatePuDisplayDOM(null);
            gameSenseService.sendPowerup(0);
            puRef.current.triggered.clear();
            haptics.error();

            addJudgment({
              type: "MISS",
              lane: note.lane,
              id: ++jCounter.current,
              ts: Date.now(),
            });
            muteLane(note.lane);
            dirty = true;
            const now = Date.now();
            if (now - lastMissTimeRef.current > 350) {
              addStrike();
              lastMissTimeRef.current = now;
            }
            setMissCount(missCountRef.current);
            gameSenseService.sendHealth(3 - missCountRef.current);
            syncDisplay();
            if (activeTutorial && missCountRef.current >= 3) {
              const audio = audioRef.current;
              if (audio) {
                audio.pause();
              }
              isTutorialHelpOpenRef.current = true;
              setIsTutorialHelpOpen(true);
              cancelAnimationFrame(rafRef.current);
              return;
            }

            if (triggerGameFail()) return;
          }
          continue;
        }
      }
      if (noteY < -80) continue;

      const isCyberTunnelStage = activePovModeRef.current === 'cyber_tunnel' && (calculatedStage === 3 || calculatedStage === 5);
      const povTop = isCyberTunnelStage ? 0.18 : HW_TOP;
      const povBot = isCyberTunnelStage ? 0.86 : HW_BOT;

      const proj = getArchetypeProjection(note.lane, prog, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
      let noteH = proj.h;
      let noteW = proj.w;
      let noteX = proj.x;
      noteY = proj.y;
      if (modifierRef.current === 'bass_realm' && note.lane === 0) {
        noteH = noteH * 1.6; // 60% thicker notes
        noteW = noteW * 1.28; // 28% wider notes
        noteX = proj.x - (noteW - proj.w) / 2;
      }
      const r = lerp(12, 24, prog);

      // Fast O(1) simultaneous chord connection line lookup within activeVisibleNotes
      // PERF: for-loop instead of .find() closure allocation in hot render path
      let chordPartner: NoteState | undefined;
      if (!ns.missed && !ns.hit) {
        for (let ci = 0; ci < activeVisibleNotes.length; ci++) {
          const other = activeVisibleNotes[ci];
          if (other !== ns &&
            Math.abs(other.note.time - note.time) < 0.001 &&
            other.note.lane > note.lane &&
            !other.missed &&
            !other.hit) {
            chordPartner = other;
            break;
          }
        }
      }

      if (chordPartner) {
        const projA = getArchetypeProjection(note.lane, prog, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
        const projB = getArchetypeProjection(chordPartner.note.lane, prog, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
        const cx1 = projA.x + projA.w / 2;
        const cy1 = projA.y;
        const cx2 = projB.x + projB.w / 2;
        const cy2 = projB.y;
        
        if (Number.isFinite(cx1) && Number.isFinite(cy1) && Number.isFinite(cx2) && Number.isFinite(cy2)) {
          const colorA = getDifficultyLaneColor(laneColorsRef.current[note.lane], songRef.current?.difficultyLevel ?? 5, note.lane);
          const colorB = getDifficultyLaneColor(laneColorsRef.current[chordPartner.note.lane], songRef.current?.difficultyLevel ?? 5, chordPartner.note.lane);

          ctx.save();
          const connectorGrad = ctx.createLinearGradient(cx1, cy1, cx2, cy2);
          connectorGrad.addColorStop(0, colorA);
          connectorGrad.addColorStop(1, colorB);

          // Neon outer glow line
          ctx.shadowColor = colorA;
          ctx.shadowBlur = 18;
          ctx.strokeStyle = connectorGrad;
          ctx.lineWidth = lerp(4, 14, Math.max(0, Math.min(1, prog)));
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(cx1, cy1);
          ctx.lineTo(cx2, cy2);
          ctx.stroke();
          
          // Bright white core line
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = lerp(1.5, 4.5, Math.max(0, Math.min(1, prog)));
          ctx.stroke();
          ctx.restore();
        }
      }

      const isMissedNote = ns.missed;
      const noteColor = isMissedNote ? "#FF3800" : lc;
      let drawX = noteX;

      // Spawn note trail particles as the note descends (scaled and capped for performance)
      const particleDensity = optsRef.current?.particleDensity || 'full';
      const gfxLevel = effGfx;
      // On medium the motion streak stands in for these particles (they allocate per spawn).
      const allowTrails = particleDensity !== 'minimal' && gfxLevel !== 'low' && gfxLevel !== 'medium' && !optsRef.current.legacyGraphics;
      if (phase === "playing" && !isMissedNote && allowTrails) {
        const spawnChance = particleDensity === 'half' ? 0.10 : 0.22;
        const maxTrails = particleDensity === 'half' ? 15 : 35;
        if (Math.random() < spawnChance) {
          if (noteTrailsRef.current.length > maxTrails) {
            noteTrailsRef.current.shift();
          }
          noteTrailsRef.current.push({
            id: `${note.id}-${Math.random()}`,
            x: drawX,
            y: noteY,
            color: noteColor,
            size: 1.8 + Math.random() * 2.8,
            alpha: 0.48,
            birthTime: Date.now(),
          });
        }
      }

      const spawnFade = isCyberTunnelStage ? Math.min(1.0, Math.max(0, prog / 0.09)) : 1.0;
      ctx.save();
      if (spawnFade < 1.0) {
        ctx.globalAlpha = (ctx.globalAlpha || 1.0) * spawnFade;
      }

      if (isMissedNote) {
        ctx.save();
        ctx.globalAlpha = 0.38 * Math.max(0, (maxMissProg - prog) / (maxMissProg - 1.0));
        if (Math.random() < 0.2) {
          drawX += (Math.random() - 0.5) * 6; // Glitch horizontal offset
        }
      }

      if (!isHoldNoteType) {
        // Motion streak behind tap notes (holds already draw their own ribbon).
        if (trailLook && !isMissedNote && (note.type as string) !== 'ghost' && prog > 0.02) {
          const tailProg = prog - trailDir * (trailLook.seconds / AT);
          if (tailProg > 0) {
            const tail = getArchetypeProjection(note.lane, tailProg, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
            if (Number.isFinite(tail.x) && Number.isFinite(tail.y)) {
              drawMotionTrail(
                ctx,
                noteColor,
                drawX + noteW / 2,
                noteY,
                tail.x + tail.w / 2,
                tail.y,
                noteW * 0.62,
                trailLook.alpha,
                noteH * 0.25,
              );
            }
          }
        }
        if (proj.rot !== 0) {
          ctx.save();
          ctx.translate(drawX + noteW / 2, noteY);
          ctx.rotate(proj.rot);
          drawKey(ctx, -noteW / 2, 0, noteW, noteH, r, noteColor, prog, false, note.swipeDirection, note.time * 3700, note.type);
          ctx.restore();
        } else {
          drawKey(ctx, drawX, noteY, noteW, noteH, r, noteColor, prog, false, note.swipeDirection, note.time * 3700, note.type);
        }
      } else {
        // Hold/Slide trail — ivory ribbon with colored stripe
        const holdDur = note.holdDuration || 0.5;
        const headP = Math.max(0, prog - holdDur / AT);
        const headY = headP * hitY;

        // Determine lanes for trail rendering
        const startLane = note.lane;
        const endLane = note.targetLane !== undefined ? note.targetLane : note.lane;

        if (ns.holdActive) {
          const top = lerp(headY, hitY, ns.holdProgress);

          // Active hold dial and sparks visual exposition at the hit zone!
          const { x: ax_hold, w: aw_hold } = laneAt(ns.visualLane, 1, W, povTop, povBot, undefined, 1, 0, H);
          const holdX = ax_hold + aw_hold * 0.5;
          ctx.save();
          ctx.shadowColor = noteColor;
          ctx.shadowBlur = 24;
          const ringPulse = 1.0 + 0.14 * Math.sin(t * 22);

          // 1. Outer Radial Plasma Corona Bloom
          const coronaGrad = ctx.createRadialGradient(holdX, hitY, 2, holdX, hitY, 36 * ringPulse);
          coronaGrad.addColorStop(0, colorWithAlpha(noteColor, 0.65));
          coronaGrad.addColorStop(0.4, colorWithAlpha(noteColor, 0.25));
          coronaGrad.addColorStop(1, "transparent");
          ctx.fillStyle = coronaGrad;
          ctx.beginPath();
          ctx.arc(holdX, hitY, 36 * ringPulse, 0, Math.PI * 2);
          ctx.fill();

          // 2. Rotating Outer Cyber Ring with 4 Notch Markers
          const rotAngle = t * 6;
          ctx.strokeStyle = noteColor;
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          ctx.arc(holdX, hitY, 22 * ringPulse, 0, Math.PI * 2);
          ctx.stroke();

          // 4 Rotating Cyber Notches
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 2.0;
          for (let k = 0; k < 4; k++) {
            const notchA = rotAngle + (k * Math.PI) / 2;
            const nx0 = holdX + Math.cos(notchA) * (20 * ringPulse);
            const ny0 = hitY + Math.sin(notchA) * (20 * ringPulse);
            const nx1 = holdX + Math.cos(notchA) * (26 * ringPulse);
            const ny1 = hitY + Math.sin(notchA) * (26 * ringPulse);
            ctx.beginPath();
            ctx.moveTo(nx0, ny0);
            ctx.lineTo(nx1, ny1);
            ctx.stroke();
          }

          // 3. Counter-Rotating Inner Energy Vortex Ring
          ctx.strokeStyle = colorWithAlpha("#FFFFFF", 0.7);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(holdX, hitY, 16, 0, Math.PI * 2);
          ctx.stroke();

          // 4. Vibrant Progress Arc with Glowing Head Marker
          ctx.strokeStyle = "#FFD700";
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          const startA = -Math.PI / 2;
          const endA = -Math.PI / 2 + ns.holdProgress * Math.PI * 2;
          ctx.arc(holdX, hitY, 16, startA, endA);
          ctx.stroke();

          // Glowing tip at the progress head
          const headPx = holdX + Math.cos(endA) * 16;
          const headPy = hitY + Math.sin(endA) * 16;
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(headPx, headPy, 2.5, 0, Math.PI * 2);
          ctx.fill();

          // 5. Monospace Completion Percentage
          ctx.fillStyle = "#FFFFFF";
          ctx.font = `900 9px "Space Mono", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`${Math.round(ns.holdProgress * 100)}%`, holdX, hitY);

          // 6. Dynamic 360° Sizzling Electric Sparks
          ctx.shadowBlur = 12;
          for (let s = 0; s < 6; s++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = 16 + Math.random() * 22;
            const sx = holdX + Math.cos(angle) * dist * ringPulse;
            const sy = hitY + Math.sin(angle) * dist * ringPulse;
            const sz = 1.0 + Math.random() * 2.0;
            ctx.fillStyle = Math.random() > 0.4 ? "#FFFFFF" : noteColor;
            ctx.shadowColor = ctx.fillStyle;
            ctx.beginPath();
            ctx.arc(sx, sy, sz, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();

          // Update audio pitch & micro-haptics
          audioManager.updateHoldTone(ns.note.id, ns.holdProgress);
          if (Date.now() - (ns.lastHapticTs || 0) > 130) {
            ns.lastHapticTs = Date.now();
            haptics.lightTap();
          }
        }

        // 1. Draw Hold Trail (Active or Inactive) across ALL POV modes & stages!
        drawArchetypeHoldTrail(
          ctx, W, H, ns, note, prog, headP, noteColor,
          activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current
        );

        // 2. Draw Top Terminus Box for Active Hold
        const tailSwipeDir: Note['swipeDirection'] | undefined = (note.targetLane !== undefined ? (note.targetLane > startLane ? 'right' : 'left') : undefined) || note.swipeDirection;
        const headSwipeDir = tailSwipeDir;

        if (ns.holdActive) {
          const tailP = lerp(headP, 1.0, ns.holdProgress);
          const tailProj = getArchetypeProjection(endLane, tailP, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
          const tailR = lerp(12, 24, tailP);
          if (tailProj.rot !== 0) {
            ctx.save();
            ctx.translate(tailProj.x + tailProj.w / 2, tailProj.y);
            ctx.rotate(tailProj.rot);
            drawKey(ctx, -tailProj.w / 2, 0, tailProj.w, tailProj.h, tailR, noteColor, tailP, true, tailSwipeDir, note.time * 3700, note.type);
            ctx.restore();
          } else {
            drawKey(ctx, tailProj.x, tailProj.y, tailProj.w, tailProj.h, tailR, noteColor, tailP, true, tailSwipeDir, note.time * 3700, note.type);
          }
        }

        // Draw gold terminus block at the tail of the inactive hold (at headP)
        if (!ns.holdActive && headP > 0 && headP <= 1) {
          const tailProj = getArchetypeProjection(endLane, headP, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
          const tailR = lerp(12, 24, headP);
          if (tailProj.rot !== 0) {
            ctx.save();
            ctx.translate(tailProj.x + tailProj.w / 2, tailProj.y);
            ctx.rotate(tailProj.rot);
            drawKey(ctx, -tailProj.w / 2, 0, tailProj.w, tailProj.h, tailR, noteColor, headP, true, tailSwipeDir, note.time * 3700, note.type);
            ctx.restore();
          } else {
            drawKey(ctx, tailProj.x, tailProj.y, tailProj.w, tailProj.h, tailR, noteColor, headP, true, tailSwipeDir, note.time * 3700, note.type);
          }
        }

        // Draw gold note box at the head of the hold note ONLY when NOT actively held
        // (Once the hold is active, the head is already struck, so we don't draw the big head box to avoid blocking the incoming tail release/swipe)
        if (!ns.holdActive) {
          if (proj.rot !== 0) {
            ctx.save();
            ctx.translate(drawX + noteW / 2, noteY);
            ctx.rotate(proj.rot);
            drawKey(ctx, -noteW / 2, 0, noteW, noteH, r, noteColor, prog, false, headSwipeDir, note.time * 3700, note.type);
            ctx.restore();
          } else {
            drawKey(ctx, drawX, noteY, noteW, noteH, r, noteColor, prog, false, headSwipeDir, note.time * 3700, note.type);
          }
        }
      }

      if (isMissedNote) {
        ctx.restore();
      }
      ctx.restore();
    }

    // ── Healing Hold Meter Accumulation & Miss Restoration (Healing Frequency Engine) ──
    if (optsRef.current.healingGauge ?? true) {
      if (anyHoldActive) {
        // Active holds fill the healing meter (~28% per second -> fills in ~3.5s of total holding)
        const fillRate = 0.28;
        healingGaugeRef.current = Math.min(1.0, healingGaugeRef.current + frameDt * fillRate);
        healingActiveHoldLaneRef.current = activeHoldLane ?? 1;

        // If meter reaches 100% and player has accumulated any miss, RESTORE A MISS!
        if (healingGaugeRef.current >= 1.0 && missCountRef.current > 0) {
          missCountRef.current = Math.max(0, missCountRef.current - 1);
          setMissCount(missCountRef.current);
          gs.misses = Math.max(0, gs.misses - 1);

          // Find the most recently missed note and clear its missed flag
          for (let i = allNotes.length - 1; i >= 0; i--) {
            const mn = allNotes[i];
            if (mn.missed && !mn.hit) {
              mn.missed = false;
              break;
            }
          }

          // Restore audio filter gain on muted lanes
          restoreLane(0);
          restoreLane(1);
          restoreLane(2);

          // Audio, haptic and visual feedback
          audioManager.playSfx("powerup_t1", 0.75);
          haptics.heavyTap();
          healingHealedFlashMsRef.current = Date.now();
          gameSenseService.sendHealth(3 - missCountRef.current);

          // Reset gauge to 0 after successfully restoring a miss
          healingGaugeRef.current = 0.0;
          dirty = true;
        }
      } else {
        healingActiveHoldLaneRef.current = null;
        // Mild decay when not actively holding so player maintains gauge across close holds
        healingGaugeRef.current = Math.max(0, healingGaugeRef.current - frameDt * 0.015);
      }

      const healedAge = Date.now() - healingHealedFlashMsRef.current;
      updateHealingGaugeDOM(
        healingGaugeRef.current,
        anyHoldActive,
        healingActiveHoldLaneRef.current,
        healedAge < 1600
      );
    }

    // ── Horizon Fog Overlay (Fades notes into the background at the vanishing horizon across all stages) ──
    if (activeArchetypeRef.current !== 'radial_orbit' && activeArchetypeRef.current !== 'horizontal_drift') {
      const archMeta = ARCHETYPE_METAS[activeArchetypeRef.current] || ARCHETYPE_METAS['cyber_tunnel'];
      const primerColor_fog = laneColorsRef.current?.[0] || archMeta.primerColor || '#00E5FF';
      const stage5Color_fog = laneColorsRef.current?.[2] || laneColorsRef.current?.[1] || archMeta.stage5Color || '#FF007F';
      const fogColor = calculatedStage === 4 ? primerColor_fog : (calculatedStage === 5 ? stage5Color_fog : "#000000");
      
      const fogGrad = ctx.createLinearGradient(0, 0, 0, hitY * 0.38);
      fogGrad.addColorStop(0, colorWithAlpha(fogColor, 0.65));
      fogGrad.addColorStop(0.5, colorWithAlpha(fogColor, 0.30));
      fogGrad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
      ctx.fillStyle = fogGrad;
      
      ctx.save();
      const isCyberPOV_fog = (isCyberTunnelPov || activeArchetypeRef.current === 'cyber_tunnel') && (calculatedStage === 3 || calculatedStage === 5);
      const topR_fog = isCyberPOV_fog ? 0.18 : HW_TOP;
      const botR_fog = isCyberPOV_fog ? 0.86 : HW_BOT;
      
      const hwTop_fog = hwAtProgress(0, W, topR_fog, botR_fog, H);
      const hwBot_fog = hwAtProgress(1, W, topR_fog, botR_fog, H);
      ctx.beginPath();
      ctx.moveTo(hwTop_fog.left, 0);
      ctx.quadraticCurveTo(W / 2, -hitY * 0.09, hwTop_fog.right, 0);
      ctx.lineTo(hwBot_fog.right, hitY);
      ctx.lineTo(hwBot_fog.left, hitY);
      ctx.closePath();
      ctx.clip();
      
      ctx.fillRect(0, 0, W, hitY * 0.38);
      ctx.restore();
    }

    // ── 5b. HIT EXPLOSION EFFECTS ───────────────────────────────
    const FX_DURATION = 520;
    let hitFxWrite = 0;
    for (let i = 0; i < hitFxRef.current.length; i++) {
      if (nowMs - hitFxRef.current[i].startMs < FX_DURATION) {
        hitFxRef.current[hitFxWrite++] = hitFxRef.current[i];
      }
    }
    hitFxRef.current.length = hitFxWrite;
    for (const e of hitFxRef.current) {
      // Hold completions fire triggerHitFx from inside this frame, after nowMs was taken,
      // so their age can be slightly negative. Clamp it: sqrt() of a negative age gives NaN
      // and the gradient calls in drawHitPop3D throw.
      const ageMs = Math.max(0, nowMs - e.startMs);
      const t01 = ageMs / FX_DURATION; // 0→1
      const dt = ageMs / 1000; // seconds
      const easeOut = 1 - t01;

      // ─ Lane flash: bright overlay on the key area fading fast ─
      // Sits on the classic highway's key row; 3D POVs light their own lane guides instead.
      if (t01 < 0.18 && showClassicHighway) {
        const flashAlpha =
          (1 - t01 / 0.18) * (e.kind === "PERFECT+" ? 0.55 : 0.35);
        const { x: fx, w: fw } = laneAt(e.lane, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const flashGrad = ctx.createLinearGradient(
          fx,
          e.cy - 60,
          fx,
          e.cy + 40,
        );
        flashGrad.addColorStop(0, colorWithAlpha(e.color, 0));
        flashGrad.addColorStop(0.4, colorWithAlpha(e.color, flashAlpha));
        flashGrad.addColorStop(1, colorWithAlpha(e.color, flashAlpha * 0.5));
        ctx.fillStyle = flashGrad;
        ctx.fillRect(fx + 4, e.cy - 60, fw - 8, 100);
      }

      // ─ Beatstar-style tile pop, light pillar, lens streak + 3D shards ─
      // Anchor to the active POV's hit position (circle / drift / etc. move the lanes).
      const popProj = getArchetypeProjection(e.lane, 1.0, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
      if (Number.isFinite(popProj.x) && Number.isFinite(popProj.y) && popProj.w > 0) {
        drawHitPop3D(ctx, { ...e, cx: popProj.x + popProj.w / 2, cy: popProj.y, laneW: popProj.w }, t01, dt);
      } else {
        drawHitPop3D(ctx, e, t01, dt);
      }

      // ─ Expanding rings ─
      const rings = e.kind === "PERFECT+" ? 2 : 1;
      for (let r = 0; r < rings; r++) {
        const delay = r * 0.08;
        const rt = Math.max(0, (t01 - delay) / (1 - delay));
        if (rt <= 0) continue;
        const maxR = e.kind === "PERFECT+" ? (r === 0 ? 60 : 85) : 52;
        const ringR = rt * maxR;
        const ringAlpha = Math.pow(1 - rt, 1.6) * (r === 0 ? 0.9 : 0.55);
        const ringW = lerp(r === 0 ? 5 : 3, 0.5, rt);
        ctx.save();
        // PERF: Use globalAlpha instead of hex string concat to avoid per-particle string allocation
        ctx.globalAlpha = ringAlpha;
        ctx.strokeStyle = e.color;
        ctx.lineWidth = ringW;
        ctx.beginPath();
        ctx.arc(e.cx, e.cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
        // White inner core ring (only first ring, very brief)
        if (r === 0 && t01 < 0.2) {
          const coreAlpha = (1 - t01 / 0.2) * 0.6;
          ctx.strokeStyle = `rgba(255,255,255,${coreAlpha})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(e.cx, e.cy, ringR * 0.45, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // ─ Particles ─
      ctx.save();
      for (const p of e.particles) {
        const px = e.cx + p.vx * dt;
        const py = e.cy + p.vy * dt + (p.isSwipeLine ? 0 : 180 * dt * dt); // gravity only for tap particles
        const life = Math.max(0, 1 - t01 * 1.4);
        const size = p.size * (0.3 + 0.7 * (1 - t01));
        // Draw a glowing halo instead of expensive shadowBlur
        ctx.save();
        ctx.globalAlpha = life * 0.28;
        if (p.isSwipeLine) {
          ctx.strokeStyle = e.color;
          ctx.lineWidth = size * 2.8;
          ctx.beginPath();
          ctx.moveTo(px - p.vx * 0.035, py - p.vy * 0.035);
          ctx.lineTo(px, py);
          ctx.stroke();
        } else {
          ctx.fillStyle = e.color;
          ctx.beginPath();
          ctx.arc(px, py, size * 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Main core particle
        // PERF: Use globalAlpha instead of hex string concatenation per particle per frame
        ctx.globalAlpha = life;
        if (p.isSwipeLine) {
          ctx.strokeStyle = e.color;
          ctx.lineWidth = size * 1.6;
          ctx.beginPath();
          ctx.moveTo(px - p.vx * 0.035, py - p.vy * 0.035);
          ctx.lineTo(px, py);
          ctx.stroke();
        } else {
          ctx.fillStyle = e.color;
          ctx.beginPath();
          ctx.arc(px, py, size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";

      // ─ PERFECT+ sparkle stars ─
      if (e.kind === "PERFECT+" && t01 < 0.6) {
        const starCount = 5;
        for (let s = 0; s < starCount; s++) {
          const angle = (s / starCount) * Math.PI * 2 + t01 * 2.5;
          const dist = 30 + t01 * 55;
          const sx = e.cx + Math.cos(angle) * dist;
          const sy = e.cy + Math.sin(angle) * dist;
          const starAlpha = Math.pow(1 - t01 / 0.6, 1.4) * 0.85;
          const starSize = lerp(5, 1.5, t01 / 0.6);
          // PERF: globalAlpha instead of hex concat
          ctx.globalAlpha = starAlpha;
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 1.5;
          ctx.shadowColor = "#fff";
          ctx.shadowBlur = 6;
          // 4-point star (two crossed lines)
          ctx.beginPath();
          ctx.moveTo(sx - starSize, sy);
          ctx.lineTo(sx + starSize, sy);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(sx, sy - starSize);
          ctx.lineTo(sx, sy + starSize);
          ctx.stroke();
        }
      }
      ctx.restore();
      void easeOut; // suppress unused warning
    }

    // ── 5c. BREAK / ACCENT CELEBRATIONS (confetti, ribbons, oddities) ──
    if (celebrationsRef.current.length) drawCelebrations(ctx, celebrationsRef.current, nowMs);

    // ── 5d. KEY PRESS SHOCKWAVE RIPPLES ───────────────────────────
    for (let i = 0; i < LANE_COUNT; i++) {
      const tapAge = nowMs - lastTapTimeRef.current[i];
      if (tapAge < 250) {
        const rt = tapAge / 250;
        const { x: lx, w: lw } = laneAt(i, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const isRadial = activeArchetypeRef.current === 'radial_orbit' && (calculatedStage === 3 || calculatedStage === 5);
        let cx = 0;
        let cy = hitY;
        let ringR = rt * lw * 0.85;

        if (isRadial) {
          const hitProj = getArchetypeProjection(i, 1.0, W, H, activeArchetypeRef.current, calculatedStage, t, activePovModeRef.current);
          cx = hitProj.x;
          cy = hitProj.y;
          ringR = rt * 45;
        } else if (is3DEnvironment && !isFlatHighway) {
          // Ripple from the projected strike target so it lines up in every 3D POV
          const hitProj = getArchetypeProjection(i, 1.0, W, H, activeArchetypeRef.current, calculatedStage, t, curPovMode);
          cx = hitProj.x + hitProj.w / 2;
          cy = hitProj.y;
          ringR = rt * hitProj.w * 0.6;
        } else {
          cx = lx + lw / 2;
        }

        const ringAlpha = Math.pow(1 - rt, 1.4) * 0.65;
        const lc = getDifficultyLaneColor(laneColorsRef.current[i], songRef.current?.difficultyLevel ?? 5, i);

        ctx.save();
        ctx.strokeStyle = `rgba(255, 255, 255, ${ringAlpha})`;
        ctx.lineWidth = lerp(4, 0.5, rt);
        ctx.shadowColor = lc;
        ctx.shadowBlur = 15 * (1 - rt);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── 5d_ghost. GHOST FLOATING JUDGMENTS ───────────────────────────
    if (ghostTelemetryRef.current) {
      ctx.save();
      ghostJudgmentsRef.current.forEach((j) => {
        const age = Date.now() - j.ts;
        if (age > 600) return;
        const alpha = 1 - age / 600;
        const { x: lx, w: lw } = laneAt(j.lane, 1.0, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
        const cx = lx + lw / 2;
        const y = hitY - 30 - (age / 600) * 45; // float upwards
        
        let color = "rgba(0, 229, 255, "; // default cyan
        if (j.type === "PERFECT+") color = "rgba(229, 184, 0, "; // gold
        else if (j.type === "MISS") color = "rgba(255, 20, 147, "; // pink/magenta
        
        ctx.fillStyle = `${color}${alpha})`;
        ctx.font = `italic 900 11px "Space Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.shadowColor = j.type === "PERFECT+" ? "#E5B800" : j.type === "MISS" ? "#FF1493" : "#00E5FF";
        ctx.shadowBlur = 8 * alpha;
        ctx.fillText(`[GHOST: ${j.type}]`, cx, y);
      });
      ctx.restore();
    }

    // ── 5e. COMBO MILESTONE EFFECTS ──────────────────────────────
    const MILESTONE_DURATION = 1000;
    let msWrite = 0;
    for (let i = 0; i < milestoneFxRef.current.length; i++) {
      if (nowMs - milestoneFxRef.current[i].startMs < MILESTONE_DURATION) {
        milestoneFxRef.current[msWrite++] = milestoneFxRef.current[i];
      }
    }
    milestoneFxRef.current.length = msWrite;
    for (const m of milestoneFxRef.current) {
      const t01 = (nowMs - m.startMs) / MILESTONE_DURATION;
      const alpha = 1 - t01;

      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = m.color;
      ctx.shadowBlur = 20 * (1 - t01);

      // Expanding glow ring behind the text
      ctx.strokeStyle = `${m.color}${Math.round(alpha * 0.25 * 255).toString(16).padStart(2, "0")}`;
      ctx.lineWidth = 4 * (1 - t01);
      ctx.beginPath();
      ctx.arc(W / 2, H * 0.25, t01 * 180, 0, Math.PI * 2);
      ctx.stroke();

      // Floating text
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.font = `900 24px "Impact", sans-serif`;
      ctx.fillText(`${m.combo} COMBO!`, W / 2, H * 0.25 - t01 * 60);
      ctx.restore();
    }

    // ── 6. HIT ZONE BASELINE ────────────────────────────────────
    // Thick white glowing baseline — the stripe on the note must line up with this.
    // Skipped for POVs whose strike targets don't sit on one horizontal line.
    if (hasStraightHitLine(curPovMode)) {
      ctx.shadowColor = "rgba(255,255,255,0.8)";
      ctx.shadowBlur = 18;
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hwBot.left, hitY);
      ctx.lineTo(hwBot.right, hitY);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
      // Subtle glow bloom below baseline — pulses with rhythm
      const bloomH = 20 + pulse * 12;
      const baseGlow = ctx.createLinearGradient(0, hitY, 0, hitY + bloomH);
      baseGlow.addColorStop(0, `rgba(255,255,255,${0.08 + pulse * 0.06})`);
      baseGlow.addColorStop(1, "rgba(255,255,255,0.0)");
      ctx.fillStyle = baseGlow;
      ctx.fillRect(hwBot.left, hitY, hwBot.width, bloomH);
    }

    // ── 6.5. MISSED SIGNAL RECLAIM TRAP (VOID TRAP / DATA LEAK COLLECTOR) ──
    const trapY = H - 55;
    for (let i = 0; i < LANE_COUNT; i++) {
      // Use the lane width and x at progress 1.0 (the baseline) since perspective lanes stop there
      const { x: lx, w: lw } = laneAt(i, 1.0, W, trackTopRatio, trackBotRatio, undefined, 1, 0, H);
      const x_start = lx + 8;
      const x_end = lx + lw - 8;
      const x_center = lx + lw / 2;
      
      const missTime = lastMissLaneTimeRef.current[i];
      const timeDiff = Date.now() - missTime;
      const active = timeDiff < 400;
      
      ctx.save();
      
      // If a note was recently missed in this lane, pulse the tray filled neon red glow
      if (active) {
        const fillAlpha = (1 - timeDiff / 400) * 0.42;
        ctx.fillStyle = `rgba(255, 56, 0, ${fillAlpha})`;
        // Pulsing neon shadow for the flash
        ctx.shadowColor = "#FF3800";
        ctx.shadowBlur = 15 + Math.sin(t * 25) * 8;
        ctx.fillRect(x_start, trapY, x_end - x_start, 12);
      }
      
      // Draw the bracket tray outline
      ctx.strokeStyle = active ? "#FF3800" : "rgba(255, 56, 0, 0.4)";
      ctx.lineWidth = active ? 2.5 : 1.5;
      if (active) {
        ctx.shadowColor = "#FF3800";
        ctx.shadowBlur = 10;
      } else {
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
      }
      
      ctx.beginPath();
      ctx.moveTo(x_start, trapY - 8);
      ctx.lineTo(x_start, trapY + 4);
      ctx.lineTo(x_end, trapY + 4);
      ctx.lineTo(x_end, trapY - 8);
      ctx.stroke();
      
      // Draw inner signal glitch lines in the tray if active
      if (active) {
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1;
        ctx.beginPath();
        const glitchY = trapY + 4 - (timeDiff / 400) * 12;
        ctx.moveTo(x_start + 4, glitchY);
        ctx.lineTo(x_end - 4, glitchY);
        ctx.stroke();
      }
      
      ctx.restore();
      
      // Render text label under the bracket
      ctx.save();
      if (active) {
        ctx.fillStyle = "#FF3800";
        ctx.shadowColor = "#FF3800";
        ctx.shadowBlur = 6;
        ctx.font = `900 9px "Space Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(tr('DATA LEAK!'), x_center, trapY + 8);
      } else {
        ctx.fillStyle = "rgba(255, 56, 0, 0.35)";
        ctx.shadowBlur = 0;
        ctx.font = `900 8px "Space Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(tr('VOID TRAP'), x_center, trapY + 8);
      }
      ctx.restore();
    }

    // ── 6.55 SECRET WARP BANNER ──
    const warpBanner = warpBannerRef.current;
    if (warpBanner && warpBanner.until > Date.now()) {
      const left = warpBanner.until - Date.now();
      const fadeIn = Math.min(1, (Date.now() - (warpBanner.until - (warpBanner.instant ? INSTANT_WARP_DELAY_MS + 400 : 3500))) / 200);
      const alpha = Math.min(fadeIn, left / 400, 1);
      ctx.save();
      const hue = (Date.now() / 4) % 360;
      if (warpBanner.instant) {
        // Instant warp: the whole stage tints and swirls toward the exit
        ctx.fillStyle = `hsla(${hue}, 100%, 55%, ${0.18 * alpha})`;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${warpBanner.instant ? 44 : 20}px "Space Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = `hsl(${hue}, 100%, 60%)`;
      ctx.shadowBlur = 24;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(warpBanner.text, W / 2, H * 0.32);
      ctx.restore();
    }

    // ── 6.6 REMIX STEM EFFECT HUD BANNER & PALETTE FLASH ──
    if (remixFlashUntilRef.current > Date.now()) {
      ctx.save();
      
      // Ethereal cyan/magenta border glow
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.4 + 0.3 * Math.sin(t * 12)})`;
      ctx.lineWidth = 6;
      ctx.strokeRect(0, 0, W, H);

      // HUD Top Banner
      const bannerW = Math.min(320, W * 0.85);
      const bannerX = (W - bannerW) / 2;
      const bannerY = hitY * 0.18;
      
      ctx.fillStyle = "rgba(14, 165, 233, 0.25)";
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.roundRect(bannerX, bannerY, bannerW, 30, 8);
      ctx.fill();

      ctx.strokeStyle = "rgba(56, 189, 248, 0.8)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#f0abfc";
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`⚡ STEM REMIX: ${remixEffectNameRef.current || 'VOCALS ISOLATE'} ⚡`, W / 2, bannerY + 15);

      // ── Canvas Palette Inversion / Color Shift Overlay ──
      // Applies a pulsing color wash over the entire scene matching the active stem effect
      const remixTimeLeft = remixFlashUntilRef.current - Date.now();
      const remixFade = Math.min(1, remixTimeLeft / 1000); // fade out over last second
      const remixPulse = 0.06 + 0.04 * Math.sin(t * 8);
      const overlayAlpha = remixPulse * remixFade;

      const effectName = audioManager.activeRemixEffect || 'vocals_isolate';
      let overlayColor: string;
      switch (effectName) {
        case 'vocals_isolate': overlayColor = `rgba(56, 189, 248, ${overlayAlpha})`; break;  // Cyan wash
        case 'bass_boost':     overlayColor = `rgba(168, 85, 247, ${overlayAlpha})`; break;  // Purple wash
        case 'drums_mute':     overlayColor = `rgba(34, 197, 94, ${overlayAlpha})`; break;   // Green wash
        case 'lead_solo':      overlayColor = `rgba(251, 146, 60, ${overlayAlpha})`; break;  // Orange wash
        default:               overlayColor = `rgba(56, 189, 248, ${overlayAlpha})`;
      }
      ctx.fillStyle = overlayColor;
      ctx.fillRect(0, 0, W, H);

      ctx.restore();
    }

    // ── 7. MEDAL PROGRESS METER ─────────────────────────────────
    // PERF: MEDAL_STOPS and MEDAL_COLOR_MAP moved to module scope to avoid per-frame allocation
    const { perfectPlus: pp, perfects: pfp, goods: gd, misses: ms } = gs;
    const tot = pp + pfp + gd + ms;
    const acc = tot > 0 ? ((pp + pfp * 0.9 + gd * 0.5) / tot) * 100 : 0;
    const curMedal =
      acc >= 93
        ? "PLATINUM"
        : acc >= 80
          ? "GOLD"
          : acc >= 60
            ? "SILVER"
            : acc >= 40
              ? "BRONZE"
              : "NONE";

    // Trigger stamp on new medal
    if (curMedal !== "NONE" && curMedal !== lastMedalRef.current) {
      lastMedalRef.current = curMedal;
      medalStampRef.current = { medal: curMedal, startT: t };
    }

    // Bar geometry — thin strip at very bottom
    const bPad = 14;
    const bH = 7;
    const bY = H - bH - 8;
    const bX = bPad;
    const bW = W - bPad * 2;

    // Track bg
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.roundRect(bX, bY, bW, bH, bH / 2);
    ctx.fill();

    // Filled portion
    const fillFrac = Math.min(acc / 93, 1);
    if (fillFrac > 0) {
      const fW = bW * fillFrac;
      const fg = ctx.createLinearGradient(bX, 0, bX + bW, 0);
      fg.addColorStop(0, "#CD7F32");
      fg.addColorStop(0.43, "#C0C0C0");
      fg.addColorStop(0.72, "#FFD700");
      fg.addColorStop(1, "#E0E0FF");
      ctx.shadowColor = MEDAL_COLOR_MAP[curMedal];
      ctx.shadowBlur = 10;
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.roundRect(bX, bY, fW, bH, bH / 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
      // Sheen highlight
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.beginPath();
      ctx.roundRect(bX, bY, fW, bH * 0.45, [bH / 2, bH / 2, 0, 0]);
      ctx.fill();
    }

    // Medal threshold ticks + labels
    for (const ms2 of MEDAL_STOPS) {
      const mx = bX + bW * (ms2.acc / 93);
      const achieved = fillFrac >= ms2.acc / 93;
      ctx.strokeStyle = achieved ? ms2.color : "rgba(100,100,100,0.5)";
      ctx.lineWidth = achieved ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(mx, bY - 5);
      ctx.lineTo(mx, bY + bH + 5);
      ctx.stroke();
      ctx.font = `bold 7px "Space Mono", monospace`;
      ctx.fillStyle = achieved ? ms2.color : "rgba(100,100,100,0.5)";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(ms2.name[0], mx, bY - 7);
    }

    // Medal stamp popups removed in favor of dynamic HUD and circular dial updates

    if (dirty) syncDisplay();

    // Beta HUD only: lives dots + healing meter drawn on the canvas (the other HUD styles draw them in the DOM).
    if (optsRef.current.hudStyle === 'beta') {
      // ── lives indicator ──────────────────────────────────────────
      {
        const dotSize = 11;
        const dotGap = 6;
        const totalW = 3 * dotSize + 2 * dotGap;
        const startX = W - totalW - 18;
        const dotY = hitY - 32;
        for (let i = 0; i < 3; i++) {
          const active = i < missCountRef.current; // filled = miss accumulated
          ctx.save();
          ctx.globalAlpha = active ? 0.88 : 0.15;
          ctx.fillStyle = "#FF1493";
          ctx.shadowBlur = active ? 14 : 0;
          ctx.shadowColor = "#FF1493";
          ctx.fillRect(
            startX + i * (dotSize + dotGap),
            dotY - dotSize / 2,
            dotSize,
            dotSize,
          );
          ctx.restore();
        }
      }

      // ── HEALING HOLD METER (TOP-LEFT CORNER ON MOBILE ONLY; ON DESKTOP MOUNTED UNDER LEFT CIRCLE) ──
      if ((optsRef.current.healingGauge ?? true) && !geom.isLandscape) {
        const gX = 22;
        const gY = Math.max(85, Math.min(130, hitY * 0.20));
        const gW = 10;
        const gH = 84;
        const gaugeVal = Math.max(0, Math.min(1, healingGaugeRef.current));
        const fillH = gaugeVal * gH;
        const isFull = gaugeVal >= 1.0;
        const isHolding = healingActiveHoldLaneRef.current !== null;
        const holdLane = healingActiveHoldLaneRef.current ?? 1;

        ctx.save();

        // Label above vertical gauge
        ctx.font = `900 8px "Roboto Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";

        const healingFreq = HEALING_LANE_FREQUENCIES[holdLane] ?? 132.0;
        const labelColor = isFull ? "#39FF14" : isHolding ? "#00E5FF" : "rgba(255,255,255,0.40)";

        ctx.fillStyle = labelColor;
        if (isFull) {
          ctx.shadowColor = "#39FF14";
          ctx.shadowBlur = 8;
        }
        ctx.fillText(isFull ? "HEAL 100%" : isHolding ? `${Math.round(healingFreq)}Hz` : "HEAL", gX + gW / 2, gY - 5);
        ctx.shadowBlur = 0;

        // Outer bezel / container
        ctx.fillStyle = "rgba(10, 10, 16, 0.85)";
        ctx.strokeStyle = isFull
          ? "#39FF14"
          : isHolding
            ? "rgba(0, 229, 255, 0.65)"
            : "rgba(255, 255, 255, 0.16)";
        ctx.lineWidth = isFull ? 2 : 1.5;

        if (isFull) {
          ctx.shadowColor = "#39FF14";
          ctx.shadowBlur = 10 + 4 * Math.sin(t * 8);
        }

        ctx.beginPath();
        ctx.roundRect(gX, gY, gW, gH, 4);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Inner gauge fill (Bottom to Top)
        if (fillH > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(gX + 1.5, gY + 1.5, gW - 3, gH - 3, 3);
          ctx.clip();

          const fillY = gY + gH - fillH;
          const fillGrad = ctx.createLinearGradient(gX, gY + gH, gX, gY);
          fillGrad.addColorStop(0, "#00E5FF");
          fillGrad.addColorStop(0.65, "#39FF14");
          fillGrad.addColorStop(1, isFull ? "#E5B800" : "#39FF14");

          ctx.fillStyle = fillGrad;
          if (isHolding || isFull) {
            ctx.shadowColor = isFull ? "#39FF14" : "#00E5FF";
            ctx.shadowBlur = 8;
          }
          ctx.fillRect(gX + 1.5, fillY, gW - 3, fillH);

          // Subtle frequency pulse scanlines inside fill while holding
          if (isHolding) {
            const scanPhase = (t * 6) % 1;
            const scanY = gY + gH - (scanPhase * fillH);
            ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
            ctx.fillRect(gX + 1.5, scanY, gW - 3, 2);
          }

          ctx.restore();
        }

        // Notches (25%, 50%, 75%)
        ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
        ctx.lineWidth = 1;
        [0.25, 0.5, 0.75].forEach(ratio => {
          const notchY = gY + gH * (1 - ratio);
          ctx.beginPath();
          ctx.moveTo(gX + 2, notchY);
          ctx.lineTo(gX + gW - 2, notchY);
          ctx.stroke();
        });

        // Floating restore alert banner when a miss was restored
        const healedAge = Date.now() - healingHealedFlashMsRef.current;
        if (healedAge < 1500) {
          const hProg = healedAge / 1500;
          const alpha = Math.max(0, 1 - hProg);
          const floatY = gY + 32 - (hProg * 35);
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.font = `900 11px "Roboto Mono", monospace`;
          ctx.textAlign = "left";
          ctx.fillStyle = "#39FF14";
          ctx.shadowColor = "#39FF14";
          ctx.shadowBlur = 12;
          ctx.fillText("+1 MISS RESTORED", gX + gW + 10, floatY);
          ctx.font = `bold 8px "Roboto Mono", monospace`;
          ctx.fillStyle = "#00E5FF";
          ctx.fillText("♥ FREQUENCY HEAL", gX + gW + 10, floatY + 11);
          ctx.restore();
        }

        ctx.restore();
      }
    }

    // ── Red vignette flash on miss ──
    {
      // PERF: Hardcoded 3-lane min avoids .map() array + spread allocation per frame
      const _mlt2 = lastMissLaneTimeRef.current;
      const missAge = Math.min(nowMs - _mlt2[0], nowMs - _mlt2[1], nowMs - _mlt2[2]);
      if (missAge < 350) {
        const intensity = (1 - missAge / 350) * 0.13;
        const vg = ctx.createRadialGradient(
          W / 2, H / 2, H * 0.25,
          W / 2, H / 2, H * 0.82,
        );
        vg.addColorStop(0, "rgba(255,0,0,0)");
        vg.addColorStop(1, `rgba(255,0,0,${intensity.toFixed(3)})`);
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, H);
      }
    }

    // Restore context for entire frame drawing
    ctx.restore();

    // ── 7. MODIFIER VISUAL EFFECTS & HUD OVERLAY ──────────────────
    const activeMod = modifierRef.current;
    if (activeMod !== 'none') {
      // 1. HUD Banner
      ctx.save();
      ctx.font = "bold 9px 'Roboto Mono', monospace";
      ctx.textAlign = "center";
      
      const bannerText = `[ SYSTEM MODIFIER: ACTIVE // ${(activeMod || 'none').replace('_', ' ').toUpperCase()} ]`;
      const bannerColor = activeMod === 'bass_realm' ? '#a855f7' : activeMod === 'corrupted_signal' ? '#f97316' : '#ffd700';
      
      // Draw background bar
      ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
      ctx.fillRect(W / 2 - 170, 10, 340, 22);
      ctx.strokeStyle = bannerColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(W / 2 - 170, 10, 340, 22);
      
      // Draw text
      ctx.fillStyle = bannerColor;
      ctx.fillText(bannerText, W / 2, 24);
      ctx.restore();
      
      // 2. Corrupted Signal scanlines & horizontal noise blocks
      if (activeMod === 'corrupted_signal') {
        ctx.save();
        // Periodic horizontal noise block
        if (Math.random() < 0.15) {
          const blockY = Math.random() * H;
          const blockH = 10 + Math.random() * 30;
          ctx.fillStyle = `rgba(249, 115, 22, ${0.08 + Math.random() * 0.1})`;
          ctx.fillRect(0, blockY, W, blockH);
        }
        // CRT horizontal scanlines
        ctx.strokeStyle = "rgba(0, 0, 0, 0.09)";
        ctx.lineWidth = 1;
        for (let y = 0; y < H; y += 4) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // ── 8. VIDEO EXPORT HUD OVERLAY (Renders HUD directly on canvas) ──
    if (isExportVideoRef.current) {
      ctx.save();

      // Top HUD Bar background gradient
      const headGrad = ctx.createLinearGradient(0, 0, 0, 70);
      headGrad.addColorStop(0, "rgba(5, 5, 10, 0.92)");
      headGrad.addColorStop(0.7, "rgba(5, 5, 10, 0.65)");
      headGrad.addColorStop(1, "rgba(5, 5, 10, 0)");
      ctx.fillStyle = headGrad;
      ctx.fillRect(0, 0, W, 70);


      // Score & Perfect+ Combo (Top Right)
      ctx.textAlign = "right";
      ctx.font = "900 18px monospace";
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 3;
      ctx.strokeText(`${gs.score.toLocaleString()} PTS`, W - 18, 26);
      ctx.fillStyle = "#39FF14";
      ctx.shadowColor = "#39FF14";
      ctx.shadowBlur = 12;
      ctx.fillText(`${gs.score.toLocaleString()} PTS`, W - 18, 26);

      ctx.fillStyle = "#FF1493";
      ctx.font = "900 11px monospace";
      ctx.shadowColor = "#FF1493";
      ctx.shadowBlur = 8;
      ctx.fillText(`100% PERFECT+ // COMBO x${gs.combo}`, W - 18, 44);

      ctx.restore();
    }

    // ── end check — ONLY during playing phase ──
    // Never trigger during rewind or continue. The continue screen's auto-abandon
    // timer calls finishGame independently if the player doesn't act.
    if (phaseRef.current === "playing" && !isRewinding) {
      const audio = audioRef.current;
      // PERF: O(1) end check using pre-computed counter instead of O(N) .every()
      const allDone = unresolvedNotesCountRef.current <= 0;

      // Only treat audio as "ended" if it naturally finished (not paused for rewind)
      const audioEnded = audio ? audio.ended : false;

      if ((allDone && t > lastNoteTimeRef.current + 1.2) || audioEnded || t >= song.duration) {
        finishGame();
        return;
      }
    }
  }, [getT, syncDisplay, finishGame, muteLane]);

  // Keep drawRef current so the single self-sustaining render loop always calls the latest draw instance
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // ── keyboard ──
  const keysDownRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      lastInputModalityRef.current = 'key';
      if (e.repeat) return;
      const key = e.key;
      keysDownRef.current.add(normalizeLaneKey(key));

      // Lane bound to this key (primary or alternate binding). An arrow key bound to a
      // lane acts as that lane's button, but still swipes: on its own it gives its own
      // direction, and with a perpendicular arrow held it gives the diagonal, so Deluxe
      // diagonal swipes stay playable with the arrow preset.
      const boundLane = laneForKey(key, laneKeysRef.current, laneAltKeysRef.current);
      const boundArrow = boundLane >= 0 && key.startsWith("Arrow");
      const isLaneBound = (k: string) => laneForKey(k, laneKeysRef.current, laneAltKeysRef.current) >= 0;

      // ── Diagonal detection from arrow keys ──
      const isUp = keysDownRef.current.has("ArrowUp") && !isLaneBound("ArrowUp");
      const isDown = keysDownRef.current.has("ArrowDown") && !isLaneBound("ArrowDown");
      const isLeft = keysDownRef.current.has("ArrowLeft") && !isLaneBound("ArrowLeft");
      const isRight = keysDownRef.current.has("ArrowRight") && !isLaneBound("ArrowRight");

      let swipeDir: Note['swipeDirection'] | undefined;
      if (boundArrow) {
        const held = (k: string) => keysDownRef.current.has(k);
        const isVertical = key === "ArrowUp" || key === "ArrowDown";
        const vert = isVertical ? key : held("ArrowUp") ? "ArrowUp" : held("ArrowDown") ? "ArrowDown" : null;
        const horiz = !isVertical ? key : held("ArrowLeft") ? "ArrowLeft" : held("ArrowRight") ? "ArrowRight" : null;
        const v = vert === "ArrowUp" ? "up" : vert === "ArrowDown" ? "down" : null;
        const h = horiz === "ArrowLeft" ? "left" : horiz === "ArrowRight" ? "right" : null;
        swipeDir = (v && h ? `${v}-${h}` : v ?? h ?? undefined) as Note['swipeDirection'];
      }
      else if (isUp && isLeft) swipeDir = 'up-left';
      else if (isUp && isRight) swipeDir = 'up-right';
      else if (isDown && isLeft) swipeDir = 'down-left';
      else if (isDown && isRight) swipeDir = 'down-right';
      else if (isUp) swipeDir = 'up';
      else if (isDown) swipeDir = 'down';
      else if (isLeft) swipeDir = 'left';
      else if (isRight) swipeDir = 'right';

      // ── Numpad detection ──
      if (key === "7") swipeDir = 'up-left';
      else if (key === "9") swipeDir = 'up-right';
      else if (key === "1") swipeDir = 'down-left';
      else if (key === "3") swipeDir = 'down-right';
      else if (key === "8") swipeDir = 'up';
      else if (key === "2") swipeDir = 'down';
      else if (key === "4") swipeDir = 'left';
      else if (key === "6") swipeDir = 'right';

      if (swipeDir) {
        const t = getTRef.current ? getTRef.current() : 0;
        const allNotes = notesRef.current;
        const mw = missWindow(songRef.current?.difficultyLevel ?? 5);

        // A lane-bound arrow first looks across every lane for a swipe that needs exactly
        // this direction (e.g. a down-left diagonal in the right lane), then falls back to
        // swipes on its own lane only.
        if (boundArrow) {
          for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
            const ns = allNotes[i];
            if (ns.note.time - t > mw) break;
            const reqDir = ns.note.swipeDirection || (ns.note.type === "lift" ? "up" : undefined);
            if (
              !ns.hit &&
              !ns.missed &&
              !isHoldNote(ns.note) &&
              reqDir === swipeDir &&
              Math.abs(ns.note.time - t) < mw
            ) {
              hitLaneRef.current?.(ns.note.lane, swipeDir);
              return;
            }
          }
        }

        for (let l = 0; l < LANE_COUNT; l++) {
          if (boundLane >= 0 && l !== boundLane) continue;
          let swipeCandidate: NoteState | undefined;
          for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
            const ns = allNotes[i];
            if (ns.note.time - t > mw) break;
            if (
              ns.note.lane === l &&
              !ns.hit &&
              !ns.missed &&
              (ns.note.type === "swipe" || ns.note.type === "lift" || ns.note.swipeDirection) &&
              Math.abs(ns.note.time - t) < mw
            ) {
              swipeCandidate = ns;
              break;
            }
          }
          if (swipeCandidate) {
            hitLaneRef.current?.(l, swipeDir);
            return;
          }
        }

        let activeHoldWithSwipe: NoteState | undefined;
        for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
          const n = allNotes[i];
          if (
            n.holdActive && !n.hit && !n.missed &&
            n.note.swipeDirection === swipeDir &&
            Math.abs((n.note.time + (n.note.holdDuration || 0.5)) - t) < mw
          ) {
            activeHoldWithSwipe = n;
            break;
          }
        }
        if (activeHoldWithSwipe) {
          hitSwipeReleaseRef.current?.(activeHoldWithSwipe, swipeDir);
          return;
        }

        // If it's an arrow-only press (left/right) and we are holding a slide, move it
        if ((key === "ArrowLeft" || key === "ArrowRight") && boundLane < 0) {
          const pressedLanes = laneRef.current.map(l => l.pressed);
          for (let i = 0; i < LANE_COUNT; i++) {
            if (pressedLanes[i]) {
              let activeHold: NoteState | undefined;
              for (let ni = noteWindowStartRef.current; ni < allNotes.length; ni++) {
                const n = allNotes[ni];
                const isHold = isHoldNote(n.note);
                if (isHold && n.holdActive && (n.currentLane === i || n.note.lane === i) && !n.hit) {
                  activeHold = n;
                  break;
                }
              }
              let nextLane: number;
              if (activeHold && activeHold.note.targetLane !== undefined) {
                const toRight = key === "ArrowRight";
                const isTargetInDirection = toRight
                  ? activeHold.note.targetLane > i
                  : activeHold.note.targetLane < i;
                nextLane = isTargetInDirection ? activeHold.note.targetLane : (toRight ? i + 1 : i - 1);
              } else {
                nextLane = key === "ArrowLeft" ? i - 1 : i + 1;
              }

              if (nextLane >= 0 && nextLane < LANE_COUNT) {
                laneRef.current[i].pressed = false;
                laneRef.current[nextLane].pressed = true;
                laneRef.current[nextLane].isArrow = key;
                moveHoldRef.current?.(i, nextLane);
              }
            }
          }
          return;
        }
      }

      const lane = boundLane;
      if (lane < 0) return;

      // ── Check if there is an active hold/slide note that needs to transition to this lane ──
      const allNotes = notesRef.current;
      let activeHold: NoteState | undefined;
      for (let ni = noteWindowStartRef.current; ni < allNotes.length; ni++) {
        const n = allNotes[ni];
        const isHold = isHoldNote(n.note);
        if (
          isHold &&
          n.holdActive &&
          n.note.targetLane === lane &&
          n.currentLane !== lane &&
          !n.hit
        ) {
          activeHold = n;
          break;
        }
      }
      if (activeHold) {
        const prevLaneIdx = Math.round(activeHold.currentLane);
        if (laneRef.current[prevLaneIdx]) {
          laneRef.current[prevLaneIdx].pressed = false;
        }
        laneRef.current[lane].pressed = true;
        lastTapTimeRef.current[lane] = Date.now();
        laneRef.current[lane].isArrow = null;
        moveHoldRef.current?.(activeHold.currentLane, lane);
        return;
      }

      laneRef.current[lane].pressed = true;
      lastTapTimeRef.current[lane] = Date.now();
      laneRef.current[lane].isArrow = null;
      hitLaneRef.current?.(lane);
    };
    const onUp = (e: KeyboardEvent) => {
      keysDownRef.current.delete(normalizeLaneKey(e.key));
      const lane = laneForKey(e.key, laneKeysRef.current, laneAltKeysRef.current);
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && lane < 0) {
        for (let i = 0; i < LANE_COUNT; i++) {
          if (laneRef.current[i].isArrow === e.key) {
            laneRef.current[i].pressed = false;
            laneRef.current[i].isArrow = null;
            releaseLaneRef.current?.(i);
          }
        }
        return;
      }

      if (lane < 0) return;
      // The lane's other binding (main or alternate) is still held — keep the lane down.
      for (const held of keysDownRef.current) {
        if (laneForKey(held, laneKeysRef.current, laneAltKeysRef.current) === lane) return;
      }
      laneRef.current[lane].pressed = false;
      releaseLaneRef.current?.(lane);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, []);

  // ── Gamepad API Controller Support ──
  const prevGamepadLanePressedRef = useRef<[boolean, boolean, boolean]>([false, false, false]);
  const prevGamepadPausePressedRef = useRef<boolean>(false);
  const gamepadLeftStickNeutralRef = useRef<boolean>(true);
  const gamepadRightStickNeutralRef = useRef<boolean>(true);
  // D-pad edge detection for swipes (Up=12,Down=13,Left=14,Right=15)
  const prevDpadRef = useRef<[boolean, boolean, boolean, boolean]>([false, false, false, false]);
  // True when a gamepad is actively connected — used by draw loop to show XYB labels
  const gamepadConnectedRef = useRef<boolean>(false);
  // PERF: Cache the active gamepad index to avoid allocating a new array via getGamepads() per frame
  const cachedGamepadIndexRef = useRef<number>(0);

  // Keep references to functions updated on every render to avoid stale closures in the loop
  const hitLaneRef = useRef<typeof hitLane | null>(null);
  const releaseLaneRef = useRef<typeof releaseLane | null>(null);
  const moveHoldRef = useRef<typeof moveHold | null>(null);
  const getTRef = useRef<typeof getT | null>(null);
  const doPauseRef = useRef<typeof doPause | null>(null);
  const doResumeRef = useRef<typeof doResume | null>(null);
  const hitSwipeReleaseRef = useRef<typeof hitSwipeRelease | null>(null);

  useEffect(() => {
    hitLaneRef.current = hitLane;
    releaseLaneRef.current = releaseLane;
    moveHoldRef.current = moveHold;
    getTRef.current = getT;
    doPauseRef.current = doPause;
    doResumeRef.current = doResume;
    hitSwipeReleaseRef.current = hitSwipeRelease;
  }); // No dependency array so it runs on every render

  // Helper for analog stick flick detection
  const detectFlick = useCallback((x: number, y: number, neutralRef: React.MutableRefObject<boolean>, t: number) => {
    const magnitude = Math.hypot(x, y);
    if (magnitude < 0.25) {
      neutralRef.current = true;
    } else if (magnitude > 0.75 && neutralRef.current) {
      neutralRef.current = false;
      // Flick detected! Find direction.
      const angle = Math.atan2(y, x);
      const deg = (angle * (180 / Math.PI) + 360) % 360;
      let swipeDir: Note['swipeDirection'] | undefined;
      if (deg >= 337.5 || deg < 22.5) swipeDir = 'right';
      else if (deg >= 22.5 && deg < 67.5) swipeDir = 'down-right';
      else if (deg >= 67.5 && deg < 112.5) swipeDir = 'down';
      else if (deg >= 112.5 && deg < 157.5) swipeDir = 'down-left';
      else if (deg >= 157.5 && deg < 202.5) swipeDir = 'left';
      else if (deg >= 202.5 && deg < 247.5) swipeDir = 'up-left';
      else if (deg >= 247.5 && deg < 292.5) swipeDir = 'up';
      else swipeDir = 'up-right';

      if (swipeDir) {
        const mw = missWindow(songRef.current?.difficultyLevel ?? 5);
        let cand: typeof notesRef.current[0] | undefined = undefined;
        let activeHoldWithSwipe: typeof notesRef.current[0] | undefined = undefined;

        for (let i = 0; i < notesRef.current.length; i++) {
          const n = notesRef.current[i];
          if (n.note.time < t - 1.0) continue;
          if (n.note.time > t + mw + 0.5) break;

          const isLiftMatch = n.note.type === 'lift' && swipeDir === 'up';
          if (!cand && !n.hit && !n.missed && ((n.note.type === 'swipe' && n.note.swipeDirection === swipeDir) || isLiftMatch) && Math.abs(n.note.time - t) < mw) {
            cand = n;
          }
          if (!activeHoldWithSwipe && n.holdActive && !n.hit && !n.missed &&
              n.note.swipeDirection === swipeDir &&
              Math.abs((n.note.time + (n.note.holdDuration || 0.5)) - t) < mw) {
            activeHoldWithSwipe = n;
          }
          if (cand && activeHoldWithSwipe) break;
        }

        if (cand && hitLaneRef.current) {
          hitLaneRef.current(cand.note.lane, swipeDir);
        } else if (activeHoldWithSwipe && hitSwipeReleaseRef.current) {
          hitSwipeReleaseRef.current(activeHoldWithSwipe, swipeDir);
        }
      }
    }
  }, []);

  const pollGamepadState = useCallback((t: number) => {
    // PERF: Read only the cached gamepad index instead of allocating a new
    // Gamepad[] array via navigator.getGamepads() 60 times per second
    const gamepads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
    if (!gamepads) { gamepadConnectedRef.current = false; return; }
    const gp = gamepads[cachedGamepadIndexRef.current] ?? null;
    if (!gp) {
      // Fallback: scan for any connected gamepad (runs rarely)
      let found = false;
      for (let gi = 0; gi < gamepads.length; gi++) {
        if (gamepads[gi]) { cachedGamepadIndexRef.current = gi; found = true; break; }
      }
      if (!found) { gamepadConnectedRef.current = false; return; }
      return; // Will pick up on next frame with cached index
    }
    gamepadConnectedRef.current = true;

    const phase = phaseRef.current;
    const paused = pausedRef.current;

    // ── 1. Pause / Menu Buttons ──
    // Start button is Button 9, Select is Button 8
    const pausePressed = (gp.buttons[9]?.pressed) || (gp.buttons[8]?.pressed);
    if (pausePressed && !prevGamepadPausePressedRef.current) {
      if (phase === 'playing') {
        const isModalOpen = useVaultStore.getState().optionsModalOpen;
        if (isModalOpen) {
          useVaultStore.getState().setOptionsModalOpen(false);
        } else if (paused) {
          doResumeRef.current?.();
        } else {
          doPauseRef.current?.();
        }
      }
    }
    prevGamepadPausePressedRef.current = pausePressed;

    // Only handle game inputs if we are playing and not paused/rewinding
    if (phase === 'playing' && !paused) {
      // ── 2. Swipe Flick detection on analog sticks ──
      if (gp.axes[0] !== undefined && gp.axes[1] !== undefined) {
        detectFlick(gp.axes[0], gp.axes[1], gamepadLeftStickNeutralRef, t);
      }
      if (gp.axes[2] !== undefined && gp.axes[3] !== undefined) {
        detectFlick(gp.axes[2], gp.axes[3], gamepadRightStickNeutralRef, t);
      }

      // ── 2b. D-pad swipe detection (rising-edge, supports diagonals) ──
      const dUp    = gp.buttons[12]?.pressed || false;
      const dDown  = gp.buttons[13]?.pressed || false;
      const dLeft  = gp.buttons[14]?.pressed || false;
      const dRight = gp.buttons[15]?.pressed || false;
      const [prevDUp, prevDDown, prevDLeft, prevDRight] = prevDpadRef.current;
      const dpadChanged = dUp !== prevDUp || dDown !== prevDDown || dLeft !== prevDLeft || dRight !== prevDRight;
      if (dpadChanged && (dUp || dDown || dLeft || dRight)) {
        let dpadSwipe: Note['swipeDirection'] | undefined;
        if (dUp   && dLeft)  dpadSwipe = 'up-left';
        else if (dUp   && dRight) dpadSwipe = 'up-right';
        else if (dDown && dLeft)  dpadSwipe = 'down-left';
        else if (dDown && dRight) dpadSwipe = 'down-right';
        else if (dUp)    dpadSwipe = 'up';
        else if (dDown)  dpadSwipe = 'down';
        else if (dLeft)  dpadSwipe = 'left';
        else if (dRight) dpadSwipe = 'right';
        if (dpadSwipe) {
          const mw = missWindow(songRef.current?.difficultyLevel ?? 5);
          const allNotes = notesRef.current;
          let cand: NoteState | undefined;
          for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
            const n = allNotes[i];
            if (n.note.time - t > mw) break;
            const isLiftMatch = n.note.type === 'lift' && dpadSwipe === 'up';
            if (
              !n.hit && !n.missed &&
              ((n.note.type === 'swipe' && n.note.swipeDirection === dpadSwipe) || isLiftMatch) &&
              Math.abs(n.note.time - t) < mw
            ) {
              cand = n;
              break;
            }
          }
          if (cand && hitLaneRef.current) {
            hitLaneRef.current(cand.note.lane, dpadSwipe);
          } else {
            let activeHoldWithSwipe: NoteState | undefined;
            for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
              const n = allNotes[i];
              if (
                n.holdActive && !n.hit && !n.missed &&
                n.note.swipeDirection === dpadSwipe &&
                Math.abs((n.note.time + (n.note.holdDuration || 0.5)) - t) < mw
              ) {
                activeHoldWithSwipe = n;
                break;
              }
            }
            if (activeHoldWithSwipe && hitSwipeReleaseRef.current) {
              hitSwipeReleaseRef.current(activeHoldWithSwipe, dpadSwipe);
            }
          }
        }
      }
      prevDpadRef.current = [dUp, dDown, dLeft, dRight];

      // ── 3. Direction and Face Buttons mapping ──
      let slideDir: 'left' | 'center' | 'right' = 'center';
      const stickXThreshold = 0.5;
      if (
        gp.buttons[14]?.pressed ||
        (gp.axes[0] !== undefined && gp.axes[0] < -stickXThreshold) ||
        (gp.axes[2] !== undefined && gp.axes[2] < -stickXThreshold)
      ) {
        slideDir = 'left';
      } else if (
        gp.buttons[15]?.pressed ||
        (gp.axes[0] !== undefined && gp.axes[0] > stickXThreshold) ||
        (gp.axes[2] !== undefined && gp.axes[2] > stickXThreshold)
      ) {
        slideDir = 'right';
      }

      // ── Controller Active Slide Auto-Transition ──
      const allNotes = notesRef.current;
      let activeSlideHold: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const isHold = isHoldNote(n.note);
        if (isHold && n.holdActive && n.note.targetLane !== undefined && !n.hit) {
          activeSlideHold = n;
          break;
        }
      }
      if (activeSlideHold && activeSlideHold.note.targetLane !== undefined) {
        const targetLane = activeSlideHold.note.targetLane;
        const currentLane = Math.round(activeSlideHold.currentLane);
        if (currentLane !== targetLane) {
          const stickX = (gp.axes[0] !== undefined && Math.abs(gp.axes[0]) > 0.35) ? gp.axes[0] : (gp.axes[2] !== undefined && Math.abs(gp.axes[2]) > 0.35) ? gp.axes[2] : 0;
          const dpadLeft = gp.buttons[14]?.pressed || false;
          const dpadRight = gp.buttons[15]?.pressed || false;
          const isSlideRightNeeded = targetLane > currentLane;
          const isSlideLeftNeeded = targetLane < currentLane;

          const targetLaneBtnPressed =
            (targetLane === 0 && (gp.buttons[2]?.pressed || false)) ||
            (targetLane === 1 && (gp.buttons[3]?.pressed || false)) ||
            (targetLane === 2 && (gp.buttons[1]?.pressed || false));

          const directStickDpadMatch =
            (isSlideRightNeeded && (stickX > 0.35 || dpadRight)) ||
            (isSlideLeftNeeded && (stickX < -0.35 || dpadLeft));

          if (targetLaneBtnPressed || directStickDpadMatch) {
            const prevLaneIdx = Math.round(activeSlideHold.currentLane);
            if (laneRef.current[prevLaneIdx]) {
              laneRef.current[prevLaneIdx].pressed = false;
            }
            laneRef.current[targetLane].pressed = true;
            laneRef.current[targetLane].isArrow = null;
            moveHoldRef.current?.(activeSlideHold.currentLane, targetLane);
          }
        }
      }

      const isAPressed = gp.buttons[0]?.pressed || false;
      
      const lanePressed: [boolean, boolean, boolean] = [
        (gp.buttons[2]?.pressed || false) || (gp.buttons[4]?.pressed || false) || (isAPressed && slideDir === 'left'),
        (gp.buttons[3]?.pressed || false) || (isAPressed && slideDir === 'center'),
        (gp.buttons[1]?.pressed || false) || (gp.buttons[5]?.pressed || false) || (isAPressed && slideDir === 'right')
      ];

      // Process presses and releases
      for (let i = 0; i < 3; i++) {
        const wasPressed = prevGamepadLanePressedRef.current[i];
        const isPressed = lanePressed[i];
        if (isPressed && !wasPressed) {
          let activeHold: NoteState | undefined;
          for (let ni = noteWindowStartRef.current; ni < allNotes.length; ni++) {
            const n = allNotes[ni];
            if (
              isHoldNote(n.note) &&
              n.holdActive &&
              n.note.targetLane === i &&
              n.currentLane !== i &&
              !n.hit
            ) {
              activeHold = n;
              break;
            }
          }
          if (activeHold) {
            const prevLaneIdx = Math.round(activeHold.currentLane);
            if (laneRef.current[prevLaneIdx]) {
              laneRef.current[prevLaneIdx].pressed = false;
            }
            laneRef.current[i].pressed = true;
            laneRef.current[i].isArrow = null;
            moveHoldRef.current?.(activeHold.currentLane, i);
          } else {
            laneRef.current[i].pressed = true;
            laneRef.current[i].isArrow = null;
            hitLaneRef.current?.(i);
          }
        } else if (!isPressed && wasPressed) {
          laneRef.current[i].pressed = false;
          releaseLaneRef.current?.(i);
        }
      }
      prevGamepadLanePressedRef.current = lanePressed;
    } else {
      for (let i = 0; i < 3; i++) {
        if (prevGamepadLanePressedRef.current[i]) {
          laneRef.current[i].pressed = false;
          releaseLaneRef.current?.(i);
        }
      }
      prevGamepadLanePressedRef.current = [false, false, false];
    }
  }, [detectFlick]);

  useEffect(() => {
    pollGamepadRef.current = pollGamepadState;
  }, [pollGamepadState]);

  useEffect(() => {
    const onGpConnect = (e: Event) => {
      gamepadConnectedRef.current = true;
      // PERF: Cache the connected gamepad index for pollGamepadState (H7)
      const gpEvent = e as GamepadEvent;
      if (gpEvent.gamepad) cachedGamepadIndexRef.current = gpEvent.gamepad.index;
    };
    const onGpDisconnect = () => { gamepadConnectedRef.current = false; };
    window.addEventListener("gamepadconnected", onGpConnect);
    window.addEventListener("gamepaddisconnected", onGpDisconnect);
    const gamepads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    for (let gi = 0; gi < gamepads.length; gi++) {
      if (gamepads[gi]) { cachedGamepadIndexRef.current = gi; gamepadConnectedRef.current = true; break; }
    }
    return () => {
      window.removeEventListener("gamepadconnected", onGpConnect);
      window.removeEventListener("gamepaddisconnected", onGpDisconnect);
    };
  }, []);
  // NOTE: Keep touch, swipe, and hold note mechanics in sync with artifacts/rhythm-game/src/pages/Game.tsx
  const touchStartPos = useRef<Record<number, { x: number, y: number, lane: number, originLane?: number }>>({});

  // ── Gesture Lock (Prevent mobile browser back/forward swipe) ──
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;

    const handlePrevent = (e: TouchEvent) => {
      // Only prevent default during active gameplay to stop pull-to-refresh/swipe-nav.
      // During 'continue', 'loading', 'paused' etc., allow normal touch→click synthesis
      // so that buttons (Continue, Abandon, etc.) work on mobile.
      const p = phaseRef.current;
      if ((p === 'playing' || p === 'rewinding') && e.cancelable) {
        e.preventDefault();
      }
    };

    // Use native listener with passive: false to ensure preventDefault() works
    wrapper.addEventListener('touchstart', handlePrevent, { passive: false });
    wrapper.addEventListener('touchmove', handlePrevent, { passive: false });
    wrapper.addEventListener('touchend', handlePrevent, { passive: false });

    return () => {
      wrapper.removeEventListener('touchstart', handlePrevent);
      wrapper.removeEventListener('touchmove', handlePrevent);
      wrapper.removeEventListener('touchend', handlePrevent);
    };
  }, []);

  const resetAllLanes = useCallback(() => {
    touchStartPos.current = {};
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      if (laneRef.current[lane].pressed) {
        laneRef.current[lane].pressed = false;
        laneRef.current[lane].touchId = undefined;
        releaseLane(lane);
      }
    }
  }, [releaseLane]);

  const checkSwipeGesture = useCallback(
    (touch: React.Touch | Touch, start: { x: number; y: number; lane: number; originLane?: number }) => {
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 25) { // Flick threshold
        const angle = Math.atan2(dy, dx);
        const dirs: Note['swipeDirection'][] = [
          'right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'
        ];
        let normAngle = angle;
        if (normAngle < 0) normAngle += Math.PI * 2;
        const bucket = Math.round(normAngle / (Math.PI / 4)) % 8;
        const swipeDir = dirs[bucket];

        const t = getT();
        const checkLane = start.originLane !== undefined ? start.originLane : start.lane;
        
        // Find matching swipe candidate note with direction tolerance
        const allNotes = notesRef.current;
        const mw = missWindow(songRef.current?.difficultyLevel ?? 5);
        let cand: NoteState | undefined;
        for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
          const n = allNotes[i];
          if (n.note.time - t > mw) break;
          if (
            !n.hit && !n.missed &&
            (n.note.type === 'swipe' || n.note.type === 'lift' || n.note.swipeDirection !== undefined) &&
            isDirectionMatch(n.note.swipeDirection || (n.note.type === 'lift' ? 'up' : undefined), swipeDir) &&
            n.note.lane === checkLane &&
            Math.abs(n.note.time - t) < mw
          ) {
            cand = n;
            break;
          }
        }

        // Fallback: check adjacent lanes if finger drifted slightly during swipe
        if (!cand) {
          for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
            const n = allNotes[i];
            if (n.note.time - t > mw) break;
            if (
              !n.hit && !n.missed &&
              (n.note.type === 'swipe' || n.note.type === 'lift' || n.note.swipeDirection !== undefined) &&
              isDirectionMatch(n.note.swipeDirection || (n.note.type === 'lift' ? 'up' : undefined), swipeDir) &&
              Math.abs(n.note.lane - checkLane) <= 1 &&
              Math.abs(n.note.time - t) < mw
            ) {
              cand = n;
              break;
            }
          }
        }

        if (cand) {
          hitLane(cand.note.lane, swipeDir);
          start.x = touch.clientX;
          start.y = touch.clientY;
          return true;
        }

        let activeHoldWithSwipe: NoteState | undefined;
        for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
          const n = allNotes[i];
          const isHold = isHoldNote(n.note);
          if (
            isHold && n.holdActive && !n.hit && !n.missed &&
            isDirectionMatch(n.note.swipeDirection, swipeDir) &&
            (n.currentLane === checkLane || Math.abs(n.currentLane - checkLane) <= 1) &&
            Math.abs((n.note.time + (n.note.holdDuration || 0.5)) - t) < mw
          ) {
            activeHoldWithSwipe = n;
            break;
          }
        }
        if (activeHoldWithSwipe) {
          hitSwipeRelease(activeHoldWithSwipe, swipeDir);
          start.x = touch.clientX;
          start.y = touch.clientY;
          return true;
        }
      }
      return false;
    },
    [getT, hitLane, hitSwipeRelease],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      usePointerEventsRef.current = true;
      e.preventDefault();
      if (e.pointerType === 'touch') {
        lastInputModalityRef.current = 'touch';
      } else if (e.pointerType === 'mouse') {
        lastInputModalityRef.current = 'mouse';
      }
      const canvas = canvasRef.current;
      if (!canvas) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}

      const rect = canvas.getBoundingClientRect();
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const lane = getLaneFromCoords(
        e.clientX,
        e.clientY,
        rect,
        W,
        H,
        activePovModeRef.current,
        activeArchetypeRef.current,
        lastDetectedStageRef.current,
        getT(),
        notesRef.current
      );
      laneRef.current[lane].pressed = true;
      lastTapTimeRef.current[lane] = Date.now();
      laneRef.current[lane].touchId = e.pointerId;
      touchStartPos.current[e.pointerId] = { x: e.clientX, y: e.clientY, lane, originLane: lane };
      hitLane(lane, undefined, e.pointerId);
    },
    [hitLane, getT],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!usePointerEventsRef.current) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const newLane = getLaneFromCoords(
        e.clientX,
        e.clientY,
        rect,
        W,
        H,
        activePovModeRef.current,
        activeArchetypeRef.current,
        lastDetectedStageRef.current,
        getT(),
        notesRef.current
      );

      const start = touchStartPos.current[e.pointerId];
      if (start) {
        checkSwipeGesture(e as unknown as Touch, start);
      }

      if (newLane >= 0 && newLane < LANE_COUNT) {
        for (let l = 0; l < LANE_COUNT; l++) {
          if (laneRef.current[l].touchId === e.pointerId && l !== newLane) {
            laneRef.current[l].pressed = false;
            laneRef.current[l].touchId = undefined;
            laneRef.current[newLane].pressed = true;
            laneRef.current[newLane].touchId = e.pointerId;
            if (start) start.lane = newLane;

            // Directly track and update active hold notes by touchId
            const allNotes = notesRef.current;
            let ns: NoteState | undefined;
            for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
              const n = allNotes[i];
              const isHold = isHoldNote(n.note);
              if (isHold && n.holdActive && n.touchId === e.pointerId && !n.hit) {
                ns = n;
                break;
              }
            }
            if (ns && ns.note.targetLane !== undefined) {
              const reachedTarget = newLane === ns.note.targetLane && ns.currentLane !== ns.note.targetLane;
              ns.currentLane = newLane;

              if (reachedTarget) {
                ns.hit = true;
                unresolvedNotesCountRef.current--;
                ns.holdActive = false;
                ns.holdProgress = 1.0;
                audioManager.stopHoldTone(ns.note.id);

                const gs = gsRef.current;
                gs.score += calcScore(gs.combo, "PERFECT+");
                gs.combo++;
                gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
                gameSenseService.sendHit();
                gameSenseService.sendCombo(gs.combo);
                gs.perfectPlus++;
                checkPowerUps(gs.combo);
                haptics.mediumTap();

                // ── Slide success particle effect ──
                const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                const W = canvas.width / dpr;
                const H = canvas.height / dpr;
                const geom = getStageGeometry(W, H);
                const hitY = geom.hitY;
                const { x: lx, w: lw } = laneAt(newLane, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
                const cx = lx + lw / 2;
                const lc = getDifficultyLaneColor(laneColorsRef.current[newLane], songRef.current?.difficultyLevel ?? 5, newLane);
                const particles: HitParticle[] = [];
                for (let i = 0; i < 8; i++) {
                  const angle = (Math.random() - 0.5) * Math.PI;
                  const speed = 40 + Math.random() * 60;
                  particles.push({
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed - 20,
                    size: 2.5 + Math.random() * 3.5,
                  });
                }
                if (hitFxRef.current.length > 12) {
                  hitFxRef.current.shift();
                }
                hitFxRef.current.push({
                  lane: newLane,
                  startMs: Date.now(),
                  cx,
                  cy: hitY,
                  color: lc,
                  kind: "PERFECT+",
                  particles,
                });

                addJudgment({ type: "PERFECT+", lane: newLane, id: ++jCounter.current, ts: Date.now() });
                syncDisplay();
              }
            }
            break;
          }
        }
      }
    },
    [checkSwipeGesture, addJudgment, syncDisplay],
  );

  const releasePointerById = useCallback(
    (identifier: number) => {
      delete touchStartPos.current[identifier];
      for (let lane = 0; lane < LANE_COUNT; lane++) {
        if (laneRef.current[lane].touchId === identifier) {
          laneRef.current[lane].pressed = false;
          laneRef.current[lane].touchId = undefined;
        }
      }
      const allNotes = notesRef.current;
      let ns: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const isHold = isHoldNote(n.note);
        if (isHold && n.holdActive && n.touchId === identifier && !n.hit) {
          ns = n;
          break;
        }
      }
      if (ns) {
        completeHoldNote(ns);
      }
    },
    [completeHoldNote],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!usePointerEventsRef.current) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}

      const start = touchStartPos.current[e.pointerId];
      if (start) {
        checkSwipeGesture(e as unknown as Touch, start);
      }
      releasePointerById(e.pointerId);
      if (Object.keys(touchStartPos.current).length === 0) {
        resetAllLanes();
      }
    },
    [releasePointerById, checkSwipeGesture, resetAllLanes],
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!usePointerEventsRef.current) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}

      const start = touchStartPos.current[e.pointerId];
      if (start) {
        checkSwipeGesture(e as unknown as Touch, start);
      }
      releasePointerById(e.pointerId);
      if (Object.keys(touchStartPos.current).length === 0) {
        resetAllLanes();
      }
    },
    [releasePointerById, checkSwipeGesture, resetAllLanes],
  );

  const onTouchStart = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      lastInputModalityRef.current = 'touch';
      if (usePointerEventsRef.current) return;
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        const lane = getLaneFromCoords(
          touch.clientX,
          touch.clientY,
          rect,
          W,
          H,
          activePovModeRef.current,
          activeArchetypeRef.current,
          lastDetectedStageRef.current,
          getT(),
          notesRef.current
        );
        laneRef.current[lane].pressed = true;
        lastTapTimeRef.current[lane] = Date.now();
        laneRef.current[lane].touchId = touch.identifier;
        touchStartPos.current[touch.identifier] = { x: touch.clientX, y: touch.clientY, lane, originLane: lane };
        hitLane(lane, undefined, touch.identifier);
      }
    },
    [hitLane, getT],
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      if (usePointerEventsRef.current) return;
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        const newLane = getLaneFromCoords(
          touch.clientX,
          touch.clientY,
          rect,
          W,
          H,
          activePovModeRef.current,
          activeArchetypeRef.current,
          lastDetectedStageRef.current,
          getT(),
          notesRef.current
        );

        // Swipe detection while moving
        const start = touchStartPos.current[touch.identifier];
        if (start) {
          checkSwipeGesture(touch, start);
        }

        if (newLane >= 0 && newLane < LANE_COUNT) {
          for (let l = 0; l < LANE_COUNT; l++) {
            if (laneRef.current[l].touchId === touch.identifier && l !== newLane) {
              laneRef.current[l].pressed = false;
              laneRef.current[l].touchId = undefined;
              laneRef.current[newLane].pressed = true;
              laneRef.current[newLane].touchId = touch.identifier;
              if (start) start.lane = newLane;

              // Directly track and update active hold notes by touchId
              const allNotes = notesRef.current;
              let ns: NoteState | undefined;
              for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
                const n = allNotes[i];
                const isHold = isHoldNote(n.note);
                if (isHold && n.holdActive && n.touchId === touch.identifier && !n.hit) {
                  ns = n;
                  break;
                }
              }
              if (ns && ns.note.targetLane !== undefined) {
                const reachedTarget = newLane === ns.note.targetLane && ns.currentLane !== ns.note.targetLane;
                ns.currentLane = newLane;

                if (reachedTarget) {
                  ns.hit = true;
                  unresolvedNotesCountRef.current--;
                  ns.holdActive = false;
                  ns.holdProgress = 1.0;
                  audioManager.stopHoldTone(ns.note.id);

                  const gs = gsRef.current;
                  gs.score += calcScore(gs.combo, "PERFECT+");
                  gs.combo++;
                  gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
                  gameSenseService.sendHit();
                  gameSenseService.sendCombo(gs.combo);
                  gs.perfectPlus++;
                  checkPowerUps(gs.combo);
                  haptics.mediumTap();

                  // ── Slide success particle effect ──
                  const canvas = canvasRef.current;
                  if (canvas) {
                    const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                    const W = canvas.width / dpr;
                    const H = canvas.height / dpr;
                    const geom = getStageGeometry(W, H);
                    const hitY = geom.hitY;
                    const { x: lx, w: lw } = laneAt(newLane, 1, W, HW_TOP, HW_BOT, undefined, 1, 0, H);
                    const cx = lx + lw / 2;
                    const lc = getDifficultyLaneColor(laneColorsRef.current[newLane], songRef.current?.difficultyLevel ?? 5, newLane);
                    const particles: HitParticle[] = [];
                    for (let i = 0; i < 8; i++) {
                      const angle = (Math.random() - 0.5) * Math.PI;
                      const speed = 40 + Math.random() * 60;
                      particles.push({
                        vx: Math.cos(angle) * speed,
                        vy: Math.sin(angle) * speed - 20,
                        size: 2.5 + Math.random() * 3.5,
                      });
                    }
                    if (hitFxRef.current.length > 12) {
                      hitFxRef.current.shift();
                    }
                    hitFxRef.current.push({
                      lane: newLane,
                      startMs: Date.now(),
                      cx,
                      cy: hitY,
                      color: lc,
                      kind: "PERFECT+",
                      particles,
                    });

                    addJudgment({ type: "PERFECT+", lane: newLane, id: ++jCounter.current, ts: Date.now() });
                    syncDisplay();
                  }
                }
              }
              break;
            }
          }
        }
      }
    },
    [checkSwipeGesture, addJudgment, syncDisplay],
  );

  const releaseTouchById = useCallback(
    (identifier: number) => {
      delete touchStartPos.current[identifier];
      for (let lane = 0; lane < LANE_COUNT; lane++) {
        if (laneRef.current[lane].touchId === identifier) {
          laneRef.current[lane].pressed = false;
          laneRef.current[lane].touchId = undefined;
        }
      }
      const allNotes = notesRef.current;
      let ns: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const isHold = isHoldNote(n.note);
        if (isHold && n.holdActive && n.touchId === identifier && !n.hit) {
          ns = n;
          break;
        }
      }
      if (ns) {
        completeHoldNote(ns);
      }

      // Check candidate LIFT notes (release on beat timing)
      const t = getT();
      const tp = songRef.current?.timingProfile;
      const dl = songRef.current?.difficultyLevel ?? 5;
      const gw = goodWindow(dl, tp);
      let liftCandidate: NoteState | undefined;
      for (let i = noteWindowStartRef.current; i < allNotes.length; i++) {
        const n = allNotes[i];
        const bonusSec = (n.note.releaseWindowBonusMs || 0) / 1000;
        if (n.note.time - t > gw + bonusSec) break;
        if (n.note.type === "lift" && !n.hit && !n.missed && Math.abs(n.note.time - t) <= (gw + bonusSec)) {
          liftCandidate = n;
          break;
        }
      }
      if (liftCandidate) {
        liftCandidate.hit = true;
        unresolvedNotesCountRef.current--;
        const diff = Math.abs(liftCandidate.note.time - t);
        const bonusSec = (liftCandidate.note.releaseWindowBonusMs || 0) / 1000;
        const j = diff <= (perfectPlusWindow(dl, tp) + bonusSec)
          ? "PERFECT+"
          : diff <= (perfectWindow(dl, tp) + bonusSec)
            ? "PERFECT"
            : "GOOD";
        const gs = gsRef.current;
        gs.score += calcScore(gs.combo, j);
        gs.combo++;
        gs.maxCombo = Math.max(gs.maxCombo, gs.combo);
        if (j === "PERFECT+") gs.perfectPlus++;
        else if (j === "PERFECT") gs.perfects++;
        else gs.goods++;
        audioManager.playSfx("tap_nav", 0.25);
        triggerHitFx(liftCandidate.currentLane, j, undefined, 'up', 'lift');

        // Track lift note telemetry
        recordedTelemetryRef.current.push({
          noteId: liftCandidate.note.id,
          time: t,
          judgment: j,
          offset: t - liftCandidate.note.time,
          lane: liftCandidate.currentLane,
          type: 'lift'
        });
      }
    },
    [completeHoldNote, getT, triggerHitFx],
  );

  const onTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      if (usePointerEventsRef.current) return;
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        const start = touchStartPos.current[touch.identifier];
        if (start) {
          checkSwipeGesture(touch, start);
        }
        releaseTouchById(touch.identifier);
      }
      if (e.touches.length === 0) {
        resetAllLanes();
      }
    },
    [releaseTouchById, checkSwipeGesture, resetAllLanes],
  );

  const onTouchCancel = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      if (usePointerEventsRef.current) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        const start = touchStartPos.current[touch.identifier];
        if (start) {
          checkSwipeGesture(touch, start);
        }
        releaseTouchById(touch.identifier);
      }
      if (e.touches.length === 0) {
        resetAllLanes();
      }
    },
    [releaseTouchById, checkSwipeGesture, resetAllLanes],
  );

  const onTouchMoveRef = useRef(onTouchMove);
  const onTouchEndRef = useRef(onTouchEnd);
  const onTouchCancelRef = useRef(onTouchCancel);

  useEffect(() => {
    onTouchMoveRef.current = onTouchMove;
    onTouchEndRef.current = onTouchEnd;
    onTouchCancelRef.current = onTouchCancel;
  }, [onTouchMove, onTouchEnd, onTouchCancel]);

  useEffect(() => {
    const handleMove = (e: TouchEvent) => {
      if (usePointerEventsRef.current) return;
      const p = phaseRef.current;
      if (p !== 'playing' && p !== 'rewinding') return;
      onTouchMoveRef.current(e as unknown as React.TouchEvent<HTMLCanvasElement>);
    };
    const handleEnd = (e: TouchEvent) => {
      if (usePointerEventsRef.current) return;
      const p = phaseRef.current;
      if (p !== 'playing' && p !== 'rewinding') return;
      onTouchEndRef.current(e as unknown as React.TouchEvent<HTMLCanvasElement>);
    };
    const handleCancel = (e: TouchEvent) => {
      if (usePointerEventsRef.current) return;
      const p = phaseRef.current;
      if (p !== 'playing' && p !== 'rewinding') return;
      onTouchCancelRef.current(e as unknown as React.TouchEvent<HTMLCanvasElement>);
    };

    // PERF: Bind to canvas wrapper instead of window to avoid degrading
    // scroll performance across the whole page/app (M5)
    const target = canvasWrapperRef.current || window;
    target.addEventListener('touchmove', handleMove as EventListener, { passive: false });
    target.addEventListener('touchend', handleEnd as EventListener, { passive: false });
    target.addEventListener('touchcancel', handleCancel as EventListener, { passive: false });

    return () => {
      target.removeEventListener('touchmove', handleMove as EventListener);
      target.removeEventListener('touchend', handleEnd as EventListener);
      target.removeEventListener('touchcancel', handleCancel as EventListener);
    };
  }, []);

  // Synchronize gameplay overlay status to body classes for virtual controller cursor
  useEffect(() => {
    if (paused) {
      document.body.classList.add("gameplay-paused");
    } else {
      document.body.classList.remove("gameplay-paused");
    }
    return () => {
      document.body.classList.remove("gameplay-paused");
    };
  }, [paused]);

  useEffect(() => {
    if (phase === "continue") {
      document.body.classList.add("gameplay-continue");
    } else {
      document.body.classList.remove("gameplay-continue");
    }
    if (phase === "audioError") {
      document.body.classList.add("gameplay-audio-error");
    } else {
      document.body.classList.remove("gameplay-audio-error");
    }
    if (phase === "loadError") {
      document.body.classList.add("gameplay-load-error");
    } else {
      document.body.classList.remove("gameplay-load-error");
    }
    if (phase === "locked") {
      document.body.classList.add("gameplay-locked");
    } else {
      document.body.classList.remove("gameplay-locked");
    }
    return () => {
      document.body.classList.remove("gameplay-continue");
      document.body.classList.remove("gameplay-audio-error");
      document.body.classList.remove("gameplay-load-error");
      document.body.classList.remove("gameplay-locked");
    };
  }, [phase]);

  useEffect(() => {
    if (isTutorialHelpOpen) {
      document.body.classList.add("gameplay-tutorial-help");
    } else {
      document.body.classList.remove("gameplay-tutorial-help");
    }
    return () => {
      document.body.classList.remove("gameplay-tutorial-help");
    };
  }, [isTutorialHelpOpen]);

  // ── canvas resize — useLayoutEffect so dimensions are set before first paint ──
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = canvasWrapperRef.current;
    if (!canvas || !wrapper) return;
    const sync = () => {
      const W = wrapper.clientWidth;
      const H = wrapper.clientHeight;
      const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
      const canvasWidth = Math.max(320, Math.floor(W * dpr));
      const canvasHeight = Math.max(240, Math.floor(H * dpr));
      // Only reassign when dimensions actually changed — setting canvas.width/height
      // always clears the canvas and resets the 2D context, causing visible flicker.
      if (W > 0 && H > 0 && (canvas.width !== canvasWidth || canvas.height !== canvasHeight)) {
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        canvas.style.width = `${W}px`;
        canvas.style.height = `${H}px`;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.resetTransform();
          ctx.scale(dpr, dpr);
        }
        
        // Pre-render static track surface offscreen cache on resize
        const diffLevel = songRef.current?.difficultyLevel ?? 5;
        disposeCanvas(offscreenCanvasRef.current);
        offscreenCanvasRef.current = prerenderStaticTrack(
          W,
          H,
          dpr,
          diffLevel,
          laneColorsRef.current,
          optsRef.current.gameTrack,
          activePovModeRef.current
        );
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, []);

  // ── init ──
  useEffect(() => {
    console.log("[GamePlay Init Hook] Triggered with songId:", songId);
    if (!songId) {
      console.warn("[GamePlay Init Hook] No songId provided, redirecting to /songs");
      setLocation("/songs");
      return;
    }
    if (warpResumeRef.current === undefined) {
      warpResumeRef.current = takeWarpResume(songId, window.location.search);
    }
    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let onProgress: (() => void) | null = null;
    let onCanPlay: (() => void) | null = null;
    let onError: (() => void) | null = null;

    const init = async () => {
      resetPuDisplayDOM();
      if (stingerTimeout1Ref.current) clearTimeout(stingerTimeout1Ref.current);
      if (stingerTimeout2Ref.current) clearTimeout(stingerTimeout2Ref.current);
      lastDetectedStageRef.current = 1;
      setCurrentStage(1);
      setStageStingerNumber(null);
      try {
        console.log("[GamePlay Init] Fetching song for ID:", songId);
        useGlobalPlayer.getState().stop();
        setLoadMsg("FETCHING TRANSMISSION...");
        phaseRef.current = "loading";
        setPhase("loading");
        setLoadState({
          step: 1,
          stepLabel: "INITIALIZING TRANSMISSION METADATA",
          detailMsg: "Finding the track…",
          bytesLoaded: 0,
          bytesTotal: 0,
          speedBps: 0,
          etaSeconds: 0,
          pct: 12,
          isStreaming: false,
          logs: [`[SYS] Connecting to transmission gateway for ID: ${songId}`, `[SYS] Fetching track configuration...`],
        });
        let song = await getSongById(songId);
        if (song) {
          const sessionCover = typeof sessionStorage !== 'undefined'
            ? (sessionStorage.getItem(`active_cover_url_${songId}`) || sessionStorage.getItem('active_game_cover'))
            : null;
          if (sessionCover) {
            song.coverArt = sessionCover;
          }
          song = { ...song, notes: [...(song.notes || [])] };
          if (!activeTutorial) {
            const gameOpts = loadOpts();
            const genMode = gameOpts.noteGenerationSource || 'auto';
            
            if (song.notes.length === 0 || genMode !== 'auto') {
              const msg = genMode === 'lyrics' ? "TRANSLATING LYRICAL DYNAMICS..." : "ALIGNING BPM BEATS...";
              setLoadMsg(msg);
              setLoadState(prev => ({
                ...prev,
                step: 2,
                stepLabel: "GENERATING BEATMAP & RHYTHM GRID",
                detailMsg: msg,
                pct: 28,
                logs: [...prev.logs.slice(-4), `[CHART] Generating ${genMode} chart notes...`]
              }));
              if (genMode !== 'auto') {
                // Non-auto modes use runtime procedural generation
                song.notes = generateProceduralChart(song);
                console.log(`[GamePlay Init] Generated ${genMode} chart: ${song.notes.length} notes (reward play disabled)`);
              } else {
                setLoadMsg("FORGING AUDIO BEATMAP...");
                try {
                  song.notes = await generateAudioForgeChart(song);
                } catch (err) {
                  console.warn("[GamePlay Init] Audio Forge failed, falling back to procedural grid:", err);
                  song.notes = generateProceduralChart(song);
                }
              }
            }

            // Chart Master Deluxe with no baked chart yet: forge it from the audio
            if (genMode === 'auto' && song.deluxe && song.chartVersion === CHART_MASTER_VERSION) {
              setLoadMsg("FORGING DELUXE BEATMAP...");
              const standard = { notes: song.notes, stages: song.stages };
              try {
                song.notes = await generateAudioForgeChart(song, { deluxe: true });
              } catch (err) {
                console.warn("[GamePlay Init] Deluxe forge failed, playing the standard v6 chart:", err);
                song.notes = standard.notes;
                song.stages = standard.stages;
              }
            }

            // Runtime stageification toggle: re-partition pre-baked notes through the stage density engine
            if (STAGEIFICATION_CONFIG.USE_RUNTIME_STAGEIFICATION && genMode === 'auto' && song.notes.length > 0) {
              console.log(`[GamePlay Init] Runtime stageification enabled — re-partitioning ${song.notes.length} pre-baked notes`);
              const { notes: restaged } = stageifyNotes(song.notes, song.duration, song.bpm, song.difficultyLevel || 5);
              song.notes = restaged;
              console.log(`[GamePlay Init] Restaged to ${song.notes.length} notes`);
            }
          }

          setLoadState(prev => ({
            ...prev,
            step: 2,
            stepLabel: "BEATMAP & TIMING ALIGNED",
            detailMsg: `Mapped ${song!.notes.length} notes · ${song!.bpm} BPM`,
            pct: 36,
            logs: [...prev.logs.slice(-4), `[CHART] Validated ${song!.notes.length} notes across stages`]
          }));
        }

        const selectedArchetype = selectSongArchetype(song);
        activeArchetypeRef.current = selectedArchetype;
        setActiveArchetype(selectedArchetype);
        if (!isPovLockedRef.current) {
          // Start every song in the player's chosen view (Options > View).
          const startView: PovMode = optsRef.current.povMode || 'classic';
          setActivePovMode(startView);
          activePovModeRef.current = startView;
          if (offscreenCanvasRef.current) {
            offscreenCanvasRef.current.width = 0;
            offscreenCanvasRef.current.height = 0;
            offscreenCanvasRef.current = null;
          }
        }
        console.log(`[Track Archetype Engine] Selected archetype '${selectedArchetype}' (${ARCHETYPE_METAS[selectedArchetype].name}) for song '${song?.title}'`);

        // Load ghost telemetry
        ghostTelemetryRef.current = null;
        ghostIndexRef.current = 0;
        ghostActiveKeysRef.current = [false, false, false];
        ghostJudgmentsRef.current = [];
        recordedTelemetryRef.current = [];

        // 1. Try local storage first
        try {
          const localGhost = localStorage.getItem(`telemetry_${songId}`);
          if (localGhost) {
            const parsed = JSON.parse(localGhost);
            if (parsed && Array.isArray(parsed.events)) {
              // Sort events by time to ensure sequential playback
              ghostTelemetryRef.current = parsed.events.sort((a: any, b: any) => a.time - b.time);
              console.log("[Replay Ghost] Loaded ghost telemetry from localStorage:", parsed.events.length, "events");
            }
          }
        } catch (e) {
          console.warn("[Replay Ghost] Failed to parse local ghost telemetry:", e);
        }

        // 2. Try Supabase as secondary source
        if (!ghostTelemetryRef.current && supabase) {
          try {
            const session = await supabase.auth.getSession();
            const userId = session.data.session?.user.id;
            if (userId) {
              const { data } = await supabase
                .from('gameplay_records')
                .select('telemetry')
                .eq('user_id', userId)
                .eq('song_id', songId)
                .not('telemetry', 'is', null)
                .order('score', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (data?.telemetry?.events) {
                ghostTelemetryRef.current = data.telemetry.events.sort((a: any, b: any) => a.time - b.time);
                console.log("[Replay Ghost] Loaded ghost telemetry from Supabase:", data.telemetry.events.length, "events");
              }
            }
          } catch (e) {
            console.warn("[Replay Ghost] Failed to fetch ghost telemetry from Supabase:", e);
          }
        }

        const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
        const originRoute = origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign';
        const modifier = (sessionStorage.getItem(`active_modifier_type_${songId}`) || 'none') as any;
        modifierRef.current = modifier;
        setActiveModifier(modifier);
        console.log("[GamePlay Init] origin:", origin, "originRoute:", originRoute, "modifier:", modifier);

        if (cancelled) {
          console.log("[GamePlay Init] Execution cancelled");
          return;
        }

        if (!song) {
          console.error("[GamePlay Init] Song not found in catalog! Redirecting to:", originRoute);
          setLocation(originRoute);
          return;
        }

        if (activeTutorial) {
          song.difficultyLevel = 1;
          const bpm = song.bpm || 120;
          song.notes = createTutorialNotesForStep('tap', bpm, 3.5, 0);
          tutStepIndexRef.current = 0;
          setTutStepIndex(0);
          tutChancesLeftRef.current = 3;
          setTutChancesLeft(3);
          tutStage1ClearedRef.current = false;
          setTutStage1Cleared(false);
          setTutShowRewindModal(false);
          setTutShowHealthModal(false);
        }
        
        // Reset pause state on new song load
        pausedRef.current = false;
        setPaused(false);

        // ── Ownership gate: gameplay requires owning the card for this song ──
        // (Tutorial transmissions are exempt — they carry no card, and so is a
        // monthly Playgama build, which has no cards: its songs come with it.)
        if (!isTutorial && song.day > 0 && !PLAYGAMA_MONTH) {
          // On a direct link / refresh the collection may still be loading —
          // wait for it rather than locking a card the player owns.
          if (!useVaultStore.getState().hasLoadedData) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(() => { unsub(); resolve(); }, 8000);
              const unsub = useVaultStore.subscribe((st) => {
                if (st.hasLoadedData) { clearTimeout(timer); unsub(); resolve(); }
              });
            });
            if (cancelled) return;
          }
          const collection = useVaultStore.getState().collection;
          const isOwned = ownsCardForDay(collection, song.day);
          console.log("[GamePlay Init] Ownership gate:", isOwned ? "OWNED" : "LOCKED", "for song day:", song.day, "date:", song.date);
          if (!isOwned) {
            console.warn("[GamePlay Init] Card not owned — showing locked state for day:", song.day);
            setLockedSong(song);
            setLockedOrigin(originRoute);
            phaseRef.current = "locked";
            setPhase("locked");
            return;
          }
        }
      songRef.current = song;
      stageStartsRef.current = getStageStarts(song);

      // Load on-track lyrics for this song's day (canvas-rendered, no gating).
      if (song.day > 0 && trackLyricsRef.current.day !== song.day) {
        trackLyricsRef.current = { day: song.day, lines: [] };
        loadLyricsForDay(song.day).then((lines) => {
          // Only keep if the song hasn't changed since the fetch started.
          if (trackLyricsRef.current.day === song.day) {
            trackLyricsRef.current.lines = lines;
          }
        });
      }

      // Initialize GameSense on song load
      gameSenseService.init().then((status) => {
        if (status === 'connected') {
          const modifier = getModifierForSong(song);
          const modifierCode = modifier === "vocal_isolation" ? 1 : modifier === "bass_realm" ? 2 : modifier === "corrupted_signal" ? 3 : 0;
          gameSenseService.sendModifier(modifierCode);
          gameSenseService.sendHealth(3);
          gameSenseService.sendCombo(0);
          gameSenseService.sendPowerup(0);
        }
      });

      // Re-generate offscreen static track cache when song loads and overrides are applied
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
        const W = canvas.width / dpr;
        const H = canvas.height / dpr;
        disposeCanvas(offscreenCanvasRef.current);
        offscreenCanvasRef.current = prerenderStaticTrack(
          W,
          H,
          dpr,
          songRef.current.difficultyLevel,
          laneColorsRef.current,
          optsRef.current.gameTrack
        );
      }
      // Monthly build: the run's mode (set by prepareMonthRun) and its timing windows.
      runModeRef.current = PLAYGAMA_MONTH && !activeTutorial ? runModeFor(songId ?? '') : 'standard';
      setRunModeState(runModeRef.current);
      setTimingScale(MODE_TUNING[runModeRef.current].timingScale);
      // Apply difficulty override set by SongDetail page
      const diffOverrideNum = parseInt(sessionStorage.getItem(`diff_override_${songId}`) ?? '', 10);
      if (!isNaN(diffOverrideNum) && diffOverrideNum >= 1 && diffOverrideNum <= 10 && !activeTutorial) {
        songRef.current.difficultyLevel = diffOverrideNum;
      }

      // Log game start telemetry event
      logAnalyticsEvent('game_start', {
        songId: songId,
        songTitle: songRef.current.title,
        difficulty: songRef.current.difficultyLevel,
        background: opts.gameBackground || 'cover_blur'
      });

      // Initialize ambient particles depending on difficulty
      const diffLvl = songRef.current.difficultyLevel;
      const partCount = diffLvl <= 3 ? 8 : diffLvl <= 6 ? 12 : 18;
      const ambientParts: AmbientParticle[] = [];
      for (let i = 0; i < partCount; i++) {
        ambientParts.push({
          x: Math.random() * 800,
          y: Math.random() * 600,
          vx: (Math.random() - 0.5) * (diffLvl <= 3 ? 15 : diffLvl <= 6 ? 30 : 55),
          vy: -30 - Math.random() * (diffLvl <= 3 ? 20 : diffLvl <= 6 ? 40 : 80),
          size: 1.5 + Math.random() * 2.5,
          alpha: 0.12 + Math.random() * 0.38,
        });
      }
      ambientParticlesRef.current = ambientParts;
      // Pre-load + pre-blur cover art for background effect with smart candidate fallback
      coverImgRef.current = null;
      disposeCanvas(coverBlurRef.current);
      coverBlurRef.current = null;
      scanPatternRef.current = null;
      if (song.coverArt) {
        const candidates = getSmartCoverCandidates(song.coverArt);
        const toTry = candidates.length > 0 ? candidates : [song.coverArt];
        let cIdx = 0;
        let triedWithoutCors = false;

        const loadNextCandidate = () => {
          if (cancelled || cIdx >= toTry.length) return;
          const currentCandidateUrl = toTry[cIdx];
          const img = new Image();
          if (!triedWithoutCors) {
            img.crossOrigin = "anonymous";
            const sep = currentCandidateUrl.includes("?") ? "&" : "?";
            img.src = `${currentCandidateUrl}${sep}cors=1`;
          } else {
            img.src = currentCandidateUrl;
          }
          img.onload = () => {
            if (cancelled) return;
            coverImgRef.current = img;
            if (song) song.coverArt = currentCandidateUrl;
            try {
              const off = document.createElement("canvas");
              off.width = 512;
              off.height = 512;
              const offCtx = off.getContext("2d")!;
              offCtx.filter = "blur(10px) brightness(0.52) saturate(1.5)";
              offCtx.drawImage(img, -24, -24, 560, 560);
              offCtx.filter = "none";
              disposeCanvas(coverBlurRef.current);
              coverBlurRef.current = off;
            } catch (blurErr) {
              // Canvas tainted or draw error — ignore blur offscreen
            }

            // Extract dynamic colors from artwork for notes if theme is artwork
            if (opts.noteTheme === "artwork") {
              if (!triedWithoutCors) {
                try {
                  const extCanvas = document.createElement("canvas");
                  extCanvas.width = 3;
                  extCanvas.height = 3;
                  const extCtx = extCanvas.getContext("2d")!;
                  extCtx.drawImage(img, 0, 0, 3, 3);
                  const imgData = extCtx.getImageData(0, 0, 3, 3).data;
                
                const samplePixel = (pxIdx: number): string => {
                  const r = imgData[pxIdx * 4];
                  const g = imgData[pxIdx * 4 + 1];
                  const b = imgData[pxIdx * 4 + 2];
                  
                  const rNorm = r / 255;
                  const gNorm = g / 255;
                  const bNorm = b / 255;
                  const max = Math.max(rNorm, gNorm, bNorm);
                  const min = Math.min(rNorm, gNorm, bNorm);
                  let h = 0;
                  let s = 0;
                  const l = (max + min) / 2;
                  
                  if (max !== min) {
                    const d = max - min;
                    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                    switch (max) {
                      case rNorm: h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0); break;
                      case gNorm: h = (bNorm - rNorm) / d + 2; break;
                      case bNorm: h = (rNorm - gNorm) / d + 4; break;
                    }
                    h /= 6;
                  }
                  
                  const finalH = Math.round(h * 360);
                  const finalS = 95;
                  const finalL = 52;
                  return hslToHex(finalH, finalS, finalL);
                };
                
                const extColors: [string, string, string] = [
                  samplePixel(0),
                  samplePixel(4),
                  samplePixel(8),
                ];
                
                laneColorsRef.current = extColors;
                disposeCanvas(extCanvas);
                
                const canvas = canvasRef.current;
                if (canvas) {
                  const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                  const W = canvas.width / dpr;
                  const H = canvas.height / dpr;
                  disposeCanvas(offscreenCanvasRef.current);
                  offscreenCanvasRef.current = prerenderStaticTrack(
                    W,
                    H,
                    dpr,
                    songRef.current.difficultyLevel,
                    laneColorsRef.current,
                    optsRef.current.gameTrack
                  );
                }
              } catch (err) {
                // If getImageData throws SecurityError (canvas tainted due to CORS),
                // fall back gracefully to harmonic mood palette
                const mood = songRef.current?.mood?.toLowerCase() || '';
                const valence = songRef.current?.valence;
                let fallbackColors: [string, string, string] = ['#00F0FF', '#39FF14', '#FF1493'];
                if (mood === 'dark' || (typeof valence === 'number' && valence < 0.35)) {
                  fallbackColors = ['#9900EF', '#FF0055', '#00F0FF'];
                } else if (mood === 'light' || (typeof valence === 'number' && valence > 0.65)) {
                  fallbackColors = ['#00F0FF', '#39FF14', '#FFE600'];
                } else if (mood === 'intense' || mood === 'aggressive') {
                  fallbackColors = ['#FF1493', '#FF0033', '#FF8800'];
                }
                laneColorsRef.current = fallbackColors;

                const canvas = canvasRef.current;
                if (canvas) {
                  const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                  const W = canvas.width / dpr;
                  const H = canvas.height / dpr;
                  disposeCanvas(offscreenCanvasRef.current);
                  offscreenCanvasRef.current = prerenderStaticTrack(
                    W,
                    H,
                    dpr,
                    songRef.current.difficultyLevel,
                    laneColorsRef.current,
                    optsRef.current.gameTrack
                  );
                }
              }
            } else {
              // Loaded without CORS (tainted): immediately fall back to harmonic mood palette without calling getImageData
              const mood = songRef.current?.mood?.toLowerCase() || '';
              const valence = songRef.current?.valence;
              let fallbackColors: [string, string, string] = ['#00F0FF', '#39FF14', '#FF1493'];
              if (mood === 'dark' || (typeof valence === 'number' && valence < 0.35)) {
                fallbackColors = ['#9900EF', '#FF0055', '#00F0FF'];
              } else if (mood === 'light' || (typeof valence === 'number' && valence > 0.65)) {
                fallbackColors = ['#00F0FF', '#39FF14', '#FFE600'];
              } else if (mood === 'intense' || mood === 'aggressive') {
                fallbackColors = ['#FF1493', '#FF0033', '#FF8800'];
              }
              laneColorsRef.current = fallbackColors;

              const canvas = canvasRef.current;
              if (canvas) {
                const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                const W = canvas.width / dpr;
                const H = canvas.height / dpr;
                disposeCanvas(offscreenCanvasRef.current);
                offscreenCanvasRef.current = prerenderStaticTrack(
                  W,
                  H,
                  dpr,
                  songRef.current.difficultyLevel,
                  laneColorsRef.current,
                  optsRef.current.gameTrack
                );
              }
            }
          }
        };
        img.onerror = () => {
          if (!triedWithoutCors) {
            // Retry the same candidate without CORS so it can still display visually
            triedWithoutCors = true;
            loadNextCandidate();
          } else {
            triedWithoutCors = false;
            cIdx++;
            loadNextCandidate();
          }
        };
        };

        loadNextCandidate();
      }
      notesRef.current = song.notes.map((n, idx) => {
        let note = { ...n, lane: Math.min(n.lane, LANE_COUNT - 1) };
        const diff = songRef.current?.difficultyLevel ?? 5;

        // Stage 1 restriction: strictly tap notes only (holds introduced in Stages 2-5)
        const stage1EndTime = stageStartsRef.current[1];
        const isStage1 = note.stage !== undefined ? note.stage === 1 : note.time < stage1EndTime;
        if (isStage1 && !activeTutorial) {
          if (isHoldNote(note) || (note.holdDuration && note.holdDuration > 0)) {
            note.type = 'tap';
            delete (note as any).holdDuration;
            delete (note as any).targetLane;
            delete (note as any).swipeDirection;
          }
        }

        // Sanitize swipeDirection: only 'swipe' notes and hold notes can have a swipeDirection
        if (note.type !== 'swipe' && !isHoldNote(note) && !activeTutorial) {
          note.swipeDirection = undefined;
        }
        if (note.type === 'swipe' && !note.swipeDirection) {
          note.swipeDirection = 'up';
        }

        // Swipe notes only at Normal+ (Level 4+)
        if (diff < 4 && note.type === 'swipe' && !activeTutorial) {
          note.type = 'tap';
          note.swipeDirection = undefined;
        }

        // Lane-change holds (slides) only at Hard+ (Level 7+)
        if (diff < 7 && isHoldNote(note) && note.targetLane !== undefined && !activeTutorial) {
          note.targetLane = undefined;
          note.swipeDirection = undefined;
        }

        // Dual notes (same time, different lane) only at Level 5+
        // For lower difficulties, drop the second note of a dual pair
        if (diff < 5 && idx > 0) {
          const prev = song.notes[idx - 1];
          if (prev && Math.abs(prev.time - note.time) < 0.01 && prev.lane !== note.lane) {
            // This is the second note of a dual — skip it at low difficulty
            return null;
          }
        }

        // Shorten holds at easy difficulties so they're less punishing
        if (diff <= 3 && isHoldNote(note) && note.holdDuration) {
          note.holdDuration = Math.min(note.holdDuration, 0.8);
        }

        return {
          note,
          hit: false,
          missed: false,
          holdActive: false,
          holdProgress: 0,
          currentLane: note.lane,
          originLane: note.lane,
          visualLane: note.lane,
        };
      }).filter((ns): ns is NonNullable<typeof ns> => ns !== null);

      // Sanitize duplicate notes in the same lane & prevent notes from spawning underneath active hold notes
      const collisionSanitizedNotes: typeof notesRef.current = [];
      for (const ns of notesRef.current) {
        const note = ns.note;
        // Duplicate / overlapping hit window in same lane (180ms minimum spacing)
        const isDuplicate = collisionSanitizedNotes.some(existing => existing.note.lane === note.lane && Math.abs(existing.note.time - note.time) < 0.18);
        if (isDuplicate) continue;

        // Collision with existing hold
        const collidesWithHold = collisionSanitizedNotes.some(existing => {
          const dur = existing.note.holdDuration || (isHoldNote(existing.note) ? 0.5 : 0);
          if (dur <= 0) return false;
          const holdStart = existing.note.time;
          const holdEnd = existing.note.time + dur;
          const targetL = existing.note.targetLane !== undefined ? existing.note.targetLane : existing.note.lane;
          if (note.time >= holdStart - 0.05 && note.time <= holdEnd + 0.08) {
            if (note.lane === existing.note.lane || note.lane === targetL) {
              return true;
            }
          }
          return false;
        });
        if (collidesWithHold) continue;

        // If new note is hold, collision with existing notes in the hold interval
        const noteDur = note.holdDuration || (isHoldNote(note) ? 0.5 : 0);
        if (noteDur > 0) {
          const noteTargetL = note.targetLane !== undefined ? note.targetLane : note.lane;
          const conflictsWithExisting = collisionSanitizedNotes.some(existing => {
            if (existing.note.time >= note.time - 0.05 && existing.note.time <= note.time + noteDur + 0.08) {
              if (existing.note.lane === note.lane || existing.note.lane === noteTargetL) {
                return true;
              }
            }
            return false;
          });
          if (conflictsWithExisting) continue;
        }

        collisionSanitizedNotes.push(ns);
      }
      notesRef.current = collisionSanitizedNotes;

      // ── Note thinning for easy difficulties (rhythm-aware temporal filtering) ──
      const dLevel = songRef.current?.difficultyLevel ?? 5;
      if (dLevel <= 2) {
        let lastTime = -999;
        notesRef.current = notesRef.current.filter(ns => {
          if (ns.note.time - lastTime < 0.38) {
            return false; // drop notes closer than 380ms (e.g. rapid taps)
          }
          lastTime = ns.note.time;
          return true;
        });
      } else if (dLevel === 3) {
        let lastTime = -999;
        notesRef.current = notesRef.current.filter(ns => {
          if (ns.note.time - lastTime < 0.28) {
            return false; // drop notes closer than 280ms
          }
          lastTime = ns.note.time;
          return true;
        });
      }
      // First run: a floor on note spacing through every stage, so stage 3 stays as readable as stage 1.
      const introGap = PLAYGAMA_MONTH ? MODE_TUNING[runModeRef.current].minGap : 0;
      if (introGap > 0) {
        let lastTime = -999;
        notesRef.current = notesRef.current.filter(ns => {
          if (ns.note.time - lastTime < introGap) return false;
          lastTime = ns.note.time + (ns.note.holdDuration && ns.note.holdDuration > 0 ? Math.min(ns.note.holdDuration, 0.8) : 0);
          return true;
        });
      }
      // ── Secret warp (rare): turn one lone final-stage tap into a warp note ──
      warpClearUnlockedRef.current = false;
      instantWarpPendingRef.current = false;
      // A run resumed after SIGNAL SIEGE already had its warp
      if (!activeTutorial && !warpResumeRef.current) {
        const warpPick = chooseWarpNote(
          notesRef.current.map(ns => ns.note),
          stageStartsRef.current[4] ?? Infinity,
          Math.random,
          parseWarpOverride(window.location.search),
        );
        if (warpPick) notesRef.current[warpPick.index].note.type = warpPick.type;
      }

      unresolvedNotesCountRef.current = notesRef.current.length;
      firstNoteTimeRef.current = notesRef.current.reduce((m, ns) => Math.min(m, ns.note.time), Infinity);
      lastNoteTimeRef.current = notesRef.current.length > 0
        ? Math.max(...notesRef.current.map(ns => ns.note.time))
        : 0;
      noteWindowStartRef.current = 0;
      // Calculate max possible score for percentage metrics simulating perfect play
      const getComboMul = (c: number) => {
        if (dLevel <= 3) return c < 10 ? 1 : c < 25 ? 1.5 : c < 50 ? 2 : 3;
        if (dLevel <= 6) return c < 10 ? 1 : c < 25 ? 1.5 : c < 50 ? 2 : c < 75 ? 3 : 4;
        return c < 10 ? 1 : c < 25 ? 1.5 : c < 50 ? 2 : c < 75 ? 3 : c < 100 ? 4 : 5;
      };

      interface ScoreEvent {
        time: number;
        type: NoteType;
      }
      const scoreEvents: ScoreEvent[] = [];
      notesRef.current.forEach(ns => {
        if (ns.note.type === "mine" || isWarpNote(ns.note)) {
          return; // mines are not hit in a perfect run; warps are a rare bonus
        }
        if (isHoldNote(ns.note)) {
          scoreEvents.push({ time: ns.note.time, type: ns.note.type });
          scoreEvents.push({ time: ns.note.time + (ns.note.holdDuration || 0.5), type: ns.note.type });
        } else {
          scoreEvents.push({ time: ns.note.time, type: ns.note.type });
        }
      });
      scoreEvents.sort((a, b) => a.time - b.time);

      let maxScore = 0;
      let tempCombo = 0;
      const triggered = new Set<number>();
      let activePu: { endTime: number; multiplier: number } | null = null;

      for (const event of scoreEvents) {
        // Check power up triggers
        for (const pw of POWER_UPS) {
          if (tempCombo >= pw.threshold && !triggered.has(pw.threshold)) {
            triggered.add(pw.threshold);
            activePu = {
              endTime: event.time + pw.duration,
              multiplier: pw.multiplier,
            };
          }
        }

        const puMul = activePu && event.time < activePu.endTime ? activePu.multiplier : 1;
        const comboMul = getComboMul(tempCombo);

        let baseNoteScore = 500;
        if (event.type === "remix") baseNoteScore += 1000;
        else if (event.type === "break") baseNoteScore += 1200;
        else if (event.type === "accent") baseNoteScore += 800;

        maxScore += Math.round(baseNoteScore * puMul * comboMul);
        tempCombo++;
      }

      setMaxPossibleScore(maxScore || 1);
      maxPossibleScoreRef.current = maxScore || 1;
      triggeredThresholdsRef.current = { 50: false, 75: false, 90: false };

      gsRef.current = {
        score: 0,
        combo: 0,
        maxCombo: 0,
        perfectPlus: 0,
        perfects: 0,
        goods: 0,
        misses: 0,
        progress: 0,
      };
      puRef.current = {
        active: null,
        endTime: 0,
        startTime: 0,
        multiplier: 1,
        color: "#fff",
        label: "",
        duration: 0,
        triggered: new Set(),
        cycle: 0,
      };
      shieldChargesRef.current = 0;
      lastMissTimeRef.current = 0;
      continueUsedRef.current = 0;
      missCountRef.current = 0;
      strikeDebtRef.current = 0;
      assistedRef.current = false;
      pressTimesRef.current = [];
      funnelRef.current = { firstNote: false, firstInput: false, playWall: 0 };
      setMissCount(0);
      healingGaugeRef.current = 0;
      healingHealedFlashMsRef.current = 0;
      healingActiveHoldLaneRef.current = null;

      setBufferPct(0);
      setLoadMsg("BUFFERING AUDIO...");
      phaseRef.current = "buffering";
      setPhase("buffering");
      setLoadState(prev => ({
        ...prev,
        step: 4,
        stepLabel: "DOWNLOADING AUDIO TRANSMISSION",
        detailMsg: "Connecting to audio…",
        pct: 55,
        logs: [...prev.logs.slice(-4), `[NET] Requesting audio stream: ${song.audioUrl}`]
      }));

      if (audioObjectUrlRef.current) {
        try {
          URL.revokeObjectURL(audioObjectUrlRef.current);
        } catch {}
        audioObjectUrlRef.current = null;
      }

      let blob: Blob | null = null;
      let objectUrl: string = "";
      let fetchSuccess = false;

      const audioCandidates = getCandidateAudioUrls(song.audioUrl, song.day);
      let targetAudioUrl = song.audioUrl;

      // ── Attempt 1: Fetch via stream reader for precise progress ──
      // Skip blob download for large files (>10MB) — e.g. uncompressed WAV assets.
      // For those, fall through to direct audio.src streaming which starts playback
      // as soon as enough data is buffered rather than waiting for the full download.
      try {
        let response: Response | null = null;
        let headRes: Response | null = null;

        for (const candidate of audioCandidates) {
          try {
            console.log("[GamePlay Init] Attempting stream-based audio fetch:", candidate);
            const r = await fetch(candidate);
            if (r.ok) {
              response = r;
              targetAudioUrl = candidate;
              break;
            }
          } catch (e) {
            console.warn(`[GamePlay Init] Candidate fetch failed for ${candidate}:`, e);
          }
        }

        const headLen = response?.headers.get("content-length");
        const headBytes = headLen ? parseInt(headLen, 10) : 0;
        const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB

        if (headBytes > LARGE_FILE_THRESHOLD) {
          // Large file — skip blob approach; stream directly via audio.src instead
          console.log(`[GamePlay Init] Large file detected (${Math.round(headBytes / 1024 / 1024)}MB) — using direct audio streaming`);
          setBufferPct(100);
          setLoadState(prev => ({
            ...prev,
            step: 4,
            stepLabel: "STREAMING DIRECT AUDIO CHUNKS",
            detailMsg: `Large file (${(headBytes / 1048576).toFixed(1)} MB) · streaming`,
            bytesLoaded: headBytes,
            bytesTotal: headBytes,
            pct: 95,
            isStreaming: true,
            logs: [...prev.logs.slice(-4), `[NET] Streaming large file (${(headBytes / 1048576).toFixed(1)} MB)`]
          }));
        } else if (response && response.ok) {
          const contentLength = response.headers.get("content-length");
          const totalBytes = contentLength ? parseInt(contentLength, 10) : (headBytes || 0);

          if (response.body && totalBytes > 0) {
            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let loadedBytes = 0;
            const startTime = performance.now();
            let lastTime = startTime;
            let lastLoaded = 0;
            let speedBps = 0;
            let lastLoadStateTime = 0; // PERF: Throttle setLoadState to max 10Hz (L3)

            // Stall watchdog: reader.read() has no built-in timeout, so a
            // stream that stops delivering chunks mid-download would hang
            // the level on the buffering screen forever. If no chunk
            // arrives within STALL_TIMEOUT_MS, cancel the stream and throw
            // so the standard fallback loaders below take over.
            const STALL_TIMEOUT_MS = 6000;
            while (true) {
              if (cancelled) {
                reader.cancel();
                return;
              }
              let stallTimer: ReturnType<typeof setTimeout> | undefined;
              const stallGuard = new Promise<never>((_, reject) => {
                stallTimer = setTimeout(
                  () => reject(new Error(`[GamePlay Init] Audio stream stalled (no data for ${STALL_TIMEOUT_MS}ms)`)),
                  STALL_TIMEOUT_MS
                );
              });
              let readResult: { done: boolean; value?: Uint8Array };
              try {
                readResult = await Promise.race([reader.read(), stallGuard]);
              } catch (stallErr) {
                try { reader.cancel(); } catch {}
                throw stallErr;
              } finally {
                if (stallTimer) clearTimeout(stallTimer);
              }
              const { done, value } = readResult;
              if (done) break;
              if (value) {
                chunks.push(value);
                loadedBytes += value.length;
                
                const now = performance.now();
                const dt = (now - lastTime) / 1000;
                if (dt >= 0.15) {
                  speedBps = (loadedBytes - lastLoaded) / dt;
                  lastTime = now;
                  lastLoaded = loadedBytes;
                }
                
                const streamPct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
                const bytesLeft = Math.max(0, totalBytes - loadedBytes);
                const etaSeconds = speedBps > 0 && bytesLeft > 0 ? bytesLeft / speedBps : 0;
                const mappedPct = Math.min(96, Math.round(55 + (streamPct * 0.41)));

                setBufferPct(streamPct);
                // PERF: Throttle setLoadState to max 10Hz to avoid React render spam (L3)
                if (now - lastLoadStateTime >= 100) {
                  lastLoadStateTime = now;
                  setLoadState({
                    step: 4,
                    stepLabel: "DOWNLOADING AUDIO TRANSMISSION",
                    detailMsg: `Receiving stream chunks (${formatLoadBytes(loadedBytes)} / ${formatLoadBytes(totalBytes)})...`,
                    bytesLoaded: loadedBytes,
                    bytesTotal: totalBytes,
                    speedBps,
                    etaSeconds,
                    pct: mappedPct,
                    isStreaming: false,
                    logs: [
                      `[NET] ${(loadedBytes / 1048576).toFixed(2)} MB received of ${formatLoadBytes(totalBytes)} (${streamPct}%)`,
                      `[SPEED] ${formatLoadSpeed(speedBps)} · ETA: ${formatLoadEta(etaSeconds)}`
                    ]
                  });
                }
              }
            }
            blob = new Blob(chunks, { type: response.headers.get("content-type") || "audio/mpeg" });
          } else {
            blob = await response.blob();
          }

          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          audioObjectUrlRef.current = objectUrl;
          fetchSuccess = true;
          setBufferPct(100);
          setLoadState(prev => ({
            ...prev,
            step: 5,
            stepLabel: "SYNCHRONIZING AUDIO ENGINE",
            detailMsg: "Syncing audio to the stage…",
            pct: 98,
            logs: [...prev.logs.slice(-3), `[ENGINE] Audio blob compiled & object URL generated`]
          }));
        }
      } catch (err) {
        console.warn("[GamePlay Init] Stream-based fetch failed, falling back to standard audio loading:", err);
      }


      if (cancelled) return;

      if (fetchSuccess) {
        audio = new Audio();
        // NOTE: Blob URLs (blob:http://...) are same-origin by definition.
        // Setting crossOrigin = "anonymous" on a blob: URL causes HTMLMediaElement to fail with CORS security error.
        audio.preload = "auto";
        audioRef.current = audio;
        audio.src = objectUrl;
        audio.load();

        let blobLoadFailed = false;

        await new Promise<void>((resolve) => {
          resolvePendingPromiseRef.current = resolve;
          if (audio!.readyState >= 3) {
            resolve();
            return;
          }
          onCanPlay = () => resolve();
          onError = () => {
            console.warn("[GamePlay Init] Audio element failed to load Blob URL, falling back to standard audio streaming...");
            blobLoadFailed = true;
            resolve();
          };
          audio!.addEventListener("canplay", onCanPlay, { once: true });
          audio!.addEventListener("error", onError, { once: true });
          loadTimeoutRef.current = setTimeout(() => {
            if (audio!.readyState < 3) {
              console.warn("[GamePlay Init] Blob URL load timed out, falling back to standard audio streaming...");
              blobLoadFailed = true;
            }
            resolve();
          }, 5000); // 5s timeout fallback
        });
        resolvePendingPromiseRef.current = null;

        if (onCanPlay) audio!.removeEventListener("canplay", onCanPlay);
        if (onError) audio!.removeEventListener("error", onError);
        if (loadTimeoutRef.current) {
          clearTimeout(loadTimeoutRef.current);
          loadTimeoutRef.current = null;
        }

        if (blobLoadFailed) {
          if (audioObjectUrlRef.current) {
            try {
              URL.revokeObjectURL(audioObjectUrlRef.current);
            } catch {}
            audioObjectUrlRef.current = null;
          }
          fetchSuccess = false;
        }
      }

      if (!fetchSuccess && !cancelled) {
        // ── Fallback 1: Standard Audio load with CORS ──
        console.log("[GamePlay Init] Fallback: Standard Audio load with CORS");
        let loadFailed = false;
        audio = new Audio();
        audio.crossOrigin = "anonymous";
        audio.preload = "auto";
        audioRef.current = audio;

        const updateFallbackProgress = () => {
          if (!audio || !audio.duration || isNaN(audio.duration)) return;
          const buf = audio.buffered;
          if (buf.length) {
            const pct = Math.min(100, Math.round((buf.end(buf.length - 1) / audio.duration) * 100));
            setBufferPct(pct);
          }
        };

        onProgress = updateFallbackProgress;
        audio.addEventListener("progress", onProgress);
        audio.addEventListener("durationchange", updateFallbackProgress);
        audio.addEventListener("loadedmetadata", updateFallbackProgress);
        audio.addEventListener("canplay", updateFallbackProgress);
        
        progressPollRef.current = setInterval(updateFallbackProgress, 100);

        audio.src = targetAudioUrl;
        audio.load();

        await new Promise<void>((resolve) => {
          resolvePendingPromiseRef.current = resolve;
          if (audio!.readyState >= 3) {
            resolve();
            return;
          }
          onCanPlay = () => resolve();
          onError = () => {
            loadFailed = true;
            resolve();
          };
          audio!.addEventListener("canplay", onCanPlay, { once: true });
          audio!.addEventListener("error", onError, { once: true });
          loadTimeoutRef.current = setTimeout(() => {
            if (audio!.readyState < 3) {
              loadFailed = true;
            }
            resolve();
          }, 12000);
        });
        resolvePendingPromiseRef.current = null;

        if (progressPollRef.current) {
          clearInterval(progressPollRef.current);
          progressPollRef.current = null;
        }
        if (onCanPlay) audio!.removeEventListener("canplay", onCanPlay);
        if (onError) audio!.removeEventListener("error", onError);
        audio.removeEventListener("progress", onProgress);
        audio.removeEventListener("durationchange", updateFallbackProgress);
        audio.removeEventListener("loadedmetadata", updateFallbackProgress);
        audio.removeEventListener("canplay", updateFallbackProgress);
        if (loadTimeoutRef.current) {
          clearTimeout(loadTimeoutRef.current);
          loadTimeoutRef.current = null;
        }

        // ── Fallback 2: Standard Audio load without CORS ──
        if (loadFailed && !cancelled) {
          console.warn("[GamePlay Init] CORS fallback audio load failed. Retrying without CORS (Web Audio filters will be bypassed)...");
          loadFailed = false;
          audio = new Audio();
          audio.preload = "auto";
          audioRef.current = audio;

          const updateFallbackProgress2 = () => {
            if (!audio || !audio.duration || isNaN(audio.duration)) return;
            const buf = audio.buffered;
            if (buf.length) {
              const pct = Math.min(100, Math.round((buf.end(buf.length - 1) / audio.duration) * 100));
              setBufferPct(pct);
            }
          };

          onProgress = updateFallbackProgress2;
          audio.addEventListener("progress", onProgress);
          audio.addEventListener("durationchange", updateFallbackProgress2);
          audio.addEventListener("loadedmetadata", updateFallbackProgress2);
          audio.addEventListener("canplay", updateFallbackProgress2);

          progressPollRef.current = setInterval(updateFallbackProgress2, 100);

          audio.src = targetAudioUrl;
          audio.load();

          await new Promise<void>((resolve) => {
            resolvePendingPromiseRef.current = resolve;
            if (audio!.readyState >= 3) {
              resolve();
              return;
            }
            onCanPlay = () => resolve();
            onError = () => {
              loadFailed = true;
              resolve();
            };
            audio!.addEventListener("canplay", onCanPlay, { once: true });
            audio!.addEventListener("error", onError, { once: true });
            loadTimeoutRef.current = setTimeout(() => {
              if (audio!.readyState < 3) {
                loadFailed = true;
              }
              resolve();
            }, 12000);
          });
          resolvePendingPromiseRef.current = null;

          if (progressPollRef.current) {
            clearInterval(progressPollRef.current);
            progressPollRef.current = null;
          }
          if (onCanPlay) audio!.removeEventListener("canplay", onCanPlay);
          if (onError) audio!.removeEventListener("error", onError);
          audio.removeEventListener("progress", onProgress);
          audio.removeEventListener("durationchange", updateFallbackProgress2);
          audio.removeEventListener("loadedmetadata", updateFallbackProgress2);
          audio.removeEventListener("canplay", updateFallbackProgress2);
          if (loadTimeoutRef.current) {
            clearTimeout(loadTimeoutRef.current);
            loadTimeoutRef.current = null;
          }
        }

        if (loadFailed && !cancelled) {
          phaseRef.current = "loadError";
          setPhase("loadError");
          return;
        }
      }

      if (cancelled) return;

      // Sync real audio element duration with song.duration and re-stageify notes
      if (audio && audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration > 5) {
        const roundedAudioDuration = parseFloat(audio.duration.toFixed(1));
        if (songRef.current && Math.abs(songRef.current.duration - roundedAudioDuration) > 1.5) {
          console.log(`[Audio Duration Sync] Syncing song.duration from ${songRef.current.duration}s to real audio duration ${roundedAudioDuration}s`);
          songRef.current.duration = roundedAudioDuration;

          // Filter out notes exceeding real audio duration - 1.0s
          const filteredNotes = (songRef.current.notes || []).filter(n => n.time <= roundedAudioDuration - 1.0);

          // Re-stageify notes using exact real audio duration. Chart Master
          // charts are already placed against the real audio (stages on the
          // song's sections), so they keep their stages and are only trimmed.
          const isMasterChart = songRef.current.chartVersion === CHART_MASTER_VERSION || songRef.current.chartVersion === CHART_MASTER_DELUXE_VERSION;
          const { notes: restaged, stages } = isMasterChart
            ? {
                notes: filteredNotes,
                stages: (songRef.current.stages || []).map(st =>
                  st.stage === 5 ? { ...st, endTime: roundedAudioDuration } : st
                ),
              }
            : stageifyNotes(
                filteredNotes,
                roundedAudioDuration,
                songRef.current.bpm || 120,
                songRef.current.difficultyLevel || 5
              );
          songRef.current.notes = restaged;
          songRef.current.stages = stages;
          stageStartsRef.current = getStageStarts(songRef.current);

          // Refresh active notesRef
          notesRef.current = restaged.map(n => {
            const note = { ...n, lane: Math.min(n.lane, LANE_COUNT - 1) };
            if (note.stage !== undefined ? note.stage === 1 : note.time < stageStartsRef.current[1]) {
              if (isHoldNote(note) || (note.holdDuration && note.holdDuration > 0)) {
                note.type = 'tap';
                delete (note as any).holdDuration;
                delete (note as any).targetLane;
                delete (note as any).swipeDirection;
              }
            }
            return {
              note,
              hit: false,
              missed: false,
              holdActive: false,
              holdProgress: 0,
              currentLane: n.lane,
              originLane: n.lane,
              visualLane: n.lane,
            };
          });
          unresolvedNotesCountRef.current = notesRef.current.length;
          lastNoteTimeRef.current = notesRef.current.length > 0
            ? Math.max(...notesRef.current.map(ns => ns.note.time))
            : 0;
          noteWindowStartRef.current = 0;
        }
      }

      // ── Web Audio frequency-band routing (Init during fresh user gesture) ──
      // Lane 0 (A) → bass  · Lane 1 (S) → mids  · Lane 2 (D) → treble
      try {
        const isBlobUrl = audio.src.startsWith("blob:");
        if (!isBlobUrl && !audio.crossOrigin) {
          throw new Error("No-CORS audio fallback");
        }
        let actx = audioManager.getContext();
        if (!actx) {
          await audioManager.init();
          actx = audioManager.getContext();
        }
        if (!actx) {
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          try {
            actx = new AudioContextClass({ latencyHint: 'interactive' });
          } catch {
            actx = new AudioContextClass();
          }
        } else if (actx.state === 'suspended') {
          await actx.resume();
        }
        audioCtxRef.current = actx;
        const src = actx.createMediaElementSource(audio);
        audioSourceRef.current = src;

        const analyser = actx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        gameplayAnalyserRef.current = analyser;
        gameplayAnalyserDataRef.current = new Uint8Array(analyser.frequencyBinCount);

        // Master Limiter setup to prevent digital clipping (scratchy playback)
        const masterGainNode = actx.createGain();
        masterGainRef.current = masterGainNode;
        masterGainNode.gain.setValueAtTime(0.85, actx.currentTime);

        const compressor = actx.createDynamicsCompressor();
        masterCompressorRef.current = compressor;
        compressor.threshold.setValueAtTime(-1.0, actx.currentTime);
        compressor.knee.setValueAtTime(30, actx.currentTime);
        compressor.ratio.setValueAtTime(12, actx.currentTime);
        compressor.attack.setValueAtTime(0.003, actx.currentTime);
        compressor.release.setValueAtTime(0.08, actx.currentTime);

        masterGainNode.connect(compressor);
        compressor.connect(actx.destination);

        const bandDefs: { type: BiquadFilterType; freq: number; Q: number }[] =
          [
            { type: "lowpass", freq: 300, Q: 0.8 },
            { type: "bandpass", freq: 1200, Q: 0.7 },
            { type: "highpass", freq: 3200, Q: 0.8 },
          ];
        const filters: BiquadFilterNode[] = [];
        laneGainsRef.current = bandDefs.map(({ type, freq, Q }, idx) => {
          const f = actx.createBiquadFilter();
          f.type = type;
          f.frequency.value = freq;
          f.Q.value = Q;
          filters.push(f);
          const g = actx.createGain();
          g.gain.value = getTargetGainForLane(idx);
          src.connect(f);
          f.connect(g);
          g.connect(masterGainNode);
          return g;
        });
        audioFiltersRef.current = filters;
        laneSilenced.current = [false, false, false];
      } catch {
        // CORS or browser restriction — fall back to direct playback (no muting)
      }

      // ── Audio unlock (mobile autoplay policy) ─────────────────────────────
      // Browsers expire the "user gesture" freshness within ~1s. By the time
      // the 3-second countdown finishes, calling audio.play() cold will throw
      // NotAllowedError on iOS/Safari. Warm up the element NOW (still close
      // to the navigation gesture) with a silent play→pause so the element is
      // already "unlocked" when we call play() for real after the countdown.
      try {
        await audio!.play();
        audio!.pause();
        audio!.currentTime = 0;
      } catch {
        // Warm-up blocked; we'll try to play for real after countdown and
        // surface a TAP TO START recovery screen if it fails again.
      }
      if (cancelled) return;

      // ── Back from SIGNAL SIEGE: pick the transmission up where it stopped ──
      playbackStartRef.current = 0;
      const resume = warpResumeRef.current;
      if (resume && resume.time < (audio.duration || Infinity)) {
        gsRef.current = { ...resume.gs };
        setDisplayGs({ ...resume.gs });
        missCountRef.current = resume.missCount;
        setMissCount(resume.missCount);
        continueUsedRef.current = resume.continuesUsed;
        shieldChargesRef.current = resume.shieldCharges;
        if (resume.powerUp) {
          puRef.current = { ...(resume.powerUp as unknown as PUState), triggered: new Set(resume.powerUp.triggered) };
        }
        if (Array.isArray(resume.telemetry)) {
          recordedTelemetryRef.current = resume.telemetry as typeof recordedTelemetryRef.current;
        }
        playbackStartRef.current = Math.max(0, resume.time - WARP_RESUME_LEAD_IN);
        // Notes judged before the warp stay judged. Unjudged notes inside the
        // lead-in (a hold or late window the warp cut off) come back playable;
        // anything older than that is dropped.
        const judged = new Set(resume.resolvedNotes ?? []);
        let resolved = 0;
        for (const ns of notesRef.current) {
          if (judged.has(noteKey(ns.note)) || ns.note.time < playbackStartRef.current) {
            ns.hit = true;
            resolved++;
          }
        }
        unresolvedNotesCountRef.current = Math.max(0, notesRef.current.length - resolved);
        noteWindowStartRef.current = 0;
        try {
          audio.currentTime = playbackStartRef.current;
        } catch { /* seek applied again before play */ }
      }

      resetPuDisplayDOM();
      if (stingerTimeout1Ref.current) clearTimeout(stingerTimeout1Ref.current);
      if (stingerTimeout2Ref.current) clearTimeout(stingerTimeout2Ref.current);
      lastDetectedStageRef.current = 1;
      setCurrentStage(1);
      setStageStingerNumber(null);

      // ── Canvas dimension safety net & initial setup ────────────────────────
      {
        const c = canvasRef.current;
        const w = canvasWrapperRef.current;
        if (c && w && w.clientWidth > 0 && w.clientHeight > 0) {
          const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
          const targetWidth = Math.max(320, Math.floor(w.clientWidth * dpr));
          const targetHeight = Math.max(240, Math.floor(w.clientHeight * dpr));
          if (c.width !== targetWidth || c.height !== targetHeight) {
            c.width = targetWidth;
            c.height = targetHeight;
            c.style.width = `${w.clientWidth}px`;
            c.style.height = `${w.clientHeight}px`;
            const ctx = c.getContext("2d");
            if (ctx) {
              ctx.resetTransform();
              ctx.scale(dpr, dpr);
            }
          }
          // Pre-render static track surface offscreen cache
          const diffLevel = songRef.current?.difficultyLevel ?? 5;
          disposeCanvas(offscreenCanvasRef.current);
          offscreenCanvasRef.current = prerenderStaticTrack(
            w.clientWidth,
            w.clientHeight,
            dpr,
            diffLevel,
            laneColorsRef.current,
            optsRef.current.gameTrack
          );
        }
      }

      // START HIGHWAY CANVAS ROLLING IMMEDIATELY
      phaseRef.current = "countdown";
      setPhase("countdown");
      rafRef.current = requestAnimationFrame(() => drawRef.current?.());

      // Mint a time-bound run token for this run. The score submission
      // must present it, which defeats blind replay of captured submits.
      // Fire-and-forget: a missing token just means the submit step may
      // mint a fresh one as fallback (see GameResults).
      requestRunToken(songId)
        .then(({ token }) => {
          if (token) {
            try {
              sessionStorage.setItem(`run_token_${songId}`, token);
            } catch { /* storage unavailable */ }
          }
        })
        .catch(() => { /* guests/offline: no token, no submit */ });

      // Initial Enter Game Sound FX
      audioManager.playSfx('select_start_song', 0.85);

      // ── INTRO STINGER SEQUENCE: 2: TRANSMISSION INCOMING -> 1: ARE YOU READY??! -> 0: GO! ──
      let count = 2;
      setCountdown(count);
      audioManager.playSfx('countdown', 0.9);
      haptics.mediumTap();

      await new Promise<void>((resolve) => {
        resolvePendingPromiseRef.current = resolve;
        countdownIntervalRef.current = setInterval(() => {
          count--;
          if (count > 0) {
            setCountdown(count);
            audioManager.playSfx('countdown', 0.9);
            haptics.mediumTap();
          } else {
            if (countdownIntervalRef.current) {
              clearInterval(countdownIntervalRef.current);
              countdownIntervalRef.current = null;
            }
            setCountdown(0); // "GO!"
            audioManager.playSfx('select_start_song', 1.0);
            haptics.heavyTap();
            countdownTimeoutRef.current = setTimeout(() => {
              countdownTimeoutRef.current = null;
              resolve();
            }, 600);
          }
        }, 1150);
      });
      resolvePendingPromiseRef.current = null;
      if (cancelled) return;

      phaseRef.current = "playing";
      setPhase("playing");

      if (isExportVideoRef.current && canvasRef.current) {
        try {
          setIsRecordingVideo(true);
          setIsExportModalOpen(true);
          recordedChunksRef.current = [];
          
          const canvasStream = canvasRef.current.captureStream(60);
          let combinedStream = canvasStream;
          
          if (audioCtxRef.current && audioCtxRef.current.destination) {
            const dest = audioCtxRef.current.createMediaStreamDestination();
            let connected = false;
            if (masterGainRef.current) {
              try { masterGainRef.current.connect(dest); connected = true; } catch {}
            }
            if (!connected && audioSourceRef.current) {
              try { audioSourceRef.current.connect(dest); connected = true; } catch {}
            }
            const audioTracks = dest.stream.getAudioTracks();
            if (audioTracks.length > 0) {
              combinedStream = new MediaStream([
                ...canvasStream.getVideoTracks(),
                audioTracks[0]
              ]);
            }
          }

          let mimeType = 'video/mp4;codecs=avc1,aac';
          if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/webm;codecs=vp9,opus';
          }
          if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/webm';
          }
          setVideoMimeType(mimeType);

          const recorder = new MediaRecorder(combinedStream, { mimeType });
          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
              recordedChunksRef.current.push(e.data);
            }
          };
          recorder.onstop = () => {
            const blob = new Blob(recordedChunksRef.current, { type: mimeType });
            const url = URL.createObjectURL(blob);
            setVideoBlob(blob);
            setVideoUrl(url);
            setIsRecordingVideo(false);
          };
          recorder.start(100);
          mediaRecorderRef.current = recorder;
        } catch (recErr) {
          console.error('[Video Export] Failed to start MediaRecorder:', recErr);
        }
      }

      if (playbackStartRef.current > 0 && Math.abs(audio.currentTime - playbackStartRef.current) > 0.25) {
        audio.currentTime = playbackStartRef.current;
      }
      await audio.play();

      // Check if AudioContext is suspended after play, indicating it got blocked during countdown
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        console.warn("[GamePlay Init] AudioContext is suspended after play, triggering tap-to-start recovery");
        phaseRef.current = "audioError";
        setPhase("audioError");
        cancelAnimationFrame(rafRef.current);
        audio.pause();
      }
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          console.warn("[GamePlay Init] Autoplay blocked by browser policy. Displaying Tap to Start overlay.");
          phaseRef.current = "audioError";
          setPhase("audioError");
          cancelAnimationFrame(rafRef.current);
          if (audioRef.current) audioRef.current.pause();
        } else {
          console.error("[GamePlay Init Error] Caught exception in init:", err);
          throw err;
        }
      }
    };

    init().catch(() => {
      if (!cancelled) {
        // audio.play() most commonly fails due to the browser's autoplay policy
        // (gesture freshness expired). Instead of silently navigating away,
        // surface a TAP TO START recovery screen — tapping is a fresh gesture
        // that will successfully unlock audio.play().
        phaseRef.current = "audioError";
        setPhase("audioError");
      }
    });
    return () => {
      cancelled = true;
      phaseRef.current = "unmounted";
      laneSilenced.current = [false, false, false];
      // Reset GameSense state on unmount
      gameSenseService.sendPowerup(0);
      gameSenseService.stopHeartbeat();
      cancelAnimationFrame(rafRef.current);
      if (resolvePendingPromiseRef.current) {
        resolvePendingPromiseRef.current();
        resolvePendingPromiseRef.current = null;
      }
      if (audio) {
        audio.pause();
        if (onProgress) audio.removeEventListener("progress", onProgress);
        if (onCanPlay) audio.removeEventListener("canplay", onCanPlay);
        if (onError) audio.removeEventListener("error", onError);
        audio.src = "";
        audio.removeAttribute("src");
        try { audio.load(); } catch {}
      }
      audioRef.current = null;
      if (audioObjectUrlRef.current) {
        try {
          URL.revokeObjectURL(audioObjectUrlRef.current);
        } catch {}
        audioObjectUrlRef.current = null;
      }
      laneRestoreTimers.current.forEach(clearTimeout);

      // Clean up direct DOM judgment overlays to avoid memory retention & orphan timers
      if (judgmentBannerRef.current) judgmentBannerRef.current.innerHTML = '';
      if (judgmentOverlayRef.current) judgmentOverlayRef.current.innerHTML = '';
      if (judgmentStreamRef.current) judgmentStreamRef.current.innerHTML = '';

      if (continueTimeoutRef.current) {
        clearTimeout(continueTimeoutRef.current);
        continueTimeoutRef.current = null;
      }
      if (finishGameTimeoutRef.current) {
        clearTimeout(finishGameTimeoutRef.current);
        finishGameTimeoutRef.current = null;
      }
      if (abandonTimeoutRef.current) {
        clearTimeout(abandonTimeoutRef.current);
        abandonTimeoutRef.current = null;
      }

      if (stingerTimeout1Ref.current) {
        clearTimeout(stingerTimeout1Ref.current);
        stingerTimeout1Ref.current = null;
      }
      if (stingerTimeout2Ref.current) {
        clearTimeout(stingerTimeout2Ref.current);
        stingerTimeout2Ref.current = null;
      }

      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
      }
      if (countdownTimeoutRef.current) {
        clearTimeout(countdownTimeoutRef.current);
        countdownTimeoutRef.current = null;
      }
      if (progressPollRef.current) {
        clearInterval(progressPollRef.current);
        progressPollRef.current = null;
      }
      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }

      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
        mediaRecorderRef.current = null;
      }

      // Disconnect Web Audio nodes to prevent memory retention
      if (audioSourceRef.current) {
        try { audioSourceRef.current.disconnect(); } catch {}
        audioSourceRef.current = null;
      }
      if (audioFiltersRef.current) {
        audioFiltersRef.current.forEach(f => {
          try { f.disconnect(); } catch {}
        });
        audioFiltersRef.current = [];
      }
      if (laneGainsRef.current) {
        laneGainsRef.current.forEach(gain => {
          try { gain.disconnect(); } catch {}
        });
        laneGainsRef.current = [];
      }
      if (masterGainRef.current) {
        try { masterGainRef.current.disconnect(); } catch {}
        masterGainRef.current = null;
      }
      if (masterCompressorRef.current) {
        try { masterCompressorRef.current.disconnect(); } catch {}
        masterCompressorRef.current = null;
      }
      if (gameplayAnalyserRef.current) {
        try { gameplayAnalyserRef.current.disconnect(); } catch {}
        gameplayAnalyserRef.current = null;
      }
      gameplayAnalyserDataRef.current = null;

      if (audioCtxRef.current) {
        if (audioCtxRef.current !== audioManager.getContext()) {
          try { audioCtxRef.current.close(); } catch {}
        }
        audioCtxRef.current = null;
      }
      laneSilenced.current = [false, false, false];

      // Clean up canvas bitmaps, particles, telemetry and image caches to release GPU/system memory
      coverImgRef.current = null;
      if (coverBlurRef.current) {
        disposeCanvas(coverBlurRef.current);
        coverBlurRef.current = null;
      }
      scanPatternRef.current = null;
      if (offscreenCanvasRef.current) {
        disposeCanvas(offscreenCanvasRef.current);
        offscreenCanvasRef.current = null;
      }
      if (slideshowSlidesRef.current) {
        slideshowSlidesRef.current.forEach(s => {
          disposeCanvas(s?.canvas);
        });
        slideshowSlidesRef.current = [];
      }
      // PERF: Use .length = 0 to reuse existing arrays instead of creating new ones for GC
      gameplaySlideshowFloatersRef.current.length = 0;
      noteTrailsRef.current.length = 0;
      notesRef.current.length = 0;
      unresolvedNotesCountRef.current = 0;
      noteWindowStartRef.current = 0;
      lastNoteTimeRef.current = 0;
      jRef.current.length = 0;
      hitFxRef.current.length = 0;
      milestoneFxRef.current.length = 0;
      ambientParticlesRef.current.length = 0;
      tunnelParticlesRef.current.length = 0;
      recordedTelemetryRef.current.length = 0;
      ghostTelemetryRef.current = null;
      ghostJudgmentsRef.current.length = 0;
      keysDownRef.current.clear();
      touchStartPos.current = {};
      isAudioClockCalibratedRef.current = false;
      audioManager.stopAllHoldTones();
      healingGaugeRef.current = 0;
      healingHealedFlashMsRef.current = 0;
      healingActiveHoldLaneRef.current = null;
    };
  }, [songId, setLocation, retryCount]);

  // ── render ──
  const gs = displayGs;
  // HUD colours follow the lane colours in play: the cover art's, or the player's own.
  const art = hudArt(laneColorsRef.current);
  const song = songRef.current;
  const comboColor =
    gs.combo < 10
      ? "#888"
      : gs.combo < 20
        ? opts.laneColors[2]
        : gs.combo < 40
          ? "#E5B800"
          : gs.combo < 60
            ? "#FF1493"
            : "#39FF14";

  const doPause = useCallback(() => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return;
    pausedRef.current = true;
    setPaused(true);
    setDisplayGs({ ...gsRef.current });
    audioManager.stopAllHoldTones();
    audioRef.current?.pause();
    audioManager.playSfx('pause', 0.5);
    resetAllLanes();

    // Log pause telemetry event
    logAnalyticsEvent('game_pause', {
      songId: songId,
      score: gsRef.current.score,
      elapsedTime: Number((audioRef.current?.currentTime || 0).toFixed(2))
    });
  }, [resetAllLanes, songId]);

  const doResume = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    setPaused(false);
    audioManager.playSfx('pause_2', 0.6);

    const nowWall = performance.now();
    lastFrameTimeRef.current = nowWall;
    lastAudioCurrentTimeRef.current = audioRef.current?.currentTime ?? 0;
    lastAudioWallTimeRef.current = nowWall;
    isAudioClockCalibratedRef.current = false;

    if (phaseRef.current === 'playing') {
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      audioRef.current?.play().catch(() => {});
      // Restart the loop safely without duplicating RAF handles
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      rafRef.current = requestAnimationFrame(() => drawRef.current?.());
    }

    // Log resume telemetry event
    logAnalyticsEvent('game_resume', {
      songId: songId
    });
  }, [songId]);

  // Auto-pause on blur
  useEffect(() => {
    const onBlur = () => { 
      if (phaseRef.current === 'playing') doPause(); 
      resetAllLanes();
    };
    window.addEventListener('blur', onBlur);
    // Playgama: platform pause, ads and hidden tabs pause the run.
    window.addEventListener(PLATFORM_PAUSE_EVENT, onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener(PLATFORM_PAUSE_EVENT, onBlur);
    };
  }, [doPause, resetAllLanes]);

  useEffect(() => {
    if (phase === 'playing') {
      sendGameplayMessage('gameplay_started');
      if (!funnelRef.current.playWall) funnelRef.current.playWall = Date.now();
    }
  }, [phase]);

  useEffect(() => {
    if (!paused) setAlbumOpen(false);
  }, [paused]);

  // Handle manual keyboard pause (Escape), POV switcher (V), and Continue (Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const p = phaseRef.current;
      if (p === 'playing') {
        if (e.key === 'v' || e.key === 'V') {
          if (isPovUnlocked) {
            cyclePovMode();
          }
          return;
        }
        if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
          // The album (opened from pause) closes itself on Escape.
          if (albumOpenRef.current) return;
          const isModalOpen = useVaultStore.getState().optionsModalOpen;
          if (isModalOpen) {
            useVaultStore.getState().setOptionsModalOpen(false);
            return;
          }
          if (pausedRef.current) doResume();
          else doPause();
        }
      } else if (p === 'continue') {
        if (e.key === 'Enter') {
          doReturn();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doPause, doResume, doReturn, cyclePovMode]);

  const { perfectPlus: pp = 0, perfects: pfp = 0, goods: gd = 0, misses: ms = 0 } = displayGs;
  const tot = pp + pfp + gd + ms;
  const acc = tot > 0 ? ((pp + pfp * 0.9 + gd * 0.5) / tot) * 100 : 0;
  const curMedal =
    acc >= 93
      ? "PLATINUM"
      : acc >= 80
        ? "GOLD"
        : acc >= 60
          ? "SILVER"
          : acc >= 40
            ? "BRONZE"
            : "NONE";

  const MEDAL_STYLES: Record<string, { main: string; glow: string; text: string; bg: string }> = {
    NONE: {
      main: "rgba(168, 85, 247, 0.45)",
      glow: "rgba(168, 85, 247, 0.35)",
      text: "text-purple-400",
      bg: "rgba(168, 85, 247, 0.08)"
    },
    BRONZE: {
      main: "#CD7F32",
      glow: "rgba(205, 127, 50, 0.75)",
      text: "text-[rgb(205,127,50)]",
      bg: "rgba(205, 127, 50, 0.15)"
    },
    SILVER: {
      main: "#C0C0C0",
      glow: "rgba(192, 192, 192, 0.75)",
      text: "text-[rgb(192,192,192)]",
      bg: "rgba(192, 192, 192, 0.15)"
    },
    GOLD: {
      main: "#FFD700",
      glow: "rgba(255, 215, 0, 0.95)",
      text: "text-[rgb(255,215,0)] font-black",
      bg: "rgba(255, 215, 0, 0.2)"
    },
    PLATINUM: {
      main: "#E0E0FF",
      glow: "rgba(224, 224, 255, 0.95)",
      text: "text-[rgb(224,224,255)] font-black",
      bg: "rgba(224, 224, 255, 0.25)"
    }
  };
  const medalStyle = MEDAL_STYLES[curMedal] || MEDAL_STYLES.NONE;

  return (
    <div
      className="fixed inset-0 flex justify-center overflow-hidden"
      style={{ background: "#0c0c14" }}
    >
      {/* ── POV TOAST NOTIFICATION OVERLAY ── */}
      <AnimatePresence>
        {isPovUnlocked && povToast && Date.now() - povToast.time < 1800 && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -15, scale: 0.95 }}
            className="absolute top-20 left-1/2 -translate-x-1/2 z-50 px-5 py-2 rounded-full border border-[#00E5FF]/40 bg-black/80 backdrop-blur-xl shadow-[0_0_24px_rgba(0,229,255,0.4)] flex items-center gap-3 pointer-events-none"
          >
            <div className="w-2 h-2 rounded-full bg-[#00E5FF] animate-ping" />
            <span className="font-mono text-xs font-black tracking-widest text-white uppercase">
              CAMERA PERSPECTIVE: <span className="text-[#00E5FF]">{povToast.mode}</span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── POV SWITCH & LOCK BUTTONS (Bottom Right next to Pause) ── */}
      {isPovUnlocked && phase === "playing" && !paused && (
        <div className="absolute bottom-6 right-20 z-50 flex items-center gap-1.5">
          <button
            onClick={togglePovLock}
            className={`h-12 px-3 flex items-center gap-1.5 rounded-full border-2 transition-all cursor-pointer shadow-lg backdrop-blur-md font-mono text-xs ${
              isPovLocked
                ? 'bg-[#FF3800]/25 border-[#FF3800] text-[#FF3800] shadow-[0_0_16px_rgba(255,56,0,0.4)] scale-105'
                : 'bg-black/60 border-white/20 text-white/60 hover:text-white hover:border-white/40'
            }`}
            title={isPovLocked ? "POV Perspective Locked (Auto-Stage Camera Shifts Disabled)" : "Lock Current POV Perspective Camera"}
          >
            <span className="text-sm">{isPovLocked ? '🔒' : '🔓'}</span>
            <span className="font-black text-[9px] uppercase tracking-wider hidden md:inline-block">
              {isPovLocked ? 'LOCKED' : 'LOCK'}
            </span>
          </button>

          <button
            onClick={cyclePovMode}
            className="px-3.5 h-12 flex items-center gap-2 rounded-full glass-panel border-2 border-white/20 hover:scale-105 active:scale-95 transition-all cursor-pointer group text-white font-mono text-xs shadow-lg bg-black/60 backdrop-blur-md"
            title="Toggle POV Perspective Camera Mode (Hotkey: V)"
          >
            <span className="text-base">
              {POV_CONFIGS[activePovMode]?.icon || '📐'}
            </span>
            <span className="font-black text-[10px] uppercase tracking-wider hidden sm:inline-block">
              {POV_CONFIGS[activePovMode]?.short || activePovMode.toUpperCase()}
            </span>
            <span className="text-[8px] font-black text-white/80 bg-white/10 px-1.5 py-0.5 rounded font-mono border border-white/10">V</span>
          </button>

          {isArchetypeDevModeEnabled() && (
            <button
              onClick={cycleArchetype}
              className="px-3.5 h-12 flex items-center gap-1.5 rounded-full glass-panel border-2 border-purple-500/50 hover:scale-105 active:scale-95 transition-all cursor-pointer group text-white font-mono text-xs shadow-lg bg-black/70 backdrop-blur-md"
              title="DEV MODE: Cycle Track Geometry Archetype"
            >
              <span className="text-[9px] font-black bg-purple-500/40 text-purple-200 px-1.5 py-0.5 rounded border border-purple-400/50">DEV</span>
              <span className="font-black text-[9px] uppercase tracking-wider hidden sm:inline-block text-purple-200">
                {ARCHETYPE_METAS[activeArchetype]?.name || 'CYBER TUNNEL'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* ── PAUSE BUTTON (Bottom Right) ── */}
      {phase === "playing" && !paused && (
        <button
          onClick={doPause}
          className="absolute bottom-6 right-6 z-50 w-12 h-12 flex items-center justify-center rounded-full glass-panel border-2 border-white/20 hover:scale-110 active:scale-95 transition-all group"
          title="Pause (Esc)"
        >
          <div className="flex gap-1">
            <div className="w-1.5 h-4 bg-white/80 group-hover:bg-white rounded-full transition-colors" />
            <div className="w-1.5 h-4 bg-white/80 group-hover:bg-white rounded-full transition-colors" />
          </div>
        </button>
      )}

      {/* ── PAUSE OVERLAY ── (hidden while the album is open over it; the album sits lower in the stack) */}
      {paused && !albumOpen && (
        <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-md animate-in fade-in duration-300">
          <div className="glass-panel p-8 max-w-sm w-full mx-4 text-center border-t-2 border-white/20 shadow-2xl">
            <div className="font-mono font-bold text-xs tracking-[0.5em] text-white/30 mb-6 uppercase">
              {t('TRANSMISSION SUSPENDED')}
            </div>
            <h2 className="font-mono font-bold text-4xl text-white mb-8 tracking-tighter">{t('PAUSED')}</h2>
            
            <div className="flex flex-col gap-3.5">
              <button
                onClick={doResume}
                className="w-full py-3.5 font-mono font-bold text-sm tracking-[0.3em] bg-[#F2F0E8] text-[#080808] rounded-lg hover:scale-[1.02] active:scale-95 transition-all shadow-lg cursor-pointer"
              >
                {t('RESUME TRANSMISSION')}
              </button>
              
              <button
                onClick={() => {
                  audioManager.playSfx('menu_confirm', 0.15);
                  useVaultStore.getState().setOptionsModalOpen(true);
                }}
                className="w-full py-3.5 font-mono font-bold text-xs tracking-[0.2em] bg-white/5 text-white/80 border border-white/10 rounded-lg hover:bg-white/10 hover:text-white transition-all cursor-pointer"
              >
                {t('⚙ SETTINGS & OPTIONS')}
              </button>
              
              {ALBUM_ON && !isTutorial && (
                <button
                  onClick={() => {
                    audioManager.playSfx('menu_confirm', 0.15);
                    setAlbumOpen(true);
                  }}
                  className="w-full py-3.5 font-mono font-bold text-xs tracking-[0.2em] bg-white/5 text-white/80 border border-white/10 rounded-lg hover:bg-white/10 hover:text-white transition-all cursor-pointer"
                >
                  {t('▤ CHAPTER ALBUM')}
                </button>
              )}

              <button
                onClick={doAbandon}
                className="w-full py-3.5 font-mono font-bold text-xs tracking-[0.2em] bg-white/5 text-white/60 border border-white/10 rounded-lg hover:bg-white/10 hover:text-white transition-all cursor-pointer"
              >
                {t('ABORT MISSION')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Chapter Album from the pause menu (album builds), never over live notes ── */}
      {ALBUM_ON && paused && albumOpen && (
        <div className="absolute inset-0 z-[110]">
          <MonthAlbum from="pause" onClose={() => setAlbumOpen(false)} />
        </div>
      )}

      {/* ── Monthly build, first run: in-song control tips ── */}
      {PLAYGAMA_MONTH > 0 && runModeState === 'intro' && (phase === 'playing' || phase === 'countdown') && !paused && (
        <IntroCoach
          getT={getT}
          notes={coachNotes}
          hits={coachHits}
          laneKeys={laneKeysRef}
          modality={lastInputModalityRef}
          gamepad={gamepadConnectedRef}
        />
      )}

      {/* ── INTERACTIVE CURRICULUM TUTORIAL OVERLAY ── */}
      {activeTutorial && (
        <TutorialOverlay
          currentStep={TUTORIAL_STEPS[tutStepIndex]}
          stepIndex={tutStepIndex}
          totalSteps={TUTORIAL_STEPS.length}
          successCount={tutSuccessCount}
          requiredSuccesses={REQUIRED_SUCCESSES_PER_STEP}
          chancesLeft={tutChancesLeft}
          maxChances={3}
          lastHitResult={tutLastHitResult}
          showRewindModal={tutShowRewindModal}
          showHealthModal={tutShowHealthModal}
          stage1Cleared={tutStage1Cleared}
          onDismissRewindModal={handleDismissRewindModal}
          onDismissHealthModal={handleDismissHealthModal}
        />
      )}
      {/* Dynamic gameplay background system */}
      {(() => {
        const bg = opts.gameBackground || 'cover_blur';
        if (bg === 'sacred_visualizer') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-[#050403]" />
          );
        }
        if (bg === 'neon_grid') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-neon-grid-container">
              <div className="bg-neon-grid-sun" />
              <div className="bg-neon-grid-grid" />
              <div className="bg-neon-grid-horizon" />
            </div>
          );
        }
        if (bg === 'cyber_streets') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-cyber-streets-container">
              <div className="cyber-streets-grille" />
              {MATRIX_COLUMNS.map((col, i) => (
                <div
                  key={i}
                  className="matrix-rain font-mono leading-tight whitespace-pre text-center"
                  style={{
                    left: col.left,
                    animationDelay: col.delay,
                    animationDuration: col.duration,
                    opacity: col.opacity,
                    fontSize: col.fontSize,
                  }}
                >
                  <span className="matrix-char-head" style={{ color: '#fff', textShadow: '0 0 8px #fff, 0 0 15px #39FF14' }}>
                    {col.headChar}
                  </span>
                  {'\n'}
                  <span className="matrix-char">
                    {col.bodyText}
                  </span>
                </div>
              ))}
            </div>
          );
        }
        if (bg === 'space_nebula') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-space-nebula-container">
              <div className="space-stars space-stars-back" />
              <div className="space-stars space-stars-mid" />
              <div className="space-stars space-stars-front" />
              <div className="space-nebula-cloud1" />
              <div className="space-nebula-cloud2" />
              <div className="space-nebula-cloud3" />
            </div>
          );
        }
        if (bg === 'glitch_matrix') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-glitch-matrix-container">
              <div className="glitch-grid" />
              <div className="glitch-static" />
              
              <div className="glitch-hud glitch-hud-top-left font-mono">
                SYS_STATUS: COMPROMISED<br />
                BITRATE_STREAM: [14.2 KB/S]<br />
                DECODING: SEC_92B...
              </div>
              <div className="glitch-hud glitch-hud-bottom-right font-mono text-right">
                VAULT_DOOR: STAGE_UNLOCKED<br />
                INTEGRITY_PIM: 99.98%
              </div>
              
              <div className="glitch-bar1" />
              <div className="glitch-bar2" />
              <div className="glitch-flash-overlay" />
            </div>
          );
        }
        if (bg === 'sunset_skyline') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-sunset-skyline-container">
              <div className="sunset-sun" />
              <div className="sunset-city-grid" />
              <div className="sunset-mountains" />
              <div className="sunset-horizon" />
            </div>
          );
        }
        if (bg === 'gold_record') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-gold-record-container">
              <div className="gold-record-vinyl" />
              <div className="gold-record-grooves" />
              <div className="gold-record-spindle" />
              <div className="gold-record-waves" />
            </div>
          );
        }
        if (bg === 'cyber_cityscape') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-cyber-cityscape-container">
              <div className="cityscape-stars" />
              <div className="cityscape-buildings" />
              <div className="cityscape-holograms">
                <div className="holo-billboard holo-ad1">PIM_NET</div>
                <div className="holo-billboard holo-ad2">VAULT_ACTIVE</div>
              </div>
            </div>
          );
        }
        if (bg === 'toxic_hazard') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-toxic-hazard-container">
              <div className="toxic-grid-mesh" />
              <div className="toxic-hazard-stripes" />
              <div className="toxic-pulses">
                <div className="toxic-pulse pulse1" />
                <div className="toxic-pulse pulse2" />
              </div>
              <div className="toxic-alert-text font-mono">
                HAZARD LEVEL: CRITICAL // RADIATION LEVEL: HIGH // COOLANT LEAK DETECTED
              </div>
            </div>
          );
        }
        if (bg === 'prismatic_aurora') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-prismatic-aurora-container">
              <div className="aurora-wave wave-1" />
              <div className="aurora-wave wave-2" />
              <div className="aurora-wave wave-3" />
              <div className="aurora-stars" />
            </div>
          );
        }
        if (bg === 'hyperdrive_warp') {
          return (
            <div className="absolute inset-0 overflow-hidden pointer-events-none bg-hyperdrive-warp-container">
              <div className="warp-core" />
              {Array.from({ length: 24 }).map((_, i) => {
                const delay = `${(i * 0.15) % 3.6}s`;
                const duration = `${1.2 + (i % 3) * 0.6}s`;
                const rotation = `${i * 15}deg`;
                const opacity = 0.35 + (i % 4) * 0.15;
                return (
                  <div
                    key={i}
                    className="warp-star-streak"
                    style={{
                      '--rotation': rotation,
                      animationDelay: delay,
                      animationDuration: duration,
                      opacity,
                    } as React.CSSProperties}
                  />
                );
              })}
            </div>
          );
        }
        if (bg === 'living_vault') {
          const fragments = useVaultStore.getState().fragments[songId] ?? 0;
          const fragmentProgress = Math.min(fragments, 10) / 10;
          const isCrystallized = fragments >= 10;
          const pulseSpeed = Math.max(0.18, 1.2 - Math.min(gs.combo, 100) * 0.0102);
          const pct = (gs.progress || 0) * 100;

          return (
            <div
              className={`absolute inset-0 overflow-hidden pointer-events-none bg-living-vault-container ${
                gs.combo >= 100 ? "combo-reactor-active" :
                gs.combo >= 50 ? "combo-reactor-level2" :
                gs.combo >= 20 ? "combo-reactor-level1" : "combo-reactor-dormant"
              }`}
              style={{
                '--combo-intensity': Math.min(gs.combo, 100) / 100,
                '--fragment-progress': fragmentProgress,
                '--pulse-speed': `${pulseSpeed}s`,
              } as React.CSSProperties}
            >
              {/* Parallax Server Hall / Corridor grid elements */}
              <div className="vault-corridor-grid" />
              <div className="vault-corridor-glow" />

              {/* Pulsing energy cables */}
              <div className="vault-cable cable-left" />
              <div className="vault-cable cable-right" />
              <div className="vault-cable cable-top" />

              {/* Shifting Neural Pathways (Hydraulic Doors) */}
              <div className={`hydraulic-door door-wing-a ${pct >= 50 ? 'door-open' : ''}`}>
                <div className="door-panel-left border-r border-[#FF5500]/30" />
                <div className="door-panel-right border-l border-[#FF5500]/30" />
                <div className="door-lock font-mono">WING A [SECURE]</div>
              </div>

              <div className={`hydraulic-door door-wing-b ${pct >= 75 ? 'door-open' : ''}`}>
                <div className="door-panel-left border-r border-[#FF5500]/30" />
                <div className="door-panel-right border-l border-[#FF5500]/30" />
                <div className="door-lock font-mono">WING B [ENCRYPTED]</div>
              </div>

              <div className={`hydraulic-door door-wing-c ${pct >= 90 ? 'door-open' : ''}`}>
                <div className="door-panel-left border-r border-[#FF8800]/40" />
                <div className="door-panel-right border-l border-[#FF8800]/40" />
                <div className="door-lock font-mono">CORE CHAMBER</div>
              </div>

              {/* Glitching/Assembling Card Shards in the center */}
              <div className="vault-shard-assembler">
                <div className="vault-card-silhouette" />

                {/* Shard 1 to 6 - positions transition toward the center as fragments increment */}
                {Array.from({ length: 6 }).map((_, i) => {
                  const baseAngle = (i * 360) / 6;
                  const angleRad = (baseAngle * Math.PI) / 180;
                  // Random direction vector for scatter
                  const scatterX = Math.cos(angleRad) * 140;
                  const scatterY = Math.sin(angleRad) * 90;
                  const rotation = baseAngle + 15;

                  return (
                    <div
                      key={i}
                      className={`card-shard shard-${i} ${isCrystallized ? 'crystallized' : 'glitching'}`}
                      style={{
                        transform: `translate(
                          calc(${scatterX}px * (1 - var(--fragment-progress))),
                          calc(${scatterY}px * (1 - var(--fragment-progress)))
                        ) rotate(
                          calc(${rotation}deg * (1 - var(--fragment-progress)))
                        ) scale(
                          calc(0.7 + (var(--fragment-progress) * 0.3))
                        )`,
                        opacity: isCrystallized ? 1 : 0.4 + (fragmentProgress * 0.5) + (Math.random() * 0.1),
                      }}
                    />
                  );
                })}

                {/* Solid Card Overlay representing Crystallization at 10/10 */}
                {isCrystallized && (
                  <div className="vault-solid-crystallized-card flex items-center justify-center font-mono">
                    <div className="glowing-card-accent animate-pulse" />
                    <span className="text-[10px] text-[#ff5500] font-bold tracking-[0.2em]">{song?.title?.toUpperCase()}</span>
                  </div>
                )}
              </div>

              {/* Living Vault Cyber HUD Overlays */}
              <div className="vault-hud-status top-left font-mono">
                SYS_LOC: COGNITIVE_VAULT_CORRIDOR<br />
                DEC_FRAGMENTS: {fragments} / 10 <span className={isCrystallized ? "text-[#39FF14]" : "text-[#FF8800]"}>
                  {isCrystallized ? "[CRYSTALLIZED]" : `[DECRYPTING_${Math.round(fragmentProgress * 100)}%]`}
                </span>
              </div>

              <div className="vault-hud-status bottom-left font-mono">
                COMBO REACTOR: {gs.combo >= 100 ? "POWER_GRID_ACTIVE" : gs.combo >= 50 ? "ENERGY_SURGE" : gs.combo >= 20 ? "SYS_AWAKE" : "DORMANT"}<br />
                PULSE_FREQUENCY: {(1 / pulseSpeed).toFixed(1)}Hz
              </div>

              <div className="vault-hud-status top-right font-mono text-right">
                WING_A (50%): {pct >= 50 ? "BYPASSED" : "SEALED"}<br />
                WING_B (75%): {pct >= 75 ? "BYPASSED" : "SEALED"}<br />
                CORE_CHAMBER (90%): {pct >= 90 ? "BYPASSED" : "SEALED"}
              </div>
            </div>
          );
        }

        // Default: cover_blur. Unlocked Bombshell art (monthly Playgama build) is shown, not hidden in blur.
        const showcaseArt = MONTH_BOMBSHELL && sessionStorage.getItem(`active_cover_bombshell_${songId}`) === '1';
        const blurValue = showcaseArt ? 0 : typeof opts.backgroundBlur === 'number' ? opts.backgroundBlur : 18;
        const blurScale = 1.0 + (blurValue / 40) * 0.08;
        return song?.coverArt ? (
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <img
              src={song.coverArt}
              alt=""
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                filter: showcaseArt ? 'brightness(0.55)' : `blur(${blurValue}px) brightness(0.28) saturate(1.6)`,
                transform: `scale(${blurScale})`,
              }}
            />
          </div>
        ) : null;
      })()}
      {/* Vignette — full-screen radial dark gradient, no column boundary */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse 90% 90% at 50% 42%, rgba(0,0,0,0.10) 0%, rgba(0,0,0,0.50) 55%, rgba(0,0,0,0.86) 100%)",
        }}
      />
      {/* Scanlines — full-screen CRT texture */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "repeating-linear-gradient(0deg, transparent, transparent 3px, rgba(0,0,0,0.07) 3px, rgba(0,0,0,0.07) 4px)",
          mixBlendMode: "multiply",
        }}
      />
      {/* Mood tint — subtle colour cast based on song mood */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            song?.mood === "dark"
              ? "rgba(255,20,147,0.07)"
              : "rgba(57,255,20,0.06)",
        }}
      />
      <div
        className="relative w-full h-full flex flex-col overflow-hidden"
      >
        {/* Poetic Lines overlay: see-through words above the track, POV changes and HUD. */}
        {activeLyricsMode(opts) === 'poetic' && (
          <canvas
            ref={setLyricOverlayEl}
            aria-hidden="true"
            className="pim-lyric-overlay absolute inset-0 w-full h-full pointer-events-none z-[45]"
          />
        )}
        {/* ── GAMEPLAY HUD · Beta (the original HUD, kept as a selectable style) ── */}
        {opts.hudStyle === 'beta' && (
          <div
            ref={betaBarRef}
            className="absolute top-0 left-0 right-0 flex flex-col items-center w-full z-30 pointer-events-none [&_button]:pointer-events-auto"
            style={{
              // Floats over the full-size game canvas so the track and POV changes run under it.
              background: "linear-gradient(180deg, rgba(12,12,20,0.6) 0%, rgba(12,12,20,0.3) 60%, rgba(12,12,20,0) 100%)",
            }}
          >
            {/* Top Row: Symmetrical 3-Column Grid (Left: Controls, Center: Stage Tracker, Right: Miss Pips) */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 py-2 w-full max-w-5xl mx-auto self-center">
              {/* Left Column: QUIT + OPTIONS + Fullscreen */}
              <div className="flex items-center gap-3 justify-start">
                <button
                  data-testid="button-quit"
                  onClick={() => {
                    audioRef.current?.pause();
                    const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
                    setLocation(origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign');
                  }}
                  className="font-mono text-xs tracking-widest transition-colors cursor-pointer"
                  style={{ color: "hsl(30 15% 30%)" }}
                  onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = "#FF1493")}
                  onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = "hsl(30 15% 30%)")}
                >
                  ✕ QUIT
                </button>
                <button
                  onClick={() => {
                    audioManager.playSfx('menu_confirm', 0.15);
                    if (phase === 'playing' && !paused) {
                      doPause();
                    }
                    useVaultStore.getState().setOptionsModalOpen(true);
                  }}
                  className="font-mono text-xs tracking-widest transition-colors cursor-pointer"
                  style={{ color: "hsl(30 15% 28%)", letterSpacing: '0.1em' }}
                  onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = "#E5B800")}
                  onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = "hsl(30 15% 28%)")}
                >
                  ⚙
                </button>
                <button
                  onClick={toggleFullscreen}
                  title={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                  style={{ color: isFullscreen ? "#39FF14" : "hsl(30 15% 28%)", lineHeight: 1, padding: "2px 3px", transition: "color 0.15s" }}
                  onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = "#39FF14")}
                  onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = isFullscreen ? "#39FF14" : "hsl(30 15% 28%)")}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                    {isFullscreen ? (
                      <>
                        <path d="M4 0H0v4h1.5V1.5H4V0z" opacity=".35" />
                        <path d="M8 0h4v4h-1.5V1.5H8V0z" opacity=".35" />
                        <path d="M0 8h1.5v2.5H4V12H0V8z" opacity=".35" />
                        <path d="M12 8h-1.5v2.5H8V12h4V8z" opacity=".35" />
                        <rect x="3.5" y="3.5" width="5" height="5" rx="0.5" />
                      </>
                    ) : (
                      <>
                        <path d="M0 0h4v1.5H1.5V4H0V0z" />
                        <path d="M12 0H8v1.5h2.5V4H12V0z" />
                        <path d="M0 12h4v-1.5H1.5V8H0v4z" />
                        <path d="M12 12H8v-1.5h2.5V8H12v4z" />
                      </>
                    )}
                  </svg>
                </button>
                {PLAYGAMA_MONTH > 0 && <HudMuteButton variant="beta" />}
              </div>

              {/* Center Column: Stage Pill + Completion % + Time Elapsed / Total (Guaranteed Math Center) */}
              <div className="flex items-center justify-center gap-2.5 font-mono text-[9px] font-black uppercase tracking-wider text-white/70 select-none">
                <span 
                  className="px-2 py-0.5 rounded text-[8px] font-black tracking-widest transition-all duration-300 shadow-sm"
                  style={{
                    backgroundColor: `${art.stage[Math.max(0, Math.min(4, currentStage - 1))]}38`,
                    color: art.stage[Math.max(0, Math.min(4, currentStage - 1))],
                    border: `1px solid ${art.stage[Math.max(0, Math.min(4, currentStage - 1))]}60`,
                    boxShadow: `0 0 10px ${art.stage[Math.max(0, Math.min(4, currentStage - 1))]}30`,
                  }}
                >
                  {currentStage === 5 ? '⚡ FINAL' : currentStage === 4 ? 'STAGE 4' : currentStage === 3 ? 'STAGE 3' : currentStage === 2 ? 'STAGE 2' : 'STAGE 1'}
                </span>
                <span className="text-white/80 font-bold tracking-widest text-[9px]">
                  {Math.round((gs.progress || 0) * 100)}%
                </span>
                <span className="text-white/30">•</span>
                <span className="text-white/50 text-[8.5px] font-mono">
                  {formatTimeSec(getT())} / {formatTimeSec(songRef.current?.duration || 0)}
                </span>
              </div>

              {/* Right Column: Miss Pips */}
              <div className="flex items-center justify-end">
                {opts.hudMisses && (
                  <div className="flex gap-1.5">
                    {[0, 1, 2].map((i) => (
                      <div
                        key={i}
                        style={{
                          width: 7, height: 7,
                          background: i < missCount ? "#FF1493" : "rgba(255,255,255,0.1)",
                          boxShadow: i < missCount ? "0 0 6px rgba(255,20,147,0.9)" : "none",
                          transition: "background 0.15s, box-shadow 0.15s",
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Sub-Row: Centered Continuous Progress Track Directly Over Highway */}
            <div 
              className="w-full max-w-[680px] self-center mx-auto px-4 pb-2"
              style={{ marginLeft: "auto", marginRight: "auto", alignSelf: "center" }}
            >
              <div className="relative w-full h-[5px] rounded-full overflow-hidden p-[1px] bg-black/60 border border-white/15 backdrop-blur-sm shadow-[inset_0_1px_3px_rgba(0,0,0,0.8)]">
                <div
                  className="h-full rounded-full transition-all duration-150 ease-out"
                  style={{
                    width: `${Math.min(100, Math.max(0, (gs.progress || 0) * 100))}%`,
                    background: currentStage <= 1 ? art.stage[0] : `linear-gradient(90deg, ${art.stage.slice(0, Math.min(5, currentStage)).join(', ')})`,
                    boxShadow: (gs.progress || 0) > 0
                      ? currentStage === 5
                        ? "0 0 10px rgba(255,0,85,0.7), 0 0 20px rgba(255,215,0,0.4)"
                        : "0 0 8px rgba(0,229,255,0.6), 0 0 16px rgba(57,255,20,0.3)"
                      : "none",
                  }}
                />

                {/* Stage Boundary Markers — chart-defined stage starts (default 15/35/60/80%) */}
                {stageStartsRef.current.slice(1).map((st) => st / (songRef.current?.duration || 180)).map((pct, idx) => (
                  <div
                    key={idx}
                    className="absolute top-0 bottom-0 w-[1.5px] bg-white/40 shadow-[0_0_3px_rgba(255,255,255,0.7)] pointer-events-none"
                    style={{ left: `${pct * 100}%`, transform: "translateX(-50%)" }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── GAMEPLAY HUD · console rail (styles: src/styles/gameplayHudRail.css) ── */}
        {opts.hudStyle === 'console' && (() => {
          const c = gs.combo;
          const baseMult = c >= 100 ? 5 : c >= 75 ? 4 : c >= 50 ? 3 : c >= 25 ? 2 : 1;
          let m = baseMult;
          if (puRef.current.active) {
            m = m * (puRef.current.active === "SIGNAL_LOCK" ? 4 : puRef.current.active === "SURGE" ? 3 : 2);
          }
          const nextAt = HUD_MULT_STEPS.find((step) => step > c);
          const comboColor = c >= 100 ? art.acid : c >= 50 ? art.accent : c > 0 ? art.cyan : '#f4f4f5';
          const duration = songRef.current?.duration || 0;
          const railDuration = duration || 180;
          const elapsed = (gs.progress || 0) * railDuration;
          const starts = stageStartsRef.current;
          const segments = starts.map((start, i) => {
            const end = starts[i + 1] ?? railDuration;
            const span = Math.max(0.001, end - start);
            return { span, fill: Math.max(0, Math.min(1, (elapsed - start) / span)) };
          });
          const stageColor = art.stage[Math.max(0, Math.min(4, currentStage - 1))];
          const shieldLeft = Math.max(0, 3 - missCount);

          return (
            <div className="pim-rail-strip" style={art.vars as React.CSSProperties}>
              <div className="pim-rail-strip-row">
                <div className="pim-rail-controls">
                  <button
                    data-testid="button-quit"
                    className="pim-rail-btn"
                    aria-label={t('Quit')}
                    onClick={() => {
                      audioRef.current?.pause();
                      const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
                      setLocation(origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign');
                    }}
                  >
                    ✕<span className="pim-rail-btn-label">QUIT</span>
                  </button>
                  <button
                    className="pim-rail-btn"
                    aria-label={t("Options")}
                    onClick={() => {
                      audioManager.playSfx('menu_confirm', 0.15);
                      if (phase === 'playing' && !paused) {
                        doPause();
                      }
                      useVaultStore.getState().setOptionsModalOpen(true);
                    }}
                  >
                    ⚙<span className="pim-rail-btn-label">OPTIONS</span>
                  </button>
                  <button
                    className="pim-rail-btn"
                    onClick={toggleFullscreen}
                    title={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                    aria-label={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                    data-on={isFullscreen}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                      {isFullscreen ? (
                        <>
                          <path d="M4 0H0v4h1.5V1.5H4V0z" opacity=".35" />
                          <path d="M8 0h4v4h-1.5V1.5H8V0z" opacity=".35" />
                          <path d="M0 8h1.5v2.5H4V12H0V8z" opacity=".35" />
                          <path d="M12 8h-1.5v2.5H8V12h4V8z" opacity=".35" />
                          <rect x="3.5" y="3.5" width="5" height="5" rx="0.5" />
                        </>
                      ) : (
                        <>
                          <path d="M0 0h4v1.5H1.5V4H0V0z" />
                          <path d="M12 0H8v1.5h2.5V4H12V0z" />
                          <path d="M0 12h4v-1.5H1.5V8H0v4z" />
                          <path d="M12 12H8v-1.5h2.5V8H12v4z" />
                        </>
                      )}
                    </svg>
                  </button>
                  {PLAYGAMA_MONTH > 0 && <HudMuteButton variant="rail" />}
                </div>

                {/* Stage + time over a rail with one segment per chart stage */}
                <div className="pim-rail-progress">
                  <div className="pim-rail-progress-meta">
                    <span className="pim-rail-stage" style={{ '--stage-c': stageColor } as React.CSSProperties}>
                      {currentStage === 5 ? <>STAGE <i>FINAL</i></> : <>STAGE <i>{currentStage}</i> / 5</>}
                    </span>
                    <span className="pim-rail-time">
                      <span className="pim-rail-pct">{Math.round((gs.progress || 0) * 100)}% · </span>
                      <b>{formatTimeSec(getT())}</b>
                      <span className="pim-rail-total"> / {formatTimeSec(duration)}</span>
                    </span>
                  </div>
                  <div
                    className="pim-rail-rail"
                    style={{ gridTemplateColumns: segments.map((s) => `${s.span}fr`).join(' ') }}
                  >
                    {segments.map((s, i) => (
                      <i
                        key={i}
                        className="pim-rail-seg"
                        style={{ '--f': s.fill.toFixed(3), '--seg-c': art.stage[Math.min(4, i)] } as React.CSSProperties}
                      />
                    ))}
                  </div>
                </div>

                <div className="pim-rail-song">
                  <b>{song?.title}</b>
                  {song?.artist}
                </div>
              </div>

              {/* Stat panels: one band under the rail on portrait, side panels beside the highway on wide screens */}
              <div
                className="pim-rail-stats"
                style={{ opacity: activePovMode === 'cyber_tunnel' ? 0.18 : 1 }}
              >
                <div className="pim-rail-panel pim-rail-score" style={{ '--medal': medalStyle.main } as React.CSSProperties}>
                  <div className="pim-rail-panel-head">
                    <span className="pim-rail-label">Score</span>
                    {curMedal !== "NONE" && <span className="pim-rail-medal">{curMedal}</span>}
                    <span className="pim-rail-acc">ACC <span ref={accuracyTextRef}>{acc.toFixed(1)}%</span></span>
                  </div>
                  <div className="pim-rail-score-row">
                    <span className="pim-rail-score-value"><AnimatedScore score={gs.score} /></span>
                    <span className="pim-rail-mult" style={{ '--mult-c': art.mult[Math.min(5, baseMult)] } as React.CSSProperties}>
                      <span className="pim-rail-x">×</span>{m}
                    </span>
                  </div>

                  {(opts.hudMisses || (opts.healingGauge ?? true)) && (
                    <div className="pim-rail-shield" data-low={shieldLeft <= 1} data-testid="healing-hold-gauge">
                      <div className="pim-rail-shield-head">
                        <span>SHIELD</span>
                        {(opts.healingGauge ?? true) && (
                          <span>
                            <span ref={healingGaugeLabelRef} data-heal-label>HEAL</span>{' '}
                            <span ref={healingGaugeHzRef}>0%</span>
                          </span>
                        )}
                      </div>
                      {opts.hudMisses && (
                        <div className="pim-rail-pips" aria-label={t('{n} of 3 misses left', { n: shieldLeft })}>
                          {[0, 1, 2].map((i) => (
                            <i key={i} className="pim-rail-pip" data-on={i < shieldLeft} />
                          ))}
                        </div>
                      )}
                      {(opts.healingGauge ?? true) && (
                        <>
                          <div ref={healingGaugeBoxRef} className="pim-rail-heal">
                            <div ref={healingGaugeFillRef} className="pim-rail-heal-fill" />
                          </div>
                          <div ref={healingBannerRef} className="pim-rail-heal-banner">+1 MISS RESTORED</div>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div
                  className="pim-rail-panel pim-rail-combo"
                  data-combo={opts.comboDisplay}
                  style={{ '--combo-c': comboColor } as React.CSSProperties}
                >
                  {opts.comboDisplay && (
                    <>
                      <span className="pim-rail-label">Combo</span>
                      <span key={c} ref={comboTextRef} className={`pim-rail-combo-value${c > 0 ? ' pim-rail-bump' : ''}`}>
                        {c}
                      </span>
                      <span className="pim-rail-next">
                        {nextAt ? <>NEXT ×{baseMult + 1} IN {nextAt - c}</> : <>MAX MULTIPLIER</>}
                      </span>
                      <div className="pim-rail-meter" aria-hidden="true">
                        {HUD_MULT_STEPS.map((step) => (
                          <i key={step} data-on={c >= step} />
                        ))}
                      </div>
                    </>
                  )}
                  {/* Power-up timer + label (direct DOM updates in updatePuDisplayDOM, zero React re-renders) */}
                  <div ref={puTimerBarRef} className="pim-rail-pu-bar" />
                  <div ref={puPillRef} className="pim-rail-pu-pill">
                    <span className="pim-rail-pu-dot">
                      <span ref={puPillPingRef} className="animate-ping opacity-75" />
                      <span ref={puPillDotRef} />
                    </span>
                    <span ref={puPillTextRef} />
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ── GAMEPLAY HUD · Neon Reel (styles: src/styles/neonHud.css) ──
            The showcase demo's screen as a HUD: track chip and controls top-left, score and
            multiplier top-right, a big combo over the highway, shield pips and the power-up pill. */}
        {opts.hudStyle === 'neon' && (() => {
          const c = gs.combo;
          const baseMult = c >= 100 ? 5 : c >= 75 ? 4 : c >= 50 ? 3 : c >= 25 ? 2 : 1;
          const puMult = puRef.current.active === "SIGNAL_LOCK" ? 4 : puRef.current.active === "SURGE" ? 3 : puRef.current.active ? 2 : 1;
          const shieldLeft = Math.max(0, 3 - missCount);
          const cover = (song as any)?.coverArt || (song as any)?.coverUrl;
          return (
            <div className="neon-hud" data-lyrics={activeLyricsMode(opts) === 'poetic' ? 'poetic' : undefined} style={{ ...art.vars, opacity: activePovMode === 'cyber_tunnel' ? 0.4 : 1 } as React.CSSProperties}>
              <div className="neon-hud-top">
                <div className="neon-hud-left">
                  <div className="neon-hud-ctrls">
                    <button
                      data-testid="button-quit"
                      className="neon-hud-btn"
                      aria-label={t('Quit')}
                      onClick={() => {
                        audioRef.current?.pause();
                        const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
                        setLocation(origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign');
                      }}
                    >✕</button>
                    <button
                      className="neon-hud-btn"
                      aria-label={t("Options")}
                      onClick={() => {
                        audioManager.playSfx('menu_confirm', 0.15);
                        if (phase === 'playing' && !paused) doPause();
                        useVaultStore.getState().setOptionsModalOpen(true);
                      }}
                    >⚙</button>
                    <button
                      className="neon-hud-btn"
                      onClick={toggleFullscreen}
                      aria-label={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                      data-on={isFullscreen}
                    >⛶</button>
                    {PLAYGAMA_MONTH > 0 && <HudMuteButton variant="neon" />}
                  </div>
                  <div className="neon-hud-track">
                    {cover && <img src={cover} alt="" />}
                    <div>
                      <b>{song?.title}</b>
                      <span>{song?.artist} · {t('STAGE')} {currentStage === 5 ? t('FINAL') : currentStage} · {formatTimeSec(getT())}</span>
                    </div>
                  </div>
                </div>
                <div className="neon-hud-score">
                  <span className="neon-hud-score-value"><AnimatedScore score={gs.score} /></span>
                  <span className="neon-hud-mult">×{baseMult * puMult}</span>
                  <span className="neon-hud-acc">
                    {curMedal !== "NONE" && <i style={{ color: medalStyle.main }}>{curMedal} · </i>}
                    <span ref={accuracyTextRef}>{acc.toFixed(1)}%</span>
                  </span>
                  {opts.hudMisses && (
                    <span className="neon-hud-pips" aria-label={t('{n} of 3 misses left', { n: shieldLeft })}>
                      {[0, 1, 2].map(i => <i key={i} data-on={i < shieldLeft} />)}
                    </span>
                  )}
                </div>
              </div>
              <div className="neon-hud-progress" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, gs.progress || 0))})` }} /></div>
              {opts.comboDisplay && (
                <div className="neon-hud-combo" data-hot={c >= 20}>
                  <span key={c} ref={comboTextRef} className={c > 0 ? 'bump' : ''}>{c}</span>
                  <small>{t('COMBO')}</small>
                </div>
              )}
              <div ref={puPillRef} className="neon-hud-pu">
                <span ref={puPillDotRef} className="neon-hud-pu-dot" />
                <span ref={puPillPingRef} className="neon-hud-pu-ping" />
                <span ref={puPillTextRef} />
              </div>
              <div ref={puTimerBarRef} className="neon-hud-pu-bar" />
            </div>
          );
        })()}
        {/* ── GAMEPLAY HUD · Stanza + Oracle (logic: ./verseHud.ts, styles: src/styles/gameplayHud.css) ──
            The lyric line is inked letter by letter by the notes you hit (direct DOM updates from the draw
            loop); the oracle whisper and lane ticks sit under it. Score, chain and time flank it. */}
        {(opts.hudStyle ?? 'neon') === 'stanza' && (() => {
          const c = gs.combo;
          const baseMult = c >= 100 ? 5 : c >= 75 ? 4 : c >= 50 ? 3 : c >= 25 ? 2 : 1;
          let m = baseMult;
          if (puRef.current.active) {
            m = m * (puRef.current.active === "SIGNAL_LOCK" ? 4 : puRef.current.active === "SURGE" ? 3 : 2);
          }
          const duration = songRef.current?.duration || 0;
          const railDuration = duration || 180;
          const elapsed = (gs.progress || 0) * railDuration;
          const starts = stageStartsRef.current;
          const segments = starts.map((start, i) => {
            const end = starts[i + 1] ?? railDuration;
            const span = Math.max(0.001, end - start);
            return { span, fill: Math.max(0, Math.min(1, (elapsed - start) / span)) };
          });
          const shieldLeft = Math.max(0, 3 - missCount);
          const scoreDigits = String(Math.max(0, Math.round(gs.score))).length;
          const day = (song as { day?: number } | null)?.day;

          return (
            <div className="pim-hud-strip" style={{ ...art.vars, '--ink': comboInk(c) } as React.CSSProperties}>
              <div className="pim-hud-side pim-hud-left">
                <div className="pim-hud-controls">
                  <button
                    data-testid="button-quit"
                    className="pim-hud-btn"
                    aria-label={t('Quit')}
                    onClick={() => {
                      audioRef.current?.pause();
                      const origin = sessionStorage.getItem(`game_origin_${songId}`) ?? '';
                      setLocation(origin === 'songs' ? '/songs' : origin ? `/${origin}` : '/campaign');
                    }}
                  >
                    ✕<span className="pim-hud-btn-label">QUIT</span>
                  </button>
                  <button
                    className="pim-hud-btn"
                    aria-label={t("Options")}
                    onClick={() => {
                      audioManager.playSfx('menu_confirm', 0.15);
                      if (phase === 'playing' && !paused) {
                        doPause();
                      }
                      useVaultStore.getState().setOptionsModalOpen(true);
                    }}
                  >
                    ⚙<span className="pim-hud-btn-label">OPTIONS</span>
                  </button>
                  <button
                    className="pim-hud-btn"
                    onClick={toggleFullscreen}
                    title={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                    aria-label={t(isFullscreen ? "Exit fullscreen" : "Fullscreen")}
                    data-on={isFullscreen}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                      {isFullscreen ? (
                        <>
                          <path d="M4 0H0v4h1.5V1.5H4V0z" opacity=".35" />
                          <path d="M8 0h4v4h-1.5V1.5H8V0z" opacity=".35" />
                          <path d="M0 8h1.5v2.5H4V12H0V8z" opacity=".35" />
                          <path d="M12 8h-1.5v2.5H8V12h4V8z" opacity=".35" />
                          <rect x="3.5" y="3.5" width="5" height="5" rx="0.5" />
                        </>
                      ) : (
                        <>
                          <path d="M0 0h4v1.5H1.5V4H0V0z" />
                          <path d="M12 0H8v1.5h2.5V4H12V0z" />
                          <path d="M0 12h4v-1.5H1.5V8H0v4z" />
                          <path d="M12 12H8v-1.5h2.5V8H12v4z" />
                        </>
                      )}
                    </svg>
                  </button>
                  {PLAYGAMA_MONTH > 0 && <HudMuteButton variant="hud" />}
                </div>
                <div className="pim-hud-meta">
                  {day ? <span>DAY {String(day).padStart(3, '0')}</span> : null}
                  <b>{song?.title}</b>
                  <span>STAGE <i style={{ color: art.stage[Math.max(0, Math.min(4, currentStage - 1))] }}>{currentStage === 5 ? 'FINAL' : `${currentStage} / 5`}</i></span>
                  <span>ACC <i ref={accuracyTextRef}>{acc.toFixed(1)}%</i></span>
                  {curMedal !== "NONE" && <span className="pim-hud-medal" style={{ '--medal': medalStyle.main } as React.CSSProperties}>{curMedal}</span>}
                </div>
              </div>

              {/* The verse: previous line, the line being inked, shield ellipsis, multiplier, progress underline */}
              <div ref={(el) => { verseHudRef.current.els.root = el; }} className="pim-verse" data-calm="true">
                <div ref={(el) => { verseHudRef.current.els.prev = el; }} className="pim-verse-prev">&nbsp;</div>
                <div className="pim-verse-line">
                  <span ref={(el) => { verseHudRef.current.els.text = el; }} className="pim-verse-text">{song?.title}</span>
                  {opts.hudMisses && (
                    <span className="pim-verse-ell" data-low={shieldLeft <= 1} data-testid="healing-hold-gauge" aria-label={t('{n} of 3 misses left', { n: shieldLeft })}>
                      {[0, 1, 2].map((i) => (
                        <i key={i} data-on={i < shieldLeft} />
                      ))}
                    </span>
                  )}
                  {m > 1 && <sup className="pim-verse-mult" style={{ '--mult-c': art.mult[Math.min(5, baseMult)] } as React.CSSProperties}>×{m}</sup>}
                </div>
                <div
                  className="pim-verse-under"
                  style={{ gridTemplateColumns: segments.map((s) => `${s.span}fr`).join(' ') }}
                  aria-hidden="true"
                >
                  {segments.map((s, i) => (
                    <i key={i} style={{ '--f': s.fill.toFixed(3), '--seg-c': art.stage[Math.min(4, i)] } as React.CSSProperties} />
                  ))}
                </div>
                <>
                    <div ref={(el) => { verseHudRef.current.els.whisper = el; }} className="pim-orc-whisper" data-on="false" aria-live="polite">
                      <b ref={(el) => { verseHudRef.current.els.whisperMain = el; }} />
                      <span ref={(el) => { verseHudRef.current.els.whisperSub = el; }} />
                    </div>
                    <div className="pim-orc-ticks" aria-hidden="true">
                      {[0, 1, 2].map((lane) => (
                        <div
                          key={lane}
                          ref={(el) => { verseHudRef.current.els.ticks[lane] = el; }}
                          className="pim-orc-tick"
                          data-on="false"
                          style={{ '--lc': laneColorsRef.current[lane] } as React.CSSProperties}
                        >
                          <i />
                          <span />
                        </div>
                      ))}
                    </div>
                </>
              </div>

              <div className="pim-hud-side pim-hud-right">
                <span className="pim-hud-time">
                  <b>{formatTimeSec(getT())}</b>
                  <span className="pim-hud-total"> / {formatTimeSec(duration)}</span>
                </span>
                <span className="pim-hud-score" aria-label={`Score ${gs.score}`}>
                  <span className="pim-hud-score-ghost">{'0'.repeat(Math.max(0, 7 - scoreDigits))}</span>
                  <AnimatedScore score={gs.score} />
                </span>
                {opts.comboDisplay && (
                  <span className="pim-hud-chain">
                    CHAIN <span key={c} ref={comboTextRef} className={c > 0 ? 'pim-hud-bump' : undefined}>{c}</span>
                  </span>
                )}
                {/* Power-up timer + label (direct DOM updates in updatePuDisplayDOM, zero React re-renders) */}
                <div className="pim-hud-pu">
                  <div ref={puPillRef} className="pim-hud-pu-pill">
                    <span className="pim-hud-pu-dot">
                      <span ref={puPillPingRef} className="animate-ping opacity-75" />
                      <span ref={puPillDotRef} />
                    </span>
                    <span ref={puPillTextRef} />
                  </div>
                  <div ref={puTimerBarRef} className="pim-hud-pu-bar" />
                </div>
              </div>
            </div>
          );
        })()}

        {/* Options panel */}
        {showOptions && (
          <div
            className="absolute top-0 left-0 right-0 bottom-0 z-40"
            style={{ background: "rgba(0,0,0,0.55)" }}
            onClick={() => setShowOptions(false)}
          >
            <div
              className="absolute top-12 right-0 w-64"
              style={{ background: "#0c0c14", borderLeft: "2px solid rgba(255,255,255,0.08)", borderBottom: "2px solid rgba(255,255,255,0.08)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                <div className="font-mono text-xs tracking-[0.35em]" style={{ color: "rgba(255,255,255,0.3)" }}>OPTIONS</div>
              </div>
              {([
                { key: "missSystem", label: "MISS SYSTEM", sub: "3 strikes trigger SIGNAL LOST" },
                { key: "hudMisses", label: "HUD MISSES", sub: "Show miss pips in HUD" },
                { key: "comboDisplay", label: "COMBO DISPLAY", sub: "Show combo counter" },
                { key: "judgmentText", label: "JUDGMENT TEXT", sub: "Show PERFECT / GOOD popups" },
              ] as const).map(({ key, label, sub }) => {
                const isLocked = key === "missSystem" && localStorage.getItem("opt_unlocked_noclip") !== "true";
                const on = opts[key];
                return (
                  <div key={key} className="flex items-center justify-between px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)", opacity: isLocked ? 0.55 : 1 }}>
                    <div>
                      <div className="font-mono text-xs flex items-center gap-1" style={{ color: on && !isLocked ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.3)", letterSpacing: "0.15em" }}>
                        {isLocked && <Lock size={10} className="text-red-500 animate-pulse" />}
                        {label} {isLocked && <span className="text-[8px] text-red-500 lowercase">(locked)</span>}
                      </div>
                      <div className="font-mono mt-0.5" style={{ fontSize: 9, color: "rgba(255,255,255,0.2)", letterSpacing: "0.1em" }}>{sub}</div>
                    </div>
                    {isLocked ? (
                      <button
                        onClick={() => audioManager.playSfx('locked_out', 0.15)}
                        style={{
                          width: 38, height: 20, position: "relative", flexShrink: 0,
                          background: "rgba(239, 68, 68, 0.1)",
                          border: "1px solid rgba(239, 68, 68, 0.3)",
                          cursor: "not-allowed",
                          display: "flex", alignItems: "center", justifyContent: "center"
                        }}
                      >
                        <Lock size={10} className="text-red-500" />
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          const nv = !on;
                          localStorage.setItem(`opt_${key}`, String(nv));
                          setOpts(o => ({ ...o, [key]: nv }));
                        }}
                        style={{
                          width: 38, height: 20, position: "relative", flexShrink: 0,
                          background: on ? "#FF1493" : "rgba(255,255,255,0.1)",
                          border: on ? "1px solid #FF1493" : "1px solid rgba(255,255,255,0.15)",
                          transition: "background 0.15s",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{
                          width: 13, height: 13, background: "#fff", position: "absolute",
                          top: 2.5, left: on ? 21 : 3, transition: "left 0.15s",
                        }} />
                      </button>
                    )}
                  </div>
                );
              })}

              {/* Audio offset slider */}
              <div className="px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <div className="font-mono text-xs" style={{ color: "rgba(255,255,255,0.75)", letterSpacing: "0.15em" }}>AUDIO OFFSET</div>
                    <div className="font-mono mt-0.5" style={{ fontSize: 9, color: "rgba(255,255,255,0.2)", letterSpacing: "0.1em" }}>Sync to your speaker delay</div>
                  </div>
                  <div className="font-mono text-xs font-bold" style={{ color: opts.audioOffset === 0 ? "#39FF14" : "#FF1493", letterSpacing: "0.1em", minWidth: 52, textAlign: "right" }}>
                    {opts.audioOffset === 0 ? "SYNCED" : opts.audioOffset > 0 ? `+${opts.audioOffset}ms` : `${opts.audioOffset}ms`}
                  </div>
                </div>
                <input
                  type="range"
                  min={-150}
                  max={150}
                  step={5}
                  value={opts.audioOffset}
                  onChange={(e) => {
                    const v = parseInt(e.target.value);
                    localStorage.setItem("opt_audioOffset", String(v));
                    setOpts(o => ({ ...o, audioOffset: v }));
                  }}
                  style={{ width: "100%", accentColor: "#FF1493", cursor: "pointer" }}
                />
                <div className="flex justify-between font-mono" style={{ fontSize: 8, color: "rgba(255,255,255,0.18)", letterSpacing: "0.08em", marginTop: 2 }}>
                  <span>-150ms</span><span>0</span><span>+150ms</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Canvas */}
        <div 
          ref={canvasWrapperRef} 
          className="relative w-full flex-1 min-h-0 overflow-hidden"
          style={{ touchAction: 'none' }}
        >

          {/* Circular Score Dial & Combo Overlays (PIM Style) */}
          {opts.hudStyle === 'beta' && (() => {
            // Calculate active combo multiplier matching the game settings
            const c = gs.combo;
            let m = 1;
            if (c >= 100) m = 5;
            else if (c >= 75) m = 4;
            else if (c >= 50) m = 3;
            else if (c >= 25) m = 2;
            if (puRef.current.active) {
              m = m * (puRef.current.active === "SIGNAL_LOCK" ? 4 : puRef.current.active === "SURGE" ? 3 : 2);
            }


            return (
              <div
                className="gameplay-hud-container"
                style={{
                  marginTop: betaBarH,
                  opacity: activePovMode === 'cyber_tunnel' ? 0.18 : 1,
                  transition: 'opacity 0.5s ease-in-out',
                }}
              >
                <style dangerouslySetInnerHTML={{ __html: `
                  @keyframes marquee-behind {
                    0% {
                      transform: translateX(110%);
                      opacity: 0;
                    }
                    12% {
                      opacity: 0.85;
                    }
                    88% {
                      opacity: 0.85;
                    }
                    100% {
                      transform: translateX(-110%);
                      opacity: 0;
                    }
                  }
                  .animate-marquee-behind {
                    animation: marquee-behind 4.5s linear infinite;
                  }
                `}} />

                {/* Main responsive HUD row: centered in portrait, flanked across wings on desktop / landscape */}
                <div className="gameplay-hud-inner">
                  {/* Left Wing / Left HUD: Score Dial + Stage Info + Medal marquee */}
                  <div className="gameplay-hud-left-wing relative">
                    {/* Scrolling Medal Name behind the dial */}
                    {curMedal !== "NONE" && (
                      <div className="absolute top-[40px] left-1/2 -translate-x-1/2 w-[340px] h-12 overflow-hidden flex items-center justify-center z-[-1] pointer-events-none">
                        <span 
                          key={curMedal}
                          className="absolute font-mono text-[2.8rem] font-black uppercase tracking-[0.25em] text-transparent select-none whitespace-nowrap animate-marquee-behind"
                          style={{
                            WebkitTextStroke: `1px ${medalStyle.main}60`,
                            textShadow: `0 0 12px ${medalStyle.glow}`,
                          }}
                        >
                          {curMedal}
                        </span>
                      </div>
                    )}

                    {/* Circular Score Ring */}
                    <div className="relative w-28 h-28 sm:w-32 sm:h-32 md:w-36 md:h-36 lg:w-48 lg:h-48 xl:w-52 xl:h-52 rounded-full flex flex-col items-center justify-center shrink-0" style={{
                      background: "rgba(10, 10, 18, 0.94)",
                      border: `2px solid ${medalStyle.main}`,
                      boxShadow: `0 0 35px ${medalStyle.glow}, inset 0 0 15px rgba(255,255,255,0.03)`,
                      transition: "all 0.4s ease-in-out",
                    }}>
                      {/* SVG Stage Progress Ring */}
                      <svg viewBox="0 0 128 128" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none z-0">
                        <circle
                          cx="64"
                          cy="64"
                          r="56"
                          fill="none"
                          stroke="rgba(255, 255, 255, 0.06)"
                          strokeWidth="4"
                        />
                        <circle
                          cx="64"
                          cy="64"
                          r="56"
                          fill="none"
                          stroke={medalStyle.main}
                          strokeWidth="4"
                          strokeDasharray={2 * Math.PI * 56}
                          strokeDashoffset={2 * Math.PI * 56 * (1 - (gs.progress || 0))}
                          strokeLinecap="round"
                          style={{ 
                            transition: "stroke-dashoffset 0.15s linear, stroke 0.4s ease-in-out",
                            filter: `drop-shadow(0 0 8px ${medalStyle.main})`
                          }}
                        />
                        {/* Dynamic Powerup Decaying Outer Ring (Direct DOM ref updated, zero React re-renders) */}
                        <circle
                          ref={puCircleRef}
                          cx="64"
                          cy="64"
                          r="60"
                          fill="none"
                          stroke="#FF1493"
                          strokeWidth="4"
                          strokeDasharray={2 * Math.PI * 60}
                          strokeDashoffset={2 * Math.PI * 60}
                          strokeLinecap="round"
                          style={{
                            display: "none",
                            transition: "stroke-dashoffset 0.08s linear",
                          }}
                        />
                      </svg>

                      <span className="relative z-10 font-mono text-[8px] sm:text-[8.5px] md:text-[9.5px] lg:text-[11px] xl:text-[12px] tracking-[0.25em] text-zinc-400 font-black mb-1">
                        {currentStage === 5 ? "STAGE FINAL" : `STAGE ${currentStage}`}
                      </span>
                      <span
                        // Step the size down as digits are added so 7-figure scores stay inside the dial.
                        className={`relative z-20 font-mono font-black text-white tracking-tight ${
                          gs.score >= 1_000_000_000 ? 'text-xs sm:text-sm md:text-base lg:text-lg xl:text-[22px]'
                            : gs.score >= 1_000_000 ? 'text-base sm:text-lg md:text-xl lg:text-2xl xl:text-[32px]'
                            : 'text-xl sm:text-2xl md:text-3xl lg:text-4xl xl:text-5xl'
                        }`}
                        style={{
                          WebkitTextStroke: "1.5px #000000",
                          paintOrder: "stroke fill",
                          textShadow: "-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 0 10px rgba(0,0,0,0.95), 0 2px 6px rgba(0,0,0,0.9)",
                        }}
                      >
                        <AnimatedScore score={gs.score} />
                      </span>
                      <span className={`relative z-10 font-mono text-[9.5px] sm:text-[10.5px] md:text-[11.5px] lg:text-[13px] xl:text-[14px] font-black mt-1 tracking-widest ${medalStyle.text}`} style={{ transition: "color 0.4s ease-in-out" }}>
                        ×{m}
                      </span>
                    </div>

                    {/* Desktop Mode: Sleek Healing Meter mounted directly under the left circle */}
                    {(opts.healingGauge ?? true) && (
                      <div
                        className="mt-3 hidden md:flex flex-col items-center pointer-events-none select-none"
                        data-testid="healing-hold-gauge"
                      >
                        {/* Header Label / Status */}
                        <div className="flex items-center justify-between w-full px-1 mb-1 font-mono text-[9px] font-black tracking-wider">
                          <div className="flex items-center gap-1">
                            <span className="text-[10px]">💚</span>
                            <span
                              ref={healingGaugeLabelRef}
                              className="text-white/70"
                              style={{ textShadow: '0 0 8px rgba(0, 229, 255, 0.4)' }}
                            >
                              HEAL
                            </span>
                          </div>
                          <span
                            ref={healingGaugeHzRef}
                            className="text-white/40 tracking-tight font-bold"
                          >
                            0%
                          </span>
                        </div>

                        {/* Horizontal Gauge Bezel Under Left Circle */}
                        <div
                          ref={healingGaugeBoxRef}
                          className="relative w-36 lg:w-44 h-3.5 rounded-full overflow-hidden p-[2px] transition-all duration-200"
                          style={{
                            background: 'rgba(8, 8, 16, 0.88)',
                            border: '1.5px solid rgba(255, 255, 255, 0.18)',
                            backdropFilter: 'blur(8px)',
                            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.6), inset 0 0 6px rgba(0,0,0,0.8)',
                          }}
                        >
                          {/* Fill Tube (Grows horizontally) */}
                          <div
                            ref={healingGaugeFillRef}
                            className="absolute top-0 bottom-0 left-0 rounded-full transition-all duration-75"
                            style={{
                              width: '0%',
                              height: '100%',
                              background: 'linear-gradient(90deg, #00E5FF 0%, #39FF14 100%)',
                            }}
                          />
                        </div>

                        {/* +1 Miss Restored Floating Banner */}
                        <div
                          ref={healingBannerRef}
                          style={{ display: 'none' }}
                          className="mt-1.5 flex-col items-center whitespace-nowrap bg-black/90 border border-[#39FF14] px-2.5 py-0.5 rounded shadow-[0_0_16px_rgba(57,255,20,0.6)] pointer-events-none transition-all duration-300"
                        >
                          <span className="font-mono text-[9px] font-black text-[#39FF14] tracking-wider">
                            +1 MISS RESTORED
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Wing / Right HUD: Combo Ring + Power-Up Pill */}
                  <div className="gameplay-hud-right-wing relative flex flex-col items-center">
                    {/* Dedicated Side Circular Combo HUD Ring */}
                    {opts.comboDisplay && (
                      <motion.div
                        key={gs.combo > 0 ? "active-combo" : "zero-combo"}
                        initial={{ scale: 0.8, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="relative w-18 h-18 sm:w-20 sm:h-20 md:w-24 md:h-24 lg:w-36 lg:h-36 xl:w-40 xl:h-40 rounded-full flex flex-col items-center justify-center shrink-0"
                        style={{
                          background: "rgba(10, 10, 18, 0.94)",
                          border: `2px solid ${gs.combo >= 100 ? '#39FF14' : gs.combo >= 50 ? '#FF1493' : gs.combo > 0 ? '#00E5FF' : 'rgba(255,255,255,0.18)'}`,
                          boxShadow: gs.combo > 0 
                            ? `0 0 25px ${gs.combo >= 100 ? 'rgba(57, 255, 20, 0.5)' : gs.combo >= 50 ? 'rgba(255, 20, 147, 0.5)' : 'rgba(0, 229, 255, 0.4)'}, inset 0 0 10px rgba(255,255,255,0.03)`
                            : '0 0 15px rgba(0,0,0,0.5)',
                          transition: "all 0.3s ease-in-out",
                        }}
                      >
                        {/* SVG Combo Circular Decay/Progress Ring */}
                        <svg viewBox="0 0 96 96" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none z-0">
                          <circle
                            cx="48"
                            cy="48"
                            r="42"
                            fill="none"
                            stroke="rgba(255, 255, 255, 0.08)"
                            strokeWidth="3.5"
                          />
                          {gs.combo > 0 && (
                            <circle
                              cx="48"
                              cy="48"
                              r="42"
                              fill="none"
                              stroke={gs.combo >= 100 ? '#39FF14' : gs.combo >= 50 ? '#FF1493' : '#00E5FF'}
                              strokeWidth="3.5"
                              strokeDasharray={2 * Math.PI * 42}
                              strokeDashoffset={2 * Math.PI * 42 * (1 - Math.min(1, (gs.combo % 50) / 50))}
                              strokeLinecap="round"
                              style={{
                                transition: "stroke-dashoffset 0.1s linear, stroke 0.3s ease-in-out",
                                filter: `drop-shadow(0 0 6px ${gs.combo >= 100 ? '#39FF14' : gs.combo >= 50 ? '#FF1493' : '#00E5FF'})`
                              }}
                            />
                          )}
                        </svg>

                        <span className="relative z-10 font-mono text-[7px] sm:text-[7.5px] md:text-[8.5px] lg:text-[10px] xl:text-[11px] tracking-[0.2em] text-zinc-400 font-bold mb-0.5 uppercase">
                          COMBO
                        </span>
                        <motion.span
                          animate={{ scale: [1.35, 1.0] }}
                          transition={{ type: "spring", stiffness: 450, damping: 25 }}
                          className="relative z-20 font-mono text-base sm:text-lg md:text-xl lg:text-3xl xl:text-4xl font-black text-white tracking-tight"
                          style={{
                            textShadow: gs.combo > 0 ? `0 0 10px ${gs.combo >= 100 ? '#39FF14' : gs.combo >= 50 ? '#FF1493' : '#00E5FF'}` : 'none'
                          }}
                          ref={comboTextRef}
                        >
                          {gs.combo}
                        </motion.span>
                      </motion.div>
                    )}

                    {/* Active Power-up dynamic tech pill (Direct DOM ref updated, zero React re-renders) */}
                    <div
                      ref={puPillRef}
                      className="mt-2 text-center font-mono text-[8.5px] sm:text-[9px] md:text-[10px] lg:text-[11px] font-black px-3.5 sm:px-4.5 py-0.5 rounded-full tracking-[0.18em] uppercase items-center justify-center gap-1.5 shadow-lg border"
                      style={{
                        display: "none",
                        background: "rgba(10, 10, 18, 0.96)",
                      }}
                    >
                      <span className="relative flex h-1.5 w-1.5">
                        <span ref={puPillPingRef} className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" />
                        <span ref={puPillDotRef} className="relative inline-flex rounded-full h-1.5 w-1.5" />
                      </span>
                      <span ref={puPillTextRef} />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Stage Transition Alert Banner */}
          <AnimatePresence>
            {stageStingerNumber && (
              <div className="absolute inset-x-0 top-[32%] flex justify-center pointer-events-none z-30 overflow-visible">
                <motion.div
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  variants={{
                    animate: { transition: { staggerChildren: 0.1 } }
                  }}
                  className="relative flex flex-col items-center justify-center font-mono"
                >
                  {/* Glassmorphic Cyberpunk Backing Banner with Lightened Opacity Top & Bottom Gradient */}
                  <motion.div
                    variants={{
                      initial: { scaleX: 0, opacity: 0 },
                      animate: { 
                        scaleX: 1, 
                        opacity: 1,
                        transition: { type: "spring", stiffness: 120, damping: 18 }
                      },
                      exit: { scaleX: 0, opacity: 0, transition: { duration: 0.25, ease: "easeIn" } }
                    }}
                    style={{
                      position: "absolute",
                      width: "480px",
                      maxWidth: "90vw",
                      height: "190px",
                      background: `linear-gradient(180deg, ${colorWithAlpha(laneColorsRef.current[1], 0.15)} 0%, rgba(6, 6, 20, 0.62) 22%, rgba(6, 6, 20, 0.62) 78%, ${colorWithAlpha(laneColorsRef.current[1], 0.15)} 100%)`,
                      backdropFilter: "blur(10px)",
                      border: `2px solid ${colorWithAlpha(laneColorsRef.current[1], 0.7)}`, // Middle button color
                      borderLeft: `5px solid ${laneColorsRef.current[0]}`, // Left button color
                      borderRight: `5px solid ${laneColorsRef.current[2]}`, // Right button color
                      borderBottom: `4px solid ${colorWithAlpha(laneColorsRef.current[1], 0.8)}`,
                      boxShadow: `0 20px 50px rgba(0,0,0,0.7), 0 0 35px ${colorWithAlpha(laneColorsRef.current[1], 0.35)}`,
                      borderRadius: "16px",
                      zIndex: 1,
                    }}
                  />

                  {/* Outer Tech Hexagon Vector Ring */}
                  <motion.div
                    variants={{
                      initial: { scale: 2.2, rotate: 0, opacity: 0 },
                      animate: { 
                        scale: 1.0, 
                        rotate: 180, 
                        opacity: [0, 0.85, 0.85],
                        transition: { type: "spring", stiffness: 90, damping: 12, delay: 0.1 }
                      },
                      exit: { scale: 0.4, rotate: 360, opacity: 0, transition: { duration: 0.3 } }
                    }}
                    style={{
                      position: "absolute",
                      width: 220,
                      height: 220,
                      border: `2.5px solid ${colorWithAlpha(laneColorsRef.current[0], 0.75)}`, // Left button color
                      borderRadius: "24px", 
                      boxShadow: `0 0 25px ${colorWithAlpha(laneColorsRef.current[0], 0.4)}`,
                      zIndex: 5,
                    }}
                  />

                  {/* Inner Rotating Dashed Circle Ring */}
                  <motion.div
                    variants={{
                      initial: { scale: 0.3, rotate: 0, opacity: 0 },
                      animate: { 
                        scale: 1.0, 
                        rotate: -180, 
                        opacity: [0, 0.85, 0.85],
                        transition: { type: "spring", stiffness: 100, damping: 10, delay: 0.2 }
                      },
                      exit: { scale: 1.8, rotate: -360, opacity: 0, transition: { duration: 0.3 } }
                    }}
                    style={{
                      position: "absolute",
                      width: 190,
                      height: 190,
                      borderRadius: "50%",
                      border: `2.5px dashed ${colorWithAlpha(laneColorsRef.current[2], 0.75)}`, // Right button color
                      boxShadow: `0 0 20px ${colorWithAlpha(laneColorsRef.current[2], 0.4)}`,
                      zIndex: 5,
                    }}
                  />

                  {/* Core Glowing Diamond Shape */}
                  <motion.div
                    variants={{
                      initial: { scale: 0, rotate: 45, opacity: 0 },
                      animate: { 
                        scale: 1.0, 
                        rotate: 225, 
                        opacity: [0, 0.45, 0.45],
                        transition: { type: "spring", stiffness: 120, damping: 12, delay: 0.3 }
                      },
                      exit: { scale: 2.2, rotate: 405, opacity: 0, transition: { duration: 0.3 } }
                    }}
                    style={{
                      position: "absolute",
                      width: 140,
                      height: 140,
                      background: `linear-gradient(135deg, ${colorWithAlpha(laneColorsRef.current[0], 0.12)}, ${colorWithAlpha(laneColorsRef.current[2], 0.14)})`,
                      border: `2.5px solid ${colorWithAlpha(laneColorsRef.current[1], 0.6)}`,
                      boxShadow: `0 0 35px ${colorWithAlpha(laneColorsRef.current[1], 0.4)}`,
                      zIndex: 5,
                    }}
                  />

                  {/* Laser Scanline Sweep */}
                  <motion.div
                    variants={{
                      initial: { y: -80, opacity: 0 },
                      animate: { 
                        y: [-80, 80, -80],
                        opacity: [0, 0.95, 0.95, 0],
                        transition: { repeat: Infinity, duration: 2.0, ease: "linear" }
                      },
                      exit: { opacity: 0 }
                    }}
                    style={{
                      position: "absolute",
                      width: 170,
                      height: "3px",
                      background: `linear-gradient(90deg, transparent, ${laneColorsRef.current[0]}, ${laneColorsRef.current[1]}, ${laneColorsRef.current[2]}, transparent)`,
                      boxShadow: `0 0 15px ${laneColorsRef.current[1]}`,
                      zIndex: 6,
                    }}
                  />

                  {/* Slide-in Top Text Label */}
                  <motion.div
                    key={`top-${stageStingerPhase}-${stageStingerNumber}`}
                    variants={{
                      initial: { scale: 0.5, y: -100, opacity: 0 },
                      animate: { 
                        scale: 1, 
                        y: -82, 
                        opacity: 1, 
                        transition: { type: "spring", stiffness: 150, damping: 12, delay: 0.2 } 
                      },
                      exit: { scale: 1.2, y: -100, opacity: 0, transition: { ease: "easeIn", duration: 0.2 } }
                    }}
                    className="absolute text-white/90 font-black text-xs md:text-sm tracking-[0.6em] z-10"
                    style={{ 
                      fontFamily: '"JetBrains Mono", monospace',
                      textShadow: "0 0 10px rgba(255,255,255,0.6)",
                    }}
                  >
                    {stageStingerPhase === 'transmission_complete' ? 'TRANSMISSION' : 'STAGE'}
                  </motion.div>

                  {/* Giant Center Number, FINAL, or COMPLETE */}
                  <motion.div
                    key={`num-${stageStingerPhase}-${stageStingerNumber}`}
                    variants={{
                      initial: { scale: 0.2, rotate: -45, opacity: 0 },
                      animate: { 
                        scale: 1.1, 
                        rotate: 0, 
                        opacity: 1, 
                        transition: { type: "spring", stiffness: 180, damping: 10, delay: 0.1 } 
                      },
                      exit: { scale: 1.6, opacity: 0, transition: { ease: "easeIn", duration: 0.2 } }
                    }}
                    className={`absolute text-white font-black z-10 text-center px-4 whitespace-nowrap ${
                      stageStingerPhase === 'transmission_complete' || stageStingerNumber === 5 || (stageStingerPhase === 'cleared' && stageStingerNumber === 6)
                        ? 'text-4xl sm:text-5xl md:text-6xl'
                        : 'text-5xl sm:text-7xl md:text-8xl'
                    }`}
                    style={{ 
                      fontFamily: '"Impact", "Arial Black", sans-serif',
                      textShadow: "0 0 25px rgba(255,255,255,0.95), 0 0 50px rgba(0,229,255,0.6)",
                      lineHeight: 1,
                    }}
                  >
                    {stageStingerPhase === 'transmission_complete'
                      ? 'COMPLETE'
                      : stageStingerPhase === 'cleared'
                        ? (stageStingerNumber! - 1 === 5 ? 'FINAL' : stageStingerNumber! - 1)
                        : (stageStingerNumber === 5 ? 'FINAL' : stageStingerNumber)}
                  </motion.div>

                  {/* Slide-in Bottom Status Text */}
                  <motion.div
                    key={`bottom-${stageStingerPhase}-${stageStingerNumber}`}
                    variants={{
                      initial: { scale: 0.5, y: 98, opacity: 0 },
                      animate: { 
                        scale: 1, 
                        y: 80, 
                        opacity: 1, 
                        transition: { type: "spring", stiffness: 150, damping: 12, delay: 0.3 } 
                      },
                      exit: { scale: 1.2, y: 98, opacity: 0, transition: { ease: "easeIn", duration: 0.2 } }
                    }}
                    className="absolute font-black text-[10px] sm:text-xs md:text-sm tracking-[0.3em] sm:tracking-[0.4em] whitespace-nowrap z-10"
                    style={{ 
                      fontFamily: '"JetBrains Mono", monospace',
                      textShadow: stageStingerPhase === 'transmission_complete'
                        ? "0 0 20px rgba(57,255,20,0.95), 0 0 35px rgba(57,255,20,0.5)"
                        : stageStingerPhase === 'cleared' 
                          ? "0 0 15px rgba(255,20,147,0.95), 0 0 30px rgba(255,20,147,0.5)"
                          : "0 0 15px rgba(0,229,255,0.95), 0 0 30px rgba(0,229,255,0.5)",
                      color: stageStingerPhase === 'transmission_complete' ? '#39FF14' : stageStingerPhase === 'cleared' ? '#FF1493' : '#00E5FF',
                    }}
                  >
                    {stageStingerPhase === 'transmission_complete'
                      ? t('TRANSMISSION COMPLETE')
                      : stageStingerPhase === 'cleared'
                        ? t('CLEARED!')
                        : stageStingerNumber >= 3
                          ? (stageStingerNumber === 3
                              ? ARCHETYPE_METAS[activeArchetype]?.stage3Title.replace('STAGE 3: ', '')
                              : stageStingerNumber === 4
                                ? ARCHETYPE_METAS[activeArchetype]?.stage4Title.replace('STAGE 4: ', '')
                                : ARCHETYPE_METAS[activeArchetype]?.stage5Title.replace('STAGE 5: ', ''))
                          : t('GO!')}
                  </motion.div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          <canvas
            ref={canvasRef}
            className="absolute inset-0"
            style={{ touchAction: 'none' }}
            onTouchStart={onTouchStart}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            data-testid="canvas-game"
          />

          {/* Initial Buffering indicator over live rolling canvas */}
          {phase === "buffering" && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none z-30"
              style={{ background: "rgba(8,8,18,0.4)", backdropFilter: "blur(2px)" }}
            >
              <div
                className="font-mono text-xs tracking-[0.3em] font-bold"
                style={{ color: "#39FF14", textShadow: "0 0 12px rgba(57,255,20,0.6)" }}
              >
                {t(loadMsg || "STREAMING AUDIO STEMS...")}
              </div>
            </div>
          )}

          {/* Floating Judgment Text Overlay Layer (On-Key Animation for Non-Touch Input) */}
          {opts.judgmentText && (
            <div ref={judgmentOverlayRef} className="absolute inset-0 pointer-events-none overflow-hidden z-40" />
          )}

          {/* Floating Center Judgment Banner (Banner Animation for Touch Input) */}
          {opts.judgmentText && (
            <div ref={judgmentBannerRef} className="absolute inset-0 pointer-events-none overflow-hidden z-40" />
          )}

          {/* Right-Side Vertical Judgment Stream (Last 20 Judgments, Bottom-to-Top, Upper-Right Quadrant 3/4 from Bottom) */}
          {opts.judgmentText && (
            <div
              className={`absolute right-2 sm:right-3.5 bottom-[52%] sm:bottom-[48%] z-35 ${opts.hudStyle === 'beta' ? 'flex' : 'hidden sm:flex'} flex-col justify-end items-end gap-1 pointer-events-none select-none overflow-hidden max-h-[190px] sm:max-h-[260px]`}
              style={{
                maskImage: 'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)',
                WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)',
              }}
            >
              <div className="flex items-center gap-1 mb-0.5 px-1 opacity-40 font-mono text-[7px] tracking-[0.18em] uppercase text-white/70">
                <span>◈</span>
                <span>{t('LOG // LAST 20')}</span>
              </div>
              <div
                ref={judgmentStreamRef}
                className="flex flex-col justify-end items-end gap-1 w-full"
              />
            </div>
          )}

          {/* Comprehensive Transmission Loading HUD */}
          {(phase === "loading" || phase === "buffering") && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-4 sm:p-6 z-[90] overflow-y-auto"
              style={{
                background: "radial-gradient(ellipse 80% 80% at 50% 50%, rgba(14,14,26,0.96) 0%, rgba(6,6,12,0.98) 100%)",
                backdropFilter: "blur(16px)",
              }}
            >
              {/* Transmission Signal Header */}
              <div className="w-full max-w-lg flex items-center justify-between mb-4 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                  </span>
                  <span className="font-mono text-[11px] font-bold tracking-[0.25em] text-emerald-400 uppercase">
                    📡 TRANSMISSION RECEIVER ONLINE
                  </span>
                </div>
                <div className="font-mono text-[10px] tracking-widest px-2.5 py-1 rounded bg-white/5 border border-white/10 text-white/70 uppercase">
                  STEP {loadState.step} / 5
                </div>
              </div>

              {/* Song Card */}
              {song && (
                <div className="w-full max-w-lg glass-panel p-4 mb-4 rounded-xl border border-white/10 flex items-center gap-4 bg-black/40">
                  {song.coverArt ? (
                    <img
                      src={song.coverArt}
                      alt={song.title}
                      className="w-16 h-16 sm:w-20 sm:h-20 object-cover rounded-lg border border-white/15 shadow-lg flex-shrink-0 animate-pulse"
                    />
                  ) : (
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-zinc-800 border border-white/10 flex items-center justify-center text-white/30 flex-shrink-0">
                      <TransmissionIcon size={28} />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-mono text-[10px] tracking-widest text-[#FF1493] font-bold uppercase mb-0.5">
                      SIGNAL: TRANSMISSION #{song.day || songId}
                    </div>
                    <h3 className="font-mono font-black text-base sm:text-lg text-white truncate leading-tight">
                      {song.title}
                    </h3>
                    <div className="font-mono text-[11px] text-white/50 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>{song.bpm || 120} BPM</span>
                      <span>•</span>
                      <span>{song.notes?.length || 0} NOTES</span>
                      {song.difficultyLevel && (
                        <>
                          <span>•</span>
                          <span className="text-amber-400 font-bold">DIFF {song.difficultyLevel}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Current Step Label & Main Progress Bar */}
              <div className="w-full max-w-lg mb-4">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="font-mono text-xs font-bold tracking-wider text-cyan-300 uppercase flex items-center gap-2">
                    <span>✦ {t(loadState.stepLabel)}</span>
                  </div>
                  <div className="font-mono text-sm font-black text-cyan-400">
                    {loadState.pct}%
                  </div>
                </div>

                {/* Main Dual-Layer Progress Bar */}
                <div className="relative w-full h-3.5 bg-black/60 rounded-full overflow-hidden border border-white/15 p-0.5 shadow-inner">
                  <div
                    className="h-full rounded-full transition-all duration-200 bg-gradient-to-r from-emerald-400 via-cyan-400 to-[#FF1493] shadow-[0_0_12px_rgba(0,240,255,0.6)]"
                    style={{ width: `${Math.max(3, loadState.pct)}%` }}
                  />
                </div>

                <div className="font-mono text-[11px] text-white/60 mt-1.5 truncate">
                  {t(loadState.detailMsg || loadMsg)}
                </div>
              </div>

              {/* Detailed Metrics 4-Grid */}
              <div className="w-full max-w-lg grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                {/* Metric 1: Downloaded / Total */}
                <div className="glass-panel p-2.5 rounded-lg border border-white/10 bg-white/[0.02]">
                  <div className="font-mono text-[9px] text-white/40 tracking-wider uppercase mb-1">
                    DOWNLOADED
                  </div>
                  <div className="font-mono text-xs font-bold text-white truncate">
                    {formatLoadBytes(loadState.bytesLoaded)}
                    {loadState.bytesTotal > 0 && (
                      <span className="text-[10px] text-white/40 font-normal block truncate">
                        / {formatLoadBytes(loadState.bytesTotal)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Metric 2: Download Left */}
                <div className="glass-panel p-2.5 rounded-lg border border-white/10 bg-white/[0.02]">
                  <div className="font-mono text-[9px] text-white/40 tracking-wider uppercase mb-1">
                    DATA LEFT
                  </div>
                  <div className="font-mono text-xs font-bold text-amber-300 truncate">
                    {loadState.bytesTotal > 0 && loadState.bytesLoaded > 0 ? (
                      formatLoadBytes(Math.max(0, loadState.bytesTotal - loadState.bytesLoaded))
                    ) : (
                      <span className="text-white/40">--</span>
                    )}
                  </div>
                </div>

                {/* Metric 3: Download Speed */}
                <div className="glass-panel p-2.5 rounded-lg border border-white/10 bg-white/[0.02]">
                  <div className="font-mono text-[9px] text-white/40 tracking-wider uppercase mb-1">
                    SPEED
                  </div>
                  <div className="font-mono text-xs font-bold text-emerald-400 truncate">
                    {formatLoadSpeed(loadState.speedBps)}
                  </div>
                </div>

                {/* Metric 4: EST. Time */}
                <div className="glass-panel p-2.5 rounded-lg border border-white/10 bg-white/[0.02]">
                  <div className="font-mono text-[9px] text-white/40 tracking-wider uppercase mb-1">
                    EST. TIME
                  </div>
                  <div className="font-mono text-xs font-bold text-cyan-300 truncate">
                    {formatLoadEta(loadState.etaSeconds)}
                  </div>
                </div>
              </div>

              {/* Live Diagnostic Terminal Ticker */}
              <div className="w-full max-w-lg glass-panel p-3 rounded-lg border border-white/10 bg-black/60 font-mono text-[10px] leading-relaxed">
                <div className="text-white/30 uppercase tracking-widest text-[9px] mb-1 flex items-center justify-between border-b border-white/5 pb-1">
                  <span>ENGINE DIAGNOSTIC FEED</span>
                  <span className="text-emerald-400 font-bold">LIVE</span>
                </div>
                <div className="space-y-0.5 text-white/70">
                  {loadState.logs.length > 0 ? (
                    loadState.logs.slice(-3).map((log, idx) => (
                      <div key={idx} className="truncate">
                        <span className="text-cyan-400 font-bold">&gt;</span> {log}
                      </div>
                    ))
                  ) : (
                    <div className="text-white/30 italic">&gt; Waiting for signal…</div>
                  )}
                </div>
              </div>

              {/* Connectivity Safeguard Button */}
              {loadState.step === 4 && (
                <div className="mt-3 w-full max-w-lg flex justify-center">
                  <button
                    onClick={() => {
                      setPhase("loading");
                      setRetryCount((prev) => prev + 1);
                    }}
                    className="px-3.5 py-1.5 font-mono text-[10px] tracking-widest text-white/50 hover:text-white bg-white/5 hover:bg-white/15 border border-white/10 rounded-md transition-all cursor-pointer uppercase flex items-center gap-2"
                  >
                    <span>{t('↺ STUCK OR SLOW? FORCE RETRY TRANSMISSION')}</span>
                  </button>
                </div>
              )}
            </div>
          )}


          {/* Audio error recovery — tap to unlock audio.play() with a fresh gesture */}
          {phase === "audioError" && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-6"
              style={{ background: "rgba(12,12,20,0.97)" }}
              onClick={async () => {
                const audio = audioRef.current;
                if (!audio) return;
                try {
                  audio.currentTime = playbackStartRef.current;
                  // Canvas safety net on recovery too
                  const c = canvasRef.current;
                  const w = canvasWrapperRef.current;
                  if (c && w && w.clientWidth > 0 && w.clientHeight > 0) {
                    const dpr = getEffectiveDpr(optsRef.current?.renderResolution);
                    const targetWidth = Math.max(320, Math.floor(w.clientWidth * dpr));
                    const targetHeight = Math.max(240, Math.floor(w.clientHeight * dpr));
                    if (c.width !== targetWidth || c.height !== targetHeight) {
                      c.width = targetWidth;
                      c.height = targetHeight;
                      c.style.width = `${w.clientWidth}px`;
                      c.style.height = `${w.clientHeight}px`;
                      const ctx = c.getContext("2d");
                      if (ctx) {
                        ctx.resetTransform();
                        ctx.scale(dpr, dpr);
                      }
                      // Pre-render static track surface offscreen cache on resize
                      const diffLevel = songRef.current?.difficultyLevel ?? 5;
                      disposeCanvas(offscreenCanvasRef.current);
                      offscreenCanvasRef.current = prerenderStaticTrack(
                        w.clientWidth,
                        w.clientHeight,
                        dpr,
                        diffLevel,
                        laneColorsRef.current,
                        optsRef.current.gameTrack
                      );
                    }
                  }

                  // Resume AudioContext during user gesture!
                  if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
                    await audioCtxRef.current.resume();
                  }
                  await audioManager.ensureReady();

                  phaseRef.current = "playing";
                  setPhase("playing");
                  rafRef.current = requestAnimationFrame(() => drawRef.current?.());

                  await audio.play();
                } catch {
                  phaseRef.current = "audioError";
                  setPhase("audioError");
                  cancelAnimationFrame(rafRef.current);
                }
              }}
            >
              <div
                className="font-mono font-bold tracking-[0.3em]"
                style={{ fontSize: 11, color: "rgba(255,255,255,0.3)", letterSpacing: "0.35em" }}
              >
                {t('AUDIO BLOCKED')}
              </div>
              <div
                className="font-mono font-bold tracking-[0.2em] text-center"
                style={{ fontSize: 28, color: "#FF1493", textShadow: "0 0 40px rgba(255,20,147,0.7)" }}
              >
                {t('TAP TO START')}
              </div>
              <div
                className="font-mono text-center"
                style={{ fontSize: 10, color: "rgba(255,255,255,0.2)", letterSpacing: "0.2em", maxWidth: 220, lineHeight: 1.8 }}
              >
                {t('YOUR BROWSER NEEDS A TAP')}<br />{t('TO ALLOW AUDIO PLAYBACK')}
              </div>
            </div>
          )}

          {/* Audio download/load error overlay */}
          {phase === "loadError" && (
            <div
              className="absolute inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md animate-in fade-in duration-300"
            >
              <div className="glass-panel p-8 max-w-sm w-full mx-4 text-center border-t-2 border-white/20 shadow-2xl">
                <div className="font-mono font-bold text-xs tracking-[0.4em] text-red-500 mb-6 uppercase">
                  {t('TRANSMISSION FAILURE')}
                </div>
                <h2 className="font-mono font-bold text-2xl text-white mb-4 tracking-tighter">
                  {t('LOADING FAILED')}
                </h2>
                <p className="font-mono text-xs text-white/50 mb-8 leading-relaxed">
                  {t("Couldn't download the track. Check your connection and try again.")}
                </p>
                
                <div className="flex flex-col gap-4">
                  <button
                    onClick={() => {
                      setPhase("loading");
                      setRetryCount((prev) => prev + 1);
                    }}
                    className="w-full py-4 font-mono font-bold text-sm tracking-[0.3em] bg-gradient-to-r from-[#FF1493] to-[#FF7A33] text-white rounded-lg hover:scale-[1.02] active:scale-95 transition-all shadow-lg cursor-pointer"
                  >
                    {t('TRY AGAIN')}
                  </button>
                  
                  <button
                    onClick={doAbandon}
                    className="w-full py-4 font-mono font-bold text-xs tracking-[0.2em] bg-white/5 text-white/60 border border-white/10 rounded-lg hover:bg-white/10 hover:text-white transition-all cursor-pointer"
                  >
                    {t('ABORT MISSION')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Ownership lock — card required to play this transmission */}
          {phase === "locked" && lockedSong && (
            <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-md animate-in fade-in duration-300">
              <div className="glass-panel p-8 max-w-sm w-full mx-4 text-center border-t-2 border-[#FFD700]/40 shadow-2xl">
                <div className="font-mono font-bold text-xs tracking-[0.4em] text-[#FFD700] mb-6 uppercase">
                  🔒 Card required
                </div>
                <h2 className="font-mono font-bold text-2xl text-white mb-2 tracking-tight">
                  {lockedSong.title}
                </h2>
                <p className="font-mono text-[10px] text-white/50 mb-8 leading-relaxed uppercase tracking-widest">
                  Day {lockedSong.day} · own the card to play this transmission
                </p>

                <div className="flex flex-col gap-4">
                  {lockedSong.day === getCurrentDay() ? (
                    <button
                      onClick={handleClaimAndPlay}
                      disabled={claimingCard}
                      className="w-full py-4 font-mono font-bold text-sm tracking-[0.3em] bg-gradient-to-r from-[#FFD700] to-[#FF7A33] text-black rounded-lg hover:scale-[1.02] active:scale-95 transition-all shadow-lg cursor-pointer disabled:opacity-50 uppercase"
                    >
                      {claimingCard ? "CLAIMING…" : "Claim free card & play"}
                    </button>
                  ) : (
                    <button
                      onClick={() => setLocation("/vault")}
                      className="w-full py-4 font-mono font-bold text-sm tracking-[0.3em] bg-gradient-to-r from-[#FFD700] to-[#FF7A33] text-black rounded-lg hover:scale-[1.02] active:scale-95 transition-all shadow-lg cursor-pointer uppercase"
                    >
                      Get this card
                    </button>
                  )}

                  <button
                    onClick={() => setLocation(lockedOrigin)}
                    className="w-full py-4 font-mono font-bold text-xs tracking-[0.2em] bg-white/5 text-white/60 border border-white/10 rounded-lg hover:bg-white/10 hover:text-white transition-all cursor-pointer uppercase"
                  >
                    Back
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Countdown: TRANSMISSION INCOMING -> ARE YOU READY??! -> GO! */}
          {phase === "countdown" && (() => {
            const songTheme = getSongIntroTheme(laneColorsRef.current);
            return (
              <div
                className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-40 overflow-hidden"
                style={{
                  background: "radial-gradient(ellipse 70% 60% at 50% 50%, rgba(14,16,40,0.55) 0%, rgba(8,8,18,0.75) 80%)",
                  backdropFilter: "blur(3px)",
                }}
              >
                {countdown === 2 && (
                  <div className="flex flex-col items-center justify-center px-4">
                    <div
                      className="font-mono font-black text-center tracking-[0.35em] uppercase text-xs md:text-sm mb-3 flex items-center justify-center gap-2.5"
                      style={{ color: songTheme.subLabelColor, textShadow: songTheme.subLabelGlow }}
                    >
                      <TransmissionIcon size={20} className="animate-pulse" color={songTheme.subLabelColor} />
                      <span>INCOMING SIGNAL</span>
                      <TransmissionIcon size={20} className="animate-pulse" color={songTheme.subLabelColor} />
                    </div>
                    <div
                      className="font-mono font-black text-center tracking-tight text-3xl sm:text-5xl md:text-6xl lg:text-7xl"
                      style={{
                        lineHeight: 1.1,
                        background: songTheme.titleGradient,
                        WebkitBackgroundClip: "text",
                        WebkitTextFillColor: "transparent",
                        filter: songTheme.titleFilter,
                        fontFamily: '"Impact", "Arial Black", sans-serif',
                      }}
                    >
                      TRANSMISSION INCOMING
                    </div>
                  </div>
                )}

                {countdown === 1 && (
                  <div className="flex flex-col items-center justify-center px-4">
                    <div
                      className="font-mono font-black text-center tracking-[0.35em] uppercase text-xs md:text-sm mb-3"
                      style={{ color: songTheme.subLabelColor, textShadow: songTheme.subLabelGlow }}
                    >
                      ✦ PREPARE FOR HIGHWAY ✦
                    </div>
                    <div
                      className="font-mono font-black text-center tracking-tight text-3xl sm:text-5xl md:text-6xl lg:text-7xl"
                      style={{
                        lineHeight: 1.1,
                        background: songTheme.titleGradient,
                        WebkitBackgroundClip: "text",
                        WebkitTextFillColor: "transparent",
                        filter: songTheme.titleFilter,
                        fontFamily: '"Impact", "Arial Black", sans-serif',
                      }}
                    >
                      ARE YOU READY??!
                    </div>
                  </div>
                )}

                {countdown === 0 && (
                  <div
                    className="font-mono font-black text-center text-7xl sm:text-8xl md:text-9xl lg:text-[140px]"
                    style={{
                      lineHeight: 1,
                      background: songTheme.goGradient,
                      WebkitBackgroundClip: "text",
                      WebkitTextFillColor: "transparent",
                      filter: songTheme.goFilter,
                      fontFamily: '"Impact", "Arial Black", sans-serif',
                    }}
                  >
                    GO!
                  </div>
                )}
              </div>
            );
          })()}

          {/* Continue overlay */}
          {phase === "continue" && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-7"
              style={{
                background: "rgba(8,8,14,0.96)",
                backdropFilter: "blur(6px)",
              }}
            >
              {/* Header */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="font-mono font-bold tracking-[0.35em]"
                  style={{
                    fontSize: 28,
                    color: "#FF1493",
                    textShadow: "0 0 40px rgba(255,20,147,0.9)",
                  }}
                >
                  {t('SIGNAL LOST')}
                </div>
                <div
                  className="font-mono text-xs tracking-[0.25em]"
                  style={{ color: "rgba(255,255,255,0.35)" }}
                >
                  {t(3 - continueUsedRef.current === 1 ? '{n} CONTINUE REMAINING' : '{n} CONTINUES REMAINING', { n: 3 - continueUsedRef.current })}
                </div>
              </div>

              {/* 3 miss pips — all lit */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="font-mono text-xs tracking-[0.25em]"
                  style={{ color: "rgba(255,255,255,0.28)" }}
                >
                  {t('3 STRIKES')}
                </div>
                <div className="flex gap-3">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      style={{
                        width: 16,
                        height: 16,
                        background: "#FF1493",
                        boxShadow: "0 0 14px rgba(255,20,147,0.75)",
                      }}
                    />
                  ))}
                </div>
              </div>

              {/* Continue bank — shows how many are used/remaining */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="font-mono text-xs tracking-[0.25em]"
                  style={{ color: "rgba(255,255,255,0.28)" }}
                >
                  {t('CONTINUES')}
                </div>
                <div className="flex gap-3">
                  {[0, 1, 2].map((i) => {
                    const used = continueUsedRef.current;
                    // Slots 0..used-1 are spent, current one is being used (pulse), rest available
                    const isSpent = i < used;
                    const isCurrent = i === used;
                    return (
                      <div
                        key={i}
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: "50%",
                          background: isSpent
                            ? "rgba(255,255,255,0.08)"
                            : isCurrent
                            ? "#FF1493"
                            : "rgba(255,20,147,0.35)",
                          border: isSpent
                            ? "1.5px solid rgba(255,255,255,0.12)"
                            : `1.5px solid #FF1493`,
                          boxShadow: isCurrent
                            ? "0 0 12px rgba(255,20,147,0.9)"
                            : "none",
                          transition: "all 0.3s ease",
                        }}
                      />
                    );
                  })}
                </div>
                {continueUsedRef.current >= 2 && (
                  <div
                    className="font-mono text-xs tracking-[0.2em]"
                    style={{ color: "rgba(255,80,80,0.8)" }}
                  >
                    {t('LAST CHANCE')}
                  </div>
                )}
              </div>

              {/* Continue button */}
              <button
                onClick={doReturn}
                className="font-mono font-bold tracking-[0.3em] px-10 py-3"
                style={{
                  background: "rgba(255,20,147,0.12)",
                  border: "2px solid #FF1493",
                  color: "#FF1493",
                  textShadow: "0 0 20px rgba(255,20,147,0.7)",
                  boxShadow: "0 0 30px rgba(255,20,147,0.2)",
                  clipPath:
                    "polygon(8px 0%,100% 0%,calc(100% - 8px) 100%,0% 100%)",
                }}
              >
                {t('▶ CONTINUE')}
              </button>

              {/* Countdown + abandon */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="font-mono text-xs"
                  style={{
                    color: "rgba(255,255,255,0.22)",
                    letterSpacing: "0.2em",
                  }}
                >
                  {t('AUTO-ABANDON IN {n}s', { n: continueCountdown })}
                </div>
                <button
                  onClick={doAbandon}
                  className="font-mono text-xs tracking-[0.25em]"
                  style={{
                    color: "rgba(255,255,255,0.22)",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                  }}
                >
                  {t('ABANDON RUN')}
                </button>
              </div>
            </div>
          )}


          {/* Rewinding overlay — VHS tape rewind visual */}
          {phase === "rewinding" && (
            <div
              className="absolute inset-0 overflow-hidden rewind-overlay"
              style={{ background: "rgba(6,6,12,0.15)", pointerEvents: "none" }}
            >
              {/* CRT scan lines */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    "repeating-linear-gradient(0deg,transparent,transparent 3px,rgba(0,0,0,0.28) 3px,rgba(0,0,0,0.28) 6px)",
                }}
              />
              {/* Glitch bands */}
              <div className="absolute inset-0 rewind-glitch pointer-events-none" />
              {/* Center text */}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none">
                <div
                  className="font-mono font-bold rewind-flicker"
                  style={{
                    fontSize: 34,
                    color: "#39FF14",
                    textShadow: "0 0 40px rgba(57,255,20,0.9)",
                    letterSpacing: "0.28em",
                  }}
                >
                  ◀◀ REWINDING
                </div>
                <div
                  className="font-mono text-xs"
                  style={{
                    color: "rgba(57,255,20,0.4)",
                    letterSpacing: "0.2em",
                  }}
                >
                  BACKING UP 2.5 SECONDS
                </div>
              </div>
            </div>
          )}

          {/* Frame-Perfect 100% PERFECT+ Video Export Modal */}
          <VideoExportModal
            isOpen={isExportModalOpen}
            isRecording={isRecordingVideo}
            recordingProgress={recordingProgress}
            frameCount={frameCount}
            videoUrl={videoUrl}
            videoBlob={videoBlob}
            mimeType={videoMimeType}
            songTitle={song?.title || "Transmission"}
            artistName={song?.artist || "PIM Artist"}
            onClose={() => {
              setIsExportModalOpen(false);
              sessionStorage.removeItem(`export_video_${songId}`);
              if (isTutorial) {
                setLocation(`/tutorial?phase=results&score=${gs.score}`);
              } else {
                setLocation(`/results/${songId}`);
              }
            }}
          />

        </div>
      </div>

      {/* ── STAGE FADE-OUT TRANSITION TO RESULTS ── */}
      <AnimatePresence>
        {isStageFadingOut && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.65, ease: "easeInOut" }}
            className="fixed inset-0 bg-black pointer-events-none z-[100]"
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
//  KEY NOTE DRAWING — ivory piano key with colored center stripe
// ═══════════════════════════════════════════════════════════════
function drawKey(
  ctx: CanvasRenderingContext2D,
  rawNoteX: number,
  rawNoteY: number,
  rawNoteW: number,
  rawNoteH: number,
  rawR: number,
  lc: string,
  prog: number,
  isHold: boolean,
  swipeDirection?: Note['swipeDirection'],
  timeOffset: number = 0,
  noteType?: NoteType,
  /** Sprite-cache pass: skip the skin hook and the moving sheen (noteSkins stamps it live). */
  bare = false,
) {
  const noteW = Number.isFinite(rawNoteW) && rawNoteW > 0 ? rawNoteW : 60;
  const noteH = Number.isFinite(rawNoteH) && rawNoteH > 0 ? rawNoteH : 40;
  const noteX = Number.isFinite(rawNoteX) ? rawNoteX : 0;
  const noteY = Number.isFinite(rawNoteY) ? rawNoteY : 0;
  const r = Number.isFinite(rawR) ? rawR : 12;

  const centerX = noteX + noteW / 2;
  const centerY = noteY;

  ctx.save();
  ctx.translate(centerX, centerY);

  // A note skin (see ./noteSkins) draws every note type itself; 'classic' falls through.
  if (!bare && drawSkinnedKey(ctx, noteW, noteH, lc, prog, isHold, swipeDirection, noteType, timeOffset)) {
    ctx.restore();
    return;
  }

  // ── 0. SPECIAL CUSTOM GEOMETRY FOR MINE HAZARD NOTES ──
  if (noteType === 'mine') {
    const timeNow = Date.now() + timeOffset;
    const pulse = 1.0 + 0.15 * Math.sin(timeNow / 90);
    const mSize = Math.min(noteW * 0.45, noteH * 0.75) * pulse;

    // Spiked Octagon Hazard Orb
    ctx.save();
    ctx.shadowColor = "#FF003C";
    ctx.shadowBlur = lerp(18, 38, prog);

    // Dark danger core gradient — richer with more depth
    const mineGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, mSize);
    mineGrad.addColorStop(0, "#FF4D6D");
    mineGrad.addColorStop(0.15, "#FF1A40");
    mineGrad.addColorStop(0.4, "#B91C1C");
    mineGrad.addColorStop(0.65, "#800014");
    mineGrad.addColorStop(0.85, "#2B0007");
    mineGrad.addColorStop(1, "#0D0002");
    ctx.fillStyle = mineGrad;

    // Octagonal path with corner spikes
    ctx.beginPath();
    const sides = 8;
    for (let i = 0; i < sides; i++) {
      const a = (i * Math.PI * 2) / sides + (timeNow / 1200);
      const dist = (i % 2 === 0 ? mSize : mSize * 0.78);
      const px = Math.cos(a) * dist;
      const py = Math.sin(a) * dist;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // High contrast neon danger border
    ctx.strokeStyle = "#FF003C";
    ctx.lineWidth = 3.0;
    ctx.stroke();

    // Inner yellow/black hazard warning stripes ring
    ctx.save();
    ctx.clip();
    const ringRadius = mSize * 0.65;
    ctx.strokeStyle = "#FACC15";
    ctx.lineWidth = 4;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -(timeNow / 30) % 12;
    ctx.beginPath();
    ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // ☠ SKULL CENTER EMBLEM with pulsing glow
    ctx.save();
    const skullPulse = 1.0 + 0.12 * Math.sin(timeNow / 100);
    ctx.shadowColor = '#FF003C';
    ctx.shadowBlur = 14 * skullPulse;
    ctx.fillStyle = '#FCA5A5';
    ctx.font = `900 ${Math.round(mSize * 0.72)}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('☠', 0, -1);
    ctx.restore();

    // Danger pill badge below skull
    ctx.save();
    const pillW = mSize * 1.1;
    const pillH = mSize * 0.38;
    ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
    ctx.beginPath();
    ctx.roundRect(-pillW / 2, mSize * 0.32, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = '#EF4444';
    ctx.shadowBlur = 8;
    ctx.stroke();

    ctx.fillStyle = '#FCA5A5';
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.font = `900 ${Math.round(mSize * 0.26)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AVOID', 0, mSize * 0.32 + pillH / 2);
    ctx.restore();

    ctx.restore();
    ctx.restore();
    return;
  }

  // ── Rotations for Swipes ──
  const rotations: Record<string, number> = {
    'right': 0,
    'down-right': Math.PI / 4,
    'down': Math.PI / 2,
    'down-left': 3 * Math.PI / 4,
    'left': Math.PI,
    'up-left': -3 * Math.PI / 4,
    'up': -Math.PI / 2,
    'up-right': -Math.PI / 4,
  };

  const isHoldHead = noteType === 'hold' || noteType === 'hold-swipe' || noteType === 'slide' || noteType === 'zigzag';
  const m = (swipeDirection && !isHold && !isHoldHead && noteType !== 'lift') ? 1.0 : 0;

  const swipeRot = swipeDirection && m > 0 ? (rotations[swipeDirection] || 0) : 0;

  // ── 1. Define Key Body Path ──
  const buildBodyPath = () => {
    ctx.beginPath();
    if (m > 0) {
      const w = noteW / 2;
      const h = noteH / 2;
      const br = lerp(r, 8, m);
      const pinchX = lerp(w, w * 0.2, m);
      const indentX = lerp(-w, -w * 0.35, m);

      ctx.moveTo(-w + br, -h);
      ctx.arcTo(pinchX, -h, w, 0, br);
      ctx.arcTo(w, 0, pinchX, h, br);
      ctx.arcTo(pinchX, h, -w, h, br);
      ctx.arcTo(-w, h, indentX, 0, br);
      ctx.arcTo(indentX, 0, -w, -h, br);
      ctx.arcTo(-w, -h, -w + br, -h, br);
      ctx.closePath();
    } else {
      ctx.roundRect(-noteW / 2, -noteH / 2, noteW, noteH, r);
    }
  };

  // ── 1b. 3D Slab: contact shadow + side walls under the top face ──
  const warpHue = (Date.now() / 5) % 360;
  const isWarp = noteType === 'warp' || noteType === 'warp-clear';
  const wallColor = isHold ? (lc || "#FFD700")
                  : isWarp ? `hsl(${warpHue}, 100%, 60%)`
                  : noteType === 'remix' ? '#00F5D4'
                  : noteType === 'break' ? '#FF7B00'
                  : noteType === 'accent' ? '#CCFF00'
                  : noteType === 'lift' ? '#00FF88'
                  : noteType === 'zigzag' ? '#A855F7'
                  : noteType === 'burst' ? '#FF5500'
                  : lc;
  if (noteType !== 'ghost') {
    drawSlabBody(ctx, () => {
      if (swipeRot) ctx.rotate(swipeRot);
      buildBodyPath();
      if (swipeRot) ctx.rotate(-swipeRot);
    }, noteW, noteH, prog, wallColor, { isHold });
  }

  if (swipeRot) ctx.rotate(swipeRot);
  buildBodyPath();

  // ── 2. Render Body Fill (Customized per note type) ──
  if (isHold) {
    const stageColor = lc || "#FFD700";
    const goldGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    goldGrad.addColorStop(0, "#FFF7ED");
    goldGrad.addColorStop(0.2, "#FFD700");
    goldGrad.addColorStop(0.6, stageColor);
    goldGrad.addColorStop(1, "#3B0764");
    ctx.fillStyle = goldGrad;
    ctx.shadowColor = stageColor;
    ctx.shadowBlur = lerp(4, 12, prog);
    ctx.shadowOffsetY = 0;
  } else if (isWarp) {
    // Secret warp: a rainbow body whose colours keep cycling
    const warpGrad = ctx.createLinearGradient(-noteW / 2, 0, noteW / 2, 0);
    for (let k = 0; k <= 4; k++) warpGrad.addColorStop(k / 4, `hsl(${(warpHue + k * 70) % 360}, 100%, 60%)`);
    ctx.fillStyle = warpGrad;
    ctx.shadowColor = `hsl(${warpHue}, 100%, 70%)`;
    ctx.shadowBlur = lerp(10, 22, prog);
    ctx.shadowOffsetY = 0;
  } else if (noteType === 'remix') {
    // Cyberpunk Prismatic Body — Electric Cyan to Deep Magenta
    ctx.shadowColor = "#00F5D4";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const remixGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    remixGrad.addColorStop(0, "#A5F3FC");
    remixGrad.addColorStop(0.3, "#00F5D4");
    remixGrad.addColorStop(0.7, "#FF007F");
    remixGrad.addColorStop(1, "#3b0764");
    ctx.fillStyle = remixGrad;
  } else if (noteType === 'break') {
    // High-Voltage Flame Armored Body — Gold to Orange
    ctx.shadowColor = "#FF7B00";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const breakGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    breakGrad.addColorStop(0, "#FFF7ED");
    breakGrad.addColorStop(0.25, "#FFD700");
    breakGrad.addColorStop(0.7, "#FF7B00");
    breakGrad.addColorStop(1, "#7C2D12");
    ctx.fillStyle = breakGrad;
  } else if (noteType === 'accent') {
    // Emerald / Acid Lime Crystalline Body — Bright Lime
    ctx.shadowColor = "#CCFF00";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const accentGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    accentGrad.addColorStop(0, "#F7FEE7");
    accentGrad.addColorStop(0.3, "#CCFF00");
    accentGrad.addColorStop(0.7, "#15803D");
    accentGrad.addColorStop(1, "#022C22");
    ctx.fillStyle = accentGrad;
  } else if (noteType === 'lift') {
    // Spring Green Body — Bright Mint
    ctx.shadowColor = "#00FF88";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const liftGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    liftGrad.addColorStop(0, "#ECFDF5");
    liftGrad.addColorStop(0.3, "#00FF88");
    liftGrad.addColorStop(0.7, "#047857");
    liftGrad.addColorStop(1, "#022C22");
    ctx.fillStyle = liftGrad;
  } else if (noteType === 'zigzag') {
    // Snaking Neon Violet Body — Deep Purple to Bright Magenta
    ctx.shadowColor = "#A855F7";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const zigzagGrad = ctx.createLinearGradient(-noteW / 2, 0, noteW / 2, 0);
    zigzagGrad.addColorStop(0, "#F0ABFC");
    zigzagGrad.addColorStop(0.3, "#C084FC");
    zigzagGrad.addColorStop(0.7, "#A855F7");
    zigzagGrad.addColorStop(1, "#581C87");
    ctx.fillStyle = zigzagGrad;
  } else if (noteType === 'burst') {
    // Expanding Radiant Pulse Body — Vivid Crimson/Orange
    ctx.shadowColor = "#FF5500";
    ctx.shadowBlur = lerp(6, 14, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const burstGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, noteW / 2);
    burstGrad.addColorStop(0, "#FFFBEB");
    burstGrad.addColorStop(0.4, "#FF5500");
    burstGrad.addColorStop(0.8, "#DC2626");
    burstGrad.addColorStop(1, "#7F1D1D");
    ctx.fillStyle = burstGrad;
  } else if (noteType === 'ghost') {
    // 👻 GHOST NOTE: Semi-transparent Flickering Body — DO NOT TAP
    const ghostFlicker = 0.2 + 0.15 * Math.sin(Date.now() / 80); // Rapid shimmer
    ctx.globalAlpha = ghostFlicker;
    ctx.shadowColor = "rgba(148, 163, 184, 0.3)";
    ctx.shadowBlur = lerp(4, 8, prog);
    const ghostGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    ghostGrad.addColorStop(0, "rgba(226, 232, 240, 0.4)");
    ghostGrad.addColorStop(0.5, "rgba(148, 163, 184, 0.3)");
    ghostGrad.addColorStop(1, "rgba(71, 85, 105, 0.2)");
    ctx.fillStyle = ghostGrad;
  } else {
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = lerp(3, 8, prog);
    ctx.shadowOffsetY = lerp(2, 6, prog);
    const bodyGrad = ctx.createLinearGradient(0, -noteH / 2, 0, noteH / 2);
    bodyGrad.addColorStop(0, "#1c1c1f");
    bodyGrad.addColorStop(0.35, "#0e0e11");
    bodyGrad.addColorStop(0.85, "#08080a");
    bodyGrad.addColorStop(1, "#030304");
    ctx.fillStyle = bodyGrad;
  }
  ctx.fill();

  // ── 2b. Sweeping Glass Sheen ── (left out of cached sprites; drawClassicSheen adds it live)
  if (!bare) {
  ctx.save();
  ctx.clip();
  const now = Date.now() + timeOffset;
  const sheenProgress = (now % 2200) / 2200;
  const sheenX = -noteW + (noteW * 2) * sheenProgress;
  const sheenGrad = ctx.createLinearGradient(sheenX, -noteH / 2, sheenX + noteW * 0.38, noteH / 2);
  if (isHold) {
    sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
    sheenGrad.addColorStop(0.5, "rgba(255, 253, 230, 0.45)");
    sheenGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  } else {
    sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
    sheenGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.38)");
    sheenGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  }
  ctx.fillStyle = sheenGrad;
  ctx.fill();
  ctx.restore();
  }

  // ── 2c. Top-face bevel + gloss so the tile reads as a solid block ──
  if (noteType !== 'ghost') {
    drawTopFaceBevel(ctx, noteW, noteH, wallColor);
    // The gloss pass replaces the current path; restore the body outline for the border strokes.
    buildBodyPath();
  }

  // ── 3. Edge Border Styling ──
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (isHold) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)"; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.strokeStyle = "#D4AF37"; ctx.lineWidth = 2.0; ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)"; ctx.lineWidth = 0.8; ctx.stroke();
  } else if (isWarp) {
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3.0; ctx.stroke();
  } else if (noteType === 'remix') {
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3.0; ctx.stroke();
    ctx.strokeStyle = "#00F5D4"; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (noteType === 'break') {
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3.0; ctx.stroke();
    ctx.strokeStyle = "#FFD700"; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (noteType === 'accent') {
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3.0; ctx.stroke();
    ctx.strokeStyle = "#CCFF00"; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (noteType === 'lift') {
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 3.0; ctx.stroke();
    ctx.strokeStyle = "#00FF88"; ctx.lineWidth = 1.5; ctx.stroke();
  } else {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)"; ctx.lineWidth = 1.25; ctx.stroke();
  }

  if (isHold) {
    // ── 4. WHITE CORE DOT OR ARROW FOR HOLD TERMINUS ──
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = "#FFFFFF";
    ctx.shadowBlur = 12;
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    if (swipeDirection) {
      const sw = noteW * 0.22;
      const sh = noteH * 0.25;
      const rot = rotations[swipeDirection] || 0;
      ctx.save();
      ctx.rotate(rot);
      ctx.moveTo(sw, 0);
      ctx.lineTo(-sw, -sh);
      ctx.lineTo(-sw * 0.4, 0);
      ctx.lineTo(-sw, sh);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    const pulseR = 8 + 3 * Math.sin(Date.now() / 120);
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 - (pulseR - 8) / 6})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
    ctx.stroke();
  } else if (noteType !== 'ghost') {
    // ── 4. COLORED CENTER STRIPE ── (skipped for ghost notes to preserve transparency)
    const stripeColor = noteType === 'remix' ? '#00F5D4' 
                      : noteType === 'break' ? '#FF7B00' 
                      : noteType === 'accent' ? '#CCFF00' 
                      : noteType === 'lift' ? '#00FF88' 
                      : lc;
    const stripeH = Math.max(14, noteH * 0.28);
    ctx.shadowColor = stripeColor;
    ctx.shadowBlur = lerp(12, 28, prog);
    ctx.fillStyle = stripeColor;
    ctx.globalAlpha = 0.95;

    if (swipeDirection && isHoldHead) {
      // ── SLEEK AERODYNAMIC DOUBLE-CHEVRON ARROW FOR HOLD SWIPE HEADS ──
      ctx.save();
      const rot = rotations[swipeDirection] || 0;
      ctx.rotate(rot);

      const arrowScale = Math.min(noteW * 0.28, noteH * 0.35);
      
      // Dual nested glowing chevrons
      for (let c = 0; c < 2; c++) {
        const offset = (c - 0.5) * (arrowScale * 0.55);
        const alpha = c === 0 ? 1.0 : 0.65;
        ctx.globalAlpha = alpha;

        // Outer glow path
        ctx.shadowColor = lc || '#FFD700';
        ctx.shadowBlur = lerp(10, 22, prog);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(2.5, arrowScale * 0.18);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        ctx.moveTo(offset - arrowScale * 0.5, -arrowScale * 0.6);
        ctx.lineTo(offset + arrowScale * 0.4, 0);
        ctx.lineTo(offset - arrowScale * 0.5, arrowScale * 0.6);
        ctx.stroke();

        // Inner neon core accent
        ctx.strokeStyle = lc || '#FFD700';
        ctx.lineWidth = Math.max(1.2, arrowScale * 0.08);
        ctx.stroke();
      }
      ctx.restore();
    } else if (swipeDirection && noteType === 'swipe') {
      // ── WHITE CENTER LINE WITH ROUNDED ARROW TIP & FOLD-CONSTRAINED BOUNDS ──
      ctx.save();

      // Constrain stripe height so it stays strictly within key body fold boundaries
      const swH = Math.min(stripeH * 0.85, noteH * 0.26);
      const halfH = swH / 2;
      const leftX = -noteW / 2 + 6;
      const rightX = noteW / 2 - 8;
      const taperLen = swH * 1.0;
      const tipRadius = Math.max(3.5, swH * 0.28);

      // 1. Outer Colored Glow Arrow Stripe Bar (Smooth Rounded Arrow Tip)
      ctx.shadowColor = stripeColor;
      ctx.shadowBlur = lerp(16, 32, prog);
      ctx.fillStyle = stripeColor;
      ctx.beginPath();
      ctx.moveTo(leftX + 4, -halfH);
      ctx.lineTo(rightX - taperLen, -halfH);
      ctx.arcTo(rightX, 0, rightX - taperLen, halfH, tipRadius); // Smooth Rounded Arrow Tip
      ctx.lineTo(rightX - taperLen, halfH);
      ctx.lineTo(leftX + 4, halfH);
      ctx.lineTo(leftX + halfH * 0.6, 0); // Rear Aerodynamic Notch
      ctx.closePath();
      ctx.fill();

      // 2. Crisp White Center Line Track (Smooth Rounded White Arrow Tip)
      const whiteH = swH * 0.46;
      const wHalfH = whiteH / 2;
      const wLeftX = leftX + 4;
      const wRightX = rightX - 3;
      const wTaperLen = whiteH * 1.0;
      const wTipRadius = Math.max(2.0, whiteH * 0.25);

      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = '#FFFFFF';
      ctx.shadowBlur = 8;
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.moveTo(wLeftX + 3, -wHalfH);
      ctx.lineTo(wRightX - wTaperLen, -wHalfH);
      ctx.arcTo(wRightX, 0, wRightX - wTaperLen, wHalfH, wTipRadius); // Smooth Rounded White Arrow Tip
      ctx.lineTo(wRightX - wTaperLen, wHalfH);
      ctx.lineTo(wLeftX + 3, wHalfH);
      ctx.lineTo(wLeftX + wHalfH * 0.6, 0); // Rear White Notch
      ctx.closePath();
      ctx.fill();

      // 3. Animated Marching Chevrons Inside the White Arrow Track
      const animT = (Date.now() + timeOffset) / 1000;
      const chevCount = 4;
      const chevW = Math.min(noteW * 0.13, 10);
      const chevH = Math.min(whiteH * 0.85, 11);
      const totalSpan = (wRightX - wTaperLen * 0.5) - wLeftX;
      const spacing = totalSpan / chevCount;
      const scrollOffset = (animT * 2.8) % 1.0;

      for (let i = 0; i < chevCount; i++) {
        const rawX = wLeftX + (i + scrollOffset) * spacing;
        if (rawX > wRightX - 3) continue;

        const normPos = (rawX - wLeftX) / totalSpan;
        const baseAlpha = 0.35 + normPos * 0.65;
        const pulse = 0.85 + 0.15 * Math.sin(animT * 6.0 + i * 1.2);
        const alpha = baseAlpha * pulse;

        const sizeScale = 0.75 + normPos * 0.25;
        const cw = chevW * sizeScale;
        const ch = chevH * sizeScale;

        ctx.globalAlpha = alpha;

        // Chevron Path
        ctx.beginPath();
        ctx.moveTo(rawX - cw * 0.5, -ch * 0.5);
        ctx.lineTo(rawX + cw * 0.5, 0);
        ctx.lineTo(rawX - cw * 0.5, ch * 0.5);

        // Layer A: Vivid neon colored glow stroke matching lane/stripe color
        ctx.strokeStyle = stripeColor;
        ctx.shadowColor = stripeColor;
        ctx.shadowBlur = lerp(8, 16, prog) * pulse;
        ctx.lineWidth = Math.max(3.0, cw * 0.28);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Layer B: Dark contrast outline for crisp legibility over the white center line
        ctx.strokeStyle = '#0F172A';
        ctx.shadowBlur = 0;
        ctx.lineWidth = Math.max(1.6, cw * 0.15);
        ctx.stroke();

        // Layer C: Vibrant neon core stroke
        ctx.strokeStyle = stripeColor;
        ctx.lineWidth = Math.max(0.8, cw * 0.08);
        ctx.stroke();
      }
      ctx.globalAlpha = 1.0;
      ctx.restore();
    } else {
      // ── BOLD WHITE CENTER LINE WITH OUTER COLOR GLOW FOR NORMAL NOTES ──
      // 1. Outer Colored Glow Stripe Bar
      ctx.shadowColor = stripeColor;
      ctx.shadowBlur = lerp(16, 32, prog);
      ctx.fillStyle = stripeColor;
      ctx.beginPath();
      ctx.roundRect(-noteW / 2 + 2, -stripeH / 2, noteW - 4, stripeH, stripeH * 0.4);
      ctx.fill();

      // 2. Crisp White Center Line Track matching swipe notes
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = '#FFFFFF';
      ctx.shadowBlur = 8;
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.roundRect(-noteW / 2 + 8, -stripeH * 0.42 / 2, noteW - 16, stripeH * 0.42, stripeH * 0.21);
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }
  }

  // ── 5. SPECIAL HIGH-VISIBILITY ICON EMBLEMS & ANIMATIONS ──
  const nowMs = Date.now() + timeOffset;

  if (noteType === 'remix') {
    // 🎛 REMIX NOTE: Rotating EQ Spectrum Ring + Hologram Badge
    ctx.save();
    const ringRadius = Math.max(noteW, noteH) * 0.52;
    const eqAngle = (nowMs / 300) % (Math.PI * 2);

    // Dark pill container for contrast
    ctx.fillStyle = 'rgba(3, 7, 18, 0.75)';
    ctx.beginPath();
    ctx.roundRect(-22, -10, 44, 20, 10);
    ctx.fill();
    ctx.strokeStyle = '#00F5D4';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Text emblem
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = '#00F5D4';
    ctx.shadowBlur = 10;
    ctx.font = '900 9px "Space Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🎛 REMIX', 0, 0);
    ctx.restore();

  } else if (noteType === 'break') {
    // ⚡ BREAK NOTE: Heavy Voltage Lightning Emblem + Crashing Aura
    ctx.save();
    const pulse = 1.0 + 0.12 * Math.sin(nowMs / 90);
    
    // Dark pill container for high contrast
    ctx.fillStyle = 'rgba(28, 25, 23, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-24, -10, 48, 20, 10);
    ctx.fill();
    ctx.strokeStyle = '#FFD700';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Glowing central text / badge
    ctx.fillStyle = '#FFD700';
    ctx.shadowColor = '#FF7B00';
    ctx.shadowBlur = 12;
    ctx.font = '900 10px "Space Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚡ DROP', 0, 0);

    // Electric aura shockwave ring
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.8)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(0, 0, (noteW / 2 + 4) * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

  } else if (isWarp) {
    // 🌀 WARP NOTE: spinning vortex rings behind a label. The instant warp
    // spins faster and reads WARP; the on-clear warp reads WARP ★.
    ctx.save();
    const spin = (nowMs / (noteType === 'warp' ? 120 : 260)) % (Math.PI * 2);
    ctx.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = `hsl(${(warpHue + k * 120) % 360}, 100%, 70%)`;
      ctx.beginPath();
      ctx.arc(0, 0, noteW / 2 + 4 + k * 4, spin + k, spin + k + Math.PI * 1.2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(10, 0, 30, 0.8)';
    ctx.beginPath();
    ctx.roundRect(-24, -10, 48, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = `hsl(${warpHue}, 100%, 60%)`;
    ctx.shadowBlur = 12;
    ctx.font = '900 10px "Space Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(noteType === 'warp' ? 'WARP' : 'WARP ★', 0, 0);
    ctx.restore();

  } else if (noteType === 'accent') {
    // ✦ ACCENT NOTE: Diamond Flare Starburst
    ctx.save();
    const starPulse = 1.0 + 0.18 * Math.sin(nowMs / 100);
    ctx.shadowColor = '#CCFF00';
    ctx.shadowBlur = 20;

    // Dark pill container
    ctx.fillStyle = 'rgba(2, 44, 34, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-22, -10, 44, 20, 10);
    ctx.fill();
    ctx.strokeStyle = '#CCFF00';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✦ BEAT', 0, 0);
    ctx.restore();

  } else if (noteType === 'lift' && (!swipeDirection || swipeDirection === 'up')) {
    // ▲ LIFT NOTE: Upward Animated Chevrons Cueing Flick
    ctx.save();
    ctx.strokeStyle = '#FFFFFF';
    ctx.shadowColor = '#00FF88';
    ctx.shadowBlur = 16;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const animOffset = (nowMs / 14) % 16;

    for (let i = 0; i < 2; i++) {
      const yPos = 4 - i * 10 + (8 - animOffset * 0.5);
      const alpha = Math.max(0.3, 1.0 - i * 0.4);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(-10, yPos + 4);
      ctx.lineTo(0, yPos - 5);
      ctx.lineTo(10, yPos + 4);
      ctx.stroke();
    }
    ctx.restore();

  } else if (noteType === 'zigzag') {
    // ⚡ ZIGZAG NOTE: Animated Zigzag Wave Pattern + Label
    ctx.save();
    ctx.strokeStyle = '#F0ABFC';
    ctx.shadowColor = '#A855F7';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Animated zigzag wave
    const zigPhase = (nowMs / 200) % (Math.PI * 2);
    const zigAmplitude = 5;
    const zigSegments = 6;
    const zigWidth = noteW - 16;
    const segW = zigWidth / zigSegments;
    ctx.beginPath();
    for (let s = 0; s <= zigSegments; s++) {
      const sx = -zigWidth / 2 + s * segW;
      const sy = (s % 2 === 0 ? -1 : 1) * zigAmplitude * Math.sin(zigPhase + s * 0.5);
      if (s === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    // Label pill
    ctx.fillStyle = 'rgba(88, 28, 135, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-18, 6, 36, 14, 7);
    ctx.fill();
    ctx.fillStyle = '#F0ABFC';
    ctx.font = '700 7px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ZIGZAG', 0, 13);
    ctx.restore();

  } else if (noteType === 'burst') {
    // 💥 BURST NOTE: Pulsing Concentric Expanding Rings + Label
    ctx.save();
    const burstPulse = 1.0 + 0.25 * Math.sin(nowMs / 80);
    const ringRadius = Math.max(noteW, noteH) * 0.48;

    // Three concentric pulsing rings
    for (let ri = 0; ri < 3; ri++) {
      const rScale = 0.5 + ri * 0.25;
      const rAlpha = 0.8 - ri * 0.25;
      ctx.strokeStyle = `rgba(255, 85, 0, ${rAlpha})`;
      ctx.lineWidth = 2.0 - ri * 0.5;
      ctx.shadowColor = '#FF5500';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(0, 0, ringRadius * rScale * burstPulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Label pill
    ctx.fillStyle = 'rgba(127, 29, 29, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-18, -8, 36, 16, 8);
    ctx.fill();
    ctx.fillStyle = '#FFFBEB';
    ctx.shadowColor = '#FF5500';
    ctx.shadowBlur = 10;
    ctx.font = '900 8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BURST', 0, 0);
    ctx.restore();
  }

  ctx.restore();
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
}

/** The classic key's sweeping sheen on its own, for notes stamped from the sprite cache. */
function drawClassicSheen(ctx: CanvasRenderingContext2D, noteW: number, noteH: number, prog: number, timeOffset: number) {
  const now = Date.now() + timeOffset;
  const sheenX = -noteW + noteW * 2 * ((now % 2200) / 2200);
  const sheenGrad = ctx.createLinearGradient(sheenX, -noteH / 2, sheenX + noteW * 0.38, noteH / 2);
  sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
  sheenGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.38)");
  sheenGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.roundRect(-noteW / 2, -noteH / 2, noteW, noteH, lerp(12, 24, prog));
  ctx.fillStyle = sheenGrad;
  ctx.fill();
  ctx.restore();
}

// Let the sprite cache paint still piano keys (the default skin) instead of redrawing them live.
registerClassicKey({
  draw: (ctx, w, h, lc, prog, isHold, swipe, type, timeOffset) => {
    drawKey(ctx, -w / 2, 0, w, h, lerp(12, 24, prog), lc, prog, isHold, swipe, timeOffset ?? 0, type, true);
    return true;
  },
  sheen: drawClassicSheen,
});
