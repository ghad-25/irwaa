/**
 * Optional generative-AI access through the claude.ai artifact host: `window.claude.use("sample")`.
 * Absent in local dev / other hosting -> the feature stays hidden. Rules:
 *  - never called during the first render: `useSample()` asks the host in an effect and lights up when it resolves
 *    (the host resolves null after ~10 s when it cannot provide it);
 *  - the first sample() call asks the viewer for consent, so it is only ever called from a button click;
 *  - errors {code, message}: 'not_granted' hides the feature for this page session, 'rate_limited' shows a short message;
 *    nothing is retried automatically.
 */
import { useEffect, useState } from 'react';

export type SampleMessage = { role: 'user' | 'assistant'; content: string };
export interface SampleOptions {
  onText?: (p: { text: string }) => void; // streams the WHOLE answer so far
  signal?: AbortSignal;
  modelTier?: 'quick' | 'default' | 'complex';
}
export interface SampleResult {
  text: string;
  truncated: boolean;
}
export type SampleFn = (input: string | SampleMessage[], opts?: SampleOptions) => Promise<SampleResult>;
export interface SampleError {
  code: string;
  message: string;
}

declare global {
  interface Window {
    claude?: { use?: (name: string) => Promise<unknown> };
  }
}

let pending: Promise<SampleFn | null> | null = null;
let revoked = false;
const revokeListeners = new Set<() => void>();

/** Ask the host once per page for the "sample" capability. Resolves null when unavailable. Never throws. */
export function getSample(): Promise<SampleFn | null> {
  if (revoked) return Promise.resolve(null);
  if (!pending) {
    pending = (async () => {
      try {
        const host = typeof window !== 'undefined' ? window.claude : undefined;
        if (!host || typeof host.use !== 'function') return null;
        const s = await host.use('sample');
        return typeof s === 'function' ? (s as SampleFn) : null;
      } catch {
        return null;
      }
    })();
  }
  return pending;
}

/** Hide the feature for the rest of this page session (viewer did not grant access). */
export function revokeSample() {
  revoked = true;
  revokeListeners.forEach((l) => l());
}

export function asSampleError(e: unknown): SampleError {
  if (e && typeof e === 'object' && 'code' in e) {
    const o = e as { code: unknown; message?: unknown };
    return { code: String(o.code), message: typeof o.message === 'string' ? o.message : '' };
  }
  if (e instanceof DOMException && e.name === 'AbortError') return { code: 'aborted', message: '' };
  return { code: 'error', message: e instanceof Error ? e.message : String(e) };
}

/** null until (and unless) the host provides sampling. Safe to use anywhere. */
export function useSample(): SampleFn | null {
  const [fn, setFn] = useState<SampleFn | null>(null);
  useEffect(() => {
    let alive = true;
    void getSample().then((s) => {
      if (alive && !revoked) setFn(() => s);
    });
    const off = () => alive && setFn(null);
    revokeListeners.add(off);
    return () => {
      alive = false;
      revokeListeners.delete(off);
    };
  }, []);
  return fn;
}
