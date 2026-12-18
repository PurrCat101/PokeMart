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
2. Open the account menu → My Account → My claims for replies. The list updates itself when you return to the tab. Staff use Review claims → Start review and press Refresh list after a customer responds.
3. Record returned, missing and restocked units separately. Restock only returned units. For a refused or failed shipment, account for all units. A full refund covers the net value of the claimed quantity.
4. Verify the wallet entry and membership progress. An order counts once all its lines close and its qualifying amount is positive. The tier changes on 1 January and 1 July in Bangkok time. Annual point balances start over on 1 January.

Write requests use JSON and a UUID Idempotency-Key. Include If-Match with the current numeric version for receipt and claim changes. Reuse the key on transport retries. Refresh after a version conflict.

## Campaigns

Open the account menu → Back office → Promotions as MARKETING or ADMIN. Save a draft, verify the offer and Bangkok dates, then publish it. Edit drafts directly. Pause a published offer to stop redemption. To change its terms, create a new draft and keep the old campaign paused.

- Use automatic discounts, a shared code, or individual coupons issued once at campaign start or monthly on the first day at the selected Bangkok time. For different discount values per tier, create separate tier campaigns. Set the other two allocations to zero.
- Target one or more products with `pokemon:25` or `item:5`. Groups use `type:water`, `category:medicine`, `pokemon`, `item`, or `all`. Exclusions take priority.
- Leave optional caps, quotas and audience groups blank for unrestricted offers. A percentage of 12.50% takes 1250 basis points. Minimum spend applies to matching products.
- Personal coupons appear in Settings → My coupons. The shipping worker checks for new allocations during recovery sweeps. Opening the coupon list also checks the signed-in account. Each scheduled cutoff uses the membership tier at that cutoff. The campaign end, validity period and optional month-end limit determine expiration. The earliest limit wins.
- Review and pay shows the quoted net amount. Enter one code or leave it empty to use the best automatic discount. Quotes expire within five minutes. Reopen checkout after an expired quote. Successful checkout retries with the same basket, code and checkout ID return the recorded result.

## Scope

Tier campaigns include an issuance schedule. Review the first run estimate on the draft. Use Coupon runs to check issuance and retry failed runs. A preview uses current account information and may change before the cutoff. Historical activation status is not tracked. Membership policy changes are available through the admin API. The web console does not expose the audit log or policy editor. Use a separate test database since lab fixtures reset wallet balances directly.
