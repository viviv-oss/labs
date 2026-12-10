// vovov's public switch, on its own so genres.ts can read it without importing the voice engine (vovov.ts imports
// compose.ts, which imports genres.ts).
//
// vovov is heard on the dev server (and its dev-only test station) until the owner approves the sound; then set
// VOX_PUBLIC to true and the public page writes it too, and the voice-led genres (genres.gen.json "voice": true) join
// the public genre matrix. Kept moments with vovov replay without it until then.
declare const __OZO_DEV__: boolean;

export const VOX_PUBLIC = false;
export const voxLive = (): boolean => VOX_PUBLIC || (typeof __OZO_DEV__ !== 'undefined' && __OZO_DEV__);
