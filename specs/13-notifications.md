# 13 Notifications: event-driven delivery และปัญหา notification storm

> สถานะ: **implemented (เฟส 1 ถึง 3 เสร็จ 2026-11-28)** ชุดเทส NOI-001 ถึง NOI-013 และเทส UI ผ่านทั้งหมดในโหมด `hardened` และในโหมด `naive` NOI-002 ถึง NOI-008 กับ NOI-013 แดงตามที่ออกแบบ (ดู หัวข้อ 14 และ 16) ค่าตัวเลขบางค่า (TTL, rate limit, จำนวน retry) ตั้งผ่าน env ได้ ค่าที่ใช้ใน lab อยู่ใน หัวข้อ 13 และ 16

## 1. Purpose

Notification service เป็นฟีเจอร์ใหม่ที่ใช้ RabbitMQ เป็น message broker จุดประสงค์ของ lab มีสองข้อ

1. มีระบบที่ส่ง notification ให้ผู้ใช้เมื่อเกิดเหตุการณ์ในร้าน (สั่งซื้อสำเร็จ, shipment เปลี่ยนสถานะ, เติมเงินเสร็จ)
2. ทำให้ปัญหา notification storm เกิดขึ้นจริงในรูปที่ทดสอบซ้ำได้ แล้วแสดงวิธีแก้ที่ใช้กันในระบบจริง เพื่อให้ QA เห็นว่าเทสแบบไหนจับปัญหานี้ได้ และเทสแบบไหนผ่านทั้งที่ระบบรัวอยู่

Notification storm ในเอกสารนี้คือเหตุการณ์ต่อเนื่อง 3 ขั้น

1. Ambiguous delivery: ข้อความไปถึงปลายทางจริง แต่ response หายหรือ timeout ผู้ส่งเข้าใจว่าล้มเหลว จึงส่งซ้ำ ผู้ใช้ได้ notification เดียวกันหลายครั้ง
2. Backlog build-up: ปลายทางหรือ service ตรงกลางล่ม ข้อความสะสมในคิว
3. Recovery storm: ระบบกลับมา ข้อความที่สะสมถูกส่งพร้อมกันทั้งหมด ผู้ใช้ได้ข้อความรัว ปลายทางโดน rate limit แล้วเกิด ambiguous delivery รอบใหม่ วนกลับไปขั้น 1

## 2. Scope

อยู่ในขอบเขต

- Event ที่เกิดใน transaction ของ MySQL อยู่แล้ว ได้แก่ `order.placed`, `shipment.label_created`, `shipment.delivered`, `shipment.failed`, `topup.completed`, `topup.failed`
- Notification แบบ in-app inbox ต่อ user ที่อ่านผ่านหน้าเว็บ (ดูการตัดสินใจเรื่องช่องทางที่ หัวข้อ 13)
- Provider จำลองที่เป็นปลายทางของการส่งภายนอก (คล้ายบทบาทของ Shipping Mock)
- สองโหมดการทำงานที่สลับด้วย config: `naive` และ `hardened` (หัวข้อ 7)

อยู่นอกขอบเขต

- Shipping worker และ payment recovery worker คงเป็น polling จาก MySQL ตามเดิม ([`10-shipping-integration.md`](10-shipping-integration.md), [`11-payment-integration.md`](11-payment-integration.md)) RabbitMQ ไม่เข้าไปแทนที่ทั้งสองส่วน
- การส่ง email, SMS หรือ push จริง
- Event `kyc.decided` ยังไม่รวมในเฟสแรก เหตุผลอยู่ที่ หัวข้อ 13 ข้อ 6
- การตั้งค่า notification preference ต่อ user (เปิดปิดรายประเภท)

## 3. Architecture

```mermaid
flowchart LR
  Web[Web: กระดิ่งและ inbox] --> BFF[BFF]
  BFF --> API[PokéMart API]
  API -- "transaction เดียวกัน" --> OB[(outbox_events)]
  SW[Shipping worker] -- "transaction เดียวกัน" --> OB
  OB --> Relay[Relay ใน notification-service]
  Relay -- "publisher confirm" --> EX{{pokemart.events topic}}
  EX --> Q[[notifications.inbox]]
  Q --> Cons[Consumer ใน notification-service]
  Cons -- "inbox + processed_events" --> DB[(notifications)]
  Cons -- "Idempotency-Key = eventId" --> PROV[Notification provider mock]
  Q -. poison .-> DLQ[[notifications.dlq]]
```

| Component | บทบาท | Port (host) |
|---|---|---|
| PokéMart API | เขียน row ลง `outbox_events` ใน transaction เดียวกับการเปลี่ยนข้อมูลธุรกิจ | 4000 (เดิม) |
| Shipping worker | เขียน `outbox_events` ใน transaction เดียวกับการอัปเดตสถานะ shipment | เดิม |
| Outbox relay | อ่าน `outbox_events` ที่ยังไม่ publish แล้วส่งเข้า RabbitMQ ทำงานเป็น loop ใน process ของ notification-service หรือแยกเป็นอีก process (ตัดสินใจในเฟส 2) | ไม่มี |
| RabbitMQ | broker, exchange ชนิด `topic` ชื่อ `pokemart.events` | 5672 (AMQP), 15672 (management) |
| notification-service (`apps/notification-service`) | consumer สร้าง notification ใน inbox แล้วส่งต่อไปยัง provider | 4006 |
| notification-provider-mock (`apps/notification-provider-mock`) | ปลายทางจำลอง นับทุกข้อความที่ได้รับ รองรับการฉีดความผิดปกติ | 4007 |
| BFF | เปิด API ของ inbox ให้ client | 4001 (เดิม) |
| Web | แสดง inbox และจำนวนที่ยังไม่อ่าน | 4003 (เดิม) |

