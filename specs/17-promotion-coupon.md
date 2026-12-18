# 17 — Promotion, Coupon และการยืนยันราคาตะกร้า

สถานะ **ทำแล้วเป็นส่วนใหญ่** (ตรวจเทียบโค้ดเมื่อ 18 ธ.ค. 2026): migration 020 (`promotions`, `checkout_quotes`, `promotion_uses`, `coupon_grants`), `GET /api/promotions`, `POST /api/checkout-quotes`, `couponCode` ใน checkout/purchase และเทส `payment/coupon-abuse.spec.ts`, `payment/promotions.spec.ts` ชื่อตารางจริงต่างจากที่เสนอ เช่น ใช้ `promotion_uses` แทน `promotion_redemptions` · [ยอดชำระ](15-wallet-ledger.md) · [ระดับสมาชิก](16-membership-loyalty.md) · [Back Office](18-back-office.md) · [แผนรวม](19-commerce-plan.md)

## ขอบเขตและกติกาที่เสนอ

ใช้ตัวคำนวณราคาเดียวใน PokéMart API สำหรับ preview ฝั่งผู้ดูแล, quote ฝั่งผู้ซื้อ, checkout และซื้อเดี่ยว BFF ตรวจรูปแบบและแปลง DTO เว็บไม่ส่งราคาหรือระดับที่ตัดสินเอง

| ตั้งค่า | พฤติกรรม |
|---|---|
| AUTO / CODE | AUTO พิจารณาอัตโนมัติ CODE ต้องกรอกรหัส ใช้ได้มากสุด 1 รหัสต่อออเดอร์ ตัดช่องว่างหัวท้ายและแปลงตัวอักษรอังกฤษเป็นตัวใหญ่ ความยาว 3–32 ตัวจาก A–Z, 0–9, ขีดกลางและขีดล่าง |
| รายชิ้น | อ้างชนิด POKEMON หรือ ITEM และ sourceId ที่มีอยู่จริง แปลงเป็น listings.id ก่อนจัดเก็บ ห้ามใช้เลข sourceId เดี่ยวเพราะสองชนิดซ้ำกันได้ |
| รายหมวด | ITEM_CATEGORY อ่าน item_reference.category ส่วน POKEMON_TYPE อ่านสมาชิกของ pokemon_reference.types เช่น water หรือ flying ให้เลือกทุกสินค้า หรือทั้งชนิดได้ด้วย |
| รวมและยกเว้น | รวมเป้าหมายแบบ OR แล้วหัก EXCLUDE ออกก่อน คิดหนึ่งครั้งต่อบรรทัดแม้เข้าหลายหมวด ครอบคลุมทุกชิ้นในบรรทัด หมวดใช้ข้อมูลปัจจุบันตอนซื้อ สินค้าไม่มีหมวดเข้าได้ผ่านรายชิ้นหรือทั้งหมด |
| ช่วงเวลา | กำหนดวันและเวลาถึงนาทีในเวลาไทย แปลงเป็น UTC ที่ API รับ ISO 8601 พร้อม offset เริ่มรวมเวลาต้นและไม่รวมเวลาสิ้นสุด ต้องกำหนดทั้งคู่และ end > start การหมดอายุไม่ต้องรอ scheduler |
| ผู้มีสิทธิ์ | ไม่จำกัด, บัญชีอายุน้อยกว่า N วัน (1–365 วัน นับ 24 ชั่วโมงจาก users.created_at), ยังไม่เคยมี sales, ระดับ KYC ที่เลือก, ระดับสมาชิกที่เลือก |
| รวมเงื่อนไข | ต่างกลุ่มใช้ AND ภายในกลุ่มใช้ OR เช่น (Silver หรือ Gold) และ (KYC 1 หรือ 2) และซื้อครั้งแรก เงื่อนไขไม่ระบุคือไม่จำกัด รายการเลือกว่างไม่ผ่าน validation เตือนเมื่อกลุ่มเป้าหมายเป็นไปไม่ได้ เช่น Gold และไม่มีประวัติซื้อ |
| สิทธิ์ KYC | ตรวจสิทธิ์สินค้าก่อนเสมอ กลุ่มโปรที่กำหนด KYC ต้องได้ข้อมูล ACTIVE และระดับตรงรายการ ระดับ 0 เป็นค่าจริง ห้ามตีความ timeout เป็นระดับ 0 หรือส่ง KYC ไปเก็บในโปรไฟล์สมาชิก |
| ส่วนลด | PERCENT ใช้จำนวนเต็ม basis points 1–10000 เช่น 1250 = 12.50% หรือ FIXED เป็นบาทเต็มมากกว่า 0 กำหนดยอดขั้นต่ำและเพดานต่อออเดอร์ได้ |
| โควตา | กำหนดจำนวนการใช้รวมและต่อบัญชีต่อแคมเปญ null หมายถึงไม่จำกัด นับหนึ่งสิทธิ์ต่อออเดอร์ที่ได้ส่วนลดจริง ห้ามใช้ 0 แทนไม่จำกัด |

