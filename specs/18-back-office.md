# 18 — Back Office สำหรับการตลาดและการแจกคูปองสมาชิก

สถานะ **ทำบางส่วน** (18 ธ.ค. 2026) ทำแล้ว: `/admin/promotions`, `/admin/coupon-runs`, `/admin/claims`, API `/api/admin` ของ promotions (สร้าง แก้ preview publish pause resume), catalog-options, coupon-runs (list, retry), membership-policies, claims และ audit-log, บัญชี MARKETING/ADMIN, เทส BO-001 ถึง BO-006 ยังไม่ได้ทำ: `/admin/coupon-plans`, `/admin/membership`, `/archive` ของโปรโมชั่น และหน้ารายละเอียดพร้อม audit ส่วนที่เหลือของสเปกนี้ยังเป็นร่าง · [กติกาสมาชิก](16-membership-loyalty.md) · [การคิดส่วนลด](17-promotion-coupon.md) · [แผนรวม](19-commerce-plan.md)

## เป้าหมายและขอบเขต

ให้ทีมการตลาดเปิดโปรเดือนหน้า กำหนดส่วนลดต่างกันตามระดับ ทดลองราคา และหยุดแคมเปญได้โดยไม่แก้ไฟล์หรือเขียน SQL ใช้ Next.js เดิมใต้ /admin ผ่าน BFF เดิม ไม่ต้องเพิ่มระบบจัดการผู้ใช้เต็มรูปแบบ ไม่มีสิทธิ์แก้ยอดเงิน เพิ่มแต้มเอง หรือเปลี่ยน KYC

### สิทธิ์

| บทบาท | งานที่อนุญาต |
|---|---|
| ลูกค้าปกติ | ดูและใช้คูปองของตนเอง ไม่มีสิทธิ์อ่าน /admin |
| MARKETING | ดู แก้ draft ทดลอง และคัดลอกโปรโมชั่นหรือชุดคูปอง ดูสถิติรวม |
| ADMIN | ทำได้ทุกอย่างข้างต้น เผยแพร่ พัก เปิดต่อ ปิดถาวร สั่งทำงานส่วนที่ตกหล่น และตั้งเกณฑ์สมาชิกเดือนหน้า |

เก็บบทบาทใน admin_roles(user_id FK users, role, granted_by, granted_at, revoked_at) หนึ่งบทบาทปัจจุบันต่อบัญชี กำหนดบัญชี Lab แยกตอน seed ไม่มีการสมัครเป็น ADMIN ด้วยตัวเอง GET /api/auth/me เพิ่ม capabilities สำหรับแสดงเมนูเท่านั้น ตรวจสิทธิ์ทุกคำขอที่ internal API ด้วยข้อมูลปัจจุบันรวมถึงตอนใช้ token เก่า ผู้ไม่ล็อกอินได้ 401 ผู้ไม่มีสิทธิ์ได้ 403 ADMIN_FORBIDDEN ปิดการเข้าถึงตรงจาก URL และห้ามเชื่อ role ที่ client ส่ง

## การตั้งค่าแคมเปญและคูปอง

แบ่งวิธีรับสิทธิ์ให้เข้าใจง่าย

1. **อัตโนมัติ** ใช้ AUTO เมื่อซื้อสินค้าที่เข้าเงื่อนไข
2. **กรอกรหัส** ใช้ CODE แบบ PUBLIC_CODE เช่น WELCOME10 ตรวจกลุ่มเป้าหมายขณะซื้อ รหัสที่ตั้งเป็น private ไม่แสดงในรายการสาธารณะ
3. **แจกเข้าบัญชี** ใช้ CODE แบบ ASSIGNED ให้ลูกค้าเลือกจาก “คูปองของฉัน” ด้วย couponGrantId ที่ผูกบัญชี ห้ามนำรหัสสาธารณะมาข้ามการตรวจ grant ไม่ต้องให้ลูกค้าจำรหัส

### ตัวอย่างที่การตลาดตั้งเองได้

| ชุดรับสิทธิ์ต้นเดือน | จำนวนต่อบัญชี | ส่วนลดต่อใบ | ขั้นต่ำเฉพาะสินค้าที่ร่วม | เพดาน | อายุ |
|---|---:|---:|---:|---:|---|
| Bronze | 1 | 5% | 300 | 50 | 7 วัน |
| Silver | 2 | 10% | 500 | 120 | 14 วัน |
| Gold | 3 | 15% | 500 | 250 | ถึงสิ้นเดือน |