Port 4006 และ 4007 อยู่ในช่วง 4000 ถึง 4010 ที่ [`05-operations.md`](05-operations.md) ใช้เป็นช่วงของ service ในแล็บ ตารางเต็มของ port ให้เพิ่มใน หัวข้อ 11.1 ของเอกสารนั้นตอนเฟส 2 Port ของ RabbitMQ ตั้งผ่าน env ได้ (`RABBITMQ_HOST_PORT`, `RABBITMQ_MANAGEMENT_HOST_PORT`) เพราะบน Windows ช่วงที่ Hyper-V จอง port อาจเปลี่ยนหลัง reboot

### 3.1 Flow ปกติ

1. PokéMart API commit checkout สำเร็จ ใน transaction เดียวกันมี row `order.placed` ใน `outbox_events` (`published_at` เป็น NULL)
2. Outbox relay อ่าน row ที่ยังไม่ publish publish เข้า exchange `pokemart.events` ด้วย routing key เช่น `order.placed` และรอ publisher confirm จาก broker
3. เมื่อ broker confirm แล้ว relay ตั้ง `published_at` ถ้า relay ตายก่อนตั้งค่า event จะถูก publish ซ้ำ ซึ่งยอมรับได้เพราะ consumer เป็น idempotent (หัวข้อ 5)
4. notification-service รับข้อความจากคิว `notifications.inbox` ตรวจ `eventId` กับ `processed_events` เขียน notification ลง inbox และบันทึก `eventId` ใน transaction เดียว แล้ว ack ข้อความ
5. notification-service ส่งต่อไปยัง provider พร้อม header `Idempotency-Key` เป็น `eventId` และบันทึกผลการส่งใน `notification_attempts`
6. ผู้ใช้เห็น notification ใน inbox ผ่าน `GET /api/notifications`

ถ้า RabbitMQ ล่มตอนที่ checkout เกิดขึ้น checkout ต้องสำเร็จตามปกติ เพราะ checkout เขียนแค่ลง MySQL relay จะ publish ทีหลังเมื่อ broker กลับมา

## 4. Events

ทุก event มี envelope เดียวกัน

| Field | ชนิด | ความหมาย |
|---|---|---|
| `eventId` | UUID | ตัวระบุของ event และเป็น idempotency key ตลอดทาง สร้างฝั่งผู้เขียน outbox ครั้งเดียวและไม่เปลี่ยนเมื่อ publish ซ้ำ |
| `type` | string | ชื่อ event เช่น `order.placed` |
| `schemaVersion` | integer | เริ่มที่ `1` |
| `occurredAt` | ISO 8601 UTC | เวลาที่เหตุการณ์ธุรกิจเกิด (ไม่ใช่เวลา publish) ใช้ตัดสิน TTL |
| `userId` | string | เจ้าของ notification |
| `data` | object | ข้อมูลเฉพาะ event |

| `type` | เกิดเมื่อ | `data` | Coalesce key | TTL ที่เสนอ |
|---|---|---|---|---|
| `order.placed` | checkout หรือ purchase เดี่ยว commit | `checkoutId` หรือ `purchaseId`, จำนวนบรรทัด, ยอดรวม | ไม่มี (ทุกคำสั่งซื้อต้องแจ้ง) | 24 ชั่วโมง |
| `shipment.label_created` | worker สร้าง label สำเร็จ | `purchaseId`, `trackingNumber` | `purchaseId` | 24 ชั่วโมง |
| `shipment.delivered` | delivery status เป็น `DELIVERED` | `purchaseId` | `purchaseId` | 72 ชั่วโมง |
| `shipment.failed` | shipment เป็น `FAILED` | `purchaseId`, สาเหตุ | `purchaseId` | 72 ชั่วโมง |
| `topup.completed` | top-up สำเร็จ | `topUpId`, จำนวนเงิน | ไม่มี | 24 ชั่วโมง |
| `topup.failed` | top-up ล้มเหลว | `topUpId`, สาเหตุ | ไม่มี | 24 ชั่วโมง |

TTL ต้องตั้งค่าได้ต่อชนิด event ผ่าน env (เสนอชื่อ `NOTIFY_TTL_<TYPE>_SECONDS` เช่น `NOTIFY_TTL_ORDER_PLACED_SECONDS`) ค่าในตารางข้างบนเป็นค่าที่สมเหตุสมผลสำหรับใช้งานจริง แต่ lab รอ 24 ชั่วโมงเพื่อให้เทสผ่านไม่ได้ จึงมีสองทางสำหรับเทส ใช้อย่างใดอย่างหนึ่งหรือทั้งสอง

- ตั้ง TTL เป็นหลักวินาทีใน environment ของเทส แล้วรอให้เกินเวลานั้น
- สร้าง event ที่มี `occurredAt` ย้อนหลังเกิน TTL โดยไม่ต้องรอ (TTL วัดจาก `occurredAt` เทียบกับเวลาปัจจุบันของ service ไม่ได้วัดจากเวลาที่ event เข้าคิว)

ค่า TTL สำหรับ lab และวิธีที่เทสใช้ ยังรอตัดสิน ดูหัวข้อ 13 ข้อ 2

Coalescing ใช้เฉพาะ event ที่เป็นสถานะล่าสุดของสิ่งเดียวกัน เช่น shipment ที่เปลี่ยนสถานะ 3 ครั้งระหว่างที่ผู้ใช้ไม่ได้รับ notification ควรได้ข้อความเดียวที่บอกสถานะล่าสุด ส่วนคำสั่งซื้อและการเติมเงินเป็นข้อเท็จจริงที่ต้องแจ้งทุกครั้ง จึงไม่ coalesce

## 5. Delivery guarantees

ระบบรับประกัน at-least-once ตลอดทางและทำให้ผลลัพธ์ที่ผู้ใช้เห็นเป็น effectively-once ด้วยการทำให้ทุกขั้น idempotent

