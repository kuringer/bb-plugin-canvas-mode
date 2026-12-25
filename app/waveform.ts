// The native player streams independently. Only short, small files get a waveform.
// Keep a fixed number of peaks, never the decoded audio, even while resizing a card.
const BINS = 512;
const cache = new Map<string, Promise<Float32Array | null>>();
let ready = Promise.resolve();

async function decode(url: string) {
  const response = await fetch(url);
  const bytes = Number(response.headers.get("content-length"));
  if (!response.ok || !(bytes > 0 && bytes <= 12_000_000)) {
    await response.body?.cancel();
    return null;
  }
  const context = new OfflineAudioContext(1, 1, 24000);
  const sound = await context.decodeAudioData(await response.arrayBuffer());
  const peaks = new Float32Array(BINS);
  let max = 0;
  for (let c = 0; c < sound.numberOfChannels; c++) {
    const samples = sound.getChannelData(c);
    for (let i = 0; i < BINS; i++) {
      const start = Math.floor(i * samples.length / BINS);
      const end = Math.ceil((i + 1) * samples.length / BINS);
      let peak = peaks[i] ?? 0;
      for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j] ?? 0));
      peaks[i] = peak;
      max = Math.max(max, peak);
    }
  }
  // Normalize even a quiet chime and keep the decay visible.
  return max ? peaks.map((value) => Math.sqrt(value / max)) : null;
}

export function waveform(url: string, duration: number) {
  if (!(duration > 0 && duration <= 90)) return Promise.resolve(null);
  const found = cache.get(url);
  if (found) return found;
  // A canvas may open with many clips. Decode one at a time, never block Play.
  const next = ready.then(() => decode(url)).catch(() => null);
  ready = next.then(() => {});
  if (cache.size >= 256) cache.delete(cache.keys().next().value ?? "");
  cache.set(url, next);
  return next;
}

/** One vertical stroke per bar, in a view box of width count and height 100. */
export function bars(peaks: Float32Array, count: number) {
  let path = "";
  for (let i = 0; i < count; i++) {
    const slice = peaks.subarray(Math.floor(i * peaks.length / count), Math.floor((i + 1) * peaks.length / count));
    const height = Math.max(3, Math.round(47 * Math.max(...slice)));
    path += `M${i + 0.5} ${50 - height}v${2 * height}`;
  }
  return path;
}