## วิธีคิดราคาและกติกาเมื่อโปรชนกัน

1. รวมราคาป้าย × จำนวนเฉพาะบรรทัดที่ผ่านเงื่อนไขเป็น eligibleSubtotal เกณฑ์ขั้นต่ำใช้ยอดนี้ก่อนลด ไม่เอาสินค้านอกโปรมาช่วยให้ครบ
2. PERCENT คำนวณ floor(eligibleSubtotal × rateBps / 10000) ครั้งเดียว FIXED หักครั้งเดียวต่อออเดอร์ ลดไม่เกินเพดานและ eligibleSubtotal เสมอ ส่วนลดที่ปัดแล้วเป็น 0 ไม่ใช้สิทธิ์
3. เสนอรุ่นแรกไม่ซ้อนส่วนลด เลือก AUTO ตัวเดียวที่ลดทั้งตะกร้าได้มากที่สุด หากเท่ากันเลือก priority สูงกว่าแล้วเรียง campaignId จากน้อยไปมาก ถ้าใส่ CODE และได้ส่วนลดเท่าหรือมากกว่า AUTO ให้ใช้ CODE ถ้าน้อยกว่าให้แจ้ง COUPON_NOT_BETTER พร้อมยอดเปรียบเทียบ ลูกค้าต้องลบรหัสและยืนยันใหม่ ห้ามใช้สิทธิ์โดยไม่แจ้ง
4. แบ่งส่วนลดตามสัดส่วนยอดแต่ละบรรทัดที่เข้าเงื่อนไข ปัดลงก่อนแล้วแจกเศษบาทตามลำดับเศษมากไปน้อย ถ้าเท่ากันใช้ kind แล้ว sourceId เชิงตัวเลข ไม่ขึ้นกับลำดับตะกร้า ห้ามเกินยอดแต่ละบรรทัด
5. ยอดสุทธิรวม = ผลรวมยอดสุทธิบรรทัด = subtotal − discountTotal เทียบยอดเงินใน Wallet หลังลดแล้ว ใช้ยอดสุทธิสำหรับ Ledger และการแจ้งเตือนทันที ส่วนยอดสมาชิกและแต้มรอปิดออเดอร์และหักส่วนที่คืนตาม [สเปก 20](20-receipt-claims-refunds.md) ยอดศูนย์อนุญาต ใช้โควตาได้แต่ไม่เพิ่มยอดสะสมตามสเปก 16

**ตัวอย่าง** ตะกร้า 600 + 300 + 100 บาท สองบรรทัดแรกผ่านเงื่อนไข ส่วนลด 20% ขั้นต่ำ 800 เพดาน 150 คิดได้ 180 จึงใช้ 150 แบ่งเป็น 100 และ 50 บาท ยอดสุทธิ 500 + 250 + 100 = 850 บาท ถ้า AUTO ลดได้ 120 และรหัสลดได้ 150 ให้เลือกเฉพาะรหัส

## DB และการรักษาประวัติ