| ขั้น | ความเสี่ยง | มาตรการ (โหมด `hardened`) |
|---|---|---|
| ธุรกิจ → outbox | commit ธุรกิจสำเร็จแต่ publish ไม่ได้ (dual write) | เขียน outbox ใน transaction เดียวกัน ไม่เขียนตรงไปที่ broker |
| outbox → broker | relay ตายหลัง publish ก่อนทำเครื่องหมาย | publisher confirm และยอมให้ publish ซ้ำ |
| broker → consumer | ข้อความซ้ำ หรือ consumer ตายกลางทาง | ack หลังบันทึกผลเสร็จเท่านั้น และตรวจ `processed_events` ด้วย `eventId` |
| consumer → provider | ส่งสำเร็จแต่ response หาย | `Idempotency-Key` เป็น `eventId` provider ต้องคืนผลเดิมเมื่อได้ key ซ้ำ |
| provider ล่มนาน | backlog แล้วทะลักตอนกลับมา | rate limit ตอน drain, `prefetch` ต่ำ, circuit breaker, TTL, coalescing |
| ข้อความที่ประมวลผลไม่ได้เลย | retry ไม่รู้จบ | จำกัดจำนวนครั้ง แล้วส่งเข้า dead-letter queue (DLQ) |

กติกา `eventId` ที่ทุกส่วนต้องทำตาม

- สร้างครั้งเดียวตอนเขียน outbox
- ห้ามสร้างใหม่ตอน retry, publish ซ้ำ หรือส่งต่อไปยัง provider
- ใช้เป็น key ของตาราง `processed_events` และเป็นค่า `Idempotency-Key`

## 6. Failure modes

แต่ละกรณีมีผลต่างกันระหว่างสองโหมด คอลัมน์สุดท้ายคือรหัสเทสใน หัวข้อ 10

| รหัส | สถานการณ์ | พฤติกรรม `naive` | พฤติกรรม `hardened` | เทส |
|---|---|---|---|---|
| FM-1 | provider ได้รับข้อความแล้วแต่ตอบ timeout (ambiguous) | retry ทันทีโดยไม่มี key ผู้ใช้ได้ซ้ำหลายครั้ง | retry ด้วย `Idempotency-Key` เดิม provider นับเป็น 1 ครั้ง | NOTI-002 |
| FM-2 | broker ส่ง event เดิมซ้ำ (at-least-once) | สร้าง notification ซ้ำใน inbox | ตรวจ `processed_events` ข้ามตัวซ้ำ | NOTI-003 |
| FM-3 | consumer ตายหลังรับข้อความก่อนบันทึกผล | ถ้า ack ตอนรับ ข้อความหาย ถ้าไม่ ack และไม่มี dedupe ได้ซ้ำ | ack หลังบันทึกผล ข้อความกลับเข้าคิว และ dedupe กันซ้ำ | NOTI-004 |
| FM-4 | provider ล่ม แล้วกลับมาเมื่อมีข้อความสะสม | ส่งทั้งหมดพร้อมกัน เกิน rate limit ของ provider เกิด FM-1 รอบใหม่ | drain ด้วยอัตราจำกัด เกิน rate limit ไม่ได้ | NOTI-005 |
| FM-5 | ข้อความค้างนานจนหมดความหมาย | ส่งข้อความเก่าทั้งหมดตอนกลับมา | ข้ามข้อความที่เกิน TTL และบันทึกเหตุผล | NOTI-006 |
| FM-6 | event ชนิดเดียวกันของสิ่งเดียวกันซ้อนกันหลายตัว | ส่งทุกตัว | รวมเป็นข้อความเดียวตาม coalesce key | NOTI-007 |
| FM-7 | ข้อความที่ประมวลผลไม่ได้ (poison) | retry วนไม่จบและกินคิว | หลังครบจำนวนครั้ง ส่งเข้า DLQ และคิวหลักเดินต่อ | NOTI-008 |
| FM-8 | RabbitMQ ล่มตอน checkout | (ถ้าเขียนตรงเข้า broker) checkout ล้ม หรือ event หาย | checkout สำเร็จ event อยู่ใน outbox และ publish ตามหลังเมื่อ broker กลับมา | NOTI-009 |

## 7. โหมดการทำงาน

ตั้งด้วย env `NOTIFY_MODE` ที่ notification-service และ outbox relay ค่าเริ่มต้นคือ `hardened` โหมด `naive` มีไว้ให้เทสเห็นปัญหาจริงเท่านั้น ห้ามใช้เป็น default ใน Compose

| หัวข้อ | `naive` | `hardened` |
|---|---|---|
| Ack | ack ทันทีที่รับข้อความ | ack หลังบันทึก inbox และ `processed_events` |
| Dedupe ที่ consumer | ไม่มี | ตรวจ `eventId` |
| Idempotency-Key ไปยัง provider | ไม่ส่ง | ส่ง `eventId` |
| Retry | ทันทีและไม่จำกัดจำนวน | exponential backoff + jitter, จำกัดจำนวนครั้ง (เสนอ 5) แล้วเข้า DLQ |
| อัตราการส่งตอน drain | ไม่จำกัด | token bucket (เสนอ 5 ข้อความต่อวินาที), `prefetch` 5 |
| Circuit breaker | ไม่มี | เปิดเมื่อล้มเหลวติดกัน (เสนอ 5 ครั้ง) หยุดส่งแล้วทดลองใหม่ด้วย probe ตัวเดียว |
| TTL และ coalescing | ไม่มี | ตาม หัวข้อ 4 |

Backoff ที่เสนอ: รอ 1, 2, 4, 8 วินาที คูณด้วยค่าสุ่มระหว่าง 0.5 ถึง 1.5 (jitter) เพื่อไม่ให้ retry ของหลายข้อความชนกันเป็นคลื่น

หลักการออกแบบของ `naive` คือทำผิดแบบเดียวกับระบบจริงที่พบบ่อย ไม่ใช่ทำให้พังโดยเจตนาเกินจริง ทุกข้อในตารางเป็นการตัดมาตรการออก ไม่ได้เติมพฤติกรรมแปลกเข้าไป

## 8. Provider mock

`notification-provider-mock` เป็น HTTP service ที่เป็นแหล่งความจริงของคำถามว่า "ส่งไปกี่ครั้งจริง" เทสต้องนับที่ provider ไม่ใช่ดูจาก response ของ API

Contract ที่ notification-service ใช้

