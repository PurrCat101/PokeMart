# PokéMart API Automation Lab

โปรเจ็กต์ฝึก API และ UI testing ด้วย Playwright + TypeScript บนร้านค้า PokéMart จำลอง: เว็บ Next.js, public BFF, internal API, MySQL, KYC, payment และ shipping mock ข้อมูล Pokémon/item เป็น snapshot ในฐานข้อมูล จึงเริ่มระบบและทดสอบซ้ำได้โดยไม่ต้องเรียก PokéAPI

## สถาปัตยกรรม

![PokéMart system architecture: Browser และ Playwright เรียกผ่าน BFF ไปยัง PokéMart API, MySQL, KYC, worker, RabbitMQ และ mock ต่างๆ](specs/images/PokMart-System-Architecture.png)

[เปิดบอร์ด Drawdy เพื่อดูและแก้ไขแผนภาพทั้ง 4 ภาพ](https://drawdy.io/?canvas=6b0ef2f7032bb0c1ecaa0061)

| ภาพ | ขอบเขต |
|---|---|
| [01 System Architecture](specs/images/PokMart-System-Architecture.png) | ระบบปัจจุบัน บริการใน Docker พอร์ต และเครื่องมือ |
| [02 Target System](specs/images/PokMart-Target-System.png) | แผนพัฒนาตามสเปก 15–20 แยกหน้าร้าน หลังบ้าน และงานตามรอบ |
| [03 Business Architecture](specs/images/PokMart-Business-Architecture.png) | ขั้นตอนที่เสนอสำหรับการซื้อ ยืนยันรับ เคลม คืนเงิน และประเมินสมาชิก |
| [04 Testing Architecture](specs/images/PokMart-Testing-Architecture.png) | ชุดทดสอบปัจจุบัน Playwright, WireMock, Toxiproxy และ Allure |

| Service | URL (local) | หน้าที่ |
|---|---|---|
| Web | `http://localhost:4003` | Next.js: catalog (`/`), bag/checkout, wallet, ประวัติคำสั่งซื้อและสถานะจัดส่ง (`/orders`) รันแยกด้วย `npm run dev` |
| BFF | `http://localhost:4001` | Public API ที่ client เรียก แปลง response เป็น public DTO |
| PokéMart API | `http://localhost:4000` | Internal API: business rules และข้อมูล |
| KYC API | `http://localhost:4005` | ตรวจ KYC level 0/1/2 ก่อนขายสินค้า มี test-only routes |
| Payment Mock | `http://localhost:4004` | Stripe-style PaymentIntent และ payment method สำหรับ wallet top-up (บัตรทดสอบของ lab อยู่ใน [specs/11](specs/11-payment-integration.md)) |
| Shipping Mock | `http://localhost:4002` | จำลอง shipping provider ภายนอก |
| Shipping Worker | container | อ่านคิว `shipments` (ทั้ง Pokémon และ item) ยิง provider และ sync delivery status |
| Notification Service | `http://localhost:4006` | Outbox relay (MySQL → RabbitMQ) และ inbox consumer (RabbitMQ → inbox, provider) โหมด `hardened` เป็นค่าเริ่มต้น ([`specs/13-notifications.md`](specs/13-notifications.md)) |
| Notification Provider Mock | `http://localhost:4007` | ปลายทางการส่งข้อความจำลอง นับทุก send จริง มี `/__test/*` สำหรับเทสเท่านั้น |
| RabbitMQ | `localhost:5672` (จัดการ `http://localhost:15672`, guest/guest) | Broker, exchange `pokemart.events`, คิว `notifications.inbox` และ `notifications.dlq` |
| WireMock | `http://localhost:8080` | จำลอง public API สำหรับ contract tests |
| Scalar | `http://localhost:8081` | เปิดดู OpenAPI ของทุก service |
| Grafana (ทางเลือก) | `http://localhost:4300` | `make observe`: metric, log และค้น request ID ข้าม BFF → API |
| MySQL | `localhost:4306` | catalog, wallet, inventory, purchases, shipments |

ทั้ง Pokémon และ item ที่ซื้อจะถูกจัดส่ง: ทุกคำสั่งซื้อมี shipment และแสดงสถานะ/tracking number ในหน้า Orders

### การแจ้งเตือน (notification lab)

เหตุการณ์ในร้าน (สั่งซื้อ, shipment เปลี่ยนสถานะ, เติมเงิน) ถูกเขียนลง `outbox_events` ในทรานแซกชันเดียวกับการเปลี่ยนข้อมูล แล้วส่งต่อไป RabbitMQ และไปถึง inbox ของผู้ใช้ (กระดิ่งบนหน้าเว็บ) และ provider จำลอง lab นี้ทำให้ปัญหา notification storm เกิดซ้ำได้ในเทส และแสดงวิธีแก้ที่ใช้ในระบบจริง รายละเอียดอยู่ใน [`specs/13-notifications.md`](specs/13-notifications.md)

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

เปิดดูข้อความในกระดิ่งที่ `http://localhost:4003` หลังซื้อของ และดูจำนวนที่ provider รับจริงที่ `http://localhost:4007/__test/stats`

## โครงสร้างโค้ด

```mermaid
flowchart LR
  subgraph Web["apps/web"]
    Wallet["app/wallet: TopUp แยกเป็นขั้น<br/>useTopUpSubmission ส่งเงิน<br/>useTopUpRecovery ติดตามสถานะ"]
    Claims["components/claims<br/>components/Resource"]
    Lib["lib: purchase-attempts, safe-storage, payment-outcome"]
  end
  subgraph BFF["apps/bff"]
    Contracts["contracts/: validation และ mapper แยกตามกลุ่ม API"]
  end
  subgraph API["apps/pokemart-api"]
    Routes["*-routes"] --> Service["purchase-service<br/>คุม transaction"] --> Repo["purchase-repository<br/>SQL"]
    Auth["auth/: routes, session, password, token"]
    Infra["db (pool), logger, http-support"]
  end
  Web --> BFF --> API
```

| ไฟล์ | หน้าที่ |
|---|---|
| `apps/pokemart-api/src/purchase-service.ts` | กติกาการซื้อและขอบเขต transaction รับ `pool` จากภายนอก จึงทดสอบด้วยตัวจำลองได้ |
| `apps/pokemart-api/src/purchase-repository.ts` | SQL ของการซื้อ ทุกฟังก์ชันรับ connection ที่จะใช้ |
| `apps/pokemart-api/src/auth/` | `routes`, `session` (SQL และ refresh rotation), `password`, `token` |
| `apps/pokemart-api/src/db.ts`, `logger.ts`, `http-support.ts` | pool, log และ helper ของ HTTP แยกจากกัน |
| `apps/bff/src/contracts.ts` | re-export จาก `contracts/` |

## เริ่มต้นใช้งาน

**ต้องมี:** Node.js 22, Docker Desktop (มี `docker compose`) และ GNU Make

หมายเหตุ:

- `make up` build image ด้วย `docker build` ก่อน แล้วค่อยเปิด stack (ดู `Makefile`)
- เรียก `make` จาก **PowerShell** ไม่ใช่ Git Bash: `make` ของ Git Bash ตั้ง `HOME` เป็น `/home/<ชื่อ>` ทำให้ Docker หา plugin `docker compose` ไม่เจอ (`unknown command: docker compose`)

```text
# เปิด Docker Desktop ให้ทำงานอยู่ก่อน
copy .env.example .env      # macOS/Linux: cp .env.example .env  (MYSQL_HOST_PORT=4306 ต้องตรงกับ tests/configs/.env.test)
npm ci
npm run build
make up
```

`make up` build image แล้วรอจน BFF พร้อม service `liquibase` สร้าง schema และ seed ให้เอง (รันซ้ำได้) ตรวจสถานะ:

```text
make ps
curl http://localhost:4001/ready
```

> `make up` build image จากซอร์สปัจจุบันและสร้าง container ของ service ที่มาจาก repo นี้ใหม่ จึงรันซ้ำหลังแก้โค้ดได้เลย

> ค่าใน `.env.example` ใช้ใน local เท่านั้น ห้ามใช้กับ shared/production หรือ commit `.env`

### ลำดับการเริ่มระบบ

ลำดับต่อไปนี้ใช้สำหรับการเริ่มระบบครั้งแรกและการรันทดสอบซ้ำ โดยแต่ละขั้นตอนมีรายละเอียดดังตารางด้านล่าง

| ลำดับ | คำสั่ง | รายละเอียด | การรันซ้ำ |
|---|---|---|---|
| 1 | เปิด Docker Desktop | ให้ Docker engine ทำงาน | ไม่จำเป็นหากเปิดอยู่แล้ว |
| 2 | `npm ci` และ `npm run build` | ติดตั้ง dependency และตรวจว่าโค้ด backend compile ผ่าน | รันใหม่เมื่อ dependency เปลี่ยน |
| 3 | `make up` | build image, เปิด core stack, รัน Liquibase (schema และ seed), รอจน `/ready` ตอบ `ok` | รันซ้ำได้กับ stack ที่เปิดอยู่ |
| 4 | `make observe` | เพิ่ม Grafana, Loki และ Prometheus ที่ `localhost:4300` | ไม่บังคับ ต้องทำก่อน `make test-observability` |
| 5 | `npm test` หรือ suite ที่ต้องการ | รัน test บน stack ที่เปิดอยู่ | รันซ้ำได้โดยไม่ต้อง down และ up ระหว่างรอบ |
| 6 | `make down` | ปิดทุกบริการ โดยไม่ลบข้อมูล | ใช้เมื่อเลิกใช้งาน |

- หากต้องการ reset ข้อมูลทั้งหมด ให้ใช้ `make fresh` (ลบ volume) แล้วเริ่มใหม่จากลำดับที่ 3
- `make test-all` ไม่เทียบเท่ากับ `npm test` เพราะดำเนินการ lint, build image, `make up`, `npm test` และ `make down` ในรอบเดียว การรันซ้ำจึงเป็นการเปิดและปิด stack ทุกรอบ หากต้องการรัน test ซ้ำหลายรอบ ให้ใช้ลำดับที่ 3 แล้วรัน `npm test` ตามลำดับที่ 5

### แยก Compose project สำหรับทดสอบ

บางเคสรีเซ็ตข้อมูลหรือหยุด RabbitMQ และ worker ถ้าไม่ต้องการให้กระทบ stack ที่ใช้อยู่ ให้เปิดอีกชุดด้วยชื่อ project และพอร์ตใหม่ ตัวอย่าง PowerShell:

```powershell
$env:COMPOSE_PROJECT_NAME='pmtest'
$env:MYSQL_HOST_PORT='14306'; $env:POKEMART_API_HOST_PORT='14000'; $env:BFF_HOST_PORT='14001'
$env:SHIPPING_MOCK_HOST_PORT='14002'; $env:PAYMENT_MOCK_HOST_PORT='14004'; $env:KYC_API_HOST_PORT='14005'
$env:NOTIFICATION_SERVICE_HOST_PORT='14006'; $env:NOTIFICATION_PROVIDER_HOST_PORT='14007'
$env:WIREMOCK_HOST_PORT='18080'; $env:API_REFERENCE_HOST_PORT='18081'; $env:GRAFANA_HOST_PORT='14300'
$env:RABBITMQ_HOST_PORT='25672'; $env:RABBITMQ_MANAGEMENT_HOST_PORT='25673'
# เว็บอยู่พอร์ต 14003 จึงต้องอนุญาต origin นี้ที่ BFF
$env:AUTH_ALLOWED_ORIGINS='http://localhost:14003,http://localhost:14001'
make up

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

รัน shipping ด้วย `make test-shipping` ซึ่งหยุดและเปิด worker ของชุดนั้นให้ เลิกใช้แล้วลบทั้งชุดด้วย `docker compose down -v` ใน terminal ที่ยังตั้ง `COMPOSE_PROJECT_NAME='pmtest'` อยู่

### เว็บแอป

เว็บไม่อยู่ใน Compose เปิด terminal ใหม่แล้วรัน:

```text
npm run dev
```

เปิด `http://localhost:4003` (เรียก BFF ผ่าน Next.js rewrite ไปที่ `http://localhost:4001` เปลี่ยนด้วย `NEXT_PUBLIC_BFF_URL` หรือ `BFF_INTERNAL_URL` ใน `apps/web/.env.local`) รายละเอียดและ `data-testid` ดู [specs/09-frontend.md](specs/09-frontend.md) Playwright เปิดเว็บให้เองตอนรัน UI tests; ถ้าเว็บเปิดอยู่แล้วให้ตั้ง `WEB_BASE_URL`

### บัญชีทดลอง

| Email | Password | ใช้สำหรับ |
|---|---|---|
| `lab-user-001@example.test` | `PokeMartLab!2026` | ทดลองเว็บและ API (KYC level 1) |
| `lab-marketing-001@example.test` | `PokeMartLab!2026` | Back Office บทบาท MARKETING |
| `lab-admin-001@example.test` | `PokeMartLab!2026` | Back Office บทบาท ADMIN |

มีบัญชี `lab-kyc-<key>@example.test` ให้ 1 บัญชีต่อ 1 test case KYC (password เดียวกัน) ดูรายการและ level/status ที่ [tests/support/data/kycUsers.ts](tests/support/data/kycUsers.ts) เป็นข้อมูลสาธิตสำหรับ local เท่านั้น รายการบัญชีทั้งหมดอยู่ที่ [docs/test-users.md](docs/test-users.md) (รวมบัญชี Back Office `lab-marketing-001` และ `lab-admin-001` สำหรับตั้งค่าคูปองที่ `/admin/promotions`)

### Back Office (`/admin`)

หน้าสำหรับทีมงาน อยู่ในเว็บแอปเดียวกัน แยกจาก Settings เข้าได้จากเมนูบัญชี (**Back office**, เห็นเฉพาะ staff) หรือเปิด `http://localhost:4003/admin/promotions` ตรง ๆ หลัง login ด้วยบัญชี `lab-marketing-001` หรือ `lab-admin-001`

| หน้า | งาน | MARKETING | ADMIN |
|---|---|---|---|
| `/admin/promotions` | สร้างและแก้ draft ของ campaign (AUTO, CODE, TIER) เลือก Include/Exclude จาก catalog แบบค้นหาได้ ตั้งเวลาเริ่ม/สิ้นสุด เผยแพร่ พัก และเปิดต่อ | ใช่ | ใช่ |
| `/admin/coupon-runs` | ดูรอบแจกคูปองและสั่ง Retry | ใช่ | ใช่ |
| `/admin/claims` | ตรวจเคลมและตัดสิน ([specs/20](specs/20-receipt-claims-refunds.md)) | ไม่เห็น | ใช่ |

ลูกค้าทั่วไปเปิด `/admin` แล้วได้หน้า "No access" เมนูที่เห็นขึ้นกับ role แต่การตรวจสิทธิ์จริงอยู่ที่ BFF ทุกคำขอ `/api/admin/*` รายละเอียดและสถานะการพัฒนาอยู่ที่ [specs/18-back-office.md](specs/18-back-office.md) ส่วนที่ยังไม่ได้ทำ ได้แก่ `/admin/coupon-plans` และ `/admin/membership`

ลอง login (PowerShell):

```powershell
$login = Invoke-RestMethod -Method Post http://localhost:4001/api/auth/login -ContentType 'application/json' -Body '{"email":"lab-user-001@example.test","password":"PokeMartLab!2026"}'
Invoke-RestMethod http://localhost:4001/api/wallet -Headers @{ Authorization = "Bearer $($login.accessToken)" }
```

Login คืน JWT อายุ 15 นาที และ refresh cookie (ดู [specs/14-auth-sessions.md](specs/14-auth-sessions.md)) ส่งเป็น `Authorization: Bearer <accessToken>` สำหรับ wallet, orders และการซื้อ (catalog อ่านได้โดยไม่ต้อง login) ไม่มี signup/reset password

## รันทดสอบ

คู่มือการทดสอบฉบับเต็ม ครอบคลุมทุกคำสั่งและทุกเทส พร้อมสิ่งที่แต่ละเทสตรวจ อยู่ที่ [docs/test-guide.md](docs/test-guide.md)

| Command | ตรวจสอบอะไร | ต้องมี |
|---|---|---|
| `npm run test:mocked` | WireMock contract (ไม่ทดสอบ logic จริงของ BFF) | WireMock |
| `npm run test:api` | Public API validation กับ BFF จริง | stack |
| `npm run test:pokeapi` | Internal API แยกตาม endpoint | stack |
| `npm run test:purchase-retry` | UI: retry ด้วย `checkoutId` เดิมและ replay (stub ที่ `/api/checkouts`) | stack |
| `npm run test:e2e` | User journeys ผ่าน BFF ถึง MySQL | stack |
| `npm run test:shipping` | Shipment: resilience, batch worker, idempotency, delivery lifecycle, shipment ต่อ line ของ checkout (ใช้ `make test-shipping` ซึ่งหยุด `shipping-worker` ระหว่างรันแล้วเปิดคืนให้ เพราะ worker ตัวจริงกวาดตารางเดียวกับ worker ในเทสและทำให้บางเคสแกว่ง) | stack |
| `npm run test:kyc` | KYC levels, สถานะตรวจสอบ และฟอร์มยืนยันตัวตน (API + UI) | stack |
| `npm run test:items` | ประวัติคำสั่งซื้อ item, shipment ของ item และหน้า Orders (API + UI) | stack |
| `npm run test:ui` | Web UI: login, purchase flow, ซื้อตะกร้าหลายรายการแบบ atomic, shipping resilience | stack |
| `npm run test:payment` | Payment, wallet ledger, promotion/coupon (รวมเคสโจมตีคูปองใน `coupon-abuse.spec.ts`), catalog options ของ Back Office, ใบเสร็จและเคลม | stack |
| `npm run test:ui` (ไฟล์ `ui/back-office.spec.ts`) | Back Office UI เคส BO-001 ถึง BO-006: สิทธิ์ตาม role, multi-select Include/Exclude, date picker | stack, เว็บ |
| `npm run test:notifications` | ทดสอบระบบแจ้งเตือน (notification lab) ตั้งแต่ข้อความถูกบันทึกในฐานข้อมูล ส่งผ่าน RabbitMQ ไปถึง inbox และ provider พร้อมกรณีผิดพลาดหกกรณี ได้แก่ การส่งซ้ำจาก timeout, consumer หยุดกลางคัน, broker ล่ม, ข้อความเสียที่ประมวลผลไม่ได้, การหมดอายุตาม TTL และการรวมข้อความสถานะเดียวกันให้เหลือรายการล่าสุด รวมถึงกระดิ่งแจ้งเตือนบนหน้าเว็บ | stack; เว็บใช้ `WEB_BASE_URL` หรือ dev server |

คำอธิบายศัพท์ในตารางด้านบน: outbox คือตารางในฐานข้อมูลที่เก็บข้อความที่ต้องส่ง inbox คือรายการแจ้งเตือนที่ผู้ใช้เห็นบนเว็บ provider คือบริการภายนอกที่รับข้อความไปส่งต่อ ส่วน ambiguous timeout หมายถึงกรณีที่ข้อความถึงปลายทางแล้วแต่ผู้ส่งไม่ได้รับคำตอบ จึงส่งซ้ำ poison message คือข้อความที่ประมวลผลไม่ได้ซ้ำแล้วซ้ำอีก TTL คืออายุสูงสุดของข้อความ และ coalescing คือการรวมข้อความที่เกี่ยวกับสิ่งเดียวกันให้เหลือเฉพาะสถานะล่าสุด

| `npm run test:observability` | `/metrics`, ค้น request ID ใน Loki, log ไม่มี token หลุด (ส่วน log ต้อง `make observe` ถ้าไม่เปิดจะถูกข้าม) | stack |
| `npm test` | ทุก project | stack |

`make test-all` ดำเนินการ lint, build, `make up`, `npm test` และ `make down` ตามลำดับ โดย `make down` ทำงานเสมอแม้ test fail เปิดรายงาน Playwright ล่าสุดด้วย `make report` หรือ `npm run test:report`

**เปิด Allure ด้วย `make allure report`** คำสั่งนี้สร้างรายงานถ้ามีผลใหม่ หรือเปิดรายงานเดิมได้โดยไม่ต้องเปิด Docker ใช้ Java 21 และกด Ctrl+C เพื่อปิดเซิร์ฟเวอร์ ตัวอย่างเก็บผลครั้งแรกหลังเปิด Lab แล้ว

```sh
make test-payment QA_ALLURE=1
make allure report
```

ใช้ `make allure generate` เพื่อสร้างไฟล์อย่างเดียว ดู [คู่มือ Allure และ Network](docs/test-guide.md#payment-network-and-allure) สำหรับการรวมผลหลายชุดและดูแนวโน้ม

- WireMock pass ไม่ได้พิสูจน์ว่า BFF หรือฐานข้อมูลจริงถูกต้อง ใช้ดูเฉพาะ contract
- โครงสร้างไฟล์: `mocked-bff/` (WireMock), `pokemon/` `purchases/` `items/` (BFF), `PokeAPI/<endpoint>/` (internal API), `e2e/`, `shipping/`, `kyc/`, `ui*/` ดู [Playwright structure.md](Playwright%20structure.md)
- real-system tests เขียนข้อมูลใน MySQL: ก่อนแต่ละเคส fixture จะรีเซ็ต wallet และ listing ของ `REAL_USER_ID`/`REAL_POKEMON_ID` และลบ inventory row ของคู่นั้น ต้องใช้ database/user สำหรับทดสอบเท่านั้น

### เลือก environment

`TEST_ENV` เลือก URL และ test data จาก `tests/configs/.env.<env>` ค่าเริ่มต้นคือ `test` (ตัวเลือกอื่น `sit`, `stg`):

```text
TEST_ENV=sit npm run test:api          # macOS/Linux
$env:TEST_ENV='sit'; npm run test:api  # PowerShell
```

ใส่ค่า SIT/STG จริงใน `tests/configs/.env.sit` / `.env.stg` (ห้ามใส่ credentials จริงลง Git) นอก `test` ต้องกำหนด `MYSQL_HOST`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` ให้ชัดเจน และห้ามชี้ไป production `MYSQL_HOST_PORT` ใน `.env` (port บน host) ต้องตรงกับ `MYSQL_PORT` ใน `tests/configs/.env.*`

## คำสั่งที่ใช้บ่อย

| คำสั่ง | ทำอะไร |
|---|---|
| `make up` / `make down` | เปิด / ปิดทุกอย่าง (`down` ไม่ลบข้อมูล และปิด Grafana ด้วย) |
| `make observe` | เปิดทุกอย่างพร้อม Grafana |
| `make ps` / `make logs` | ดูสถานะ / logs (`Ctrl+C` หยุดดู logs ไม่หยุด container) |
| `make db-migrate` / `make db-status` | รัน / ดู Liquibase changeset ที่ค้างอยู่ |
| `make fresh` | **ลบข้อมูล local ทั้งหมด** แล้วเริ่มใหม่ |
| `make db-reset` | **ลบฐานข้อมูล** แล้วสร้างใหม่ด้วย Liquibase |
| `make test-shipping` | รันชุด shipping โดยหยุด `shipping-worker` ระหว่างรัน แล้วเปิดคืนแม้เทสไม่ผ่าน |
| `make test-notifications` | รันชุด notification lab ในโหมด `hardened` (ควรเขียวทั้งหมด) |
| `make notifications-reset` | ล้าง inbox และ delivery attempts ของทุก user (badge บนกระดิ่งสะสมจากการซื้อและการรัน test) |
| `make test-notifications-naive` | รันชุดเดียวกันกับ consumer แบบ `naive` ชั่วคราว NOI-002 ถึง NOI-008 **ควรแดง** (นี่คือ lab) แล้วกลับเป็น `hardened` |
| `make help` | แสดงทุก target |

GitHub Actions (`.github/workflows/ci.yml`) รันทุก PR: typecheck, lint, unit test, ตรวจ formatting ของไฟล์ที่เปลี่ยน, `test:mocked`, ชุดที่ใช้ stack จริง, Observability, session 31 นาที และการสร้าง/อัปเกรดฐานข้อมูล สรุปของแต่ละรอบ Playwright แยกจำนวน failed และ skipped ไว้ในหน้า job summary

`make fresh` และ `make db-reset` ห้ามใช้กับ SIT/shared/production ห้ามใช้ `docker compose down` เปล่าๆ เพราะไม่หยุด service ของ profile `observability` ถ้าเห็น `ssh: handshake failed: EOF` ตอน `make down` ให้รันซ้ำ

## Purchase request และ retry

Client สร้าง UUID `purchaseId` เองและส่งใน JSON body (ไม่ใช้ `Idempotency-Key` header) ใช้กับ `POST /api/purchases` (ส่ง `pokemonId` สำหรับ Pokémon หรือ `itemId` สำหรับ item อย่างใดอย่างหนึ่ง):

```json
{ "purchaseId": "00000000-0000-4000-8000-000000000001", "pokemonId": 1, "quantity": 1 }
```

- ล้มเหลวก่อน commit: ไม่มีการจอง ID retry ด้วย ID เดิมได้
- commit แล้ว: ส่ง ID เดิมซ้ำได้ `409 PURCHASE_DUPLICATE` (ทั้ง Pokémon และ item) โดยไม่หัก wallet/stock ซ้ำ
- ไม่แน่ใจว่า commit หรือยัง: ตรวจ `GET /api/purchases/{purchaseId}` ก่อน retry
- สถานะจัดส่ง: `GET /api/purchases/{id}/shipment` (ใช้ได้กับทั้ง Pokémon และ item)
- ประวัติ: `GET /api/purchases` รวมทั้งสองประเภท กรองด้วย `?kind=POKEMON` หรือ `?kind=ITEM` ได้

### ซื้อทั้งตะกร้า (`POST /api/checkouts`)

ตะกร้าหนึ่งใบคือคำขอเดียว สำเร็จทั้งหมดหรือไม่สำเร็จเลย (หนึ่ง transaction) Client สร้าง UUID `checkoutId` เอง ใช้เป็น idempotency key และเลข order:

```json
{ "checkoutId": "00000000-0000-4000-8000-0000000000c1",
  "lines": [ { "pokemonId": 1, "quantity": 1 }, { "itemId": 4, "quantity": 2 } ] }
```

- `lines` มี 1–20 รายการ ไม่ส่ง `purchaseId` (server สร้างให้แต่ละ line และเก็บ purchase/shipment แยกต่อ line)
- ส่ง `checkoutId` เดิม + ตะกร้าเดิม (ลำดับ line ไม่สำคัญ): ได้ `201` เดิมกลับมา พร้อม header `Idempotent-Replayed: true` ไม่หักเงินซ้ำ
- `checkoutId` เดิมแต่ตะกร้าต่างหรือคนละ user: `409 CHECKOUT_ID_CONFLICT`
- ถูกปฏิเสธ: rollback ทั้งหมด id ใช้ซ้ำได้
- ลำดับตรวจทั้งตะกร้า: มีสินค้า 404 → ขายได้ 409 → KYC 403 → stock 409 → wallet เทียบยอดรวม 422
- `POST /api/purchases` (ซื้อ 1 รายการ) ยังใช้ `purchaseId` เหมือนเดิม

## ฐานข้อมูล

SQL อยู่ใน `database/schema/`, `database/seed/` และ `database/migrations/` โดย Liquibase เป็นผู้ apply ผ่าน `database/liquibase/db.changelog-master.yaml` (การเพิ่ม changeset และคำสั่ง `make db-*` ดู [database/README.md](database/README.md)) Seed มี Pokémon 1,025 ตัวและ item 2,222 รายการ พร้อมราคา stock และ KYC requirement จำลอง: Pokémon และ item ทั่วไปต้อง level 1, item ระดับ Master ต้อง level 2, level 0 และบัญชีที่รอตรวจสอบซื้อไม่ได้

![PokéMart database tables and entity relationships](database/schema/erd.svg)

DBML สำหรับ dbdiagram.io: [database/schema/pokemart.dbml](database/schema/pokemart.dbml)

### อัปเกรดฐานเดิมผ่าน changeset 008

ฐานที่ผ่าน `008-card-fingerprint` แล้วรัน `make db-migrate` ได้เลย ฐานที่เก่ากว่านั้นต้องรัน changelog เดิมให้ถึง 008 ก่อน โดยใช้ revision `531b44c` ใน worktree แยก ดูขั้นตอนและข้อควรระวังใน [database/README.md](database/README.md#baseline-v2) ให้ backup ก่อนทุกครั้ง

ตรวจเส้นทางสร้างฐานใหม่และอัปเกรดซ้ำได้ด้วย `bash scripts/verify-migrations.sh` สคริปต์ใช้ Compose project `pokemart-migration-check` ของตัวเอง และลบ volume ของ project นั้นเท่านั้น

## ปรับสถานะ shipment ตอนพัฒนา

เปลี่ยน delivery status ของ order (Pokémon หรือ item) ทันที โดยไม่ต้องรอ worker sync (ทุก 15 วินาที) ใช้ได้เฉพาะ local:

```text
npm run update-shipment-status -- <purchaseId> <status>
```

`status`: 1 = LABEL_CREATED, 2 = IN_TRANSIT, 3 = OUT_FOR_DELIVERY, 4 = DELIVERED, 5 = DELIVERY_FAILED ตัวอย่าง: `npm run update-shipment-status -- <purchaseId> 2`

คำสั่งนี้อัปเดตทั้ง shipping-mock (`http://localhost:4002`) และ `delivery_status` ในฐานข้อมูล (ตาราง `shipments` เก็บทั้ง Pokémon และ item order) shipping-mock บังคับลำดับสถานะ ต้องไล่ทีละขั้น (2 → 3 → 4) และ order ต้องผ่านการสร้าง label โดย worker ก่อน (สถานะอย่างน้อย `LABEL_CREATED`) ถึงจะอัปเดตได้ ถ้าเพิ่งรีเซ็ต shipping-mock order เก่าจะหาไม่เจอ

## เอกสารเพิ่มเติม

- Frontend: [specs/09-frontend.md](specs/09-frontend.md)
- OpenAPI: [BFF](specs/openapi.yaml), [internal API](specs/pokemart-openapi.yaml) (ดูทุก service ที่ Scalar `http://localhost:8081`)
- API behavior และ error contract: [specs/03-api-contract.md](specs/03-api-contract.md)
- แนวทางและการออกแบบ test: [specs/04-testing.md](specs/04-testing.md), [specs/08-test-design.md](specs/08-test-design.md)
- Shipping: [specs/10-shipping-integration.md](specs/10-shipping-integration.md)
- Payment top-up: [specs/11-payment-integration.md](specs/11-payment-integration.md)
- KYC: [specs/12-kyc.md](specs/12-kyc.md)
- Commerce (wallet ledger, membership, promotion/coupon, back office, เคลม): [specs/19-commerce-plan.md](specs/19-commerce-plan.md) เป็นจุดเริ่ม แล้วต่อด้วย [15](specs/15-wallet-ledger.md), [16](specs/16-membership-loyalty.md), [17](specs/17-promotion-coupon.md), [18](specs/18-back-office.md), [20](specs/20-receipt-claims-refunds.md)
- บัญชีทดลองทั้งหมด: [docs/test-users.md](docs/test-users.md)
- Database: [database/README.md](database/README.md)

ที่มาข้อมูล: [PokeAPI](https://pokeapi.co/) ตรวจสอบ license/attribution ก่อนนำ snapshot ไปเผยแพร่ต่อ

## Local quality checks

Run `make lint` (the same type checks and ESLint runs as CI) and `npm run test:unit` without the Docker stack.
Run `npm run build` for all services and `npm run build:web` for Next.js.
Use `npx prettier --write <path>` for individual files. The root format command rewrites all TypeScript sources.

### Checkout and payment upgrade

Use [baseline v2 or upgrade through change 008](database/README.md#baseline-v2) before starting the API. Deploy payment-mock with the API.
Existing cards from the in-memory mock need to be saved once more. Keep the mock's optional
`MOCK_CARD_KEY` stable across restarts. Only test cards are supported. Payment history in the mock remains in memory.

A pending checkout is stored in local storage by account and bag. Reopen the same bag and select
**Check and retry original order** to look up the order before sending its original quote and coupon again.
Clearing browser storage loses this reference. Check My orders before placing another order.
The pokeapi and UI projects cover concurrent requests and reload recovery with the running stack.