ตัวเลขนี้เป็นตัวอย่างตั้งค่าได้ทุกช่อง เลือกแคมเปญส่วนลดคนละตัวต่อ tier เพื่อกำหนดสินค้ารายชิ้น รายหมวด ช่วงเวลา KYC และโควตาต่างกันได้ ไม่จำเป็นต้องแจกครบทุกระดับ ตั้งจำนวน 0 เพื่อข้ามระดับนั้น แต่ต้องมีอย่างน้อยหนึ่งระดับได้รับสิทธิ์ ในหนึ่งออเดอร์ใช้ได้หนึ่งใบตามกติกาไม่ซ้อนส่วนลด

### แจกเมื่อใดและใครได้รับ

- ตั้งได้สองแบบ ONCE ที่วันเวลาที่กำหนด และ MONTHLY วันที่ 1 ของเดือน เวลา 00:05 ไทยเป็นค่าเริ่มต้น เลือกเวลาและเดือนเริ่ม/สิ้นสุดได้ ใช้ช่วง [start,end) และเก็บ UTC เหมือนโปร
- กลุ่มเป้าหมายหลักคือสมาชิกที่มีบัญชีก่อนเวลาตัดรอบและ active เลือก tier จากรอบครึ่งปีที่ครอบคลุมเวลาแจก เพิ่มเงื่อนไขอายุบัญชีและยังไม่เคยซื้อ ณ เวลาตัดรอบได้ กลุ่มผู้สมัครหลังรอบรับสิทธิ์ในรอบถัดไป โปรต้อนรับทันทีใช้ AUTO หรือ PUBLIC_CODE ตามอายุบัญชี
- ใช้ tier จากเดือนที่แจกเป็นสิทธิ์ของใบนั้นจนหมดอายุ ถ้าผู้ดูแลเลือกให้ใช้ข้ามเดือน การเปลี่ยนระดับในวันที่ 1 ม.ค. หรือ 1 ก.ค. ระหว่างอายุคูปองไม่ยึดใบคืน สินค้า KYC ยอดขั้นต่ำ เวลา และข้อจำกัดการใช้ยังตรวจซ้ำตอนจ่าย สมาชิก Gold ที่ KYC ไม่ถึงอาจได้รับใบแต่ใช้ไม่ได้จนกว่าจะผ่าน แสดงข้อกำหนดบนคูปอง ห้ามเรียก KYC เป็นรายบัญชีเพื่อแจก
- ตรวจความเข้ากันได้ของกลุ่มในแคมเปญกับ tier ที่เลือกก่อนเผยแพร่ ตรวจ FIRST_ORDER ซ้ำตอนใช้เพื่อกันการใช้สิทธิ์ครั้งแรกหลายใบ แต่ไม่ประเมินอายุบัญชีและ tier ใหม่สำหรับใบที่แจกแล้ว
- อายุเริ่มที่เวลาตัดรอบ สิ้นสุดที่เวลาเร็วสุดระหว่างอายุที่กำหนด สิ้นเดือนหากเลือก และเวลาปิดแคมเปญ หากประมวลผลล่าช้าจนอายุจบให้บันทึก skipped และเหตุผล ห้ามต่ออายุเงียบ ๆ สถานะหมดอายุคำนวณจากเวลา ไม่พึ่ง worker
- โควตาแจกกำหนดจำนวนใบสูงสุดต่อรอบแยกจากโควตาใช้สิทธิ์ ถ้าเพดานแจกไม่พอให้ **หยุดรอบก่อนแจก** และแจ้ง ADMIN ให้แก้แผน ห้ามเลือกผู้รับตามลำดับที่ SQL คืนโดยบังเอิญ รุ่นแรกเสนอให้ ASSIGNED ใช้จำนวนใบเป็นโควตาแทน global_limit และ per_user_limit ของโปร เพื่อให้ใบที่แจกมีสิทธิ์ครบ ไม่แชร์แคมเปญนี้กับ PUBLIC_CODE
- กดพักแคมเปญหยุดใช้ใบที่ยังเหลือทันที เปิดต่อได้ภายในอายุเดิม ปิดถาวรต้องแสดงจำนวนใบกระทบและยืนยันพร้อมเหตุผล การพักเฉพาะแผนแจกป้องกันรอบใหม่แต่ไม่ริบใบเก่า

