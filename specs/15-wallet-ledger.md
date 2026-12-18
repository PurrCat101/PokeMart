# 15 — Wallet Ledger และยอดชำระจริง

สถานะ **ทำแล้ว** (ตรวจเทียบโค้ดเมื่อ 18 ธ.ค. 2026): migration 017 สร้าง `wallet_entries` และ `sales` มี `GET /api/wallet/transactions` และ `/{entryId}` ผ่าน BFF และเทส `payment/ledger.spec.ts` ส่วนรายละเอียดการเปลี่ยนผ่านข้อมูลเดิมและหน้า Wallet ยังไม่ได้ตรวจทีละข้อ · 17 ธ.ค. 2026 · [แผนรวม](19-commerce-plan.md) · [สมาชิก](16-membership-loyalty.md) · [โปรโมชั่น](17-promotion-coupon.md)

## ผลที่ลูกค้าต้องเห็น

ลูกค้าเปิด Wallet แล้วตอบได้ว่าเงินเพิ่มหรือลดเพราะอะไร ยอดหลังรายการเป็นเท่าไร และเชื่อมโยงกับคำสั่งซื้อหรือการเติมเงินใด ยอดหน้าร้าน ยอดในประวัติ ยอดแจ้งเตือน และยอดที่หักจริงต้องตรงกัน

หนึ่งหน่วยเงินคือ 1 บาทเต็มตามระบบเดิม เฉพาะตอนติดต่อ Payment Mock จึงแปลงเป็นสตางค์ แต้มแยกบัญชีและไม่เปลี่ยนยอดเงิน ทุกตารางเก็บเวลา UTC ความละเอียดมิลลิวินาที

## จุดแก้ในระบบเดิม

| จุดที่ตรวจพบ | การเปลี่ยนแปลงที่เสนอ |
|---|---|
| [createPurchase และ createCheckout](../apps/pokemart-api/src/index.ts) ต่างหัก user_wallet เอง | ทั้งสองเรียกฟังก์ชันบันทึกยอดขายและหักเงินชุดเดียวกันบน connection ของธุรกรรมเดิม |
| [finalizeTopUp](../apps/pokemart-api/src/payments.ts) ใช้ร่วมกันโดย API และ Worker | เพิ่มรายการเครดิตเมื่อเปลี่ยนเข้า COMPLETED ครั้งแรกเท่านั้น ไม่บันทึก PENDING, UNKNOWN หรือ FAILED เป็นเงินเข้า |
| [migration 008](../database/migrations/008_unify_orders_shipments_inventory.sql) บังคับ total_price = unit_price × quantity | รักษาข้อกำหนดและยอดก่อนลด เพิ่มส่วนลดและยอดสุทธิแยกตามบรรทัด |
| [migration 011](../database/migrations/011_create_checkouts.sql) เก็บ response_json เพื่อ replay | อย่าแก้ JSON เก่าและอย่าคำนวณราคาใหม่ตอน replay |
| [ตัวสร้างข้อความ](../apps/notification-service/src/envelope.ts) อ่าน order.placed.data.totalPrice | ส่งยอดสุทธิในฟิลด์นี้และแนบ subtotal กับ discountTotal ตั้งแต่เปิดส่วนลด ตรวจผู้บริโภค event ก่อนปล่อย |

## DB ที่เสนอ

ใช้ InnoDB และชนิด FK ตรงกับตารางต้นทาง UUID เป็น CHAR(36), user_id เป็น VARCHAR(64) เงินคำนวณด้วยจำนวนเต็มที่ไม่ล้นช่วง ตรวจขอบเขตก่อนแปลงเป็น JSON number และใช้ string กับ BIGINT ที่เป็น ID

