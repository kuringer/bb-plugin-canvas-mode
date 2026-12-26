// A file of the user on its way to the server, and what the page can tell about it before.
import { extOf, kindOf, MAX_MB, type Media, MIME } from "../shared/files";

/** Small enough for a slow connection to show progress and to repeat after a failure. */
const PART = 4_000_000;
const TRIES = 3;
/** Enough for one part on a slow connection. A message waits for the file, so silence has to end. */
const ANSWER_MS = 90_000;

/** The connection is open, but nothing comes back. */
export class NoAnswer extends Error {
  constructor() { super("bb did not answer in time"); }
}
/** Ends `work` with NoAnswer when it takes too long. */
export async function inTime<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const late = new AbortController();
  let timer = 0;
  try {
    return await Promise.race([work(late.signal), new Promise<never>((_, no) => {
      timer = window.setTimeout(() => { no(new NoAnswer()); late.abort(); }, ANSWER_MS);
    })]);
  } finally {
    window.clearTimeout(timer);
  }
}

/** A file tried again keeps its id: when only the answer was lost, the server finds the card it has already made. */
const ids = new WeakMap<File, string>();

export type Pixels = { w: number; h: number };
type Taken = { file: File; name: string; kind: Media; pixels?: Pixels };

/** What the clipboard calls every picture that is not a file. */
const PASTED = /^image\.\w+$/;
function nameOf({ name, type }: File, pasted: boolean): string {
  if (pasted && PASTED.test(name)) return `Pasted picture${extOf(name)}`;
  if (kindOf(name)) return name;
  // A picture dragged from another program may come without an ending.
  const ext = Object.values(MIME).flatMap((all) => Object.entries(all)).find(([, mime]) => mime === type)?.[0];
  return ext ? `${name.trim() || "Picture"}${ext}` : name;
}

async function imageSize(file: File): Promise<Pixels> {
  const image = await createImageBitmap(file);
  const size = { w: image.width, h: image.height };
  image.close();
  return size;
}
/** Undefined for a video the browser cannot play: the card says so itself. */
async function videoSize(file: File): Promise<Pixels | undefined> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    return await new Promise((done) => {
      video.onloadedmetadata = () => done(video.videoWidth ? { w: video.videoWidth, h: video.videoHeight } : undefined);
      video.onerror = () => done(undefined);
      window.setTimeout(() => done(undefined), 3000);
      video.preload = "metadata";
      video.src = url;
    });
  } finally {
    video.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

/** The files a card can show, and a sentence for each of the others. */
export async function sortOut(files: readonly File[], pasted: boolean) {
  const taken: Taken[] = [], refused: string[] = [];
  for (const file of files) {
    const name = nameOf(file, pasted);
    const kind = kindOf(name);
    if (!kind) refused.push(`${name} cannot be shown: only png, jpg, webp, gif, mp4, webm, mp3, wav, m4a and ogg.`);
    else if (file.size > MAX_MB[kind] * 1_000_000) refused.push(`${name} is over ${MAX_MB[kind]} MB.`);
    else {
      try {
        const pixels = kind === "image" ? await imageSize(file) : kind === "video" ? await videoSize(file) : undefined;
        taken.push({ file, name, kind, ...(pixels ? { pixels } : {}) });
      } catch {
        refused.push(`${name} is damaged or is not a picture.`);
      }
    }
  }
  return { taken, refused };
}

/** Sends the file in parts and answers its id. `url` = the address for a part that starts at `at`. */
export async function upload(file: File, url: (id: string, at: number) => string, progress: (part: number) => void, signal: AbortSignal): Promise<string> {
  const id = ids.get(file) ?? crypto.randomUUID();
  ids.set(file, id);
  let at = 0;
  do {
    const body = file.slice(at, at + PART);
    for (let left = TRIES - 1; ; left--) {
      try {
        // bb takes only this content type from a page, the body are the plain bytes.
        const answer = await inTime((late) => fetch(url(id, at), { method: "POST", body, headers: { "content-type": "application/json" }, signal: AbortSignal.any([signal, late]) }));
        if (!answer.ok) throw new Error(`the upload stopped (${answer.status})`);
        break;
      } catch (e) {
        if (left <= 0 || signal.aborted || e instanceof NoAnswer) throw e;
        await new Promise((done) => window.setTimeout(done, 500));
      }
    }
    at += body.size;
    progress(file.size ? at / file.size : 1);
  } while (at < file.size);
  return id;
}