## DB ที่เพิ่มจากสเปก 17

| ตาราง | ข้อมูลและข้อบังคับ |
|---|---|
| promotions | เพิ่ม distribution PUBLIC_CODE / ASSIGNED สำหรับ CODE เท่านั้น normalized_code ต้องมีเฉพาะ PUBLIC_CODE ค่าอื่นเป็น null เปลี่ยนประเภทไม่ได้หลังเผยแพร่ |
| coupon_plans และ coupon_plan_versions | plan_id UUID, version, title, frequency, first_run_at, ends_at, local_run_time, max_grants, status, lock_version, published_by, published_at ใช้เฉพาะเวอร์ชันเผยแพร่แล้วเมื่อสร้างรอบ |
| coupon_plan_rules | PK (plan_id,version,tier) ชี้ promotion_id และ promotion_version ที่เผยแพร่แล้ว, quantity 0–10, expiry_mode DAYS/MONTH_END, valid_days 1–365 เมื่อเลือก DAYS |
| coupon_runs | run_id UUID PK, plan_id, plan_version, scheduled_at, period_key, status, expected_count, issued_count, skipped_count, failed_count, last_user_id, claimed_until, error_code, UNIQUE(plan_id,period_key) โดย period_key เป็น YYYY-MM หรือ ONCE ไม่รวม version เพื่อกันแจกเดือนเดิมซ้ำ |
| coupon_recipients | PK (run_id,user_id) เก็บ tier_at_issue, rule_version, quantity, status, reason และ attempt_count ใช้สำหรับทำต่อเฉพาะบัญชีที่ยังไม่เสร็จ |
| coupon_grants | grant_id UUID PK, run_id, user_id, ordinal, promotion_id, promotion_version, tier_at_issue, valid_from, expires_at, issued_at, redeemed_at, redeemed_source_kind/id, revoked_at, UNIQUE(run_id,user_id,ordinal), UNIQUE(redeemed_source_kind,redeemed_source_id), index (user_id,expires_at,grant_id) |
| promotion_redemptions | เพิ่ม grant_id nullable UNIQUE FK coupon_grants เพื่อป้องกันใช้ใบเดียวกันสองครั้ง |
| admin_audit_log | id, actor_user_id, action, entity_type/id, version, before_json, after_json, reason, request_id, occurred_at เก็บใน transaction เดียวกับการเปลี่ยนค่า ห้ามแก้หรือลบผ่าน UI ไม่เก็บ token เลขบัตร หรือเอกสาร KYC |

### การทำงานเบื้องหลัง

เพิ่มงานแจกคูปองใน worker process เดิม แยก timer และการจัดการข้อผิดพลาดจาก shipping/payment สร้างรอบที่ถึงเวลาและยังไม่เคยทำตาม unique key รวมถึงรอบที่พลาดตอนระบบหยุด รองรับ worker สองตัวด้วย lease และตรวจเจ้าของก่อนบันทึกผล

สร้างรายชื่อผู้รับแบบแบ่งหน้าตาม user_id ตรวจข้อมูล ณ รอบที่ระบุ ใช้ตัวประเมินระดับเดียวกับสเปก 16 และเก็บ snapshot รายชื่อก่อนแจก ถ้าต้องล็อก wallet เพื่อสร้างผลระดับให้ทำทีละบัญชีและปล่อยก่อนเรียกงานถัดไป ตรวจยอดรวมและเพดานก่อนออกใบแรก จากนั้นออกใบทุกใบของบัญชีในธุรกรรมเดียว ใช้ ordinal เริ่ม 1 ต่อผู้ใช้ อัปเดตสถานะผู้รับใน transaction เดียวกัน ห้ามใช้ตัวเลข summary เป็นหลักฐานว่าออกครบแล้ว

สถานะรอบ PLANNING → READY → RUNNING → COMPLETED หรือ PARTIAL / BLOCKED แสดงสาเหตุและจำนวนที่ขาด คำสั่ง retry ทำต่อจากผู้รับที่ขาดเท่านั้น ห้ามเปลี่ยนกติกาของใบเดิม กรณี BLOCKED เพราะเกินเพดานให้ ADMIN อนุมัติเพดานใหม่พร้อม audit ก่อนออกใบแรกเท่านั้น ห้ามสร้างรอบทดแทนด้วย period_key ใหม่