| Method | Path | หน้าที่ |
|---|---|---|
| `POST` | `/provider/v1/messages` | รับข้อความ ต้องมี header `Idempotency-Key` ถ้าได้ key ซ้ำ ให้คืนผลเดิมและไม่นับเป็นการส่งใหม่ |

Test-only routes (ไม่เปิดผ่าน BFF และไม่อยู่ใน `specs/openapi.yaml` เหมือน test route ของ KYC)

| Method | Path | หน้าที่ |
|---|---|---|
| `PUT` | `/__test/mode` | ตั้งโหมด `success`, `ambiguous-timeout`, `down`, `slow`, `rate-limit` |
| `PUT` | `/__test/rate-limit` | ตั้งจำนวนข้อความต่อวินาทีที่รับได้ในโหมด `rate-limit` |
| `GET` | `/__test/deliveries` | คืนรายการที่รับไว้จริง แต่ละรายการมี `eventId`, `idempotencyKey`, เวลารับ และจำนวนครั้งที่ได้รับ request ซ้ำ |
| `GET` | `/__test/stats` | คืน `received` (ทุก request), `accepted` (นับเป็นข้อความใหม่), `duplicatesByKey`, `rejectedByRateLimit`, `peakPerSecond` |
| `DELETE` | `/__test/state` | ล้างทุกอย่างและกลับเป็นโหมด `success` |

พฤติกรรมของแต่ละโหมด

- `success`: ตอบ `202` ทันที
- `ambiguous-timeout`: บันทึกข้อความเป็น accepted แล้วหน่วงไม่ตอบจน client timeout ใช้จำลอง FM-1
- `down`: ตอบ `503` โดยไม่บันทึก
- `slow`: ตอบ `202` หลังหน่วงตามค่าที่ตั้ง
- `rate-limit`: ตอบ `429` พร้อม `Retry-After` เมื่อเกินอัตราที่ตั้ง

โหมด `ambiguous-timeout` ตรงกับโหมดที่ชื่อเดียวกันใน Shipping Mock ([`10-shipping-integration.md`](10-shipping-integration.md)) ให้ใช้ชื่อและความหมายเดียวกัน

## 9. Inbox API (public)

เพิ่มใน BFF และ [`openapi.yaml`](openapi.yaml) ตอนเฟส 2 ทุก endpoint ต้องมี token

| Method | Path | ผลลัพธ์ |
|---|---|---|
| `GET` | `/api/notifications` | รายการของผู้ใช้เอง เรียงใหม่ไปเก่า มี `limit` และ `offset` ตามรูปแบบเดียวกับ `/api/purchases` และมี `unreadCount` |
| `POST` | `/api/notifications/{notificationId}/read` | ตั้งว่าอ่านแล้ว `204` ถ้าอ่านอยู่แล้วคืน `204` เช่นเดิม |
| `POST` | `/api/notifications/read-all` | ตั้งว่าอ่านทั้งหมด `204` |

กฎ

- Shipment events (`shipment.label_created`, `shipment.delivered`, `shipment.failed`) ของ checkout เดียวกันแสดงเป็นรายการเดียวพร้อม `itemCount` (จัดกลุ่มตามประเภทและ `group_key` = checkoutId) แถวของแต่ละ event ยังเก็บไว้เพื่อ audit และการกดอ่านรายการหนึ่งจะอ่านทั้งกลุ่ม
- ผู้ใช้เห็นเฉพาะ notification ของตัวเอง ถ้า `notificationId` เป็นของคนอื่นให้ตอบ `404 NOTIFICATION_NOT_FOUND` เหมือน purchase ของผู้ใช้อื่น
- `notificationId` ไม่ใช่ `eventId` Inbox row มี id ของตัวเอง
- Error ใช้ envelope สาธารณะเดียวกับ endpoint อื่น ([`03-api-contract.md`](03-api-contract.md))

## 10. Data

ตารางใหม่ (เพิ่มผ่าน Liquibase changeset ตามแนวทางของ [`02-data.md`](02-data.md))

| ตาราง | คอลัมน์หลัก | หมายเหตุ |
|---|---|---|
| `outbox_events` | `event_id` (PK, CHAR(36)), `type`, `user_id`, `payload_json`, `occurred_at`, `created_at`, `published_at` (NULL จนกว่า broker confirm) | index ที่ `published_at IS NULL` สำหรับ relay |
| `processed_events` | `event_id` (PK), `processed_at` | PK ทำให้การบันทึกซ้ำล้มทันที ใช้เป็น dedupe |
| `notifications` | `id` (PK), `user_id`, `type`, `title`, `body`, `event_id` (unique), `coalesce_key` (NULL ได้), `read_at`, `created_at` | `event_id` unique เป็นเครือข่ายป้องกันชั้นสอง |
| `notification_attempts` | `id`, `event_id`, `attempt_no`, `outcome` (`ACCEPTED`, `TIMEOUT`, `REJECTED`, `RATE_LIMITED`), `created_at` | ใช้ตรวจ retry และ backoff ในเทส |

RabbitMQ topology

- Exchange `pokemart.events` ชนิด `topic`
- คิว `notifications.inbox` bind ด้วย `#`
- คิว `notifications.dlq` ผ่าน dead-letter exchange ของ `notifications.inbox`
- ข้อความเป็น `persistent` และคิวเป็น `durable`

## 11. Retry, drain และ circuit breaker (โหมด `hardened`)

- Retry ของการส่งไปยัง provider ทำภายใน notification-service ไม่ requeue ข้อความทั้งก้อนกลับ broker ทุกครั้งที่ provider ล้ม ข้อความยังไม่ถูก ack ระหว่าง retry
- เมื่อครบจำนวนครั้งที่กำหนด ข้อความไม่ถูก ack ปกติ ให้ `nack` แบบไม่ requeue เพื่อเข้า DLQ พร้อมเหตุผลใน header
- Circuit breaker มีสามสถานะ `closed` (ส่งปกติ), `open` (หยุดส่ง ข้อความรออยู่ในคิว) และ `half-open` (ส่ง probe หนึ่งข้อความ ถ้าสำเร็จกลับเป็น `closed`) ระหว่างที่เป็น `open` consumer ไม่ดึงข้อความเพิ่มเพื่อไม่ให้ข้อความค้างอยู่ในหน่วยความจำ
- ตอน drain หลัง breaker ปิด อัตราการส่งถูกจำกัดด้วย token bucket จึงไม่เกินที่ตั้งแม้ในคิวมีข้อความหลายร้อยตัว
- ข้อความที่ `occurredAt` เก่ากว่า TTL ของชนิดนั้นตอนที่ถึงคิว drain ถูกข้ามและบันทึกใน `notification_attempts` ด้วย outcome `EXPIRED` โดย inbox ยังเก็บ notification ไว้ (ผู้ใช้ควรเห็นว่าของถึงแล้วเมื่อเปิดแอป) แต่ไม่ส่งออกไปยัง provider

