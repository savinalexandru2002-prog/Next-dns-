# Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`/private/info`, `/aiRuns/{runId}`, `/savedPresets/{presetId}`) belongs exclusively to the verified Firebase Auth user whose `request.auth.uid == userId`.
2. Unauthenticated users or users with `email_verified != true` cannot read or write any collection.
3. PII (`email`) is strictly isolated in `/users/{userId}/private/info` and is never stored on `/users/{userId}` or subcollection records.
4. Subcollection writes require the parent `/users/{userId}` profile document to exist (`exists()`).
5. `uid`, `ownerId`, and `createdAt` are immutable once created; timestamps must equal `request.time`.
6. Unknown/shadow fields, oversized strings, invalid IDs, and cross-user list queries are rejected.

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/user1`.
2. Verified user A reading `/users/userB/private/info`.
3. User with `email_verified: false` attempting `create` on `/users/userA`.
4. Shadow field injection on `/users/userA`: `{ uid: "userA", displayName: "Test", preferredTheme: "dark", defaultTimeRange: "-24h", isAdmin: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }`.
5. Spoofed `ownerId` on `/users/userA/aiRuns/run1`: `{ ..., ownerId: "userB" }`.
6. Client-forged timestamp on create: `{ ..., createdAt: "2020-01-01T00:00:00Z" }`.
7. Oversized `overallStrategy` (> 2000 chars) on `/users/userA/aiRuns/run1`.
8. Invalid path ID containing `..` or `$` on `/users/userA/savedPresets/bad$id`.
9. Updating immutable `createdAt` or `ownerId` on `/users/userA/savedPresets/p1`.
10. Orphaned subcollection write to `/users/userA/aiRuns/run1` before `/users/userA` exists.
11. Unbounded/negative `appliedCount` (`-5`) on `/users/userA/aiRuns/run1`.
12. Invalid `preferredTheme` (`"neon"`) outside enum `["light", "dark"]` on `/users/userA` update.