| ตาราง | คอลัมน์และข้อบังคับที่เสนอ |
|---|---|
| promotions | id UUID PK, mode, normalized_code UNIQUE nullable สำหรับ AUTO, published_version, draft_version, state, lock_version, created_by, updated_at, index (state,mode) รหัสไม่ใช้ซ้ำแม้ปิดแคมเปญ |
| promotion_versions | PK (promotion_id,version), name, public_label, starts_at, ends_at, priority, discount_type, rate_bps หรือ fixed_amount อย่างใดอย่างหนึ่ง, min_subtotal, max_discount, global_limit, per_user_limit, new_account_days, first_order_only, published_by, published_at, index (starts_at,ends_at) เวอร์ชันเผยแพร่แล้วแก้ไม่ได้ |
| promotion_targets | FK คู่ไปเวอร์ชัน, action INCLUDE/EXCLUDE, target_type ALL/KIND/LISTING/ITEM_CATEGORY/POKEMON_TYPE, target_key ค่ามาตรฐานตามชนิด UNIQUE ต่อเวอร์ชันและ action/type/key ตรวจข้อมูลจริงก่อน publish |
| promotion_audiences | FK คู่ไปเวอร์ชัน, dimension KYC/TIER, value เช่น 0 หรือ GOLD, PK (promotion_id,version,dimension,value) ไม่มีแถวในมิตินั้นคือไม่จำกัด |
| promotion_usage | PK (promotion_id,scope_key), used_count โดย scope_key เป็น GLOBAL หรือ USER/{userId} ล็อกแถวรวมก่อนแถวผู้ใช้ นับต่อแคมเปญข้ามเวอร์ชัน |
| promotion_redemptions | PK (source_kind,source_id) FK sales จำกัดหนึ่งโปรต่อออเดอร์ เก็บ promotion_id, version, user_id, eligible_subtotal, discount_total, applied_at, public_label และ index (promotion_id,user_id,applied_at) สำหรับตรวจนับ |
| price_quotes | id UUID PK, user_id, intent_hash, pricing_digest, snapshot_json, expires_at, consumed_source_kind/id nullable, index (expires_at), (user_id,id) จำกัดอายุ 5 นาทีหรือถึงเวลาจบโปร/วันเปลี่ยนระดับ 1 ม.ค. หรือ 1 ก.ค. ที่ใกล้กว่ากัน ล้างรายการหมดอายุเป็นรอบ ผล replay อาศัย checkouts ไม่พึ่ง quote |

เลือกเก็บเฉพาะเงื่อนไขที่ใช้กับราคาและรหัสอ้างอิง ไม่บันทึกเอกสารยืนยันตัวตนหรือข้อมูลบัตร ห้ามลบแคมเปญที่มีประวัติใช้สิทธิ์

## API และข้อมูลที่ส่ง

Public /api ผ่าน BFF ส่งต่อไป /pokemart/v1 เส้นทางเดียวกัน ใช้ผู้ใช้จาก session เท่านั้น

| Method และ path | การเปลี่ยนแปลง |
|---|---|
| GET /api/promotions | แสดงโปรสาธารณะที่อยู่ในเวลาและเผยแพร่แล้ว รับ pokemonId หรือ itemId เพื่อกรอง แสดงเงื่อนไขและวันหมดอายุ ห้ามเผยรหัสส่วนตัว รายการนี้ไม่รับรองสิทธิ์จนกว่าจะ quote |
| POST /api/checkout-quotes | 200 ใช้ lines ตาม checkout เดิม 1–20 บรรทัด จำนวน 1–99 ต่อบรรทัด ไม่รับสินค้าซ้ำ ชนิดใดชนิดหนึ่งต่อบรรทัด เพิ่ม couponCode แบบ optional ตรวจสิทธิ์และคำนวณโดยไม่จองสต็อก เงิน หรือโควตา อนุญาตให้ดูราคาถ้าเงินไม่พอ |
| POST /api/checkouts | คง checkoutId และ lines เพิ่ม quoteId กับ couponCode ถ้ามี ใช้รหัสต้องแนบ quote ที่ตรงกัน 201 คืน purchases และ summary บนเส้นทางใหม่ |
| POST /api/purchases | รับ purchaseId และสินค้าเดี่ยวตามเดิม รองรับ quoteId กับ couponCode จาก quote บรรทัดเดียว ใช้กฎเดียวกัน คง 409 PURCHASE_DUPLICATE สำหรับ ID ที่สำเร็จแล้ว |
| GET /api/purchases และ /{id} | เก็บ pricing.unitPrice และ pricing.totalPrice เป็นราคาก่อนลด เพิ่ม pricing.discountAmount และ pricing.netAmount เมื่อใช้ราคาใหม่ รองรับ filter checkoutId ใน list สำหรับเปิดจาก Ledger |
| GET /api/checkouts/{checkoutId} | 200 สรุปยอดและบรรทัดเดิมสำหรับเจ้าของเท่านั้น ใช้ตรวจผลหลังขาดการเชื่อมต่อ 404 CHECKOUT_NOT_FOUND ทั้งไม่มีและต่างบัญชี ข้อมูลเก่าคำนวณยอดรวมจาก snapshot เดิมโดยถือส่วนลด 0 |

