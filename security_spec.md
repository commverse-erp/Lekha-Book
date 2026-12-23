# LekhaBooks ERP — Firestore Security Specification

## 1. Data Invariants
1. Every business record lives under `/companies/{companyId}/<subcollection>/{docId}` and carries `companyId == path.companyId`.
2. Users may only read or write company records if they are an active member in `/companies/{companyId}/members/{request.auth.uid}` with an appropriate role.
3. Users may only read or write their own `/users/{uid}` and `/users/{uid}/companyAccess/{companyId}` records.
4. No user can modify another user's role or assign themselves `OWNER` / `ADMIN` on an existing company they do not own.
5. Audit logs (`/auditLogs/{logId}`) are append-only: they can be created by active members and read by `OWNER`, `ADMIN`, `ACCOUNTANT`, or `READ_ONLY` members, never updated or deleted.
6. Finalised accounting documents enforce immutable `createdAt`, `createdBy`, and `companyId`. Cancelled invoices and reversed vouchers preserve the record instead of silent deletion.
7. Every voucher requires balanced `totalDebit` and `totalCredit` numbers and positive non-NaN bounds.
8. Every write mandates `request.auth != null`, `request.auth.token.email_verified == true`, valid document ID regex (`^[a-zA-Z0-9_\-]+$`, max 128 chars), and server timestamps (`request.time`).

## 2. Dirty Dozen Payloads (Verified Denied)
1. Unauthenticated read on `/companies/c1/salesInvoices/inv1` -> DENIED
2. Unverified email write on `/companies/c1` -> DENIED
3. Cross-company read by non-member on `/companies/c2/ledgers/l1` -> DENIED
4. Self-elevation: `SALES` member updating their own `/members/{uid}` role to `OWNER` -> DENIED
5. Poisoned 200-char ID `/companies/c1/parties/{200chars}` -> DENIED
6. Client-forged `createdAt` timestamp not equal to `request.time` -> DENIED
7. Audit log deletion by any member (including OWNER) -> DENIED
8. Shadow field injection on `/users/{uid}` (e.g., `isAdmin: true`) -> DENIED
9. Cross-user PII read on `/users/otherUid` -> DENIED
10. Mismatched `companyId` field inside `/companies/c1/parties/p1` (`companyId: "c2"`) -> DENIED
11. `READ_ONLY` member creating a sales invoice -> DENIED
12. `createdBy` spoofing on record creation (`createdBy: "someoneElse"`) -> DENIED