## API ผู้ดูแล

ฐาน public /api/admin ผ่าน BFF ไป /pokemart/v1/admin ใช้ error envelope เดิม รายการแบ่งหน้า cursor และ limit 1–100 ค่าเริ่ม 20

| เส้นทางต่อจากฐาน | หน้าที่ |
|---|---|
| GET /catalog-options?kind=&q=&cursor= | ค้นสินค้าตาม ID หรือชื่อ แยก ITEM/POKEMON คืนหมวดจริงและชนิดที่รองรับ |
| GET /promotions และ GET /promotions/{id} | กรองสถานะ เวลา mode และคำค้น คืนเวอร์ชันปัจจุบัน draft และจำนวนใช้สิทธิ์ |
| POST /promotions, PATCH /promotions/{id} | 201 สร้าง draft และ 200 บันทึก draft เมื่อแก้โปรที่ใช้งานอยู่ต้องไม่เปลี่ยน live version |
| POST /promotions/{id}/preview | 200 รับตะกร้าตัวอย่าง เวลา สมมติอายุบัญชี firstOrder, tier, KYC และแสดงผลก่อน/หลัง เหตุผลรายบรรทัด ไม่เขียน quote หรือใช้สิทธิ์ |
| POST /promotions/{id}/publish, /pause, /resume, /archive | เปลี่ยนสถานะพร้อม reason และ audit, 200 คืนผลกับเวอร์ชันล่าสุด |
| GET /membership-policies, POST /membership-policies, POST /membership-policies/{id}/publish | อ่านประวัติ สร้างและเผยแพร่เกณฑ์ที่มีผลเร็วสุด 1 ม.ค. หรือ 1 ก.ค. รอบถัดไป แสดงจำนวนสมาชิกคาดการณ์แยกระดับก่อนยืนยัน |
| GET /coupon-plans, GET /coupon-plans/{id}, POST /coupon-plans, PATCH /coupon-plans/{id} | จัดการกติกาแจกตามระดับและกำหนดการ |
| POST /coupon-plans/{id}/preview, /publish, /pause, /resume | ดูจำนวนผู้รับ จำนวนใบ และงบส่วนลดสูงสุดก่อนเปิดใช้ หากไม่มีเพดานส่วนลดให้แสดงว่าไม่จำกัดและขอยืนยัน |
| GET /coupon-runs?planId=, GET /coupon-runs/{id}, POST /coupon-runs/{id}/retry | ประวัติและเหตุผลที่แจกไม่สำเร็จ 202 สำหรับ retry ที่รับเข้าคิวแล้ว |
| GET /audit-log?entityId= | ADMIN ดูการเปลี่ยนค่าและผู้ดำเนินการ |

ทุกการแก้ไขใช้ If-Match กับ lock_version ที่อ่านล่าสุด ถ้าไม่ส่งคืน 428 VERSION_REQUIRED ถ้าเก่าแล้วคืน 412 VERSION_CONFLICT และให้โหลดใหม่ คำสั่งสร้าง เผยแพร่และ retry รับ Idempotency-Key แบบ UUID ผูก actor, action และ hash ของ body เก็บผล 24 ชั่วโมงใน admin_requests พร้อม unique key ส่งซ้ำคืนผลเดิม ถ้า payload ต่างคืน 409 REQUEST_CONFLICT

รหัสซ้ำ 409 COUPON_CODE_TAKEN, เปลี่ยนสถานะผิดลำดับ 409 INVALID_STATE, เป้าหมายไม่พบหรือเงื่อนไขขัดกัน 422 INVALID_PROMOTION พร้อม field path ห้ามลดเพดานต่ำกว่าจำนวนที่ใช้ไป ห้ามแก้เวอร์ชันที่ออกใบไปแล้ว ให้ทำสำเนาเวอร์ชันสำหรับรอบถัดไป

### ตัวอย่าง payload สำหรับการตลาด

ตัวอย่าง POST /api/admin/promotions ตั้งส่วนลด Gold ให้หมวด berries และ item 1 ยกเว้น item 2 ต้องเป็น KYC 1 หรือ 2 ส่วนลด 15% สูงสุด 250 บาท รหัสสินค้าและหมวดเป็นตัวอย่าง ต้องตรวจจาก catalog-options ของระบบจริง

