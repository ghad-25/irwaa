/**
 * CRT tool entry point. Prefers the real component at ./CrtTool.tsx (written separately);
 * falls back to the temporary placeholder if that file does not exist at build time.
 */
import type { ComponentType } from 'react';
import Placeholder from './CrtTool.placeholder';

export interface CrtResult {
  seconds: number;
  category: 'normal' | 'delayed';
  confidence: 'high' | 'low';
  method: 'video' | 'manual';
}
export interface CrtToolProps {
  lang: 'ar' | 'en';
  onResult?: (r: CrtResult) => void;
}

type Mod = { default?: ComponentType<CrtToolProps>; CrtTool?: ComponentType<CrtToolProps> };
const found = import.meta.glob<Mod>('./CrtTool.tsx', { eager: true });
const real = found['./CrtTool.tsx'];
const RealComponent = real?.default ?? real?.CrtTool;

export const CrtTool: ComponentType<CrtToolProps> = RealComponent ?? Placeholder;
export const crtIsPlaceholder = !RealComponent;
