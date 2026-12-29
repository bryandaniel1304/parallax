let cached: boolean | null = null;

/** True when the browser can create a WebGL2 context (checked once, context released immediately). */
export function hasWebGL2(): boolean {
  if (cached !== null) return cached;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    cached = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    cached = false;
  }
  return cached;
}
