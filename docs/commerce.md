# Commerce lab

Apply Liquibase updates before restarting the API and shipping worker. Existing historical orders have no automatic loyalty credit. A delivery processed by the updated worker starts a seven-day confirmation window. Refused and failed shipments enter the review queue immediately.

## Access

Use a separate staff account. A database operator grants the role to an existing user ID. Substitute the actual ID below. No staff account is provisioned by default.

```sql
INSERT INTO admin_roles(user_id,role) VALUES ('<staff-user-id>','ADMIN');
```

Use MARKETING for campaign management only. Revoke access by deleting the specific row. The API checks the role on each staff request. Reviewers cannot resolve their own claims.

## Review a delivery

1. In order details, accept a delivered purchase or report the affected quantity and reason.
2. Open Settings → Membership → My claims for replies. Staff use Review claims → Start review. Refresh the list after a customer responds.
3. Record returned, missing and restocked units separately. Restock only returned units. For a refused or failed shipment, account for all units. A full refund covers the net value of the claimed quantity.
4. Verify the wallet entry and membership progress. An order counts once all its lines close and its qualifying amount is positive. The tier changes on 1 January and 1 July in Bangkok time. Annual point balances start over on 1 January.

Write requests use JSON and a UUID Idempotency-Key. Include If-Match with the current numeric version for receipt and claim changes. Reuse the key on transport retries. Refresh after a version conflict.
