/**
 * The spring demo's stand-in for `src/level.ts` (swapped in by vite.spring.config.ts): the same
 * exports, but the stage is always the island, whatever the URL or the tab last picked.
 */
export * from '../../level';
export const LEVEL = 'island' as const;
