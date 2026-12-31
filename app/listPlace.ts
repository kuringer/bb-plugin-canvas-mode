/** Where the user left the list for a canvas. The way back from it starts there, any other visit starts anew. */
export type Place = { query: string; top: number; threadId: string; card?: string };
let place: Place | null = null;
export const leftAt = () => place;
export const leave = (at: Place) => { place = at; };
/** The canvas is gone. A list that comes in its place has read it by then. */
export const forget = () => { place = null; };
