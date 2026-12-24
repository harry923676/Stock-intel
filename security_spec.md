# Security Specification — StockIntel AI (Firestore Rules)

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`watchlists`, `savedStocks`, `alertRules`) belongs strictly to `userId == request.auth.uid` with `request.auth.token.email_verified == true`.
2. Users cannot read, list, create, update, or delete another user's profile (PII email isolation), watchlists, saved listed stocks, or alert rules.
3. All document IDs (`userId`, `watchlistId`, `stockId`, `ruleId`) must satisfy `^[a-zA-Z0-9_\-]+$` and `<= 128` characters to prevent ID poisoning.
4. A `SavedListedStock` can only be created if its referenced `watchlistId` already exists under `/users/{userId}/watchlists/{watchlistId}` (prevents orphaned records).
5. `ownerId`, `uid`, and `createdAt` are immutable after creation. All `createdAt` and `updatedAt` fields must equal `request.time` on write.
6. Strict allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update) block ghost/shadow fields and privilege escalation.

## Dirty Dozen Adversarial Payloads (all MUST return PERMISSION_DENIED)
1. **Cross-user profile read**: User B runs `get(/users/userA)`.
2. **Unverified email write**: User A with `email_verified: false` writes `/users/userA/watchlists/wl1`.
3. **Owner spoofing on create**: User A creates `/users/userA/watchlists/wl1` with `{ ownerId: 'userB', ... }`.
4. **Shadow/ghost field injection**: User A creates a watchlist with extra key `isAdmin: true`.
5. **Immutable ownerId hijack on update**: User A updates watchlist changing `ownerId` to `'userB'`.
6. **Client-forged timestamp**: User A creates watchlist with `createdAt: new Date('2020-01-01')` instead of `request.time`.
7. **Orphaned saved stock**: User A creates `/users/userA/savedStocks/s1` referencing nonexistent `watchlistId: 'missing-wl'`.
8. **Invalid ticker symbol injection**: User A saves stock with `symbol: '<script>alert(1)</script>'`.
9. **Oversized string poisoning**: User A updates watchlist `name` to a 500-character string.
10. **Invalid enum poisoning**: User A saves stock with `exchanges: 'CRYPTO'` or `segment: 'OTC'`.
11. **ID poisoning**: User A creates doc with ID containing spaces or > 128 characters.
12. **Blanket collection list scraping**: User B lists `/users/userA/savedStocks` or `/users`.