```json
{
  "name": "Gold monthly selection",
  "mode": "CODE", "distribution": "ASSIGNED",
  "startsAt": "2027-01-01T00:00:00+07:00", "endsAt": "2028-01-01T00:00:00+07:00",
  "priority": 10,
  "include": [{"type": "ITEM_CATEGORY", "key": "berries"}, {"type": "LISTING", "kind": "ITEM", "sourceId": 1}],
  "exclude": [{"type": "LISTING", "kind": "ITEM", "sourceId": 2}],
  "audience": {"tiers": ["GOLD"], "kycLevels": [1, 2], "firstOrderOnly": false},
  "benefit": {"type": "PERCENT", "rateBps": 1500, "minSubtotal": 500, "maxDiscount": 250}
}
```

ตัวอย่าง POST /api/admin/coupon-plans หลังเผยแพร่โปรโมชั่นแยกสามรายการแล้ว ระบบใช้ id และ version ที่ตอบกลับจากการเผยแพร่จริง

```json
{
  "title": "Monthly member rewards",
  "frequency": "MONTHLY",
  "firstRunAt": "2027-01-01T00:05:00+07:00", "endsAt": "2028-01-01T00:00:00+07:00",
  "maxGrants": 10000,
  "rules": [
    {"tier": "BRONZE", "promotionId": "40000000-0000-4000-8000-000000000001", "version": 1, "quantity": 1, "expiryMode": "DAYS", "validDays": 7},
    {"tier": "SILVER", "promotionId": "40000000-0000-4000-8000-000000000002", "version": 1, "quantity": 2, "expiryMode": "DAYS", "validDays": 14},
    {"tier": "GOLD", "promotionId": "40000000-0000-4000-8000-000000000003", "version": 1, "quantity": 3, "expiryMode": "MONTH_END"}
  ]
}
```

เมื่อมี Bronze 100 คน Silver 50 คน Gold 10 คน ตัวอย่างนี้ต้องแสดง 160 บัญชี 230 ใบ และงบสูงสุด 100 × 50 + 100 × 120 + 30 × 250 = 24,500 บาทตามเพดานในตาราง หากคาดการณ์ในอนาคตให้แสดงเวลาอ้างอิงและระบุว่ายอดจริงอาจเปลี่ยนก่อนตัดรอบ

## API และหน้าเว็บลูกค้า

- GET /api/me/coupons?status=AVAILABLE&cursor=… คืน items มี grantId, label, tierAtIssue, validFrom, expiresAt, benefit, minimum, targets, kycLevels และ status AVAILABLE / USED / EXPIRED / PAUSED / REVOKED เรียงวันหมดอายุใกล้ก่อน ไม่คืนข้อมูลผู้รับรายอื่น
- GET /api/me/coupons/{grantId} คืนข้อกำหนดและเลขอ้างอิงเมื่อใช้แล้ว 404 COUPON_NOT_FOUND ถ้าต่างเจ้าของหรือไม่มี
- เพิ่ม couponGrantId ใน quote / checkouts / purchases และ hash ตามสเปก 17 ใช้ได้อย่างใดอย่างหนึ่งระหว่าง couponCode กับ couponGrantId ต้องมี quote สำหรับการใช้ใบ หลังล็อกตรวจเจ้าของและเวลาอีกครั้ง เปลี่ยนสถานะเป็น USED เมื่อ commit เท่านั้น กรณีใช้พร้อมกันคืน 409 COUPON_ALREADY_USED ให้ผู้แพ้ ถ้าเป็น checkout เดิมให้ replay ก่อนตรวจใบ
- เพิ่ม /coupons กับเมนู “คูปองของฉัน” ใน Profile แยกใช้ได้ ใช้แล้ว หมดอายุ แสดงเงื่อนไขและวันที่ชัดเจน ใน CartDrawer เลือกหนึ่งใบหรือกรอกรหัส แสดงยอดที่ขาดและสาเหตุถ้าใช้ไม่ได้ ไม่ใช้คูปองโดยอัตโนมัติเพราะลูกค้าอาจต้องการเก็บไว้

## FE ผู้ดูแลแบบเรียบง่าย

> สถานะ: ช่อง Include/Exclude เป็น multi-select ที่พิมพ์ค้นหาได้ (ใช้ `GET /api/admin/catalog-options`) หน้า `/admin/promotions`, `/admin/coupon-runs` และ `/admin/claims` มีแล้วในเว็บเดิม (แยกจาก Settings) ใช้ API เท่าที่ backend มี คือ promotion โหมด AUTO/CODE/TIER และ coupon runs ส่วน `/admin/coupon-plans` และ `/admin/membership` ตามตารางด้านล่างยังไม่ได้ทำ