ตัวอย่าง request ของ quote และผลย่อ (ID และราคาเป็นข้อมูลทดสอบสมมติ)

```json
{
  "lines": [{"itemId": 1, "quantity": 2}, {"itemId": 2, "quantity": 1}, {"pokemonId": 1, "quantity": 1}],
  "couponCode": "SAVE20"
}
```

```json
{
  "quoteId": "30000000-0000-4000-8000-000000000001",
  "expiresAt": "2027-01-12T04:05:00Z",
  "lines": [
    {"itemId": 1, "quantity": 2, "unitPrice": 300, "subtotal": 600, "discountAmount": 100, "netAmount": 500},
    {"itemId": 2, "quantity": 1, "unitPrice": 300, "subtotal": 300, "discountAmount": 50, "netAmount": 250},
    {"pokemonId": 1, "quantity": 1, "unitPrice": 100, "subtotal": 100, "discountAmount": 0, "netAmount": 100}
  ],
  "summary": {
    "subtotal": 1000, "discountTotal": 150, "netTotal": 850,
    "promotion": {"label": "SAVE20", "mode": "CODE", "version": 1},
    "tier": "SILVER", "estimatedPoints": 8
  }
}
```

ตอนยืนยันส่ง body เดิมพร้อม quoteId และ checkoutId ใหม่ ห้ามส่ง summary หรือราคาเอง บัญชีที่ไม่ใช้โปรให้ promotion เป็น null ใน summary ตัวอย่างนี้สมมติยอดปีเดิมไม่มีเศษ แต้มเป็นค่าคาดการณ์จนกว่าจะปิดออเดอร์ ไม่ใช้ประมาณการแต้มปฏิเสธราคา สำหรับคูปองที่แจกเข้าบัญชีใช้ couponGrantId แทน couponCode ตาม [สเปก 18](18-back-office.md) เปรียบเทียบกับ AUTO เช่นเดียวกัน เก็บประเภทและ ID ใบใน hash ทั้ง quote และ checkout

### ความเข้ากันได้และความถูกต้องเมื่อซื้อพร้อมกัน

- เสนอให้ client เดิมที่ไม่ส่ง quote หรือรหัสยังซื้อได้ตามราคาป้ายเมื่อไม่มีโปร หากมี AUTO ที่ใช้ได้ให้คืน 409 QUOTE_REQUIRED เพื่อป้องกันตัดเงินโดยไม่ผ่านหน้าทบทวน ต้องอัปเดต client ทั้งหมดก่อนเปิด AUTO แรก เริ่มระบบโดยไม่มีโปรที่เผยแพร่
- เก็บ hash แบบเดิมให้ request เก่าที่ไม่มีทั้งสองฟิลด์ คำขอใหม่ใช้ hash รุ่นใหม่จาก lines เรียงแบบเดิม + couponCode มาตรฐาน + quoteId ก่อนตรวจเวลาและเรียก KYC ให้หา checkout ที่ commit แล้วเสมอ ถ้าตรงกันคืน 201 พร้อม Idempotent-Replayed และ JSON เดิมแม้โปรหมดอายุแล้ว ถ้าต่างคืน 409 CHECKOUT_ID_CONFLICT
- ก่อนเริ่ม transaction หาโปรที่อาจใช้ได้และอ่าน KYC เมื่อสินค้าหรือโปรที่เกี่ยวข้องต้องใช้เท่านั้น ห้ามทำ HTTP ระหว่างถือ DB lock หากข้อมูล KYC จำเป็นแต่ดึงไม่ได้ให้คืน 503 DEPENDENCY_UNAVAILABLE ห้ามตัดราคาป้ายแทน หากกติกาใหม่ต้องใช้ KYC ที่ไม่ได้อ่าน ให้ยกเลิกและขอ quote ใหม่
- ยืนยันภายใต้ transaction เดียว ล็อกตาม [แผนรวม](19-commerce-plan.md) ตรวจเจ้าของ quote, อายุ, ยังไม่ใช้, รายการ, ราคา, เวอร์ชันที่ชนะ, สิทธิ์, โควตาและระดับสมาชิกซ้ำทั้งหมด เทียบ digest ของผลลัพธ์รวมการแบ่งต่อบรรทัด หากผลต่างให้หยุดก่อนหักเงิน ห้ามใช้รหัสอื่นแทนเงียบ ๆ
- โควตาเหลือหนึ่งต้องมีผู้ชนะคนเดียว ใช้ counter แบบ atomic และ unique redemption ใน transaction เดียวกับ sales, เงิน, สต็อก, inventory, shipment, outbox และผล replay ยกเลิกทั้งหมดเมื่อเงินไม่พอ หาก checkout ชน unique key ให้ตรวจสาเหตุจริงก่อนแปลงเป็น duplicate

