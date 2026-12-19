const S = (d: string) => () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d.split('|').map((p, i) => <path key={i} d={p} />)}
  </svg>
);

export const IconToday = S('M12 3v2|M12 19v2|M5 12H3|M21 12h-2|M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M6.3 6.3 4.9 4.9|M19.1 19.1l-1.4-1.4|M6.3 17.7l-1.4 1.4|M19.1 4.9l-1.4 1.4');
export const IconCal = S('M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z|M16 2v4|M8 2v4|M4 10h16');
export const IconTasks = S('M9 6h11|M9 12h11|M9 18h11|M4 6l1 1 2-2|M4 12l1 1 2-2|M4 18l1 1 2-2');
export const IconErrands = S('M4 7h16v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z|M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2|M4 12h16');
export const IconStar = S('M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z');
export const IconMic = S('M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z|M5 11a7 7 0 0 0 14 0|M12 18v3');
export const IconStop = S('M7 7h10v10H7z');
export const IconSend = S('M5 12h14|M13 6l6 6-6 6');
export const IconPlus = S('M12 5v14|M5 12h14');
export const IconClose = S('M6 6l12 12|M18 6L6 18');
export const IconGear = S('M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z|M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z');
export const IconCheck = S('M5 12l5 5L20 7');
export const IconLeft = S('M15 6l-6 6 6 6');
export const IconRight = S('M9 6l6 6-6 6');
export const IconImage = S('M4 5h16v14H4z|M4 15l4-4 4 4 3-3 5 5|M15 9h.01');
export const IconCar = S('M5 16h14|M6 16l1.5-5h9L18 16|M7 16v3|M17 16v3|M8 13h.01|M16 13h.01');