| ตาราง | ข้อมูลและข้อบังคับ |
|---|---|
| user_wallet เดิม | คง balance เป็นยอดอ่านเร็ว เพิ่ม ledger_seq BIGINT UNSIGNED เริ่ม 0 ตรวจช่วง INT ของ balance ก่อนบวก ห้ามติดลบหรือเกิด overflow |
| wallet_entries | PK (user_id,seq), FK user_id → user_wallet, entry_id UUID UNIQUE, kind OPENING / TOP_UP / PURCHASE / CHECKOUT / REFUND, reference_id VARCHAR(64), delta BIGINT มีเครื่องหมาย, balance_after BIGINT ≥ 0, occurred_at, UNIQUE(kind,reference_id) โดย OPENING อ้าง user_id ที่เหลืออ้าง ID เหตุการณ์ต้นทาง เพิ่ม index (user_id,kind,seq) |
| sales | PK (source_kind,source_id) โดย PURCHASE ใช้ purchaseId และ CHECKOUT ใช้ checkoutId, user_id FK users, subtotal, discount_total, net_total, purchased_at, pricing_version, UNIQUE(user_id,source_kind,source_id), index (user_id,purchased_at,source_kind,source_id) ตรวจ 0 ≤ discount_total ≤ subtotal และ net_total = subtotal − discount_total |
| purchases เดิม | เพิ่ม discount_amount ค่าเริ่ม 0 และ net_amount แบบ generated จาก total_price − discount_amount ตรวจ 0 ≤ discount_amount ≤ total_price ใช้ checkout_id เมื่อมีค่า มิฉะนั้นใช้ id เพื่อหา sales |

ยอดคืนเข้า Wallet ใช้ refund_id เป็น reference_id เพิ่มเครดิตแยกจากยอดหักเดิม ไม่ลด net_total ย้อนหลัง ให้แสดง refunded_total และยอดคงจ่ายแยกกันตามสเปก 20

sales เป็นหัวรายการสำหรับการซื้อทั้งสองทาง แยก namespace ของ UUID เพื่อไม่ให้ purchase และ checkout ชนกัน เก็บ checkouts ไว้สำหรับ idempotency ตามเดิม สร้าง sales หนึ่งแถวต่อตะกร้าแม้จะมี 20 บรรทัด ไม่สร้างซ้ำให้แต่ละ purchase ในตะกร้า

### การบันทึกและตรวจยอด

1. ใช้ธุรกรรมเดิม ล็อก user_wallet ด้วย FOR UPDATE และอ่าน balance กับ ledger_seq คำนวณยอดใหม่ ปฏิเสธเมื่อไม่พบกระเป๋า ห้ามถือว่าการ UPDATE ที่ไม่พบผู้ใช้สำเร็จ
2. เพิ่ม seq ทีละหนึ่ง บันทึก wallet_entries และอัปเดต user_wallet ใน transaction เดียวกับข้อมูลต้นทาง ยกเลิกทั้งหมดเมื่อเขียนไม่ครบ ห้ามใช้ INSERT IGNORE กลบรายการซ้ำ
3. OPENING เป็นแถวแรกเท่านั้น delta เท่ากับยอดตั้งต้นรวมถึงศูนย์ TOP_UP และ REFUND เป็นบวก PURCHASE/CHECKOUT เป็นลบเท่ากับ net_total ถ้ายอดสุทธิศูนย์ให้เก็บ sales แต่ไม่มีรายการเคลื่อนไหวเงิน
4. กรณีคำตอบหายให้ใช้กติกา replay ของ API ต้นทางตาม [สเปก 17](17-promotion-coupon.md) ห้ามใช้การลองเขียน ledger ซ้ำเพื่อเดาผล
5. ตรวจใน snapshot เดียวว่า seq ต่อเนื่อง, ผลรวม delta ถึงแต่ละ seq เท่ากับ balance_after, ยอดสุดท้ายและ seq ตรง user_wallet และเทียบยอดกับ sales / top_ups / wallet_refunds หลังวันตัดระบบ รายงานเฉพาะรายการผิดปกติ ห้ามปรับยอดอัตโนมัติหรือแก้ประวัติย้อนหลัง

### เปลี่ยนผ่านข้อมูลเดิม

หยุดการเขียนเงินรวมถึง Worker ชั่วคราว บันทึกเวลาตัดระบบและยอดรวม สร้าง OPENING หนึ่งแถวต่อกระเป๋าโดยใช้ยอดจริง ณ เวลานั้น ไม่สร้างเครดิตย้อนหลังจาก top_ups เดิม สร้าง sales ย้อนหลังจาก purchases โดยจัดกลุ่มตามเจ้าของและชนิดอ้างอิง ใช้ผลรวม total_price และเวลาแรกของกลุ่ม ตรวจไม่ให้มี checkout ข้ามเจ้าของ แยกรุ่นประวัติเดิมด้วย pricing_version=0 ไม่สร้างแต้มย้อนหลัง

