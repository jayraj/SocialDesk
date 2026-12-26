# SocialDesk AI Security Specification (Multi-Salesperson RBAC)

## 1. Data Invariants
1. Every store (`/stores/{storeId}`) is owned strictly by `storeId` (`ownerId == storeId`).
2. Store access (`isStoreStaff(storeId)`) is granted only to verified Google users (`email_verified == true`) who are either the Store Owner (`request.auth.uid == storeId`) or an active member in `/stores/{storeId}/members/{request.auth.uid}`.
3. Only the Store Owner (`isStoreOwner(storeId)`) can create/update `/stores/{storeId}`, invite or remove staff (`/invites`, `/stores/{storeId}/members`), or create/update/delete `/stores/{storeId}/products`.
4. Invited salespeople (`sales_rep`) can read catalog items, view/claim/reassign/reply in conversations, update customer CRM fields, update their own presence document (`viewerUid == request.auth.uid`), and create/update orders.
5. Salespeople can only join `/stores/{storeId}/members/{request.auth.uid}` if a `pending` invite in `/invites/{inviteId}` matches their verified Google email (`request.auth.token.email.lower()`) and cannot self-assign `owner` role.
6. Removing a salesperson deletes `/stores/{storeId}/members/{memberUid}` and revokes all subcollection access synchronously.
7. Presence documents under `conversations/{id}/presence/{viewerUid}` may only be written or deleted by `viewerUid == request.auth.uid` (or deleted by the Store Owner).
8. Orders reaching terminal states (`shipped` or `cancelled`) are locked against further status or item mutations; all `createdAt`/`updatedAt`/`lastSeenAt`/`paidAt`/`paymentLinkSentAt` timestamps must match `request.time`.
9. Store payment QR/link settings (`paymentLinkUrl`, `paymentQrPayload`, `paymentLabel`, `paymentInstructions`), language/trigger automation settings, `setupCompleted`, and connected Meta Page display metadata are owner-editable only, with `paymentLinkUrl` restricted to `http://` or `https://` URLs and OAuth tokens kept strictly server-side.
10. When confirming order payment, `confirmedByUid` must equal `request.auth.uid` and `paidAt` must equal `request.time`.
11. Salespeople (`sales_rep`) cannot edit catalog prices, SKUs, or increase stock; staff product updates are strictly limited to decrementing `stock` (`>= 0`) during order payment confirmation.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Cross-tenant store read: Non-member User C requests `get /stores/storeA/conversations`.
2. Unverified email invite hijack: User with `email_verified: false` attempts to list or accept `/invites`.
3. Self-promotion privilege escalation: Salesperson creates `/stores/storeA/members/{uid}` with `role: "owner"`.
4. Catalog tampering by salesperson: Active `sales_rep` attempts `update /stores/storeA/products/p1` to set `price: 0`.
5. Store settings tampering by salesperson: Active `sales_rep` attempts `update /stores/storeA` to change `assignmentMode`, `shippingFee`, or `paymentLinkUrl`.
6. Presence spoofing: Rep A attempts to write `/stores/storeA/conversations/c1/presence/repB` impersonating Rep B.
7. Uninvited store join: User C attempts to create `/stores/storeA/members/userC` referencing another user's inviteId.
8. Owner spoofing on subcollections: Rep A creates a conversation with `ownerId: "repA"` instead of `"storeA"`.
9. Oversized string/ID injection: User writes a 150-char document ID or a 3000-char message.
10. Revoked member access: Removed salesperson attempts `list /stores/storeA/orders`.
11. Terminal order rollback: Salesperson updates a `shipped` order back to `pending`.
12. Shadow field or `javascript:` URL injection: Owner or rep injects `javascript:alert(1)` in `paymentLinkUrl`/`paymentUrl` or impersonates `confirmedByUid`.
