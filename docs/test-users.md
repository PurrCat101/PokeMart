# Test users

บัญชีทดลองทั้งหมดของ lab นี้ เป็นข้อมูลสำหรับ local เท่านั้น

## ข้อมูลที่ใช้ร่วมกัน

- Password ทุกบัญชีที่ login ได้: `PokeMartLab!2026` (ตั้งใหม่ได้ด้วย `AUTH_TEST_PASSWORD` ใน `tests/configs/.env.*`)
- Login ผ่าน BFF: `POST http://localhost:4001/api/auth/login` body `{ "email", "password" }`
- Email ของ user = `<userId>@example.test`
- Seed อยู่ที่ `database/seed/`: `001_seed_shop_data.sql`, `014_seed_kyc_test_users.sql`, `015_seed_race_test_users.sql`

## บัญชีหลัก

| userId | Email | Wallet | หมายเหตุ |
|---|---|---|---|
| `lab-user-001` | `lab-user-001@example.test` | 10,000 | ใช้ทดลองเว็บและ API ทั่วไป (KYC level 1) เป็นบัญชีเริ่มต้นของ `AUTH_TEST_EMAIL` |
| `lab-empty-user-001` | `empty-user-001@example.invalid` | ไม่มี wallet | **login ไม่ได้** (ไม่มี password hash) ใช้เฉพาะ test ที่ส่ง internal header `internalHeaders('lab-empty-user-001', ...)` เพื่อทดสอบกรณี user ไม่มี wallet / inventory |

## บัญชี Back Office

ใช้ password เดียวกับบัญชีอื่น (`PokeMartLab!2026`) หลัง login เลือก **Back office** ในเมนูบัญชี หรือเปิด `/admin/promotions` ตรง ๆ

| Email | Role | ทำอะไรได้ |
|---|---|---|
| `lab-marketing-001@example.test` | MARKETING | `/admin/promotions` สร้าง แก้ เผยแพร่ พัก เปิดต่อ campaign และคูปอง, `/admin/coupon-runs` ดูและ retry รอบแจก |
| `lab-admin-001@example.test` | ADMIN | ทุกอย่างของ MARKETING และ `/admin/claims` สำหรับตรวจ claims |

- Role อยู่ในตาราง `admin_roles` seed ผ่าน `database/seed/023_seed_admin_users.sql` (changeset `007-seed-admin-users`)
- `lab-user-001` เป็นลูกค้าธรรมดา ไม่มี role ตามที่ test ฝั่งสมาชิกคาดไว้

## บัญชี KYC และ race (37 บัญชี)

- 1 บัญชี = 1 test case เพื่อไม่ให้ข้อมูลปนกัน
- Wallet เริ่มต้น 100,000 ทุกบัญชี
- Level / status ในตารางเป็นค่าที่ test ตั้งเอง ผ่าน `PUT /__test/users/{userId}` ของ KYC service (บัญชีที่ไม่รู้จักจะเป็น level 0 / ACTIVE) ก่อนเริ่ม test จะ reset wallet และ holdings ให้ด้วย `resetKycScenarioData`
- Level: 0 = ยังไม่ยืนยัน, 1 = basic, 2 = full (ซื้อ Master item ได้)
- แหล่งข้อมูลจริงคือ [`tests/support/data/kycUsers.ts`](../tests/support/data/kycUsers.ts) ถ้าเพิ่มบัญชีใหม่ต้องเพิ่มทั้งไฟล์นี้และ seed SQL

### Purchase gate

