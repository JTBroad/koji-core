// Line icons for the Status page, drawn like the Memory tab's and the Inbox's (24px grid, 1.75 stroke).
const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const SCAN = line('<path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z" />');
export const BEAT = line('<path d="M3 12h4l2.5-6 4 12 2.5-6h5" />');
export const DREAM = line('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />');
export const IMPROVE = line('<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 17v4M17 19h4" />');
export const CHEV = line('<path d="m9 6 6 6-6 6" />');
export const ALERT = line('<path d="M12 4 2.5 20h19z" /><path d="M12 10v4M12 17h.01" />');
export const OK = line('<path d="m5 12.5 4.5 4.5L19 7.5" />');
export const FAILED = line('<circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" />');
export const WAIT = line('<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />');
export const STOPPED = line('<circle cx="12" cy="12" r="9" /><path d="M8 12h8" />');
export const AWAY = line('<path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 8v4l3 2" />');
export const COMMIT = line('<circle cx="12" cy="12" r="3.5" /><path d="M3 12h5.5M15.5 12H21" />');
export const SPEND = line('<path d="M12 3v18M16.5 7.5C16 6 14.3 5 12 5 9.5 5 7.5 6.3 7.5 8.5S9.5 11.5 12 12s4.5 1.3 4.5 3.5S14.5 19 12 19c-2.3 0-4-1-4.5-2.5" />');
export const GAUGE = line('<path d="M4 18a9 9 0 1 1 16 0" /><path d="m12 14 3.5-4" />');
/** Half-filled circle, spinning: the Inbox's "working" icon. Use with the `spin` class. */
export const WORKING = '<svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M7 3a4 4 0 0 1 0 8z" fill="currentColor" /></svg>';
/** Circle with a dot: the Inbox's "waiting on you" icon. */
export const WAITING = '<svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.5" /><circle cx="7" cy="7" r="2.5" fill="currentColor" /></svg>';