เพิ่มเมนู /admin/claims เฉพาะ ADMIN สำหรับตรวจการปฏิเสธรับ พิจารณาคืนเต็มจำนวน คืนบางส่วน หรือปฏิเสธเคลม ตาม [สเปก 20](20-receipt-claims-refunds.md) แยกจากการตลาดและการแจกคูปอง

| หน้า | งานหลัก |
|---|---|
| /admin/promotions | ตารางชื่อ ประเภท ช่วงเวลา กลุ่มเป้าหมาย ใช้ไป/ทั้งหมด สถานะ ค้นหา กรอง ทำสำเนา พักหรือเปิดต่อ |
| /admin/promotions/new และ /admin/promotions/{id} | ฟอร์ม 4 ส่วน ข้อมูลและเวลา → เลือกสินค้า/หมวดและข้อยกเว้น → กลุ่มลูกค้าและส่วนลด → ตัวอย่างตะกร้าและยืนยัน ใช้ตัวเลือกจาก API ไม่นำ JSON มาให้กรอก แสดงต้นฉบับเทียบ draft ก่อนเผยแพร่ |
| /admin/coupon-plans | ตารางสามแถว Bronze, Silver, Gold เลือกโปร จำนวนใบ อายุ และเวลาแจก มีปุ่มจำลองยอดแจก สรุปงบและดูรอบที่ผ่านมา |
| /admin/membership | แสดงเกณฑ์ปัจจุบันแบบอ่านอย่างเดียว ตารางแก้ยอดขั้นต่ำ จำนวนครั้ง แต้มขั้นต่ำ และวันเริ่มรอบที่มีผล (1 ม.ค. หรือ 1 ก.ค.) พร้อมตัวอย่างผู้ใช้ที่ข้ามขั้นได้ |

สถานะแคมเปญ DRAFT → SCHEDULED / ACTIVE → PAUSED → ACTIVE หรือ EXPIRED → ARCHIVED สถานะตามเวลาเป็นผลคำนวณ ไม่ต้องรอ job ฟอร์มเตือนเมื่อออกโดยยังไม่บันทึก แสดงข้อผิดพลาดใต้ช่องและเลื่อนไปช่องแรก ใช้คีย์บอร์ดได้ บนอุปกรณ์แคบให้แก้ทีละระดับและแสดงผลรวมก่อนยืนยัน

### เกณฑ์ตรวจรับ

1. MARKETING สร้าง draft และ preview ได้ แต่ publish ไม่ได้แม้เรียก API โดยตรง ADMIN เผยแพร่ได้และเห็น audit สองแท็บแก้พร้อมกันต้องไม่เขียนทับกัน
2. ตั้งโปรให้ item หนึ่งชิ้นและหมวดหนึ่ง ยกเว้นสินค้าเฉพาะ ตัวอย่างตะกร้าต้องได้ราคาเท่ากับ quote ก่อนหมดอายุ
3. ในรอบที่มีผู้รับระดับละหนึ่งคน ต้องออก 1 + 2 + 3 = 6 ใบ ทดลอง worker หยุดกลางรอบและ retry สองครั้งยังมี 6 ใบและผู้รับถูกบัญชี
4. หาก Bronze ข้ามไป Gold ณ 1 ม.ค. หรือ 1 ก.ค. ให้รับเฉพาะชุด Gold ของเดือนนั้น เมื่อรอบแจกตรงกับวันประเมิน ต้องอ่านระดับใหม่ก่อนออกใบแม้ worker ทำงานช้า 1 ม.ค. ใช้แต้มปิดปีก่อนและยอดปิดสำเร็จ ก.ค.–ธ.ค. แม้แต้มปีใหม่เริ่มที่ศูนย์ เดือนอื่นแจกตามระดับเดิมโดยไม่ประเมินใหม่
5. ใบเดียวใช้พร้อมกันสองออเดอร์สำเร็จหนึ่งครั้งเท่านั้น ถ้าเงินไม่พอหรือ commit ไม่สำเร็จใบยังใช้ได้ ยืนยันซ้ำหลัง response หายต้องไม่หักสิทธิ์เพิ่ม