| HTTP | code ที่เพิ่ม | การตอบสนองของเว็บ |
|---|---|---|
| 400 | VALIDATION_ERROR | ระบุ field ผิด เช่น ใส่ราคามาเองหรือรูปแบบรหัสผิด |
| 404 | QUOTE_NOT_FOUND | เริ่ม quote ใหม่ ไม่เผยเจ้าของ |
| 409 | QUOTE_REQUIRED, QUOTE_EXPIRED, QUOTE_CHANGED, QUOTE_USED | หยุดการจ่ายและให้ยืนยันผลใหม่ก่อน retry |
| 409 | PROMOTION_EXHAUSTED, COUPON_LIMIT_REACHED | แจ้งสิทธิ์หมด ให้กดคำนวณใหม่ |
| 422 | COUPON_INVALID, COUPON_EXPIRED, COUPON_NOT_ELIGIBLE, COUPON_MINIMUM_NOT_MET, COUPON_NOT_BETTER | คงตะกร้าและรหัส แสดงวิธีแก้และยอดขาดถ้ามี |

คงลำดับตรวจสินค้าเดิม ไม่พบ → ไม่เปิดขาย → KYC สินค้า → stock → เงื่อนไขราคา/โปร → funds ตอบ error envelope เดิม หากรหัสไม่ถึงเวลาเริ่มหรือถูกพักให้ใช้ COUPON_INVALID

## FE และเกณฑ์ตรวจรับ

- Catalog แสดงป้ายโปรที่เผยแพร่และข้อความเงื่อนไข ห้ามแสดงราคาเฉพาะบุคคลจากการคำนวณใน browser
- [CartDrawer](../apps/web/src/components/CartDrawer.tsx) เพิ่มกรอกรหัส ใช้/ลบ และคำอธิบายสิทธิ์ แก้จำนวนให้ยกเลิก quote เก่า ทิ้งคำตอบที่กลับมาช้า [CheckoutReview](../apps/web/src/components/CheckoutReview.tsx) แสดงราคาเดิม ส่วนลดรายบรรทัด ยอดจ่าย แต้มคาดการณ์ เวลาหมดอายุ ปิดปุ่มระหว่างโหลดหรือราคาเปลี่ยน
- [PurchaseAttempts](../apps/web/src/lib/purchase-attempts.ts) และ [AppContext](../apps/web/src/contexts/AppContext.tsx) จำ payload พร้อม checkoutId ต่อบัญชีข้าม reload เมื่อผลไม่แน่ชัดให้ตรวจ ID เดิมและ retry payload เดิม ห้ามทิ้งคำขอเพราะ quote หมดอายุหรือสร้าง ID ใหม่โดยอัตโนมัติ
- Orders และ OrderDetailModal แสดงยอดเดิม ส่วนลด ยอดจ่าย จาก snapshot และแต้มจริงจาก sales หลังปิดออเดอร์ แยกแถวสินค้ากับสรุปออเดอร์ ข้อมูลก่อนเปิดใช้ fallback เป็นยอดเดิม ทดสอบราคาตรงกันกับ Wallet และข้อความแจ้งเตือน
- ทดสอบ overlap ประเภทคู่, รายชิ้นยกเว้นหมวด, เวลา start/end, วันสมัคร, first order แข่งสองช่องทาง, กรอกโค้ดซ้ำคนละตัวพิมพ์, การปัดเศษเมื่อสลับลำดับ, โควตาสุดท้าย, ตะกร้าฟรี, KYC ล่ม, เปลี่ยนโปรหลัง quote และ replay ข้ามวันประเมินระดับ
