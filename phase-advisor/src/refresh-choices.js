// The fixed choices of "Refresh architecture and lessons" (see lookup-cache.js). No imports: the settings page loads this too.

/** In minutes; 0 asks Confluence at every open. */
export const REFRESH_CHOICES = Object.freeze([0, 15, 60, 180, 1440]);
export const DEFAULT_REFRESH_MINUTES = 15;

export const REFRESH_LABEL = Object.freeze({
  0: 'Every time the panel opens',
  15: 'Every 15 minutes',
  60: 'Every hour',
  180: 'Every 3 hours',
  1440: 'Once a day',
});