ข้อสังเกตเรื่อง TTL: ใน in-app inbox TTL มีผลกับการส่งต่อไปยัง provider เท่านั้น ไม่ใช่การลบ notification ออกจาก inbox

## 12. ข้อควรรู้สำหรับ QA

หัวข้อนี้คือเหตุผลที่ lab นี้มีอยู่ เทสทุกข้อใน หัวข้อ 10 ควรอ้างกลับมาที่ข้อใดข้อหนึ่งตรงนี้

1. นับที่ปลายทางจริง API ตอบ `200` ได้แม้ส่งซ้ำห้าครั้ง ผลที่ตัดสินได้คือ `received` และ `accepted` ที่ `/__test/stats` ของ provider
2. นับจำนวนให้ตรง `expect(accepted).toBe(1)` จับการส่งซ้ำได้ ส่วน `expect(accepted).toBeGreaterThan(0)` ผ่านทั้งที่ระบบรัวอยู่
3. วัดอัตราตอน recovery ไม่ใช่แค่ผลรวม เทสที่ดูแค่ว่าข้อความทุกตัวไปถึงจะผ่านทั้งที่ทั้งหมดไปถึงใน 1 วินาที ให้ดู `peakPerSecond`
4. ลำดับเหตุการณ์สำคัญ เทสที่ปิด provider, สร้าง event จำนวนมาก, เปิด provider แล้ววัด คือเทสที่ API test ทั่วไปไม่มี
5. ทดสอบทั้งสองโหมดด้วยเทสชุดเดียวกัน เทสที่แดงกับ `naive` และเขียวกับ `hardened` พิสูจน์ว่าเทสนั้นจับปัญหาได้จริง ส่วนเทสที่เขียวทั้งสองโหมดไม่ได้พิสูจน์อะไรเรื่องนี้
6. Eventual consistency ใช้ `expect.poll` พร้อม timeout ที่มีเหตุผล ไม่ใช้ `sleep` แบบกำหนดเวลาตายตัว

## 13. สิ่งที่รอยืนยัน

เอกสารนี้ตัดสินใจเบื้องต้นไว้ในข้อที่มีค่าที่แนะนำ ทุกข้อเปลี่ยนได้ ข้อ 2 ตอบแล้ว ข้อ 3 ถึง 7 ใช้ค่าที่เสนอ (ผู้ใช้อนุญาตให้ทำต่อเองจนเสร็จ) ข้อ 5 และ 7 ปิดแล้วตามตารางด้านล่าง

| # | เรื่อง | ค่าที่ใช้ในเอกสารนี้ | เหตุผล |
|---|---|---|---|
| 1 | ช่องทาง notification | in-app inbox (ยืนยันแล้ว) | เทสปลายทางทดสอบผ่าน UI ได้ครบ ส่วนที่ต้องเพิ่มในเว็บมีแค่ไอคอนกระดิ่งกับจำนวนที่ยังไม่อ่าน และสถานะอ่านแล้วเก็บฝั่ง server ใน MySQL (`notifications.read_at`) |
| 2 | TTL ต่อชนิด event | ค่าใช้งานจริง 24 ถึง 72 ชั่วโมงตามหัวข้อ 4 และต้องตั้งค่าได้ด้วย env | ค่าสมมติ ยังไม่มีข้อมูลรองรับ และ lab รอเป็นวันไม่ได้ จึงต้องตัดสินค่าสำหรับ lab (หลักวินาที) และวิธีที่เทสใช้ (ตั้ง TTL สั้นแล้วรอ หรือสร้าง event ที่ `occurredAt` ย้อนหลัง) **ตัดสินแล้ว (2026-11-28): lab ใช้ TTL 10 วินาที และ NOTI-006 ตั้ง TTL สั้นแล้วรอให้เกินค่านี้ ไม่ใช้ `occurredAt` ย้อนหลัง** ค่าจริงยังตั้งผ่าน env ได้ตามเดิม |
| 3 | Rate limit ตอน drain | 5 ข้อความต่อวินาที | ต่ำพอให้เทสวัดความต่างจาก `naive` ได้ชัดโดยไม่ต้องสร้างข้อความจำนวนมาก |
| 4 | Event ที่ coalesce ได้ | `shipment.*` เท่านั้น | คำสั่งซื้อและการเติมเงินเป็นข้อเท็จจริงที่ต้องแจ้งทุกครั้ง |
| 5 | Image ของ RabbitMQ | `rabbitmq:4.0.9-management` (ตัดสินแล้ว 2026-11-28) | ตรึง patch version และมี management plugin ที่พอร์ต 15672 |
| 6 | `kyc.decided` | ไม่รวมในเฟสแรก | สถานะ KYC อยู่ใน KYC API ไม่ใช่ MySQL ของ PokéMart จึงยังไม่มี transaction ที่เขียน outbox ได้ ต้องเลือกว่า PokéMart API สร้าง event เมื่อเห็นสถานะเปลี่ยน หรือ KYC API publish เอง |
| 7 | Outbox relay แยก process หรือไม่ | อยู่ใน notification-service (ตัดสินแล้ว 2026-11-28) | ง่ายกว่าในเฟสนี้ ถ้าต้องแยก process ภายหลังก็ทำได้โดยไม่เปลี่ยนสัญญาใดๆ |

## 14. Phases และ to-do

