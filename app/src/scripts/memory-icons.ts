// Line icons for the Memory tab, drawn like chat's and the Inbox's (24px grid, 1.75 stroke). Safe on the server too.
const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const NOTE = line('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" />');
export const PAGE = line('<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h.01M10 6.5h.01" />');
export const FOLDER = line('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />');
export const DAILY = line('<rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" />');
export const SEARCH = line('<circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />');
export const ASK = line('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />');
export const EXPAND = line('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />'); // chat's "full screen": a page opens in the viewer
