// Phase 0 Security Rules Verification Checklist for Green Soul Rhythm
// Documents the 12 adversarial payloads expected to return PERMISSION_DENIED.

export const DIRTY_DOZEN_CASES = [
  { id: 1, collection: 'userSettings', op: 'get', reason: 'Unauthenticated read' },
  { id: 2, collection: 'userSettings', op: 'get', reason: 'Cross-user read' },
  { id: 3, collection: 'userSettings', op: 'create', reason: 'Unverified email write' },
  { id: 4, collection: 'userPresets', op: 'create', reason: 'Spoofed ownerId' },
  { id: 5, collection: 'userPresets', op: 'create', reason: 'Ghost top-level field' },
  { id: 6, collection: 'userSettings', op: 'create', reason: 'Ghost key in customColors' },
  { id: 7, collection: 'userPresets', op: 'create', reason: 'Name exceeds 48 chars' },
  { id: 8, collection: 'userScores', op: 'create', reason: 'Client-spoofed timestamp' },
  { id: 9, collection: 'userScores', op: 'update', reason: 'Mutating immutable ownerId or createdAt' },
  { id: 10, collection: 'userScores', op: 'create', reason: 'Invalid grade or negative score' },
  { id: 11, collection: 'userPresets', op: 'create', reason: 'Invalid document ID (>128 chars or bad chars)' },
  { id: 12, collection: 'userScores', op: 'list', reason: 'Cross-user or unscoped list query' },
] as const;