เฟส 1 (เอกสารนี้) เสร็จเมื่อรอบทบทวนที่ หัวข้อ 13 ปิดแล้ว

เฟส 2: infrastructure (เสร็จ)

- [x] ก่อนเริ่มเขียนโค้ด ให้ถามเจ้าของโปรเจกต์ซ้ำเรื่อง TTL (หัวข้อ 13 ข้อ 2): ค่าสำหรับ lab กี่วินาที และเทสใช้ทางไหน แล้วค่อยบันทึกคำตอบลงสเปกนี้ (ตอบแล้ว: 10 วินาที + ตั้ง TTL สั้นแล้วรอ)
- [x] เพิ่ม RabbitMQ ใน `docker-compose.yml` พร้อม healthcheck และ port ที่ตั้งผ่าน env
- [x] Liquibase changeset สำหรับ `outbox_events`, `processed_events`, `notifications`, `notification_attempts`
- [x] เขียน `outbox_events` ใน transaction ของ checkout, purchase เดี่ยว, top-up และการอัปเดตสถานะ shipment ของ worker
- [x] `apps/notification-provider-mock` ตาม หัวข้อ 8 พร้อม OpenAPI (`specs/notification-provider-openapi.yaml`)
- [x] `apps/notification-service` ที่มีโหมด `naive` และ `hardened` ตาม หัวข้อ 7 รวม relay (หรือแยก process ตามที่ตัดสินที่ หัวข้อ 13 ข้อ 7)
- [x] Inbox API ใน BFF และ `specs/openapi.yaml` ตาม หัวข้อ 9 พร้อม mapper
- [x] Inbox ในหน้าเว็บ (ไอคอนและจำนวนที่ยังไม่อ่าน, รายการ, ปุ่มอ่านแล้ว)
- [x] เพิ่ม RabbitMQ, notification-service และ provider mock ใน job `integration` ของ `.github/workflows/ci.yml`
- [x] อัปเดต [`05-operations.md`](05-operations.md) (ตาราง port, health), [`01-scope-and-architecture.md`](01-scope-and-architecture.md), [`00-readme.md`](00-readme.md) และ metrics ของ notification-service (ตามแนวเดียวกับ `OBS-MET`)
- [x] ตรวจว่า port 5672 และ 15672 ไม่อยู่ในช่วงที่ Windows จองไว้ (`netsh interface ipv4 show excludedportrange protocol=tcp`)

เฟส 3: เทสและคู่มือ lab (เสร็จ)

- [x] เทส NOTI-001 ถึง NOTI-010 ตามตารางด้านล่าง รันได้ทั้งสองโหมด โดยใช้ env ของ container หรือสลับด้วย project ใน Playwright
- [x] เทสต้องแดงกับ `naive` ในกลุ่ม NOTI-002 ถึง NOTI-008 และเขียวกับ `hardened`
- [x] คู่มือ lab สั้นสำหรับ QA: ปัญหา, วิธีเห็นด้วยตา (Grafana panel ของอัตราการส่ง), วิธีแก้, ข้อควรรู้ใน หัวข้อ 12
- [x] เพิ่มแถวใน [`08-test-design.md`](08-test-design.md) และ [`04-testing.md`](04-testing.md)

ตารางเทส

| รหัส | สถานการณ์ | ผลที่คาดใน `hardened` | ผลใน `naive` |
|---|---|---|---|
| NOTI-001 | checkout สำเร็จ แล้ว poll inbox | มี notification `order.placed` หนึ่งรายการ และ provider `accepted = 1` | เหมือนกัน (เส้นทางปกติ) |
| NOTI-002 | provider ตั้ง `ambiguous-timeout` แล้ว checkout | provider `accepted = 1` และ `received` มากกว่า 1 ได้ (retry) แต่ทุกครั้งใช้ key เดิม | `accepted` มากกว่า 1 ผู้ใช้ได้ซ้ำ |
| NOTI-003 | ส่ง event เดียวกันเข้า queue สองครั้ง (publish ตรงด้วย `eventId` เดิม) | inbox มี 1 รายการ | inbox มี 2 รายการ |
| NOTI-004 | หยุด consumer กลางทางหลังรับข้อความ แล้วเริ่มใหม่ | inbox มี 1 รายการ และ provider `accepted = 1` | ข้อความหาย หรือซ้ำ ขึ้นกับจังหวะ ต้องแดงในรูปใดรูปหนึ่ง |
| NOTI-005 | provider `down`, สร้าง 50 event, ตั้ง `success`, วัดจนคิวว่าง | ครบ 50 รายการและ `peakPerSecond` ไม่เกินอัตราที่ตั้ง | `peakPerSecond` เกินอัตรา และมี `rejectedByRateLimit` |
| NOTI-006 | provider `down`, สร้าง event ที่ `occurredAt` เกิน TTL (ตั้ง TTL สั้นแล้วรอ หรือใช้ `occurredAt` ย้อนหลัง ตามที่ตัดสินในหัวข้อ 13 ข้อ 2), กลับมา | ไม่ส่งไปยัง provider (`EXPIRED`) แต่ inbox ยังมี | ส่งทั้งหมด |
| NOTI-007 | provider `down`, สร้าง shipment event 3 ตัวของ purchase เดียวกัน, กลับมา | provider `accepted = 1` เป็นสถานะล่าสุด | `accepted = 3` |
| NOTI-008 | ส่ง poison message (payload ที่ประมวลผลไม่ได้) แล้วตามด้วย event ปกติ | poison อยู่ใน DLQ และ event ปกติถูกส่งตามลำดับ | ติดวนที่ poison และ event ปกติไม่ถูกประมวลผล |
| NOTI-009 | หยุด RabbitMQ, checkout, เปิดกลับ | checkout `201` ทันที และ notification มาถึงหลัง broker กลับ | (ไม่แยกโหมด: outbox ใช้กับทั้งสองโหมด) |
| NOTI-010 | UI: ซื้อของ แล้วเห็นไอคอนจำนวนที่ยังไม่อ่านเพิ่ม เปิดรายการ กดอ่าน | จำนวนลดลงเป็น 0 และรายการยังอยู่ | เหมือนกัน |
| NOTI-013 | checkout สำเร็จจนเข้า inbox แล้ว ตั้ง `published_at` กลับเป็น NULL เพื่อจำลองว่า relay ตายก่อนบันทึกผล | relay publish ซ้ำ, inbox มี 1 รายการ และ provider `accepted = 1` | inbox มี 2 รายการ |

