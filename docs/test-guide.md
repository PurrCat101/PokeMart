# คู่มือการทดสอบ

![04 เส้นทางทดสอบ Mock, Integration และ Network พร้อมรายงาน Playwright และ Allure](../specs/images/PokMart-Testing-Architecture.png)

เอกสารนี้อธิบายชุดการทดสอบทั้งหมดของ PokéMart ได้แก่ คำสั่งที่ใช้ สิ่งที่แต่ละชุดตรวจ ต้องเตรียมอะไรก่อนรัน และรายการเทสแต่ละตัว

ทุกชุดรันผ่าน Playwright และรวมอยู่ในโครงสร้าง `tests/` รายละเอียดการเริ่มระบบอยู่ใน [README](../README.md#ลำดับการเริ่มระบบ) ส่วนนี้เน้นการทดสอบ

## สารบัญ

0. [เริ่มเร็วสำหรับ QA](#0-เริ่มเร็วสำหรับ-qa)
1. [ภาพรวมคำสั่ง](#1-ภาพรวมคำสั่ง)
2. [ก่อนรันการทดสอบ](#2-ก่อนรันการทดสอบ)
3. [ชุดสลับ mock กับระบบจริง (`test:switch`)](#3-ชุดสลับ-mock-กับระบบจริง-testswitch)
4. [ชุดทดสอบ API ผ่าน BFF (`test:api`)](#4-ชุดทดสอบ-api-ผ่าน-bff-testapi)
5. [ชุดทดสอบ Internal API (`test:pokeapi`)](#5-ชุดทดสอบ-internal-api-testpokeapi)
6. [ชุดทดสอบ End-to-End (`test:e2e`, `test:purchase-retry`)](#6-ชุดทดสอบ-end-to-end-teste2e-testpurchase-retry)
7. [ชุดทดสอบ Web UI (`test:ui`)](#7-ชุดทดสอบ-web-ui-testui)
8. [ชุดทดสอบ KYC (`test:kyc`)](#8-ชุดทดสอบ-kyc-testkyc)
9. [ชุดทดสอบ Items (`test:items`)](#9-ชุดทดสอบ-items-testitems)
10. [ชุดทดสอบ Shipping (`test:shipping`)](#10-ชุดทดสอบ-shipping-testshipping)
11. [ชุดทดสอบ Notification Lab (`test:notifications`)](#11-ชุดทดสอบ-notification-lab-testnotifications)
12. [ชุดทดสอบ Observability (`test:observability`)](#12-ชุดทดสอบ-observability-testobservability)
13. [ชุดเตรียมข้อมูล (`real-state-setup`)](#13-ชุดเตรียมข้อมูล-real-state-setup)
14. [โหมดและตัวเลือกพิเศษ](#14-โหมดและตัวเลือกพิเศษ)
15. [ข้อจำกัดที่ทราบ](#15-ข้อจำกัดที่ทราบ)
16. [Payment, Back Office, โปรโมชั่นและคูปอง](#16-payment-back-office-โปรโมชั่นและคูปอง)
17. [Unit, storage failure และ transaction](#17-unit-storage-failure-และ-transaction)
18. [สำหรับผู้พัฒนา: รัน Lab ชุดที่สองแยกจากชุดหลัก](#18-สำหรับผู้พัฒนา-รัน-lab-ชุดที่สองแยกจากชุดหลัก)
19. [ชุดจำลองระบบล่ม (`test:resilience`)](#19-ชุดจำลองระบบล่ม-testresilience)

---

## 0. เริ่มเร็วสำหรับ QA

ไม่ต้องแก้โค้ดและไม่ต้องมี `make` ทำตาม[ขั้นติดตั้งใน README](../README.md#เริ่มต้นใช้งาน) หนึ่งครั้ง แล้วรันคำสั่งจากโฟลเดอร์ `PokeMart`

| อยากทำอะไร | คำสั่ง |
|---|---|
| เปิดระบบ (ทุกครั้งที่เปิดเครื่องใหม่หรือหลัง `git pull`) | `docker compose up -d --build` |
| รันเทสทีละเรื่อง | `npm run test:api` (ชื่ออื่นดูตารางในหัวข้อ 1) |
| รันเทสทั้งหมด | `npm test` |
| รันเทส shipping ให้ผลนิ่ง | `docker compose stop shipping-worker`, `npm run test:shipping`, `docker compose start shipping-worker` |
| เปิดรายงานผลล่าสุด | `npm run test:report` (กด `Ctrl+C` เพื่อปิด) |
| ปิดระบบ | `docker compose down` |

ไม่ต้องเปิดเว็บเอง ชุดที่ใช้หน้าเว็บจะเปิดให้ระหว่างรัน

**อ่านผล:** บรรทัดสรุปท้ายสุดบอกจำนวน `passed`, `failed` และ `skipped` ถ้ารัน `npm test` จะมี `skipped` เป็นปกติ เช่น AUTH-RF-07f ที่ต้องรอ 31 นาที และเทส log ที่ต้องเปิด Grafana ก่อน

**ถ้าไม่ผ่าน**

| อาการ | สาเหตุที่พบได้และวิธีแก้ |
|---|---|
| `Executable doesn't exist` | ยังไม่ได้ติดตั้ง browser รัน `npx playwright install chromium` |
| `ECONNREFUSED` | ระบบยังไม่เปิด ตรวจ Docker Desktop แล้วรัน `docker compose up -d --build` |
| `port is already allocated` | มีโปรแกรมอื่นใช้พอร์ตเดียวกัน ปิดโปรแกรมนั้น หรือเปลี่ยนพอร์ตใน `.env` |
| เทส shipping ไม่ผ่านบางครั้ง | `shipping-worker` แย่งงานกับเทส รันด้วยคำสั่ง shipping ในตารางด้านบน |
| ข้อมูลเพี้ยนจากการลองเล่น | `docker compose down -v` แล้วเปิดใหม่ คำสั่งนี้**ลบข้อมูลใน lab ทั้งหมด** |

---

## 1. ภาพรวมคำสั่ง

| คำสั่ง (npm) | Playwright project | ต้องมี | ใช้เมื่อ |
|---|---|---|---|
| `npm test` | ทุก project | stack, WireMock, Grafana (ถ้าต้องการเทส log) | รันทั้งหมดในครั้งเดียว |
| `npm run test:resilience` | `resilience` | stack บน Docker | ปิด `pokemart-api` แล้วตรวจว่า BFF ตอบ 503 |
| `npm run test:switch:mock` | `switch-mock` | WireMock | เขียนและรันเทสต์ก่อน backend เสร็จ |
| `npm run test:switch:real` | `switch-real` | stack | รันไฟล์เดียวกันกับระบบจริง |
| `npm run test:api` | `api` | stack | ตรวจ public API ผ่าน BFF |
| `npm run test:pokeapi` | `pokeapi` | stack | ตรวจ internal API ทีละ endpoint |
| `npm run test:e2e` | `e2e` | stack | ตรวจการใช้งานจากต้นจนจบผ่าน BFF |
| `npm run test:purchase-retry` | `e2e` (กรอง `@purchase-flow`) | stack | ตรวจการ retry ด้วย purchase ID เดิม |
| `npm run test:ui` | `ui` | stack, เว็บ | ตรวจหน้าเว็บ |
| `npm run test:kyc` | `kyc`, `kyc-ui` | stack, เว็บ | ตรวจระดับ KYC และฟอร์มยืนยันตัวตน |
| `npm run test:items` | `items`, `items-ui` | stack, เว็บ | ตรวจประวัติและการจัดส่งของ item |
| `npm run test:payment` | `payment` | stack | ตรวจ top-up, wallet ledger, promotion/coupon, catalog options ของ Back Office, ใบเสร็จและเคลม (ดูหัวข้อ 16) |
| `npm run test:shipping` | `shipping` | stack, shipping-mock | ตรวจการจัดส่งและการ retry ของ worker |
| `npm run test:notifications` | `notifications`, `notifications-ui` | stack, RabbitMQ, เว็บ | ตรวจระบบแจ้งเตือนในโหมด hardened |
| `npm run test:observability` | `observability` | stack, Grafana (`make observe`) | ตรวจ metrics และ log |
| `npm run test:report` | (ไม่รัน test) | รายงานจากรอบก่อนหน้า | เปิดรายงาน HTML |

คำสั่งผ่าน Makefile:

| คำสั่ง (make) | ทำอะไร |
|---|---|
| `make test` | เรียก `npm test` |
| `make test-all` | lint, build, `make up`, `npm test`, แล้ว `make down` เสมอ |
| `make test-resilience` | เรียก `npm run test:resilience` |
| `make test-switch-mock` | เรียก `npm run test:switch:mock` |
| `make test-switch-real` | เรียก `npm run test:switch:real` |
| `make test-api` | เรียก `npm run test:api` |
| `make test-payment` | รัน Payment และ Recovery |
| `make test-network` | เปิด Toxiproxy และรัน Network บน Lab ที่เปิดอยู่ |
| `make report` | เปิดรายงาน Playwright HTML ล่าสุด |
| `make allure report` | สร้างรายงานเมื่อมีผลใหม่แล้วเปิด Allure หรือเปิดรายงานเดิม |
| `make allure generate` | สร้างรายงาน Allure จากผลใหม่โดยไม่เปิดเบราว์เซอร์ |
| `make test-pokeapi` | เรียก `npm run test:pokeapi` |
| `make test-e2e` | เรียก `npm run test:e2e` |
| `make test-purchase-retry` | เรียก `npm run test:purchase-retry` |
| `make test-kyc` | เรียก `npm run test:kyc` |
| `make test-items` | เรียก `npm run test:items` |
| `make test-ui` | เรียก `npm run test:ui` |
| `make test-shipping` | หยุด `shipping-worker`, เรียก `npm run test:shipping`, แล้วเปิด worker คืน |
| `make test-notifications` | เรียก `npm run test:notifications` (hardened) |
| `make notifications-reset` | ล้าง inbox และ delivery attempts ของทุก user (badge บนกระดิ่งสะสมข้ามการรัน test) |
| `make test-notifications-naive` | รัน notification lab ในโหมด naive แล้วกลับเป็น hardened อัตโนมัติ (ดูหัวข้อ 14.1) |
| `make test-observability` | เรียก `npm run test:observability` |

`make` เป็นทางเลือก วิธีติดตั้งอยู่ใน [README](../README.md#คำสั่ง-make-ทางเลือก)

---

## 2. ก่อนรันการทดสอบ

1. ติดตั้งตาม [README](../README.md#เริ่มต้นใช้งาน) แล้วเปิด Docker Desktop และรัน `docker compose up -d --build` (หรือ `make up`)
2. ถ้าต้องการชุด observability ให้รัน `make observe` ก่อน
3. ชุด `ui`, `kyc-ui`, `items-ui`, `notifications-ui` ใช้เว็บที่ `http://localhost:4003` Playwright เปิด dev server ให้เองถ้ายังไม่มี ถ้ากำหนด `WEB_BASE_URL` จะไม่เปิดให้ ต้องรันเว็บที่ URL นั้นไว้ก่อน
4. WireMock ต้องรันที่ `localhost:8080` สำหรับ `test:switch:mock` (ดู `docker-compose.yml` และโฟลเดอร์ `wiremock/`)
5. ค่าการเชื่อมต่อและ test data อยู่ใน `tests/configs/.env.<TEST_ENV>` ค่าเริ่มต้นคือ `test`

---

## 3. ชุดสลับ mock กับระบบจริง (`test:switch`)

**จุดประสงค์:** เขียนเทสต์รอระหว่างที่ backend ยังไม่เสร็จ แล้วถอด mock ออกและรันไฟล์เดิมกับระบบจริงโดยไม่แก้เทสต์

```bash
npm run test:switch:mock   # ยิง WireMock :8080 ปิด BFF ได้
npm run test:switch:real   # ยิง BFF :4001 ปิด WireMock ได้
```

**ไฟล์:** `tests/testCases/switch/purchase.spec.ts`

| เทส | สิ่งที่ตรวจ |
|---|---|
| SWITCH-001 | รายละเอียด Pokémon มีราคาและสต็อก |
| SWITCH-002 | ซื้อแล้วเงินลดเท่ายอดซื้อ และของใน inventory เพิ่ม 1 |
| SWITCH-003 | ส่ง `purchaseId` เดิมซ้ำได้ 409 และไม่ถูกหักเงินเพิ่ม |
| SWITCH-004 | ซื้อ Pokémon ที่ไม่มีได้ 404 และไม่ถูกหักเงิน |

สองฝั่งต่างกันแค่ `baseURL` และการเตรียมข้อมูลใน fixture ฝั่ง mock ใช้ token ปลอมและรีเซ็ต WireMock scenario ฝั่งจริง login และรีเซ็ตฐานข้อมูล

ข้อจำกัดของ mock: จำได้แค่สถานะก่อนและหลังการซื้อครั้งแรก การซื้อครั้งที่สองทุกครั้งจึงตอบว่าซ้ำ และรองรับเฉพาะ Pokémon หมายเลข 1 ถ้าจะเพิ่มเคสต้องเพิ่ม mapping ด้วย

---

## 4. ชุดทดสอบ API ผ่าน BFF (`test:api`)

**จุดประสงค์:** ตรวจ public API ของ BFF กับระบบจริง ได้แก่ การตรวจ input, pagination, header, การยืนยันตัวตน และ error envelope

**Project `api`** รวมไฟล์ `auth/`, `pokemon/`, `purchases/validation.spec.ts` และ `purchases/read.spec.ts` ต้องรัน `real-state-setup` ก่อน

### 4.1 `auth/auth.spec.ts`

| ID | สิ่งที่ตรวจ |
|---|---|
| AUTH-001 | login ด้วยข้อมูลที่ถูกต้องได้ bearer token ที่ระบุตัวผู้ใช้ได้ |
| AUTH-002 | login ผิด, ไม่มี token หรือ token ผิด ถูกปฏิเสธ |

### 4.2 `auth/session-lifecycle.spec.ts` (refresh token, rotation, logout, session)

| กลุ่ม | ID | สิ่งที่ตรวจ |
|---|---|---|
| refresh และ rotation | AUTH-RF-01 | login ตั้ง refresh cookie แบบ HttpOnly, SameSite=Strict และ path `/api/auth` |
| | AUTH-RF-02 | refresh แล้ว rotate เป็น cookie ใหม่ โดย session เดิมยังอยู่ |
| | AUTH-RF-03 | ใช้ refresh token ที่ถูก rotate ไปแล้วหลังพ้น grace window ทำให้ session ถูก revoke |
| | AUTH-RF-03b | ใช้ token ที่ถูก rotate ไปแล้วภายใน grace window (แท็บที่สอง) session ยังอยู่และไม่ตั้ง cookie ใหม่ |
| | AUTH-RF-04 | access token ใช้ไม่ได้หลัง session ถูก revoke เพราะมีการใช้ refresh token ซ้ำ |
| | AUTH-RF-10 | refresh และ logout ที่ Origin ไม่อนุญาตได้ 403 |
| | AUTH-RF-11 | refresh พร้อมกันสองครั้งด้วย token เดียวกัน ทั้งคู่สำเร็จ แต่มีเพียงครั้งเดียวที่ rotate cookie |
| logout | AUTH-RF-05b | logout ล้าง cookie และทำให้ refresh token ใช้ไม่ได้ |
| | AUTH-RF-06 | logout ซ้ำได้ และสำเร็จแม้ไม่มี cookie |
| | AUTH-RF-09 | logout-all revoke ทุก session ของผู้ใช้ |
| ขีดจำกัด session | AUTH-RF-07 | refresh ถูกปฏิเสธหลัง hard cap 8 ชั่วโมงนับจาก login |
| | AUTH-RF-07b | refresh ถูกปฏิเสธหลังไม่มีการใช้งาน 30 นาที (idle timeout) |
| | AUTH-RF-07c | refresh สำเร็จขยาย idle timeout แต่ไม่ขยาย hard cap |
| | AUTH-RF-08 | refresh ถูกปฏิเสธเมื่อผู้ใช้ไม่ active |
| | AUTH-RF-07f | idle timeout จริงที่ 31 นาที (รันเมื่อตั้ง `SLOW_AUTH_TESTS=1` เท่านั้น ปกติถูก skip) |
| access token | AUTH-RF-07d | access token หมดอายุถูกปฏิเสธ และ refresh cookie ต่ออายุให้ session เดิม |
| | AUTH-RF-12 | token ที่ sign ถูกต้องแต่ไม่มี `sid` (ออกก่อนมีระบบ session) ถูกปฏิเสธ |

### 4.3 `auth/token-security.spec.ts`

| ID | สิ่งที่ตรวจ |
|---|---|
| TOKEN-001 | token หมดอายุ และ token รูปแบบผิด (จำนวน segment ไม่ครบ) ได้ 401 |
| TOKEN-002 | token ที่ payload ถูกแก้ไข และ signature ไม่ถูกต้องถูกปฏิเสธ |
| TOKEN-003 | token ใช้ไม่ได้ทันทีหลัง logout และ access token หมดอายุตาม TTL 15 นาที |
| TOKEN-004 | token ที่ issuer หรือ audience ผิดถูกปฏิเสธ |

### 4.4 `pokemon/` (catalog และ header)

| ID | สิ่งที่ตรวจ |
|---|---|
| CAT-API-001 | `GET /api/pokemon` ค่าเริ่มต้นตรงกับ seed และ DTO ตรงตามสเปก |
| CAT-API-002 | pagination ที่ขอบ limit (ต่ำสุด กลาง สูงสุด) ทำงานถูกต้อง |
| CAT-API-003 | offset เกินจำนวนทั้งหมดได้หน้าว่าง |
| CAT-VAL-* | query ที่ไม่ถูกต้องถูกปฏิเสธ (หลายกรณีตามตัวอย่างใน spec) |
| CAT-VAL-012 | query parameter ที่ไม่รู้จักถูกปฏิเสธพร้อม error ที่ตรงตามสเปก |
| CAT-API-004 | `GET /api/pokemon/:id` ได้ DTO ซ้อนที่ตรงตามสเปก |
| CAT-VAL-PATH | ID ที่ไม่ใช่จำนวนเต็มบวกถูกปฏิเสธ |
| CAT-ERR-404 | ID ที่ถูกรูปแบบแต่ไม่มีอยู่ได้ 404 แยกจาก ID ผิดรูปแบบ |
| SYS-API-001 | `X-Request-Id` ที่ถูกต้องถูกส่งกลับใน response |
| SYS-API-002 | ถ้าไม่ส่ง `X-Request-Id` หรือส่งมาผิดรูปแบบ ระบบสร้าง ID ให้ใหม่ |
| SYS-API-003 | `X-User-Id` ที่ client ส่งมาไม่สามารถแทน identity จาก token ได้ |

### 4.5 `purchases/validation.spec.ts`

| ID | สิ่งที่ตรวจ |
|---|---|
| PUR-VAL-* | payload ที่ไม่ถูกต้องหลายกรณีถูกปฏิเสธโดยไม่มีการเปลี่ยนแปลงข้อมูล |
| PUR-VAL-017 | body ที่ไม่ใช่ object ถูกปฏิเสธ |
| PUR-VAL-018 | JSON ผิดรูปแบบได้ error envelope ที่ตรงตามสเปก |
| PUR-VAL-019 | ต้องส่ง `application/json` |
| PUR-API-001 | quantity 99 ผ่านการตรวจ schema และไปถึงกฎ stock |
| PUR-API-PATH | `GET /api/purchases/:id` แยก UUID ผิดรูปแบบออกจาก UUID ที่ไม่มีอยู่ |

### 4.6 `purchases/read.spec.ts`

| ID | สิ่งที่ตรวจ |
|---|---|
| PUR-API-READ-001 | `GET /api/wallet` ได้ resource ตามที่กำหนดเท่านั้น |
| PUR-API-READ-002 | `GET /api/inventory` มี field ตรงตามสเปก ไม่ขาดไม่เกิน รวมกรณีรายการว่าง |
| PUR-API-READ-003 | `GET /api/purchases` คืน DTO ที่เสถียรและ paginated |
| PUR-API-READ-006 | `GET /api/purchases` ใช้ pagination ค่าเริ่มต้นตามเอกสาร |
| PUR-API-READ-004 | purchase history รองรับขอบ pagination เดียวกับ catalog |
| PUR-VAL-PAGE-001 | ขอบของ pagination ถูกตรวจ |
| PUR-API-READ-005 | query ที่ไม่รู้จักถูกปฏิเสธ |

---

## 5. ชุดทดสอบ Internal API (`test:pokeapi`)

**จุดประสงค์:** ตรวจ endpoint ภายในของ PokéMart API โดยตรง (ไม่ผ่าน BFF) ทีละ endpoint รวมถึงการยืนยันตัวตนภายในด้วย `X-User-Id` และ `X-Request-Id`

**Project `pokeapi`** ต้องรัน `real-state-setup` ก่อน

| ไฟล์ | ID | สิ่งที่ตรวจ |
|---|---|---|
| `auth/auth.spec.ts` | INT-AUTH-001 | endpoint current-user รับ access token ที่ sign ถูกต้อง |
| | INT-AUTH-002 | endpoint current-user ปฏิเสธ token ที่หายไปหรือผิด |
| `catalog/detail.spec.ts` | INT-CAT-DETAIL-001 | catalog detail ตอบ listing ภายในที่ถูกต้อง |
| | INT-CAT-DETAIL-002 | แยก ID ผิด, Pokémon ที่ไม่มี และ identity ที่หายไป |
| `catalog/list.spec.ts` | INT-CAT-LIST-001 | catalog ตอบ DTO แบบแบ่งหน้าและลำดับคงที่ |
| | INT-CAT-LIST-002 | ขอบ pagination และหน้าว่าง |
| | INT-CAT-LIST-003 | parameter ผิดและไม่รู้จักถูกปฏิเสธ |
| | INT-CAT-LIST-004 | catalog เป็น public และไม่สนใจ `X-User-Id` |
| `checkouts/create.spec.ts` | INT-CHECKOUT-001 | bag สองรายการ commit พร้อมกันภายใต้ checkoutId เดียว |
| | INT-CHECKOUT-002 | สต็อกไม่พอในรายการใดรายการหนึ่งทำให้ rollback ทั้ง bag และไม่มี checkout row |
| | INT-CHECKOUT-003 | ยอดเงินพอแต่ละรายการแต่ไม่พอรวม จะไม่ซื้อสักรายการ |
| | INT-CHECKOUT-004 | retry ด้วย checkoutId และ bag เดิมได้คำตอบเดิม และไม่ตัดเงินซ้ำ |
| | INT-CHECKOUT-005 | checkoutId เดิมกับ bag ที่ต่างถูกปฏิเสธและไม่เปลี่ยนแปลงอะไร |
| | INT-CHECKOUT-006 | bag ที่ไม่ถูกต้องถูกปฏิเสธก่อนมีการเขียนข้อมูล |
| | INT-CHECKOUT-007 | bag สองอันที่สินค้าเดียวกันแต่ลำดับสลับกันทั้งคู่ commit ได้ (ไม่เกิด deadlock) |
| | INT-CHECKOUT-008 | คำขอเหมือนกันสองคำขอพร้อมกัน commit ครั้งเดียว คำขอที่สองได้คำตอบเดิม |
| | INT-CHECKOUT-009 | checkout ที่ถูกปฏิเสธคืน checkoutId ให้ใช้ได้เมื่อแก้สาเหตุแล้ว |
| | INT-CHECKOUT-010 | ระบบตรวจทีละขั้นให้ครบทั้ง bag ถ้ารายการแรก stock ไม่พอ และรายการที่สองไม่ผ่าน KYC ต้องได้ error ของ KYC |
| | INT-CHECKOUT-011 | bag ที่มีทั้ง Pokémon และ item commit ทั้งสองรายการพร้อมกัน |
| | INT-CHECKOUT-012 | bag 21 รายการถูกปฏิเสธก่อนมีการเขียนข้อมูล (จำกัด 20) |
| | INT-CHECKOUT-013 | bag 20 รายการพอดี commit ทุกรายการ |
| `health/get.spec.ts` | INT-HEALTH-001 | `GET /health` บอกว่า process ยังมีชีวิตโดยไม่ต้องส่ง header |
| `inventory/get.spec.ts` | INT-INVENTORY-001 | inventory คืน field ภายในตามลำดับคงที่ |
| | INT-INVENTORY-002 | ผู้ใช้ที่ไม่มี inventory ได้รายการว่าง |
| `purchases/concurrency.spec.ts` | INT-PURCHASE-CONCURRENCY-001 | POST พร้อมกันด้วย purchaseId เดียว commit ครั้งเดียว |
| | INT-PURCHASE-CONCURRENCY-002 | การซื้อคนละรายการที่แย่งสต็อกชิ้นสุดท้าย อนุญาตให้ commit ได้หนึ่งรายการ |
| `purchases/create.spec.ts` | INT-PURCHASE-CREATE-001 | POST purchase commit ครั้งเดียว ได้ DTO ของ service และปฏิเสธ duplicate ที่ commit แล้ว |
| | INT-PURCHASE-CREATE-002 | payload และ media type ไม่ถูกต้องถูกปฏิเสธโดยไม่มีผลข้างเคียง |
| | INT-PURCHASE-CREATE-003 | business error ตามเอกสารคืนโดยไม่เปลี่ยนข้อมูล |
| `purchases/detail.spec.ts` | INT-PURCHASE-DETAIL-001 | แยก ID ผิดรูปแบบออกจาก ID ที่ไม่มี |
| `purchases/list.spec.ts` | INT-PURCHASE-LIST-001 | purchase history คืนรายการแบบแบ่งหน้า |
| | INT-PURCHASE-LIST-002 | ตรวจ pagination, query ที่ไม่รู้จัก และการยืนยันตัวตน |
| `purchases/retry.spec.ts` | INT-PURCHASE-RETRY-001 | ซื้อที่ fail สามารถ retry ด้วย ID เดิมหลังเงินถูกคืน |
| `ready/get.spec.ts` | INT-READY-001 | `GET /ready` บอกว่า MySQL พร้อมใช้งาน |
| `wallet/get.spec.ts` | INT-WALLET-001 | `GET wallet` คืน wallet ของผู้ใช้ที่ระบุ (เทียบกับ `REAL_WALLET_BALANCE`) |
| | INT-WALLET-002 | `GET wallet` ต้องยืนยันตัวตน และแจ้งเมื่อผู้ใช้ไม่มี wallet |

---

## 6. ชุดทดสอบ End-to-End (`test:e2e`, `test:purchase-retry`)

**จุดประสงค์:** ตรวจ user journey ผ่าน BFF จนถึง MySQL ว่าการซื้อ checkout และ lifecycle ทำงานร่วมกันถูกต้อง

**Project `e2e`** รวมไฟล์ `e2e/`, `purchases/retry.spec.ts`, `purchases/business-errors.spec.ts`, `purchases/concurrency.spec.ts`, `purchases/lifecycle.spec.ts` และ `purchases/transaction.spec.ts` (ดูหัวข้อ 17) ต้องรัน `real-state-setup` ก่อน

`npm run test:purchase-retry` รันเฉพาะเทสที่มี tag `@purchase-flow` ใน project `e2e`

| ไฟล์ | ID / ชื่อเทส | สิ่งที่ตรวจ |
|---|---|---|
| `e2e/browse-wallet.spec.ts` | @e2e browse catalog and read wallet through the public BFF | เปิด catalog และอ่าน wallet ผ่าน BFF |
| `e2e/checkout.spec.ts` | BFF-CHECKOUT-001 | bag สองรายการ commit พร้อมกัน และ BFF คืน DTO สาธารณะ |
| | BFF-CHECKOUT-002 | retry ได้คำตอบเดิม และ BFF ส่ง header `Idempotent-Replayed` |
| | BFF-CHECKOUT-003 | checkoutId เดิมกับ bag ต่าง ได้ 409 `CHECKOUT_ID_CONFLICT` |
| | BFF-CHECKOUT-004 | รายการที่สอง fail ทำให้ rollback ทั้ง bag ผ่าน BFF ด้วย |
| | BFF-CHECKOUT-005 | BFF ปฏิเสธคำขอที่ไม่มี token ด้วย 401 ก่อนเรียก service |
| | BFF-CHECKOUT-006 | คำขอที่ไม่ถูกต้องถูกปฏิเสธที่ BFF ด้วย error envelope สาธารณะ |
| `purchases/retry.spec.ts` | @e2e @purchase-flow | purchaseId ที่ยังไม่ commit retry ได้ ส่วน ID ที่ commit แล้วถูกปฏิเสธเป็น duplicate |
| `purchases/business-errors.spec.ts` | PUR-BIZ-001 | Pokémon ที่ไม่มีได้ 404 โดยไม่เปลี่ยนข้อมูล |
| | PUR-BIZ-002 | listing ที่ inactive ได้ 409 โดยไม่เปลี่ยนข้อมูล |
| | PUR-BIZ-003 | สต็อกไม่พอได้ 409 โดยไม่เปลี่ยนข้อมูล |
| | PUR-BIZ-004 | เงินไม่พอได้ 422 โดยไม่เปลี่ยนข้อมูล |
| `purchases/concurrency.spec.ts` | @e2e | POST `/api/purchases` พร้อมกันด้วย purchaseId เดียว commit ครั้งเดียว |
| `purchases/lifecycle.spec.ts` | @e2e | วงจรการซื้อ อัปเดต catalog, wallet, inventory, history และ detail แบบ atomic |

---

## 7. ชุดทดสอบ Web UI (`test:ui`)

**จุดประสงค์:** ตรวจหน้าเว็บจากมุมผู้ใช้ ได้แก่ การเข้าสู่ระบบ การซื้อ การ retry การแสดงข้อผิดพลาด และการคงสถานะ session

**Project `ui`** ใช้ `WEB_BASE_URL` (ค่าเริ่มต้น `http://localhost:4003`) โปรดทราบว่า project นี้ **ไม่ได้ประกาศ dependency กับ `real-state-setup`** (ดูหัวข้อ 15)

| ไฟล์ | ID / ชื่อเทส | สิ่งที่ตรวจ |
|---|---|---|
| `ui/checkout-bag.spec.ts` | UI-BAG-001 | ซื้อ Pokémon สองตัวในตะกร้าเดียว ได้ใบเสร็จสองใบ เก็บเงินครั้งเดียว และแสดงคำสั่งซื้อทั้งสอง |
| | UI-BAG-002 | ถ้ารายการหนึ่งซื้อไม่ได้ จะไม่สร้างคำสั่งซื้อ ไม่เก็บเงิน และยังเก็บตะกร้าไว้ |
| `ui/error-reference.spec.ts` | UI-ERR-001 | รหัสผ่านผิดแสดงข้อความธรรมดา ไม่มี reference |
| | UI-ERR-002 | บริการล่มขณะ sign-in แสดง request ID เป็น reference |
| | UI-ERR-003 | การเชื่อมต่อหลุดขณะ sign-in ไม่แสดง reference |
| | UI-ERR-004 | error code ที่ไม่รู้จักถูกมองเป็น system fault และแสดง reference |
| | UI-ERR-005 | หน้า error ของ catalog ไม่เปิดเผยชื่อ service ภายใน |
| `ui/login-state.spec.ts` | (ไม่มี ID) | ฟอร์ม sign-in ล้าง credential หลังปิดและเปิดใหม่ |
| `ui/purchase-flow.spec.ts` | (ไม่มี ID) | ซื้อ Pokémon หนึ่งตัวและเห็น wallet, stock และประวัติอัปเดต |
| `ui/purchase-retry.spec.ts` | UI-RETRY-001 | retry หลังคำตอบหาย ส่ง checkoutId เดิม และแสดงคำสั่งซื้อที่ replay |
| | UI-RETRY-002 | การปฏิเสธที่ชัดเจนคืน checkoutId ให้ความพยายามถัดไปเป็น checkout ใหม่ |
| | UI-RETRY-003 | 503 ขณะ checkout เก็บ checkoutId ไว้และแสดง reference |
| `ui/purchase-retry.spec.ts` | UI-RETRY-004 ถึง 007 | reload แล้วตรวจคำสั่งซื้อเดิมโดยไม่ตัดเงินซ้ำ และกรณี storage ในเบราว์เซอร์มีปัญหา (หัวข้อ 17) |
| `ui/product-detail.spec.ts` | (ไม่มี ID) | หน้ารายละเอียดสินค้า: รูปและข้อมูล Pokédex, ร้านยังใช้ได้เมื่อ Pokédex ล่ม, stock และ KYC ของ item, ปุ่มลองใหม่เมื่อร้านล่ม, จำนวนสั่งไม่เกิน stock, ID ที่ไม่ถูกต้อง |
| `ui/wallet-recovery.spec.ts` | UI-WALLET-STORAGE, UI-WALLET-STALE | เติมเงินแล้วคำตอบหาย reload แล้วตามรายการเดิม, storage เต็มหรือถูกปิดกั้น และการโหลดข้อมูลซ้ำล้มเหลว (หัวข้อ 17) |
| `ui/back-office.spec.ts` | BO-001 ถึง BO-006 | ดูหัวข้อ 16 |
| `ui/session-outage.spec.ts` | UI-SESS-001 | บริการล่มขณะตรวจ sign-in ที่บันทึกไว้ แสดงการแจ้งเตือน ไม่ใช่หน้า sign-in |
| | UI-SESS-002 | 401 ขณะตรวจ sign-in หมายถึงออกจากระบบแล้ว และลบ token ที่ใช้ไม่ได้ |
| `ui/session-restore.spec.ts` | AUTH-RF-13 | reload กู้ session จาก refresh cookie โดยไม่มี token ใน localStorage |
| | AUTH-RF-14 | access token หมดอายุถูกต่ออายุหนึ่งครั้ง และหน้ายังใช้งานได้ |
| | AUTH-RF-15 | sign-out ในแท็บหนึ่งทำให้อีกแท็บของเบราว์เซอร์เดียวกันออกจากระบบด้วย |
| `ui/shipping-resilience.spec.ts` | (ไม่มี ID) | หน้าแสดง "Preparing shipment" ขณะ provider ล่ม แล้วแสดงเลขพัสดุเมื่อกลับมา |

---

## 8. ชุดทดสอบ KYC (`test:kyc`)

**จุดประสงค์:** ตรวจว่าระดับ KYC (0, 1, 2) ควบคุมการซื้อได้ถูกต้อง รวมถึงกรณีแข่งขันพร้อมกัน และพฤติกรรมเมื่อ KYC service ล่ม

**Project `kyc`** (API) และ **`kyc-ui`** (เว็บ) ต้องรัน `real-state-setup` ก่อน

### 8.1 `kyc/purchase-gating.spec.ts` (การซื้อตามระดับ)

| ID | สิ่งที่ตรวจ |
|---|---|
| KYC-BUY-001 | ระดับ 0 ซื้อ Pokémon ไม่ได้ (403 `KYC_LEVEL_REQUIRED`) และไม่มีอะไรเปลี่ยน |
| KYC-BUY-002 | ระดับ 0 ซื้อ item ธรรมดาไม่ได้ |
| KYC-BUY-003 | ระดับ 1 ซื้อ Pokémon ได้ |
| KYC-BUY-004 | ระดับ 1 ซื้อ item ธรรมดาได้ |
| KYC-BUY-005 | ระดับ 1 ซื้อ item ระดับ Master ไม่ได้ และรายละเอียดบอกว่าต้องระดับ 2 |
| KYC-BUY-006 | ระดับ 2 ซื้อ item ระดับ Master ได้ |
| KYC-BUY-007 | บัญชีที่รอตรวจสอบซื้อ Pokémon ไม่ได้ (403 `KYC_PENDING_REVIEW`) |
| KYC-BUY-008 | บัญชีที่รอตรวจสอบซื้อ item ไม่ได้ |
| KYC-BUY-009 | บัญชีที่รอตรวจสอบซื้อไม่ได้ แม้ระดับ KYC จะถึง (ระดับ 1 ที่รอตรวจสอบยังถูกปฏิเสธ) |
| KYC-BUY-010 | บัญชีที่ถูกปฏิเสธ (ระดับ 0) ซื้อ Pokémon ไม่ได้ |

### 8.2 `kyc/submission.spec.ts` (การส่งเอกสาร)

| ID | สิ่งที่ตรวจ |
|---|---|
| KYC-SUB-001 | ส่งข้อมูลถูกต้องได้ 202 สถานะเป็น PENDING_REVIEW และหลังจากนั้นซื้อถูกบล็อก |
| KYC-SUB-002 | ข้อมูลไม่ถูกต้องได้ 400 พร้อมรายละเอียดหนึ่งรายการต่อ field ที่ผิด |
| KYC-SUB-003 | ส่งซ้ำขณะรอตรวจสอบได้ 409 `KYC_ALREADY_PENDING` |
| KYC-SUB-004 | บัญชีที่ยืนยันแล้วส่งซ้ำไม่ได้ (409 `KYC_ALREADY_VERIFIED`) |
| KYC-SUB-005 | บัญชีที่ถูกปฏิเสธส่งใหม่ได้ และกลับไป PENDING_REVIEW |
| KYC-SUB-006 | เมื่อผ่านการตรวจแล้ว การซื้อตามระดับใหม่ใช้ได้ (ใช้ `kycAdmin` อนุมัติ) |
| KYC-SUB-007 | ส่งโดยไม่มี token ได้ 401 |
| KYC-SUB-008 | body ที่มี field ไม่รู้จักหรือค่าที่ไม่ใช่ string ได้ 400 |

### 8.3 `kyc/status.spec.ts`

| ID | สิ่งที่ตรวจ |
|---|---|
| KYC-STATUS-001 ถึง KYC-STATUS-* | สถานะและ account-info แสดงระดับและสถานะตรงตาม scenario แต่ละกรณี (ชื่อเทสสร้างจากข้อมูล scenario) |

### 8.4 `kyc/outage.spec.ts` (KYC service ล่ม)

| ID | สิ่งที่ตรวจ |
|---|---|
| KYC-DOWN-001 | เมื่อ KYC ล่ม ระบบไม่ยอมให้ซื้อ (503) และไม่มีการเปลี่ยนแปลงข้อมูล |
| KYC-DOWN-002 | KYC ล่มทำให้ account-info ตอบ 200 โดย `kyc` เป็น null และ `/api/kyc/status` ตอบ 503 |

### 8.5 `kyc/concurrency-safety.spec.ts` (การแข่งขันพร้อมกัน)

| ID | สิ่งที่ตรวจ |
|---|---|
| RACE-001a | การซื้อระดับ 0 พร้อมกันสองครั้ง fail ทั้งคู่ด้วย 403 |
| RACE-001b | การซื้อระดับ 0 พร้อมกันไม่ทำให้ wallet, stock หรือ inventory เปลี่ยน |
| RACE-002a | สองการซื้อพร้อมกันที่ยอดเงินพอสำหรับหนึ่งรายการ มีเพียงหนึ่งที่สำเร็จ อีกรายการได้ 422 `INSUFFICIENT_FUNDS` |
| RACE-002b | ยอด wallet เท่ากับยอดเริ่มต้นลบราคาคูณจำนวนการซื้อที่สำเร็จ |
| RACE-003a | การซื้อพร้อมกันลด stock เท่ากับจำนวนที่สำเร็จพอดี |
| RACE-003b | การซื้อเกินสต็อกพร้อมกันขายได้เท่าสต็อกพอดี ที่เหลือได้ 409 `INSUFFICIENT_STOCK` |
| RACE-004a | purchaseId เดียวกันส่งสองครั้งพร้อมกัน ตัดเงินครั้งเดียว และอีกครั้งได้ 409 `PURCHASE_DUPLICATE` |
| RACE-005a | ระดับ 0 ถูกปฏิเสธด้วย 403 และไม่มีการตัดเงิน (ตรวจระดับตอนซื้อ) |
| RACE-006a | checkout ระดับ 0 พร้อมกันถูกปฏิเสธทั้งหมดด้วย 403 และไม่มีการเปลี่ยนแปลง |
| RACE-006b | bag สองอันที่ยอดพอสำหรับหนึ่งอัน มี bag เดียวที่ commit อีกอันได้ 422 |
| RACE-006c | checkout เกินสต็อกที่เหลือขายได้เท่าสต็อกพอดี ที่เหลือได้ 409 |
| RACE-006d | checkoutId เดียวกันส่งสามครั้งพร้อมกัน commit ครั้งเดียว อีกสองครั้งได้คำตอบเดิม |
| RACE-006e | checkout และการซื้อเดี่ยวที่แข่งกันบน wallet เดียวกันไม่ทำให้ยอดติดลบ |

### 8.6 `ui-kyc/` (เว็บ)

| ไฟล์ | ID | สิ่งที่ตรวจ |
|---|---|---|
| `profile.spec.ts` | PROFILE-UI-001 | ยอดเงินซ่อนอยู่ใน header จนกว่าจะเปิดเมนู wallet และเมนูมีลิงก์ไป wallet |
| | PROFILE-UI-002 | เมนูบัญชีแสดงอีเมลและระดับ, Settings แสดงเฉพาะความปลอดภัย (tier, แต้ม, คูปอง และ claims อยู่ที่ `/account` ดู `ui/membership.spec.ts`) |
| | PROFILE-UI-003 | บัญชีที่ยังไม่ยืนยันเริ่มยืนยันจากเมนูบัญชีได้ |
| | PROFILE-UI-004 | Settings ขอให้ผู้เยี่ยมชมที่ยังไม่ได้ sign-in เข้าสู่ระบบ และ `/profile` นำไป Settings |
| | WALLET-UI-001 | ผู้ใช้ที่ไม่มีบัตรที่บันทึกไว้จ่ายด้วยบัตรใหม่โดยไม่บันทึกบัตร |
| | WALLET-UI-002 | ช่องจำนวนเงินรับเฉพาะจำนวนเต็มภายในขอบเขต |
| | WALLET-UI-003 | บัตรทดสอบ 4000 0000 0000 0002 ถูกปฏิเสธเมื่อเก็บเงิน และแสดงการปฏิเสธใน drawer |
| | WALLET-UI-004 | เลขบัตรที่ถูกต้องตามรูปแบบแต่ไม่อยู่ในรายการทดสอบ ถูกปฏิเสธพร้อมข้อความชัดเจน |
| | WALLET-UI-005 | เลขบัตรที่ check digit ผิดถูกปฏิเสธก่อนถึงขั้นรหัสยืนยัน |
| | WALLET-UI-006 | เพิ่มบัตรจากหน้า wallet ได้โดยไม่ต้องเติมเงิน |
| | WALLET-UI-007 | ลบบัตรที่บันทึกจากการเติมเงินออกจาก wallet ได้ |
| `verification.spec.ts` | KYC-UI-001 | บัญชีที่ยังไม่ยืนยันเห็น popup และปิดชั่วคราวด้วย "Maybe later" ได้ |
| | KYC-UI-002 | "Verify now" เปิดฟอร์ม และการส่งที่ถูกต้องแสดง banner รอตรวจสอบ |
| | KYC-UI-003 | ฟอร์มแสดงข้อผิดพลาดข้าง field ที่ไม่ถูกต้องทุกช่อง และไม่ส่งข้อมูล |
| | KYC-UI-004 | บัญชีที่รอตรวจสอบเห็น banner ไม่เห็น popup และ checkout ไม่ได้ |
| | KYC-UI-005 | บัญชีที่ถูกปฏิเสธเห็น banner ถูกปฏิเสธ และ "Send again" เปิดฟอร์ม |

---

## 9. ชุดทดสอบ Items (`test:items`)

**จุดประสงค์:** ตรวจประวัติการซื้อ item การจัดส่ง และการใช้ purchaseId ร่วมกันระหว่าง Pokémon กับ item

**Project `items`** (API) และ **`items-ui`** (เว็บ) ต้องรัน `real-state-setup` ก่อน

| ไฟล์ | ID | สิ่งที่ตรวจ |
|---|---|---|
| `items/item-history.spec.ts` | ITEM-HIS-001 | item ที่ซื้อปรากฏในรายการคำสั่งซื้อ item และ inventory เรียงใหม่ไปเก่าและแบ่งหน้า |
| | ITEM-HIS-002 | ผู้ใช้ไม่เห็นคำสั่งซื้อหรือ item ของผู้ใช้คนอื่น |
| | ITEM-HIS-003 | pagination ที่ไม่ถูกต้องได้ error envelope ตามสเปก |
| | ITEM-HIS-004 | ทั้งสองรายการต้อง sign-in |
| `items/item-shipping.spec.ts` | ITEM-SHIP-001 | คำสั่งซื้อ item เริ่มรอการจัดส่ง แล้วได้เลขพัสดุจาก worker |
| | ITEM-SHIP-002 | endpoint การจัดส่งของ item ปฏิเสธ ID ผิด, คำสั่งซื้อที่ไม่มี และ token ที่หายไป |
| `items/purchase-id-sharing.spec.ts` | PUR-SHARE-001 | purchaseId ที่ใช้กับ item ถูกปฏิเสธเมื่อนำไปใช้กับ Pokémon |
| | PUR-SHARE-002 | purchaseId ที่ใช้กับ Pokémon ถูกปฏิเสธเมื่อนำไปใช้กับ item |
| `items/unified-purchases.spec.ts` | PUR-ONE-001 | ประวัติเดียวแสดงทั้ง Pokémon และ item เรียงใหม่ไปเก่า และตัวกรอง kind จำกัดผลได้ |
| | PUR-ONE-002 | รายละเอียดและการจัดส่งของทั้งสองประเภทอ่านจาก endpoint เดียวกัน |
| | PUR-ONE-003 | การซื้อหนึ่งครั้งระบุสินค้าได้เพียงหนึ่งรายการ และ kind ต้องเป็น POKEMON หรือ ITEM |
| `items/pricing.spec.ts` | (ไม่มี ID) | ราคาบอลและยาเพิ่มตามความแรง และราคาตรงกันทั้งหน้ารายการกับหน้ารายละเอียด |
| `ui-items/item-history.spec.ts` | ITEM-UI-001 | item ที่ซื้อผ่านเว็บปรากฏในหน้า Orders พร้อมสถานะการจัดส่ง |

---

## 10. ชุดทดสอบ Shipping (`test:shipping`)

**จุดประสงค์:** ตรวจการจัดส่งเมื่อ provider มีปัญหา ได้แก่ retry, timeout, lease ของ worker, การกู้คืน และการกระจายงาน

**Project `shipping`** ต้องรัน `real-state-setup` ก่อน ใช้ `make test-shipping` ซึ่งหยุด container `shipping-worker` ระหว่างรันแล้วเปิดคืนให้แม้เทสไม่ผ่าน ถ้า worker ยังรันอยู่จะแย่งงานจากเทส ทำให้บางเคส flaky (ผ่านบ้างไม่ผ่านบ้าง) ถ้ารันด้วย `npm run test:shipping` ต้องหยุดและเปิด worker เอง

เทสตั้งชื่อด้วยหมายเลข ข้อ 1 ถึง 13 และ 18 ถึง 19 อยู่ใน `shipping/shipping.spec.ts` ส่วนข้อ 14 ถึง 17 อยู่ใน `shipping/recovery.spec.ts`

| หมายเลข | สิ่งที่ตรวจ |
|---|---|
| 1 | การซื้อสำเร็จ shipment เริ่มที่ WAITING_FOR_SHIPMENT แล้วไป LABEL_CREATED |
| 2 | provider ตอบ 500 การซื้อยัง commit และ shipment ถูกตั้งเวลา retry (RETRY_WAIT) |
| 3 | provider ตอบ 429 worker ตั้ง RETRY_WAIT และเพิ่ม attemptCount |
| 4 และ 5 | provider ไม่พร้อมแล้วกลับมา shipment ถูก retry โดยไม่ต้องซื้อใหม่ |
| 6 | timeout ที่ไม่แน่นอน การ retry ใช้ purchaseId เดิมและไม่สร้าง shipment ซ้ำที่ provider |
| 7 | ครบจำนวนความพยายามสูงสุด shipment กลายเป็น FAILED และไม่ retry ไม่รู้จบ |
| 8 | shipment ที่ถึงกำหนดหลายรายการถูกประมวลผลเป็นชุดที่มีขอบเขต |
| 9 | worker สองตัวทำงานพร้อมกัน lease lock ป้องกันการ claim ซ้ำ |
| 10 | worker ที่ crash ไป lease ที่หมดอายุทำให้งานถูก claim ใหม่ได้ |
| 11 | การแยกสิทธิ์ตามเจ้าของ ผู้ใช้ไม่สามารถ query shipment ของคนอื่นได้ |
| 12 | ตรวจ validation: UUID ผิดรูปแบบ, ไม่มี auth และ purchase ที่ไม่มี |
| 13 | สถานะการจัดส่งไล่ตาม IN_TRANSIT, OUT_FOR_DELIVERY, REFUSED |
| 14 | provider ล่มนานเกิน maxAttempts เมื่อ provider กลับมา worker กู้ shipment FAILED เอง |
| 15 | provider ยังล่ม worker ส่ง probe เพียงหนึ่งคำขอ ไม่ใช่หนึ่งคำขอต่อ shipment ที่ค้าง |
| 16 | ข้อผิดพลาดถาวร (4xx) ไม่ถูกนำกลับมาทำงานอีก |
| 17 | การ sync สถานะการจัดส่งวนให้ครบทุก shipment แม้มี batch limit จึงไม่มีรายการที่ไม่ถูก sync เลย |
| 18 | checkout สองรายการสร้าง shipment สองรายการ และแต่ละรายการได้เลขพัสดุของตัวเอง |
| 19 | provider ล่มหลัง checkout ทั้งสองรายการรอ retry แล้วกู้คืนได้โดยไม่ต้อง checkout ใหม่ |

---

## 11. ชุดทดสอบ Notification Lab (`test:notifications`)

**จุดประสงค์:** เป็น lab สำหรับ QA ที่ทำให้ปัญหา notification storm เกิดขึ้นจริงในรูปแบบที่ทดสอบซ้ำได้ เพื่อให้เห็นว่าเทสแบบใดจับปัญหาได้ และระบบที่มีมาตรการป้องกัน (`hardened`) ผ่านเทสเหล่านี้ได้อย่างไร

**สถาปัตยกรรมโดยย่อ:** PokéMart API เขียน event ลงตาราง `outbox_events` ในทรานแซกชันเดียวกับการเปลี่ยนข้อมูลธุรกิจ outbox relay ส่งเข้า RabbitMQ notification-service รับจากคิว `notifications.inbox` เขียนลง inbox และส่งต่อไปยัง provider mock (ดูรายละเอียดใน [spec 13](../specs/13-notifications.md))

**ไฟล์:** `notifications/api.spec.ts` และ `notifications/ui.spec.ts` (NOI-010, NOI-012)

**ก่อนรัน:** ต้องมี stack, RabbitMQ และ notification-provider-mock ทำงานอยู่ ชุด `notifications` (API) ต้องรัน `real-state-setup` ก่อน ชุด `notifications-ui` ใช้เว็บที่ `WEB_BASE_URL`

### 11.1 ลำดับการทำงานและคำศัพท์

**สองโหมดของ lab**
- `hardened`: เปิดมาตรการป้องกันครบ เทสทุกตัวต้องผ่าน
- `naive`: ปิดมาตรการป้องกัน ใช้ดูว่าเทสจับปัญหาได้จริงไหม (วิธีรันอยู่ในหัวข้อ 14.1)

**ลำดับจากการซื้อถึงการแจ้งเตือน**
1. ผู้ใช้ซื้อ PokéMart API เขียน event ลงตาราง `outbox_events` ในทรานแซกชันเดียวกับการซื้อ ถ้าซื้อไม่สำเร็จ event ก็ไม่ถูกสร้าง
2. outbox relay อ่าน event จากตารางแล้ว publish เข้า RabbitMQ
3. notification-service รับจากคิว `notifications.inbox` และเขียนลง inbox ซึ่งเป็นรายการที่ผู้ใช้เห็นในกระดิ่ง
4. consumer ส่งต่อไปยัง notification-provider-mock ซึ่งแทนผู้ให้บริการส่งข้อความจริง

**คำศัพท์**
- **outbox**: ตารางใน DB ที่เก็บ event ที่ต้องส่งออก เขียนในทรานแซกชันเดียวกับข้อมูลธุรกิจ เพื่อกันกรณี "ซื้อสำเร็จแต่ส่ง event ไม่ได้"
- **inbox**: รายการแจ้งเตือนที่ผู้ใช้เห็นในแอป ไม่เกี่ยวกับการส่งไป provider
- **at-least-once**: ระบบรับประกันว่า event จะถึงอย่างน้อยหนึ่งครั้ง จึงซ้ำได้ ทำให้ต้องมีการกันซ้ำ
- **eventId**: รหัส event สร้างครั้งเดียวตอนเขียน outbox ใช้กันซ้ำทุกขั้น
- **Idempotency-Key**: ค่าที่ส่งไป provider เพื่อให้ provider รู้ว่าเป็น request เดิม ค่าเท่ากับ eventId
- **ack**: การแจ้ง RabbitMQ ว่าประมวลผลเสร็จแล้ว ถ้า ack ก่อนทำงานเสร็จแล้ว process ตาย ข้อความจะหาย
- **retry storm**: retry ซ้ำ ๆ โดยไม่หน่วงเวลา ทำให้ยิงซ้ำถี่จนระบบปลายทางรับไม่ไหว
- **rate limit (token bucket)**: จำกัดจำนวนข้อความต่อวินาทีที่ส่งออก
- **circuit breaker**: เมื่อ fail ซ้ำหลายครั้ง หยุดรับงานชั่วคราว แล้วลองใหม่หลังช่วงเวลาหนึ่ง
- **TTL**: อายุสูงสุดของ event นับจาก `occurredAt` ถ้าเกินแล้วไม่ส่งไป provider
- **coalescing**: รวม event ชนิดเดียวกันของสิ่งเดียวกันให้เหลือรายการล่าสุด
- **DLQ (dead-letter queue)**: คิวสำหรับข้อความที่ประมวลผลไม่ได้ เพื่อไม่ให้บล็อกคิวหลัก
- **poison message**: ข้อความที่ทำให้ consumer fail ทุกครั้งที่ลองประมวลผล

### 11.2 ตารางสรุปผล

ผลใน naive รันล่าสุดเมื่อ 2026-12-30 บันทึกไว้ใน spec 13 หัวข้อ 17

| ID | ทดสอบอะไร (ย่อ) | hardened | naive |
|---|---|---|---|
| NOI-001 | checkout ได้หนึ่ง inbox entry และหนึ่งการส่งไป provider | ผ่าน | ผ่าน |
| NOI-002 | ambiguous timeout ไม่ทำให้ผู้ใช้ได้รับซ้ำ | ผ่าน | ไม่ผ่าน |
| NOI-003 | event เดียวกันถูกส่งมาสองครั้ง ได้ inbox entry เดียว | ผ่าน | ไม่ผ่าน |
| NOI-004 | consumer ที่ถูก kill ระหว่างส่ง ไม่ทำให้ข้อความหาย | ผ่าน | ไม่ผ่าน |
| NOI-005 | backlog ถูกระบายตามอัตราที่ตั้ง ไม่พุ่งทีเดียว | ผ่าน | ไม่ผ่าน |
| NOI-006 | event ที่เกิน TTL ยังอยู่ใน inbox แต่ไม่ถูกส่งไป provider | ผ่าน | ไม่ผ่าน |
| NOI-007 | shipment หลายสถานะของคำสั่งซื้อเดียว ส่งครั้งเดียวด้วยสถานะล่าสุด | ผ่าน | ไม่ผ่าน |
| NOI-008 | poison message ถูกส่งไป dead-letter queue และ event ถัดไปยังถูกส่ง | ผ่าน | ไม่ผ่าน |
| NOI-009 | checkout สำเร็จขณะ RabbitMQ ล่ม และการแจ้งเตือนมาถึงหลังบริการกลับ | ผ่าน | ผ่าน |
| NOI-010 | การซื้อเพิ่มจำนวนที่ยังไม่อ่าน การอ่านล้างจำนวน และยังเก็บรายการไว้ (UI) | ผ่าน | ผ่าน |
| NOI-011 | shipment หลายรายการของ checkout เดียวแสดงเป็นหนึ่ง inbox entry พร้อมจำนวน | ผ่าน (ไม่อยู่ในสเปก ดูหัวข้อ 15) | ไม่ได้ระบุ |
| NOI-012 | กระดิ่งโหลดครบทุกรายการทีละ 20 เท่ากับ badge (UI) | ไม่อยู่ในสเปก | ไม่ได้ระบุ |
| NOI-013 | relay ส่ง event ซ้ำ ได้ inbox entry เดียวและส่งครั้งเดียว | ผ่าน | ไม่ผ่าน |

**วิธีอ่านผลเทส**
- เทส baseline (NOI-001, 009, 010, 011) ใช้ตรวจเส้นทางพื้นฐาน NOI-001, 009 และ 010 ต้องผ่านทั้งสองโหมด ถ้าไม่ผ่าน ปัญหาไม่ได้อยู่ที่กลไกป้องกัน แต่อยู่ที่เส้นทางพื้นฐาน
- ใน `naive` เทส NOI-002 ถึง 008 และ 013 ต้องไม่ผ่าน แปลว่าเทสจับปัญหาได้จริง
- ถ้าเทสกลุ่มนี้ไม่ผ่านใน `hardened` แปลว่ากลไกป้องกันมี bug ต้องตรวจโค้ด

### 11.3 รายละเอียดแต่ละเทส

**NOI-001 การ checkout สร้างผลลัพธ์ที่ถูกต้องครั้งเดียว**
- สรุป: checkout ครั้งเดียวควรได้หนึ่งรายการและหนึ่งการส่ง
- คำสั่ง: `npm run test:notifications`
- ขั้นตอน: ทำ checkout หนึ่งครั้ง แล้วตรวจจำนวน inbox entry และจำนวนการส่งไป provider
- ผลที่คาด: หนึ่ง inbox entry และหนึ่งการส่ง ทั้งสองโหมด
- เหตุที่สำคัญ: เป็น baseline ถ้าเทสนี้ไม่ผ่าน ปัญหาอาจอยู่ที่ outbox หรือ provider ไม่ใช่กลไกป้องกันซ้ำ

**NOI-002 ambiguous timeout ไม่ทำให้ผู้ใช้ได้รับซ้ำ**
- สรุป: provider ตอบช้า ผู้ส่งจึงลองใหม่ ถ้าไม่มี key provider จะนับเป็นสองครั้ง
- ขั้นตอน: จำลองกรณีที่ข้อความถึง provider แล้วแต่ response หาย ทำให้ผู้ส่งเข้าใจว่า fail และส่งซ้ำ
- ผลใน hardened: provider ได้รับหนึ่งครั้งเพราะส่ง `Idempotency-Key` (`eventId`) และ provider กันซ้ำได้
- ผลใน naive: provider ได้ข้อความซ้ำสองครั้ง และ `idempotencyKey` เป็น null ทั้งคู่
- สิ่งที่บอกเรื่องระบบจริง: retry โดยไม่มี idempotency key ทำให้ผู้ใช้ได้รับการแจ้งเตือนซ้ำ

**NOI-003 event ซ้ำไม่ทำให้ inbox ซ้ำ**
- สรุป: broker ส่ง event เดิมซ้ำ inbox ต้องมีแถวเดียว
- ขั้นตอน: ส่ง event เดียวกัน (eventId เดียวกัน) สองครั้งเข้า consumer
- ผลใน hardened: inbox มีหนึ่งแถว เพราะตรวจ `eventId` กับตาราง `processed_events` และ id ของ inbox คำนวณจาก `eventId`
- ผลใน naive: inbox มีสองแถว

**NOI-004 consumer ที่ถูก kill ไม่ทำให้ข้อความหาย**
- สรุป: consumer ตายกลางทาง ข้อความต้องไม่หายและส่งได้หลังเริ่มใหม่
- ขั้นตอน: ตั้ง provider ให้ล่ม รอจน event ของเทสมีบันทึก `UNAVAILABLE` ใน `notification_attempts` (แปลว่า consumer กำลังทำงานกับ event นี้) จึง kill container ของ notification-service ระหว่างการส่ง แล้วเริ่มใหม่ (ควบคุมผ่าน `docker` ตามค่า `CONTAINER_ENGINE`)
- ผลใน hardened: ข้อความยังอยู่และถูกส่งหลังเริ่มใหม่ เพราะ ack หลังบันทึกเท่านั้น
- ผลใน naive: ack ทันทีที่รับข้อความ ข้อความจึงหาย provider ไม่เคยได้รับ (`accepted` เป็น 0 หลัง restart)

**NOI-005 backlog ถูกระบายตามอัตรา**
- สรุป: provider กลับมาหลังมี backlog อัตราต้องไม่เกินค่าที่ตั้ง (ดูหัวข้อ 11.4 เกี่ยวกับสิ่งที่เทสนี้ข้ามไป)
- ขั้นตอน: ส่ง event จำนวนหนึ่ง (lab ใช้ 12 event แทน 50 ตามบันทึกใน spec 13 หัวข้อ 16) แล้ววัดอัตราการส่งสูงสุดต่อวินาที
- ผลใน hardened: อัตราไม่เกินค่าที่ตั้งผ่าน token bucket (เสนอ 5 ข้อความต่อวินาที)
- ผลใน naive: ส่งทั้งชุดพร้อมกัน peak ต่อวินาทีเกิน 5

**NOI-006 event ที่เกิน TTL ไม่ถูกส่ง**
- สรุป: event ที่เกิน TTL ต้องไม่ถูกส่ง แต่ยังอยู่ใน inbox
- ขั้นตอน: สร้าง event ที่ `occurredAt` ย้อนหลังเกิน TTL (TTL วัดจาก `occurredAt` ไม่ใช่เวลาที่เข้าคิว)
- ผลใน hardened: event ยังอยู่ใน inbox แต่ไม่ถูกส่งไป provider และสถานะเป็น EXPIRED
- ผลใน naive: ข้อความที่เกิน TTL ยังถูกลองส่ง (UNAVAILABLE ซ้ำ ไม่มี EXPIRED)

**NOI-007 shipment หลายสถานะถูกรวม**
- สรุป: shipment หลายสถานะให้ส่งเฉพาะสถานะล่าสุด ไม่รวมคำสั่งซื้อและการเติมเงินที่ต้องแจ้งทุกครั้ง
- ขั้นตอน: เปลี่ยนสถานะ shipment ของคำสั่งซื้อเดียวหลายครั้งขณะที่ผู้ใช้ยังไม่ได้รับการแจ้งเตือน
- ผลใน hardened: provider ได้สถานะล่าสุดเพียงหนึ่งครั้ง (coalescing ทำเฉพาะ event ที่เป็นสถานะล่าสุดของสิ่งเดียวกัน)
- ผลใน naive: provider ได้ shipment ครบทั้งสามสถานะ ไม่ใช่สถานะล่าสุดอย่างเดียว
- หมายเหตุ: คำสั่งซื้อและการเติมเงินเป็นข้อเท็จจริงที่ต้องแจ้งทุกครั้ง จึงไม่ถูก coalesce

**NOI-008 poison message**
- สรุป: poison message ต้องถูกย้ายไป DLQ และ event ถัดไปต้องยังถูกส่ง
- ขั้นตอน: ส่งข้อความที่ประมวลผลไม่ได้เข้าไปในคิว แล้วส่ง event ปกติตามมา
- ผลใน hardened: poison message ถูกย้ายไป `notifications.dlq` และ event ถัดไปยังถูกส่ง
- ผลใน naive: consumer ติดอยู่กับ poison message ทำให้ event ปกติไม่ถูกประมวลผล

**NOI-009 checkout ขณะ RabbitMQ ล่ม**
- สรุป: RabbitMQ ล่มตอน checkout ต้องไม่ทำให้การขาย fail และการแจ้งเตือนจะมาถึงหลังบริการกลับ
- ขั้นตอน: หยุด RabbitMQ แล้วทำ checkout แล้วเริ่ม RabbitMQ ใหม่
- ผลที่คาด (ทั้งสองโหมด): checkout สำเร็จ เพราะ outbox เขียนในทรานแซกชันเดียวกับธุรกิจ และการแจ้งเตือนมาถึงหลังบริการกลับ
- สิ่งที่บอกเรื่องระบบจริง: การล่มของ broker ไม่ควรทำให้การขาย fail

**NOI-010 กระดิ่งและ inbox บนเว็บ (`notifications-ui`)**
- สรุป: กระดิ่งแสดงจำนวนที่ยังไม่อ่าน และการอ่านล้างจำนวนแต่เก็บรายการไว้
- ขั้นตอน: ซื้อสินค้า ตรวจจำนวนที่ยังไม่อ่านบนกระดิ่ง เปิดรายการ แล้วกด "อ่านแล้ว"
- ผลที่คาด: จำนวนเพิ่มหลังซื้อ การอ่านล้างจำนวนแต่ยังเก็บรายการไว้
- ต้องใช้: เว็บที่ `WEB_BASE_URL` หรือ dev server
- หมายเหตุ: เทสล้าง inbox ของ user ก่อนเริ่มด้วย `resetInbox` เพื่อให้จำนวนเริ่มจากศูนย์

**NOI-012 กระดิ่งโหลดครบทุกรายการ (`notifications-ui`)**
- สรุป: panel โหลดทีละ 20 รายการด้วยปุ่ม Load more จนครบเท่ากับจำนวนบน badge
- ขั้นตอน: ล้าง inbox แล้ว seed 45 รายการที่ยังไม่อ่านลง DB เปิดกระดิ่ง ตรวจว่าเห็น 20 แล้วกด Load more เป็น 40 และ 45 แล้วปุ่มหาย
- ผลที่คาด: จำนวนรายการที่โหลดเท่ากับ badge (45) ไม่ซ้ำและไม่ข้าม รายการใหม่สุดอยู่บนสุด
- ต้องใช้: เว็บที่ `WEB_BASE_URL` และ MySQL

**NOI-011 shipment หลายรายการของ checkout เดียว**
- สรุป: shipment หลายรายการของ checkout เดียวแสดงเป็นหนึ่งรายการพร้อมจำนวน (อยู่นอกสเปก ดูหัวข้อ 15)
- ขั้นตอน: checkout หลายรายการที่มี shipment หลายรายการ แล้วตรวจว่า inbox แสดงเป็นหนึ่ง entry พร้อมจำนวน และการอ่านอ่านทั้งกลุ่ม
- หมายเหตุ: เทสนี้อยู่ในไฟล์เทสแต่ไม่อยู่ในรายการ NOI-001 ถึง NOI-010 ของ spec 13 (ดูหัวข้อ 15)

**NOI-013 relay ส่ง event ซ้ำ**
- สรุป: relay คือตัวที่อ่าน `outbox_events` แล้วส่งเข้า RabbitMQ ถ้าตายหลังส่งแต่ก่อนบันทึก `published_at` พอกลับมาจะส่ง event เดิมอีกรอบ
- ขั้นตอน: checkout จนเข้า inbox และถึง provider แล้ว ตั้ง `published_at` กลับเป็น NULL รอให้ relay ส่งใหม่
- ผลใน hardened: inbox มีหนึ่งแถว และ provider ได้รับหนึ่งครั้ง
- ผลใน naive: inbox มีสองแถว
- ข้อจำกัด: เป็นการจำลองด้วยการแก้ข้อมูลใน DB ไม่ได้ kill relay จริง
- ต่างจาก NOI-003: NOI-003 ให้เทส publish ซ้ำเอง ส่วนข้อนี้ให้ relay เป็นคนส่งซ้ำ

### 11.4 ข้อจำกัดของ NOI-005 และวิธีดูค่าด้วยตัวเอง

**NOI-005 ข้ามหลายขั้นตอน** เทสนี้ไม่ได้ทำการซื้อจริง
- ไม่ผ่าน `POST /api/checkouts` จึงไม่มีการตรวจ stock, KYC หรือยอดเงิน
- ไม่ผ่าน outbox และ relay เทสสร้าง envelope เองด้วย `lab.makeEnvelope` แล้ว publish เข้า RabbitMQ ตรง ๆ
- ข้อมูลคำสั่งซื้อมาจาก `lab.newOrderData()` ไม่ใช่ purchase ที่เกิดขึ้นจริง
- ใช้ 12 event เพราะ TTL ของ lab สั้นมาก (ดูหัวข้อ 11.3 และ spec 13 หัวข้อ 16)

ผลที่เทสนี้พิสูจน์ได้มีขอบเขตแคบ คือ consumer ในโหมด naive ไม่จำกัดอัตราตอน drain backlog ไม่ได้พิสูจน์ว่าการซื้อจริงหลายรอบจะส่งพุ่งพร้อมกันแบบเดียวกัน

**rate limit อยู่ฝั่ง consumer** ค่าที่จำกัดคืออัตราที่ notification-service ส่งไป provider ไม่เกี่ยวกับจำนวนคำสั่งซื้อที่ผู้ใช้ทำ การซื้อหลายรอบไม่ได้ทำให้ rate limit ถูกเกิน

**ดูค่าจาก provider mock** (พอร์ต 4007 เปิดอยู่บนเครื่อง)
- `GET http://localhost:4007/__test/stats` คืน `mode`, `received`, `accepted`, `duplicatesByKey`, `rejectedByRateLimit` และ `peakPerSecond`
- `GET http://localhost:4007/__test/deliveries` คืนรายการที่ provider ได้รับ พร้อม `eventId`, `idempotencyKey` และ `receipts`
- ค่าเหล่านี้สะสมจนกว่าจะ reset ก่อนวัดรอบใหม่ควรตรวจว่า provider ถูก reset หรือยัง ไม่เช่นนั้นค่าจากรอบก่อนจะปนเข้ามา

**ดูค่าจาก notification-service** (พอร์ต 4006)
- `GET http://localhost:4006/metrics` มี counter `notifications_provider_attempts_total` แยกตาม mode และ outcome รวมถึง `notifications_expired_total`, `notifications_coalesced_total` และ `notifications_dead_lettered_total`
- ถ้าเปิด `make observe` สามารถดูกราฟได้ที่ Grafana พอร์ต `GRAFANA_HOST_PORT` (ค่าเริ่มต้น 4300)

**สิ่งที่ยังไม่มีในชุดเทส** ยังไม่มีเทสหรือสคริปต์ที่ยิง checkout เป็นชุดขณะ provider ล่ม แล้ววัด `peakPerSecond` หลัง provider กลับมา ถ้าต้องการหลักฐานที่ใกล้การใช้งานจริง ต้องเพิ่มส่วนนี้ก่อน

---

## 12. ชุดทดสอบ Observability (`test:observability`)

**จุดประสงค์:** ตรวจ metrics ของ BFF และ PokéMart API ตรวจว่า log ถูกส่งไป Loki และมีรูปแบบที่ค้นหาได้ และตรวจว่า log ไม่มีรหัสผ่านหรือ token หลุด

**Project `observability`** ไม่ประกาศ dependency กับ `real-state-setup` ชุดส่วนที่ใช้ Grafana, Loki หรือ Prometheus จะ skip อัตโนมัติถ้า Grafana ไม่ทำงาน ต้องรัน `make observe` ก่อนเพื่อให้ครบ

| ไฟล์ | ID | สิ่งที่ตรวจ |
|---|---|---|
| `logs.spec.ts` | OBS-LOG-001 | request ID เดียวตามได้จาก BFF ไปถึง PokéMart API ใน Loki |
| | OBS-LOG-002 | log ของ request เป็น JSON ที่มี field สำหรับค้นหา (`requestId`, `statusCode`, `route`) |
| | OBS-LOG-003 | การ login ไม่เขียนรหัสผ่านหรือ token ลงใน log ใดเลย |
| `metrics.spec.ts` | OBS-MET-001 | `/metrics` ของ BFF นับคำขอตาม route pattern ไม่ใช่ URL จริง |
| | OBS-MET-002 | path ที่ไม่ตรง route ใด รวมเป็น label `unmatched` เดียว |
| | OBS-MET-003 | การ scrape ไม่นับตัวเอง |
| | OBS-MET-004 | BFF วัดเวลาที่เรียก PokéMart API |
| | OBS-MET-005 | `/metrics` ของ PokéMart API ใช้ route pattern เช่นกัน |
| `mock-service-logs.spec.ts` | OBS-LOG-010 | log ของ kyc-api ไปถึง Loki ภายใต้ `service="kyc-api"` |
| | OBS-LOG-011 | payment-mock บันทึกแต่ละการเรียกพร้อมสถานะ และการ fail มี level warn หรือ error |
| | OBS-LOG-012 | payment-mock บันทึกข้อผิดพลาดที่ถูกฉีดเข้าไปเมื่อตั้งค่า และเมื่อการเติมเงิน fail |
| `shipping-outage-logs.spec.ts` | OBS-OUT-001 | provider ล่มแสดงเป็น retry ของ worker ใน Loki และเป็น 503 ของ provider ใน log ของ shipping-mock |
| `stack.spec.ts` | OBS-STK-001 | Grafana มี datasource ทั้งสองและเข้าถึง backend ได้ |
| | OBS-STK-002 | dashboard ภาพรวมถูก provision แล้ว |
| | OBS-STK-003 | Prometheus scrape BFF, API, worker และ notification-service |
| | OBS-STK-004 | Loki จัด label ตาม service และ level |
| | OBS-STK-005 | shipping worker รายงานว่าอ่านฐานข้อมูลได้หรือไม่ |

**ข้อควรรู้:** OBS-OUT-001 ต้องให้ shipping-mock ทำงานอยู่ที่ `localhost:4002` ถ้า container นั้นไม่ทำงาน เทสจะ fail ด้วย `ECONNREFUSED`

---

## 13. ชุดเตรียมข้อมูล (`real-state-setup`)

**จุดประสงค์:** ก่อนชุดที่ใช้ระบบจริงรัน เทสนี้รีเซ็ต wallet ของผู้ใช้ที่ตั้งค่าไว้ listing ของ Pokémon ที่ตั้งค่าไว้ และลบ inventory ของคู่นั้น ให้เป็นค่า baseline ตาม `REAL_WALLET_BALANCE`, `REAL_POKEMON_PRICE`, `REAL_POKEMON_STOCK`

**ไฟล์:** `tests/testCases/setup/real-state.setup.ts` และ `tests/support/utils/resetRealTestState.ts`

ถ้า wallet หรือ listing ของค่าที่ตั้งไว้ไม่มีอยู่ในฐานข้อมูล เทสนี้จะ throw ทันที และชุดที่พึ่งพาก็จะไม่รัน

**Project ที่พึ่งพาชุดนี้ (ตาม `playwright.config.ts`):** `api`, `e2e`, `kyc`, `kyc-ui`, `items`, `items-ui`, `pokeapi`, `shipping`, `notifications`, `notifications-ui`

**Project ที่ไม่พึ่งพาชุดนี้:** `switch-mock` (ใช้ WireMock), `ui` (ดูหัวข้อ 15), `observability`

---

## 14. โหมดและตัวเลือกพิเศษ

### 14.1 `make test-notifications-naive`

**จุดประสงค์:** ทดสอบว่าชุด notification lab จับความผิดพลาดได้จริงหรือไม่ โดยให้ consumer ทำงานแบบ `naive` ซึ่งตัดมาตรการป้องกันออกทั้งหมด ผลที่คาดคือ NOI-002 ถึง NOI-008 และ NOI-013 ต้องไม่ผ่าน ถ้าผ่านแสดงว่าเทสนั้นไม่ได้วัดสิ่งที่ตั้งใจ

**ขั้นตอนที่คำสั่งทำ:**
1. ใช้ `docker-compose.naive.yml` ตั้ง `NOTIFY_MODE=naive` ให้ notification-service แล้วสร้าง container ใหม่
2. รัน `npm run test:notifications`
3. สร้าง notification-service ใหม่โดยไม่ใช้ override เพื่อกลับเป็น `hardened` ไม่ว่าผลจะเป็นอย่างไร

**สิ่งที่ควรทราบ:** exit code ที่ไม่เป็น 0 ของคำสั่งนี้เป็นผลที่คาดไว้ ไม่ได้แปลว่าโปรเจกต์มีปัญหา CI ไม่ได้รันโหมดนี้

### 14.2 `SLOW_AUTH_TESTS=1`

เปิดเทส AUTH-RF-07f ที่รอ idle timeout จริง 31 นาที ปกติเทสนี้ถูก skip

```bash
SLOW_AUTH_TESTS=1 npm run test:api
```

### 14.3 `TEST_ENV`

เลือกไฟล์ค่าการทดสอบ `tests/configs/.env.<TEST_ENV>` ค่าเริ่มต้นคือ `test` มีตัวเลือก `sit` และ `stg` อยู่ใน README

### 14.4 รายงานผล

```bash
npm run test:report
```

เปิดรายงาน HTML จาก `tests/playwright-report/` ของรอบล่าสุด

---

## 15. ข้อจำกัดที่ทราบ

1. **Project `ui` ไม่ได้พึ่งพา `real-state-setup`** ค่าที่ได้จากการตรวจ `playwright.config.ts` ระบุว่า project `ui` ไม่มี `dependencies` ดังนั้นเทสในกลุ่มนี้ไม่ได้รับการรีเซ็ต baseline โดยอัตโนมัติ ผลที่ได้อาจขึ้นกับสถานะก่อนหน้า
2. **NOI-011 ไม่อยู่ในสเปก** ไฟล์ `tests/testCases/notifications/api.spec.ts` มี NOI-011 แต่ spec 13 ระบุเฉพาะ NOI-001 ถึง NOI-010 ควรเพิ่มในสเปกหรือระบุว่าเป็นเทสนอกสเปก
3. **โหมด `naive` ของ notification lab ไม่ได้รันใน CI** เพราะออกแบบให้ไม่ผ่าน ต้องรันเองด้วย `make test-notifications-naive`
4. **ชุด `shipping` ควรหยุด worker ก่อนรัน** ตามคำเตือนใน README ถ้าไม่หยุด บางเคสอาจ flaky
5. **เทสบางตัวใช้ข้อมูลที่ตั้งไว้ใน `.env`** เช่น `REAL_WALLET_BALANCE` ถ้าค่าไม่ตรงกับ seed เทสที่เทียบยอดตรงๆ จะ fail
---

## 16. Payment, Back Office, โปรโมชั่นและคูปอง

สเปกที่เกี่ยวข้อง: [18 Back Office](../specs/18-back-office.md), [17 Promotion และ Coupon](../specs/17-promotion-coupon.md) บัญชีที่ใช้อยู่ใน [test-users.md](test-users.md)

| ไฟล์ | project | ตรวจอะไร |
|---|---|---|
| `ui/back-office.spec.ts` | `ui` | BO-001 ลูกค้าไม่เห็นลิงก์ Back office และ `/admin` ขึ้น no access, BO-002 MARKETING เห็น promotions และ coupon runs แต่ไม่เห็น claims, BO-003 ADMIN เห็น claims ด้วย, BO-004 Include/Exclude เป็น multi-select ค้นหาได้และจับคู่แบบ OR, BO-005 ต้องมี Include อย่างน้อยหนึ่งรายการ, BO-006 date picker มีผลเมื่อกด Apply และฟอร์มแยกแท็บ New campaign / Campaigns |
| `payment/topup.spec.ts` | `payment` | เติมเงินสำเร็จและถูกปฏิเสธ, ส่งซ้ำพร้อมกันได้เงินครั้งเดียว, ยอดไม่ถูกต้อง, provider ล้มเหลวสี่แบบ (รวมตัดบัตรแล้วแต่คำตอบหาย) และการกู้รายการที่ค้าง `PENDING` |
| `payment/backoff.spec.ts` | `payment` | worker กู้รายการเติมเงินเว้นช่วงนานขึ้นทีละเท่าเมื่อเครือข่ายล่ม และหยุดที่ 10 ครั้ง |
| `payment/ledger.spec.ts` | `payment` | checkout ซ้ำตัดเงินครั้งเดียว และการแบ่งหน้ารายการเดินบัญชี (ledger) ผูกกับตัวกรอง |
| `payment/promotions.spec.ts` | `payment` | รอบแจกคูปองรายเดือนตามเวลาไทย, การกระจายส่วนลดลงแต่ละรายการ และ campaign แบบ CODE, AUTO, TIER (สิทธิ์, quote, ส่วนลด, โควตา) |
| `payment/receipts.spec.ts` | `payment` | เกณฑ์ระดับสมาชิก, การยืนยันรับสินค้า, หมดเวลายืนยัน และการเคลมที่จบด้วยคืนเงินเต็ม คืนบางส่วน หรือปฏิเสธ |
| `payment/catalog-options.spec.ts` | `payment` | `GET /api/admin/catalog-options`: ลูกค้าได้ 403, staff ค้นด้วยชื่อ เลข Pokédex ชนิด และหมวด item ได้ |
| `payment/coupon-abuse.spec.ts` | `payment` | พยายามใช้คูปองผิดวิธี: ใช้ก่อน/หลังเวลา, quote หมดอายุหรือใช้ซ้ำ, quote ของตะกร้าอื่น, client กำหนดราคาเอง, รหัสแปลก, ส่วนลดเกินยอด, ปัดเศษและเพดาน, minimum, ข้อยกเว้น, ไม่ซ้อนส่วนลด, limit ต่อบัญชี, แข่งกันใช้สิทธิ์สุดท้าย, checkout ล้มเหลวไม่ตัดสิทธิ์, ลูกค้าสร้าง/เผยแพร่ campaign ไม่ได้, ค่าที่ทำให้ขาดทุนถูกปฏิเสธ, ต้องส่ง version ที่ถูกต้อง และคูปองส่วนตัวใช้ได้ครั้งเดียว |

รันเฉพาะ UI ของ Back Office: `npx playwright test --project=ui back-office` ต้องมีเว็บ (`WEB_BASE_URL` หรือ dev server) ส่วนฝั่ง API รันด้วย `npm run test:payment` เทสสร้าง campaign ของตัวเองผ่านชุดช่วยใน `tests/support/fixtures/couponLab.ts`

ยังไม่มีเทสสำหรับ `/admin/coupon-plans`, `/admin/membership` และ `/admin/claims` ในระดับ UI เพราะสองหน้าแรกยังไม่ได้ทำ

## Payment Network and Allure

`network/payment.spec.ts` ไม่อยู่ใน `npm test` ตรวจว่าการค้นสถานะการตัดบัตรกู้ได้หลังเครือข่ายช้าเกิน timeout หรือถูกตัดการเชื่อมต่อ โดยใช้ Toxiproxy รันด้วย `make test-network` หรือคำสั่ง `docker compose` ด้านล่าง

เปิดรายงานล่าสุดด้วย `make allure report` แล้วกด Ctrl+C เพื่อปิดเซิร์ฟเวอร์ ถ้ามีรายงานอยู่แล้วเปิดได้โดยไม่ต้องรันเทสใหม่ หากเริ่มครั้งแรกให้ติดตั้ง dependencies และ Java 21 แล้วเปิด Lab ก่อน จากนั้นรัน

```sh
make test-payment QA_ALLURE=1
make test-network QA_ALLURE=1
make allure report
```

เลือกเฉพาะชุดที่ต้องการได้ ใส่ `QA_ALLURE=1` ต่อท้ายคำสั่งทดสอบของ Make เพื่อเก็บผลเฉพาะรอบนั้น ถ้าต้องการสร้างไฟล์โดยไม่เปิดรายงานใช้ `make allure generate` ส่วน `make report` เปิดรายงาน Playwright

ใช้ Docker Compose ของ Lab ที่มี MySQL ผ่าน Liquibase แล้วและมี Payment Mock ทำงานอยู่ ใช้ Java 21 สำหรับสร้างรายงาน ตัวอย่างสำหรับ PowerShell จากโฟลเดอร์หลัก

```powershell
npm ci
docker compose -f docker-compose.yml -f tests/compose.network.yml up -d toxiproxy
$env:QA_ALLURE = '1'
npm run test:network
npm run test:payment
npm run allure:report
Remove-Item Env:QA_ALLURE
npm run allure:open
```

เมื่อทดสอบเสร็จ ปิดเฉพาะ proxy ด้วย `docker compose -f docker-compose.yml -f tests/compose.network.yml stop toxiproxy`

- `test:network` รัน 2 workers แยกจากเทสปกติ พอร์ต 18474 เป็นตัวควบคุมและ 18475–18476 ใช้แยกเคส อย่ารันสองชุดพร้อมกันบนพอร์ตเดียวกัน เฉพาะ Worker ที่เทสสร้างจะผ่าน proxy
- `paymentData(seed)` สร้างยอดเงินเดิมซ้ำได้พร้อม UUID ใหม่ทุกครั้ง ใช้ `paymentSandbox(data)` กับ pool เดียวต่อเคสและปิดด้วย `await db.end()` ใน finally เพื่อคืนตารางชั่วคราว ชุดเดิมที่ใช้บัญชีหรือสต็อกร่วมยังรันตามลำดับ
- เปิด `QA_ALLURE=1` แล้วรันแต่ละชุดที่ต้องการรวมในรอบเดียว สร้างรายงานก่อนรันชุดเดิมซ้ำ เพราะ Allure จะนับผลซ้ำในรอบเดียวเป็น retry หลังสร้างสำเร็จสคริปต์ล้าง `tests/allure-results` และเก็บประวัติใน `tests/allure-history`
- ดูแนวโน้มใน Allure และตรวจ `tests/allure-report/mixed-results.json` สำหรับเคสที่เคยผ่านและล้มเหลวหรือเปลี่ยนผลเมื่อ retry รายชื่อนี้อาจรวมเคสที่เพิ่งแก้บั๊ก ควรตรวจสาเหตุก่อนสรุปว่าเทสไม่เสถียร
- CI งาน integration เก็บประวัติแยกตาม branch หรือ PR ผ่าน GitHub Actions cache และเก็บ artifact `allure-integration` 14 วัน หาก cache หมดอายุ ประวัติจะเริ่มใหม่

## 17. Unit, storage failure และ transaction

### Unit (`npm run test:unit`)

ไม่ต้องเปิด Docker

| ไฟล์ | ตรวจอะไร |
|---|---|
| `tests/unit/purchase-service.test.ts` | เขียนบน connection ของ transaction เท่านั้น, rollback เมื่อขั้นท้ายล้ม, duplicate key, wallet พอดีศูนย์ |
| `tests/unit/pricing-rules.test.ts` | ยอดขั้นต่ำ, การปัดเศษ, เพดานส่วนลด, โควตาคูปอง, ช่วงเวลา campaign, วันหมดอายุคูปอง |
| `tests/unit/payment-state.test.ts` | top-up ที่จบแล้วไม่ถูกเติมซ้ำ, ผลไม่แน่ชัดไม่เติมเงิน, ข้อมูลจาก payment provider ผิดรูป, การตัดสินว่าต้องติดตาม ID เดิม |
| `tests/unit/commerce.test.ts`, `migrations.test.ts`, `shipping-provider.test.ts` | คำสั่งซื้อที่ค้าง, กติกาคูปอง, changelog, shipping provider |

### Browser storage เสียและข้อมูลเก่า (`npm run test:ui`)

`tests/support/utils/browserFaults.ts` จำลอง storage เต็ม ถูกปิดกั้น และลบไม่ได้ request ที่เกี่ยวกับเงินถูก stub ใน browser

| เคส | ตรวจอะไร |
|---|---|
| `UI-WALLET-STORAGE` | บันทึก ID ไม่ได้ต้องไม่ส่ง POST, ปิดและลองใหม่ได้, ลบ ID ไม่ได้ผลสำเร็จยังอยู่และมี POST เดียว |
| `UI-WALLET-STALE` | account-info หรือรายการบัตรตอบ 503 มีคำเตือนและโหลดใหม่ได้, คำตอบของบัญชีเดิมไม่ทับบัญชีใหม่ |
| `UI-RETRY-005` | คำสั่งซื้อที่ค้างพร้อมคูปองอยู่รอดหลัง reload และแยกตามบัญชี |
| `UI-RETRY-006` | ข้อมูลที่บันทึกไว้เสียหาย ต้องให้ผู้ใช้ตรวจประวัติและกดล้างเองก่อน |
| `UI-RETRY-007` | storage เต็มหรือถูกปิดกั้น ไม่ส่งคำสั่งซื้อ |

### Transaction กับ MySQL จริง (`npm run test:e2e`)

| เคส | ตรวจอะไร |
|---|---|
| `PUR-TX-001` | ส่ง checkout เดียวกัน 25 ครั้งพร้อมกัน (มากกว่า pool 10) หักเงินและ stock ครั้งเดียว |
| `PUR-TX-002` | ทำให้การเขียนขั้นสุดท้ายล้ม แล้วเงิน stock และ inventory ต้องไม่เปลี่ยน |

## 18. สำหรับผู้พัฒนา: รัน Lab ชุดที่สองแยกจากชุดหลัก

QA ที่ใช้ lab ชุดเดียวข้ามหัวข้อนี้ได้ ใช้เมื่อกำลังใช้ stack ค้างไว้และไม่อยากให้เทสที่รีเซ็ตข้อมูลหรือหยุด RabbitMQ ไปกระทบ ให้เปิดอีกชุดด้วยชื่อ project และพอร์ตใหม่ ตัวอย่าง PowerShell:

```powershell
$env:COMPOSE_PROJECT_NAME='pmtest'
$env:MYSQL_HOST_PORT='14306'; $env:POKEMART_API_HOST_PORT='14000'; $env:BFF_HOST_PORT='14001'
$env:SHIPPING_MOCK_HOST_PORT='14002'; $env:PAYMENT_MOCK_HOST_PORT='14004'; $env:KYC_API_HOST_PORT='14005'
$env:NOTIFICATION_SERVICE_HOST_PORT='14006'; $env:NOTIFICATION_PROVIDER_HOST_PORT='14007'
$env:WIREMOCK_HOST_PORT='18080'; $env:API_REFERENCE_HOST_PORT='18081'; $env:GRAFANA_HOST_PORT='14300'
$env:RABBITMQ_HOST_PORT='25672'; $env:RABBITMQ_MANAGEMENT_HOST_PORT='25673'
# เว็บอยู่พอร์ต 14003 จึงต้องอนุญาต origin นี้ที่ BFF
$env:AUTH_ALLOWED_ORIGINS='http://localhost:14003,http://localhost:14001'
docker compose up -d --build

# ให้ชุดทดสอบและเว็บชี้ไปที่พอร์ตใหม่
$env:MYSQL_PORT='14306'; $env:BFF_BASE_URL='http://localhost:14001'; $env:POKEMART_API_BASE_URL='http://localhost:14000'
$env:SHIPPING_MOCK_BASE_URL='http://localhost:14002'; $env:PAYMENT_MOCK_BASE_URL='http://localhost:14004'
$env:KYC_BASE_URL='http://localhost:14005'; $env:NOTIFICATION_SERVICE_BASE_URL='http://localhost:14006'
$env:NOTIFICATION_PROVIDER_BASE_URL='http://localhost:14007'; $env:WIREMOCK_BASE_URL='http://localhost:18080'
$env:RABBITMQ_MANAGEMENT_BASE_URL='http://localhost:25673'; $env:GRAFANA_BASE_URL='http://localhost:14300'
$env:NEXT_PUBLIC_BFF_URL='http://localhost:14001'; $env:BFF_INTERNAL_URL='http://localhost:14001'
$env:WEB_BASE_URL='http://localhost:14003'
npm run build:web
npx --workspace=@pokemart/web next start -p 14003   # เปิดค้างไว้ใน terminal แยก
```

รันเทสใน terminal ที่ตั้งค่าเดียวกัน เลิกใช้แล้วลบทั้งชุดด้วย `docker compose down -v` ใน terminal ที่ยังตั้ง `COMPOSE_PROJECT_NAME='pmtest'` อยู่

---

## 19. ชุดจำลองระบบล่ม (`test:resilience`)

**จุดประสงค์:** ปิด `pokemart-api` ตัวเดียวขณะที่ BFF ยังทำงาน แล้วตรวจว่า BFF ตอบผิดพลาดอย่างถูกต้อง และกลับมาใช้งานได้เมื่อเปิดใหม่ เทียบคร่าว ๆ ได้กับการ kill pod บน Kubernetes

**ไฟล์:** `tests/testCases/resilience/pokemart-outage.spec.ts`

| เทส | สิ่งที่ตรวจ |
|---|---|
| RES-001 | ระหว่างดับ `GET /api/pokemon`, `GET /api/wallet` และ `POST /api/purchases` ตอบ `503 DEPENDENCY_UNAVAILABLE` และ `/ready` ตอบ 503 หลังเปิดใหม่ เงินไม่ถูกหัก และส่ง `purchaseId` เดิมซ้ำได้ 201 |

### รันเทสต์อัตโนมัติ

```bash
npm run test:resilience     # หรือ make test-resilience
```

ถ้าพอร์ต MySQL ในเครื่องไม่ใช่ 3306 ให้ตั้ง `MYSQL_PORT` ก่อน (PowerShell: `$env:MYSQL_PORT='4306'`)

### ลองปิดด้วยมือ

```bash
docker compose kill pokemart-api      # ดับทันที เหมือน process ตาย
docker compose ps -a pokemart-api     # สถานะต้องเป็น exited
curl -i http://localhost:4001/ready   # ได้ 503
docker compose start pokemart-api     # เปิดกลับ
curl -i http://localhost:4001/ready   # รอสักครู่แล้วได้ 200
```

คำสั่งอื่นที่ใช้ได้: `stop` (ปิดแบบให้ service เก็บงานก่อน) และ `pause` / `unpause` (ค้าง ไม่ตอบ) สองแบบนี้เทสต์ชุดนี้ยังไม่ได้ตรวจ

### automation สั่งปิดอย่างไร

เทสต์เรียก `containerAction('pokemart-api', 'kill')` จาก `tests/support/utils/notificationLab.ts` ข้างในรันสองคำสั่ง คือหา ID ของ container จาก label ของ Compose แล้วสั่งตาม ID

```bash
docker ps -a --filter label=com.docker.compose.service=pokemart-api --filter label=com.docker.compose.project=pokemart --format "{{.ID}}"
docker kill <ID>       # ตอนปิด
docker start <ID>      # ตอนเปิดกลับ
```

ชื่อโปรแกรมเปลี่ยนได้ด้วย `CONTAINER_ENGINE` (ค่าเริ่มต้น `docker`) และชื่อ project เปลี่ยนได้ด้วย `COMPOSE_PROJECT_NAME` (ค่าเริ่มต้น `pokemart`)

`afterEach` สั่ง `start` และรอ `/ready` เสมอ แม้เทสต์จะล้มเหลว ถ้าหยุดเทสต์กลางคัน (Ctrl+C) อาจต้อง `docker compose start pokemart-api` เอง และห้ามรันชุดนี้กับระบบที่มีคนอื่นใช้ร่วม
