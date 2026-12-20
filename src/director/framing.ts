import type { CameraFrame } from '../config/types';

export const FRAME_LIMITS = {
  azimuth: [-180, 180],
  sweep: [-60, 60],
  elevation: [8, 55],
  distance: [1.3, 4.2],
  fov: [28, 55],
} as const;

export function isCameraFrame(value: Record<string, unknown>): value is Record<string, unknown> & CameraFrame {
  return Object.entries(FRAME_LIMITS).every(([key, [min, max]]) => {
    const number = value[key];
    return typeof number === 'number' && Number.isFinite(number) && number >= min && number <= max;
  });
}