## 15. Acceptance criteria

- Checkout สำเร็จเมื่อ RabbitMQ ล่ม และ notification มาถึงเมื่อ broker กลับ
- ทุก event มี `eventId` ที่ไม่เปลี่ยนตลอดทาง และ provider นับข้อความเดียวต่อ `eventId` ในโหมด `hardened` แม้เจอ ambiguous timeout
- Event ที่ส่งซ้ำเข้า queue ไม่สร้าง notification ซ้ำใน inbox ในโหมด `hardened`
- ข้อความที่ consumer ยังไม่บันทึกผลไม่ถูก ack และไม่หายเมื่อ consumer ตาย
- ตอน drain หลัง provider กลับมา อัตราที่ provider รับไม่เกินที่ตั้ง และข้อความที่เกิน TTL ไม่ถูกส่งออก
- Poison message เข้า DLQ ภายในจำนวนครั้งที่กำหนด และไม่ขวางข้อความอื่น
- ผู้ใช้เห็นเฉพาะ inbox ของตัวเอง และ notification ของผู้อื่นตอบ `404 NOTIFICATION_NOT_FOUND`
- เทสในกลุ่ม NOTI-002 ถึง NOTI-008 และ NOTI-013 แดงกับ `naive` และเขียวกับ `hardened`
- Test-only routes ของ provider mock ไม่เปิดผ่าน BFF และไม่ปรากฏใน `specs/openapi.yaml`

## 16. สิ่งที่ปรับระหว่าง implement

การลงมือทำพบจุดที่ข้อเสนอในเอกสารนี้ต้องปรับ ทุกข้อด้านล่างตัดสินแล้ว และมีผลกับโค้ดจริง

1. **`notifications.event_id` ไม่ unique** ข้อเสนอเดิมให้ unique เป็นชั้นที่สอง แต่โหมด `naive` ต้องเขียนซ้ำได้เพื่อให้ NOI-003 แดง โหมด `hardened` กันซ้ำด้วยสองชั้น: `processed_events` (primary key ของ `eventId`) และ `id` ของ inbox ที่คำนวณจาก `eventId` (ไม่ใช่ `eventId` เอง) ทำให้ `INSERT IGNORE` ซ้ำไม่ได้
2. **`notification_attempts.outcome` มีค่าเพิ่ม** `UNAVAILABLE` (503 หรือ network error ที่ไม่ใช่ timeout) `COALESCED` และ `POISON`
3. **Inbox เก็บทุก event** รวมทั้ง event ที่ `EXPIRED` และ `COALESCED` การรวมและ TTL มีผลเฉพาะการส่งไป provider ตาม หัวข้อ 11
4. **Shipment events** `shipment.label_created` เกิดเมื่อ provider ตอบ 202 (`shipping-worker` ใน `apps/pokemart-api/src/shipping-worker.ts`) `shipment.delivered` และ `shipment.failed` เกิดเมื่อ `delivery_status` เปลี่ยนเป็น `DELIVERED` หรือ `DELIVERY_FAILED` `shipment.failed` ยังเกิดเมื่อ `processing_status` เป็น `FAILED` (4xx ที่ไม่ retry หรือครบจำนวนครั้ง) ทุกตัวเขียน outbox ในทรานแซกชันเดียวกับการอัปเดต
5. **NOI-005 ใช้ 12 event แทน 50** ที่ 5 ข้อความต่อวินาที 50 event ใช้ 10 วินาที ซึ่งเท่ากับ TTL ของ lab ทั้งหมด จึงหมดอายุระหว่างทางและไม่ได้วัดอัตรา 12 event ก็ยังแสดงความต่างได้ชัด (`naive` ส่ง 12 ตัวพร้อมกัน)
6. **ความล้มเหลวของ provider ไม่ไป DLQ** ข้อความถูก `nack` แบบ requeue และ breaker หยุดดึงข้อความ DLQ ใช้เฉพาะ poison (ไม่ parse, ครบ `NOTIFY_MAX_ATTEMPTS` ครั้ง) และ `REJECTED` (4xx ที่ไม่ใช่ 429) ซึ่งตรงกับ หัวข้อ 11 แต่ระบุชัดว่าความล้มเหลวของ provider ไม่นับเป็น poison
7. **Token bucket มี burst 1** และช่วงระหว่างการส่งอย่างน้อย 200 ms ที่ 5/s การนับ `peakPerSecond` ของ provider นับต่อวินาทีตามนาฬิกา (เลขเต็มวินาที) ไม่ใช่หน้าต่างเลื่อน หน้าต่างเลื่อนยังใช้ตัดสิน 429 ในโหมด `rate-limit`
8. **RabbitMQ บน Windows** image จะเขียน Erlang cookie เป็น root (mode 0400) แล้วลดสิทธิ์เป็น `rabbitmq` ซึ่งอ่านไม่ได้ (EACCES) compose จึงตั้ง `entrypoint: ["rabbitmq-server"]` และ `RABBITMQ_ERLANG_COOKIE` (ค่าสำหรับ lab เท่านั้น) และไม่ใช้ volume เพราะ `stop`/`start` ยังเก็บคิวไว้ใน container
9. **การควบคุม container ของเทส** NOI-004 และ NOI-009 หยุดหรือ kill container ผ่าน `docker` (ค่า `CONTAINER_ENGINE`, ค่าเริ่มต้น `docker`) และหาตัว container จาก label `com.docker.compose.service` CI ตั้ง `CONTAINER_ENGINE=docker`
10. **Timeout ของชุดนี้ 120 วินาทีต่อเทส** เพราะบางเทสรอ TTL 10 วินาทีและบางเทส restart broker โดย timeout ของโปรเจกต์เดิม 15 วินาที
11. **Inbox API ใช้รูปแบบเดียวกับ `/api/purchases`** คือ `totalCount`, `page`, `items` และเพิ่ม `unreadCount` ส่วน `referenceId` ช่วยให้เทสและหน้าเว็บผูกข้อความกับ checkout หรือ purchase ได้
12. **Metrics** `notification-service` เปิด `GET /metrics` (prom-client) ที่พอร์ต 4006 และ Prometheus scrape แล้ว ชื่อหลักคือ `notifications_provider_attempts_total{mode,outcome}`, `notifications_expired_total`, `notifications_coalesced_total`, `notifications_dead_lettered_total{reason}`
13. **ค่า TTL ของ lab** `docker-compose.yml` ตั้ง `NOTIFY_TTL_*_SECONDS` เป็น 10 ทุกชนิด (ผ่าน `NOTIFY_TTL_SECONDS` ได้) ค่าในตารางหัวข้อ 4 เป็นค่าใช้งานจริง

