# Firestore Security Specification

## 1. Data Invariants
- Every document in `/userSettings/{userId}`, `/userPresets/{presetId}`, and `/userScores/{scoreId}` belongs strictly to an authenticated, email-verified user (`request.auth.uid == ownerId` and `request.auth.token.email_verified == true`).
- `ownerId` and `createdAt` are immutable once created (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`).
- `createdAt` and `updatedAt` must always match `request.time`.
- All document IDs (`userId`, `presetId`, `scoreId`) must pass `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length `<= 128`).
- `customColors` may only contain known color-override keys (`hasOnly`), preventing arbitrary shadow fields or bloated maps.
- All list queries (`userPresets`, `userScores`) strictly enforce `resource.data.ownerId == request.auth.uid` in `allow list`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read on `/userSettings/userA` -> `PERMISSION_DENIED`
2. Authenticated non-owner (`userB`) reading `/userSettings/userA` -> `PERMISSION_DENIED`
3. Unverified email (`email_verified: false`) writing `/userSettings/userA` -> `PERMISSION_DENIED`
4. Identity spoofing (`ownerId: 'userB'` while signed in as `userA`) -> `PERMISSION_DENIED`
5. Shadow/ghost field injection (`extraAdminFlag: true` on `create`) -> `PERMISSION_DENIED`
6. Shadow key injection inside `customColors` (`customColors: { evilKey: '#fff' }`) -> `PERMISSION_DENIED`
7. Oversized `name` string (`> 48` chars) in `userPresets` -> `PERMISSION_DENIED`
8. Client-spoofed `createdAt` / `updatedAt` timestamp (not `request.time`) -> `PERMISSION_DENIED`
9. Mutating `ownerId` or `createdAt` on `update` -> `PERMISSION_DENIED`
10. Invalid `grade` enum (`'Z'`) or negative `score` (`-50`) in `userScores` -> `PERMISSION_DENIED`
11. Resource poisoning with 200-char document ID (`isValidId` check) -> `PERMISSION_DENIED`
12. Unscoped `list` query on `/userPresets` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`