ตรวจจำนวนกระเป๋าและยอดรวมก่อนเปิดเขียนอีกครั้ง การทำต่อหลังล้มเหลวต้องไม่เขียน OPENING ซ้ำ กระเป๋าที่สร้างภายหลังต้องบันทึก OPENING ในธุรกรรมสร้างกระเป๋า รวมถึงบัญชี seed สำหรับ Lab รายการ UNKNOWN ก่อนวันตัดที่เพิ่งสำเร็จภายหลังต้องเครดิตตามปกติ

## API

ใช้ session เดิม เจ้าของมาจาก token ทุกครั้ง Public ผ่าน BFF ใช้ /api ส่วน internal เปลี่ยน prefix เป็น /pokemart/v1

| Endpoint | ผลลัพธ์ |
|---|---|
| GET /api/wallet | รักษา wallet.balance ตามเดิม |
| GET /api/wallet/transactions | 200 รับ kind, from, to, limit 1–100 ค่าเริ่ม 20, cursor ช่วงเวลา [from,to) แบบ ISO 8601 ที่มี timezone เรียง seq มากไปน้อย |
| GET /api/wallet/transactions/{entryId} | 200 คืนรายการเดียวและ reference สำหรับเปิดหน้ารายละเอียด 404 WALLET_ENTRY_NOT_FOUND ทั้งเมื่อไม่พบและเป็นของผู้อื่น |

ตัวอย่างหน้าประวัติหลังเติม 500 และซื้อยอดสุทธิ 850 จากยอดตั้งต้น 1,000

```json
{
  "items": [{
    "entryId": "10000000-0000-4000-8000-000000000003",
    "kind": "CHECKOUT",
    "referenceId": "20000000-0000-4000-8000-000000000001",
    "delta": -850,
    "balanceAfter": 650,
    "occurredAt": "2027-01-12T04:00:00.000Z"
  }],
  "nextCursor": "opaque-token"
}
```

cursor ผูกบัญชีและตัวกรอง มี seq สุดท้ายสำหรับค้นหน้าถัดไป ไม่ใช้ offset กรณี cursor ผิดหรือช่วงเวลาไม่ถูกต้องคืน 400 VALIDATION_ERROR ห้ามส่งเลขบัตร payload ผู้ให้บริการ หรือข้อมูล KYC

## FE และการตรวจรับ

- เพิ่มส่วน Transactions ใน [Wallet](../apps/web/src/app/wallet/page.tsx) ใต้ยอดคงเหลือ ฟิลเตอร์ชนิดและวันที่ ปุ่มโหลดเพิ่ม แสดงบวก/ลบเป็นข้อความและจำนวน ไม่สื่อด้วยสีอย่างเดียว เมื่อซ่อนยอดให้ซ่อน balanceAfter ด้วย
- กด CHECKOUT เปิด Orders กรองตาม checkoutId, PURCHASE เปิดใบซื้อเดี่ยว, TOP_UP แสดงสถานะจาก API เดิม REFUND เปิดผลเคลมตาม [สเปก 20](20-receipt-claims-refunds.md) ส่วน OPENING ระบุวันเริ่มเก็บประวัติ การโหลดรายการล้มเหลวต้องไม่บล็อกการดูยอดหรือเติมเงิน
- หลังเติมสำเร็จทั้งทางตรงและ Recovery หรือหลังซื้อสำเร็จให้รีเฟรชยอดและหน้าแรก ล้าง state เมื่อเปลี่ยนบัญชี แยกสถานะรอยืนยันออกจากประวัติเงินจริง
- ตรวจรับด้วยยอด 1,000 → 1,500 → 650 ต้องมี 3 แถว แม้ checkout มีหลายชิ้นและ replay สองครั้ง ทดสอบซื้อพร้อมเติม, rollback ก่อน commit, cursor ขณะมีรายการแทรก, บัญชีอื่น และ top-up ที่สำเร็จจาก Worker