## 17. ผลการทดสอบและคู่มือ lab สำหรับ QA

### ผลที่วัดได้ (2026-11-28, stack จาก `make up`)

| รอบ | คำสั่ง | ผล |
|---|---|---|
| hardened | `npm run test:notifications` | 13 passed: NOI-001 ถึง NOI-012 (NOI-010 และ NOI-012 อยู่บนเว็บ) |
| naive | `make test-notifications-naive` (ผ่าน override) | NOI-001 ผ่าน, NOI-002 ถึง NOI-008 **แดง**, NOI-009 ผ่าน, NOI-010 ผ่าน |

เหตุที่แดงใน naive (จากข้อความ error จริง):

- NOI-002: provider ได้ข้อความซ้ำสองครั้ง (`idempotencyKey` เป็น null ทั้งคู่)
- NOI-003: inbox มี 2 แถวสำหรับ event เดียว
- NOI-004: consumer ถูก kill ระหว่างส่ง ข้อความหาย provider ไม่เคยได้รับ (`accepted` เป็น 0 หลัง restart)
- NOI-005: peak ต่อวินาทีเกิน 5 (ส่งทั้งชุดพร้อมกัน)
- NOI-006: ข้อความที่เกิน TTL ยังถูกลองส่ง (UNAVAILABLE ซ้ำ ไม่มี EXPIRED)
- NOI-007: provider ได้ shipment ครบทั้งสามสถานะ ไม่ใช่สถานะล่าสุดอย่างเดียว
- NOI-008: poison ค้าง consumer ทำให้ event ปกติไม่ถูกประมวลผล

NOI-009 และ NOI-010 ผ่านทั้งสองโหมด เพราะเป็นความทนทานของ outbox และของหน้าเว็บ ไม่ใช่ของ consumer

### ผลรอบเพิ่ม NOI-013 (2026-12-30)

| รอบ | คำสั่ง | ผล |
|---|---|---|
| hardened | `npm run test:notifications` | 14 passed (รวม `real-state-setup`) |
| naive | `npm run test:notifications` กับ override | 8 failed: NOI-002 ถึง NOI-008 และ NOI-013 ที่เหลือผ่าน |

- NOI-013 ใน `naive`: inbox มี 2 แถว เพราะ consumer ไม่กัน event ที่ relay ส่งซ้ำ
- NOI-013 จำลองสภาพหลัง relay ตายด้วยการแก้ `published_at` ใน DB ไม่ได้ kill relay จริง
- วันเดียวกันพบว่า NOI-004 ใน `naive` แดงบ้างเขียวบ้าง สาเหตุคือ fixture reset provider ก่อนส่ง sentinel ตัวนับ `received` จึงเป็น 1 ตั้งแต่ก่อนเทสเริ่ม และ NOI-004 kill consumer ก่อนที่จะได้ทำงานกับ event ของเทส
- แก้แล้วสองจุด: fixture reset อีกครั้งหลัง sentinel และ NOI-004 ถึง NOI-007 รอให้ `notification_attempts` ของ event ตัวเองมีค่า `UNAVAILABLE` (helper `waitForRefusedSend`) แทนการรอตัวนับรวม

### คู่มือ QA สั้นๆ

1. เปิดระบบด้วย `make up` (โหมด `hardened`, TTL 10 วินาที)
2. รัน `make test-notifications` ควรเห็น 14 passed (รวม `real-state-setup`)
3. รัน `make test-notifications-naive` ควรเห็น NOI-002 ถึง NOI-008 และ NOI-013 แดง และ NOI-001, NOI-009, NOI-010 เขียว คำสั่งนี้จะกลับเป็น `hardened` เองเมื่อจบ
4. ดูว่า provider ส่งจริงกี่ครั้ง: `http://localhost:4007/__test/stats` (`accepted`, `received`, `duplicatesByKey`, `peakPerSecond`) และ `/__test/deliveries` ต่อ `eventId`
5. ดูคิว: RabbitMQ management `http://localhost:15672` (guest/guest) คิว `notifications.inbox` และ `notifications.dlq`
6. ดู log เป็น JSON: `make logs` ค้นหา `action` เช่น `outbox_published`, `breaker_open`, `dead_lettered`, `rabbit_unavailable`
7. หน้าเว็บ: ซื้อของแล้วดูกระดิ่งที่มุมบน มีเลขที่ยังไม่อ่าน กดเปิดรายการ และกด "อ่านแล้ว"

ข้อควรรู้:

- ใน `naive` ค่า `received` ในช่วง provider ล่มจะพุ่งสูง เพราะ consumer วนลองทันที นั่นคือพฤติกรรมที่ตั้งใจ
- TTL 10 วินาทีมีผลเฉพาะ lab ค่าจริงอยู่ในหัวข้อ 4
- ถ้าเทสแดงโดยไม่มีคำอธิบายในหัวข้อนี้ ให้ดู `notification_attempts` ของ `event_id` นั้นก่อน (`outcome` บอกว่า provider ตอบอะไรและ consumer ตัดสินใจอย่างไร)