ระดับ KYC กับสิทธิ์ซื้อ Pokémon / item

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-none-pokemon@example.test` | 0 | ACTIVE | level 0 cannot buy a Pokémon |
| `lab-kyc-none-item@example.test` | 0 | ACTIVE | level 0 cannot buy an ordinary item |
| `lab-kyc-basic-pokemon@example.test` | 1 | ACTIVE | level 1 buys a Pokémon |
| `lab-kyc-basic-item@example.test` | 1 | ACTIVE | level 1 buys an ordinary item |
| `lab-kyc-basic-master@example.test` | 1 | ACTIVE | level 1 cannot buy a Master item |
| `lab-kyc-full-master@example.test` | 2 | ACTIVE | level 2 buys a Master item |
| `lab-kyc-pending-pokemon@example.test` | 0 | PENDING_REVIEW | under review cannot buy a Pokémon |
| `lab-kyc-pending-item@example.test` | 0 | PENDING_REVIEW | under review cannot buy an item |
| `lab-kyc-basic-pending@example.test` | 1 | PENDING_REVIEW | under review beats a sufficient level |
| `lab-kyc-rejected-pokemon@example.test` | 0 | REJECTED | rejected account cannot buy a Pokémon |

### KYC status / account-info

อ่านสถานะ KYC

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-status-none@example.test` | 0 | ACTIVE | GET status and account-info for level 0 |
| `lab-kyc-status-basic@example.test` | 1 | ACTIVE | GET status and account-info for level 1 |
| `lab-kyc-status-full@example.test` | 2 | ACTIVE | GET status and account-info for level 2 |
| `lab-kyc-status-pending@example.test` | 0 | PENDING_REVIEW | GET status and account-info while under review |
| `lab-kyc-status-rejected@example.test` | 0 | REJECTED | GET status and account-info after rejection |

### KYC submit / approve

ส่งและอนุมัติ KYC

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-submit-valid@example.test` | 0 | ACTIVE | valid submission becomes PENDING_REVIEW |
| `lab-kyc-submit-invalid@example.test` | 0 | ACTIVE | invalid submission returns field errors |
| `lab-kyc-submit-malformed@example.test` | 0 | ACTIVE | unknown fields and wrong types are rejected |
| `lab-kyc-submit-duplicate@example.test` | 0 | PENDING_REVIEW | second submission while pending is rejected |
| `lab-kyc-submit-verified@example.test` | 1 | ACTIVE | verified account cannot submit again |
| `lab-kyc-submit-resubmit@example.test` | 0 | REJECTED | rejected account can submit again |
| `lab-kyc-approve-flow@example.test` | 0 | PENDING_REVIEW | approval unlocks purchasing |

### KYC service ล่ม

ใช้คู่กับ fault ของ KYC service

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-down-purchase@example.test` | 1 | ACTIVE | KYC outage fails a purchase closed |
| `lab-kyc-down-account@example.test` | 1 | ACTIVE | KYC outage returns kyc null in account-info |

### UI

บัญชีสำหรับ UI test ของ KYC popup / banner / form

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-ui-later@example.test` | 0 | ACTIVE | UI popup can be dismissed with Maybe later |
| `lab-kyc-ui-verify@example.test` | 0 | ACTIVE | UI Verify now leads to the form and submit |
| `lab-kyc-ui-validation@example.test` | 0 | ACTIVE | UI form shows validation errors |
| `lab-kyc-ui-pending@example.test` | 0 | PENDING_REVIEW | UI shows the under-review banner |
| `lab-kyc-ui-rejected@example.test` | 0 | REJECTED | UI shows the rejected banner and Send again |

### Race (concurrency)

ซื้อพร้อมกันหลาย request

| Email | Level | Status | ใช้ทดสอบ |
|---|---|---|---|
| `lab-kyc-race-level-0@example.test` | 0 | ACTIVE | two concurrent level-0 purchases are both refused |
| `lab-kyc-race-level-0-wallet@example.test` | 0 | ACTIVE | concurrent level-0 purchases leave the wallet untouched |
| `lab-kyc-race-wallet-drain@example.test` | 1 | ACTIVE | two concurrent purchases cannot overdraw the wallet |
| `lab-kyc-race-wallet-consistency@example.test` | 1 | ACTIVE | wallet equals start minus price times successes |
| `lab-kyc-race-stock-depletion@example.test` | 1 | ACTIVE | concurrent purchases never oversell stock |
| `lab-kyc-race-stock-limit@example.test` | 1 | ACTIVE | concurrent purchases beyond the stock fail with INSUFFICIENT_STOCK |
| `lab-kyc-race-duplicate-id@example.test` | 1 | ACTIVE | same purchase ID cannot be processed twice |
| `lab-kyc-race-kyc-timing@example.test` | 0 | ACTIVE | KYC level is enforced inside the purchase |

## ถ้า login ไม่ได้

- Error `Sign-in as lab-kyc-... failed`: ยังไม่ได้ apply seed 014/015 ให้ reset database แล้วรัน seed ใหม่
- Login สำเร็จแต่ซื้อไม่ได้: เช็ก KYC level / status ของบัญชีนั้นใน KYC service ก่อน
