# FinCopilot AI

**Trợ lý Tài chính Cá nhân & Chống lừa đảo cho người Việt** · Dự án dự thi **MoMo Tech Contest 2026** (Đội **THT** — Huy, Tân & Tài) 

FinCopilot AI giúp cá nhân và hộ gia đình tại Việt Nam kiểm chứng dấu hiệu lừa đảo trước khi bấm chuyển tiền, bóc tách chi phí thực ẩn sau hợp đồng vay và lập kế hoạch tài chính cá nhân có căn cứ toán học. Sản phẩm kết hợp hai chủ đề **Trợ lý AI (Trợ lý tài chính)** và **Chống lừa đảo**, kết nối chặt theo kiến trúc **Hybrid AI + Deterministic**.

> **English TL;DR:** **FinCopilot AI** is a personal finance & anti-scam defense platform (`Next.js 15` + `NestJS 11 / Fastify` + `PostgreSQL / Redis`) built on a **Hybrid AI + Deterministic** architecture. Deterministic rules (**FERS-v1**, VietQR/STIX 2.1 checks) and **`decimal.js` financial math** (IRR, Actual/365 APR/EAR, DTI, amortization schedules — verified by **1,457 automated tests**) lock down all risk verdicts and monetary calculations, while multimodal LLMs explain findings in plain Vietnamese.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/fincopilot-cover.webp" alt="FinCopilot AI Forensic & Loan Simulator Dashboard" width="100%" />
      <br /><sub><b>Forensic Triage & Loan X-Ray Workspace</b> (<a href="https://fincopilot-tht.me">Live App</a>)</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/fincopilot-radar.webp" alt="FinCopilot AI Risk Radar & Personalized Impact" width="100%" />
      <br /><sub><b>Verified Threat Radar & Cashflow Forecasting</b></sub>
    </td>
  </tr>
</table>

---

## Trải nghiệm trực tuyến cho Ban Giám khảo

- **Ứng dụng Live (HTTPS):** [`https://fincopilot-tht.me`](https://fincopilot-tht.me) *(hỗ trợ Desktop Warm Light / Obsidian Dark & Mobile PWA)*
- **Chế độ khách:** Dùng thử ngay từ trang chủ mà **không cần đăng nhập** (Giám định mẫu, Khảo sát vay, Đọc tin tổng quát).
- **Tài khoản dùng thử BGK:** Email **`demo@fincopilot.vn`** · Mật khẩu **`Demo@FinCopilot2026!`** *(có sẵn hồ sơ tài chính, Sổ vay, Mục tiêu, dự báo 6–24 tháng và 2 báo cáo Giám định mẫu)*.
- **Tài liệu nộp thi:** [Hướng dẫn sử dụng 1 trang A4 (PDF)](docs/submission/HuongDanSuDung_FinCopilotAI_A4.pdf) · [Slide thuyết trình 10 trang (PDF)](docs/submission/Slide_FinCopilotAI_MoMoTechContest2026.pdf)

| Màn hình | Chức năng chính |
| --- | --- |
| `/` | Đọc **FinCopilot tổng hợp hôm nay**, xem cảnh báo nổi bật và bấm 1 chạm chạy các mẫu Giám định (**Bẫy chuyển tiền QR lỗi 102**, **Hợp đồng lãi phẳng**, **Ví USDT lừa đảo**). |
| `/forensic` | Thẩm định đa phương thức (văn bản, ảnh chụp, mã VietQR, ví crypto, PDF tối đa 25 trang) theo khung **FERS-v1**, **Contract X-Ray** (`40,24% APR`), in đơn trình báo A05/tra soát A4 và xuất hồ sơ tình báo **STIX 2.1**. |
| `/survey` | **5 chế độ** trên một màn hình: *Vay & Đảo nợ* (Khảo sát vay 18 gói, Đổi khoản vay / Đảo nợ, Tự nhập so sánh) và *Tích lũy & Mục tiêu* (Đầu tư/tích lũy, Lập kế hoạch mục tiêu). Hỗ trợ liên kết thẳng từ báo cáo hợp đồng qua `?auditId=` hoặc `?mode=`. |
| `/profile` | Quản lý Sức khỏe tài chính, **Sổ vay**, **Sổ mục tiêu**, dự phóng dư nợ & tích lũy **6 / 12 / 24 tháng**, và kiểm soát quyền riêng tư trí nhớ AI. |
| `/radar` | Đọc tin tức số liệu thị trường, kích hoạt **Phân tích tác động tổng quát** hoặc **Cá nhân hóa theo hồ sơ** (chỉ bật khi người dùng cho phép), và theo dõi cảnh báo đã qua kiểm duyệt. |
| `/admin` | Khu vực quản trị viên (RBAC): thu thập RSS/web, đề xuất điều chỉnh biểu lãi suất từ nguồn công bố và duyệt bằng chứng cảnh báo trước khi công bố. |

---

## Kiến trúc hệ thống (Hybrid AI + Deterministic)

![Sơ đồ kiến trúc 4 tầng FinCopilot AI](docs/submission/assets/architecture-stack-diagram.png)

> **Nguyên tắc thiết kế cốt lõi:** Mô hình AI làm nhiệm vụ đọc hiểu ngữ cảnh đa phương thức và giải thích bằng tiếng Việt tự nhiên; **quy tắc tất định (`FERS-v1`)** giữ chặt mọi kết luận rủi ro cao và **thư viện `decimal.js`** chịu trách nhiệm toàn bộ phép tính tiền tệ — mô hình không tự tính nhẩm và không được phép tự hạ mức rủi ro của ca vi phạm quy tắc cứng.

| Tầng | Công nghệ & Vị trí | Vai trò chính |
| --- | --- | --- |
| Web & PWA | Next.js 15, React 19, Tailwind CSS v4, TanStack Query, Recharts (`apps/web`) | Giao diện hai chủ đề Light/Dark, đồng bộ PWA 4 tab di động, chụp ảnh camera, render biểu đồ dòng tiền & in ấn A4 sạch. |
| API & Lõi tất định | NestJS 11, Fastify, `unpdf`, `@napi-rs/canvas`, `sharp`, `zxing-wasm` (`apps/api`) | Giải mã QR đa định dạng, tách PDF tối đa 25 trang, áp dụng bộ quy tắc VN-AIS / GASA / Điều 468 BLDS 2015, che PII & zero-fill tệp gốc trong RAM. |
| Hợp đồng dữ liệu | Zod Schema (`packages/shared-types`) | Khóa kiểu đầu vào/ra chặt chẽ giữa Web, API và Structured Output từ AI Gateway. |
| Toán tài chính | `decimal.js` (`packages/financial-math`) | Bộ giải IRR (Newton-Raphson + Bisection), tính **APR / EAR Actual/365**, **DTI**, lịch trả nợ bậc thang/ân hạn, điểm hòa vốn Đảo nợ và dự phóng tích lũy. |
| Dữ liệu & Hạ tầng | PostgreSQL 16 (Prisma 6 · **23** migration), Redis 7, BullMQ, Docker, Caddy TLS | Lưu hồ sơ, catalog **38 sản phẩm / 18 gói vay**, hàng chờ cào nguồn & embedding, bảo vệ proxy SSE 25 MB tại `https://fincopilot-tht.me`. |

<details>
<summary>Cấu trúc thư mục mã nguồn trong repository</summary>

| Thư mục / Tệp | Nội dung |
| --- | --- |
| `apps/web`, `apps/api` | Ứng dụng Frontend Next.js 15 và Backend NestJS/Fastify kèm 23 Prisma migration và seed |
| `packages/financial-math`, `packages/shared-types` | Lõi tính toán tài chính chính xác cao (`decimal.js`) và bộ schema dùng chung (`zod`) |
| `config/` | Nguồn thu thập tin/cảnh báo (`sources.yaml`), snapshot **38** sản phẩm (`loan-rate-snapshot.json`), và cấu hình tuyến AI (`ai-routing.yaml`) |
| `deploy/oci/` | Runbook Oracle Cloud, `Caddyfile`, script dựng tường lửa/swap Ubuntu và sao lưu PostgreSQL (`backup-postgres.sh`) |
| `docs/` | [Mục lục tài liệu](docs/README.md), [Kiến trúc & ERD](docs/specs/03_TechStack_KienTruc_ERD.md), [API & ca mẫu](docs/specs/05_Agent_Coding_Spec.md), và [Hồ sơ dự thi](docs/submission/) |
| `scripts/` | Công cụ cào biểu lãi, parser ngân hàng (`scripts/bank-parsers/`), kiểm tra env production và xuất 2 PDF dự thi (`export-submission-pdfs.mjs`) |
| `tests/` | Kiểm thử E2E Playwright (`tests/e2e/`) và kiểm thử bảo mật (`tests/ai-e2e/`) |

</details>

---

## Hướng dẫn chạy cục bộ & Triển khai Production

### 1. Chạy trên máy cục bộ (Local Development)

Yêu cầu: **Node.js ≥ 24**, **pnpm 10.33.2**, và **Docker Compose v2** (chạy PostgreSQL 16 + Redis 7).

```powershell
git clone https://github.com/XLaiHuy/AI-DSF.git
cd AI-DSF
corepack enable
Copy-Item .env.example .env   # Đặt JWT_SECRET riêng; có thể để trống key AI/OAuth để chạy luồng tất định
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm --filter api exec prisma migrate deploy
pnpm build
pnpm db:seed
pnpm dev
```

- Mở giao diện Web tại **`http://localhost:3000`**; kiểm tra trạng thái API tại **`http://localhost:4000/api/v1/health`**.
- Lệnh `pnpm db:seed` an toàn khi chạy lại nhiều lần (tạo dữ liệu tham chiếu, tài khoản quản trị `admin@fincopilot.vn` và tài khoản BGK `demo@fincopilot.vn` trên môi trường local/dev).
- Nếu cần chạy từ bản build production cục bộ, khởi động riêng `pnpm --filter api start` và `pnpm --filter web start` ở 2 cửa sổ terminal. *(Lưu ý trên Windows: chạy Vitest và `pnpm build` tuần tự để tránh khóa file native Prisma; sau khi chạy `pnpm test:e2e`, xóa biến `API_PORT` khỏi shell và chạy lại `pnpm --filter web build` trước khi mở web local).*

### 2. Triển khai Production (Docker Compose + HTTPS)

Repository đi kèm bộ cấu hình chạy production cho VPS Ubuntu 24.04 (hoặc Railway/Render via [Dockerfile.api](Dockerfile.api) và [Dockerfile.web](Dockerfile.web)). Chi tiết từng bước xem tại [Runbook OCI](deploy/oci/README.md) và [Checklist Go-Live](docs/GO_LIVE_CHECKLIST.md).

1. Sao chép `.env.example` thành `.env`, điền `APP_BASE_URL` (origin HTTPS), đặt secret riêng cho `JWT_SECRET`, `THREAT_FINGERPRINT_SECRET`, `POSTGRES_PASSWORD`, `PROD_DATABASE_URL`, và `ADMIN_SEED_PASSWORD`.
2. Bảo mật seed demo trên production: chỉ seed tài khoản demo khi đặt rõ `SEED_DEMO_JUDGE=true` kèm `DEMO_JUDGE_PASSWORD` tùy chỉnh (chạy một lần rồi tắt lại `false`).
3. Khởi tạo schema & dữ liệu an toàn (`RUN_MIGRATIONS_ON_START=true` chỉ cho container khởi tạo đầu tiên, sau đó giữ `false`):

```bash
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up -d --build --wait
docker compose -f docker-compose.prod.yml ps
node scripts/check-production-env.mjs
```

---

## Kết quả kiểm chứng kỹ thuật

Tổng cộng **1.457 ca kiểm thử tự động** *(+ 1 bài tích hợp Postgres/Redis opt-in)* đều đạt trên nhánh `dev`:

| Cổng kiểm tra | Kết quả đo thực tế | Lệnh xác minh |
| --- | --- | --- |
| Toán tài chính (`@fincopilot/financial-math`) | **89 / 89** test đạt · **100 / 100** ca benchmark công thức | `pnpm --filter @fincopilot/financial-math test` |
| Bộ đọc biểu lãi ngân hàng | **15 / 15** parser test đạt | `node --test scripts/bank-parsers/*.test.mjs` |
| Backend API & Benchmark FERS-v1 | **1.171** ca mặc định đạt (gồm **101** kịch bản FERS-v1 tất định & **80** kịch bản kiểm thử lừa đảo cho vay giả lập) · 1 ca tích hợp `RUN_LOAN_RATE_INTEGRATION` bỏ qua khi chạy offline | `pnpm --filter api exec vitest run src --pool=threads --maxWorkers=4 --testTimeout=15000` |
| Kiểm thử trình duyệt Playwright | **177 / 177** ca E2E đạt ở 320px, 360px, 390px và 1280px (kèm xuất PDF Dark/Light & kiểm tra tương phản `>= 4.5:1`) | `pnpm test:e2e -- --workers=2` |
| Kiểm thử bảo mật (Security Smoke) | **5 / 5** ca kiểm tra header bảo mật & phân quyền đạt | `pnpm test:ai-e2e` |
| Chất lượng mã & Build | TypeScript (`tsc --noEmit`), ESLint và production build sạch cho cả `api` và `web` | `pnpm lint` và `pnpm build` |

---

## Khai báo theo thể lệ MoMo Tech Contest (Điều 12 & Điều 28)

Các khai báo dưới đây đối chiếu đầy đủ [Thể lệ chính thức MoMo Tech Contest 2026](https://techday.momo.vn/assets/docs/the-le-cuoc-thi.pdf).

### 1. Tài sản có sẵn · Điều 12.5 & Điều 28.1

Đội THT tự phát triển mã nguồn ứng dụng, giao diện FinCopilot AI, bộ quy tắc giám định FERS-v1, hệ thống prompt có cấu trúc và thư viện tính toán dòng tiền `decimal.js`. Các tài sản tham chiếu công khai và nền tảng thiết kế có sẵn được sử dụng gồm:

| Tài sản có sẵn / Tham chiếu | Phần ứng dụng trong FinCopilot AI |
| --- | --- |
| Danh mục 24 hình thức lừa đảo của Cục An toàn thông tin (VN-AIS) | Hệ thống mã nhóm `VN-AIS-01` đến `VN-AIS-24` gắn trên mỗi nhận định của FERS-v1. |
| Phân loại lừa đảo Global Anti-Scam Alliance (GASA) | Nhãn phân loại quốc tế đối chiếu song song trong báo cáo và Bảng tin. |
| Chuẩn OASIS STIX 2.1 | Cấu trúc dữ liệu xuất hồ sơ tình báo mối đe dọa đã che thông tin cá nhân ([Đặc tả](https://docs.oasis-open.org/cti/stix/v2.1/os/stix-v2.1-os.html)). |
| Thang NATO Admiralty & khung NIST RMF / ISO 31000 / SIMO | Hệ thống đánh giá độ tin cậy nguồn chứng cứ `A1–D4` rút gọn và quy trình quản trị rủi ro. |
| `shadcn/ui`, Lucide Icons, `@fontsource/*` | Bộ thành phần UI cơ sở, bộ biểu tượng (Lucide chuẩn ISC / kế thừa Feather MIT) và font giấy phép SIL OFL 1.1. |
| `caru-ini/stack-diagram` | Công cụ vẽ sơ đồ kiến trúc 4 tầng kèm logo thương hiệu ([GitHub](https://github.com/caru-ini/stack-diagram), giấy phép **MIT**, font SIL OFL 1.1). |

### 2. Công cụ, Mô hình AI & API tích hợp · Điều 28.4

Sản phẩm sử dụng kiến trúc **Multi-LLM Gateway** (tích hợp thông qua Vercel AI SDK `@ai-sdk/*` kết hợp OpenRouter, Circuit Breaker và Strict Zod Schema) cùng các mô hình chuyên biệt theo từng tác vụ:

| Nhóm năng lực AI / API | Mô hình / Dịch vụ & Định danh | Vai trò trong sản phẩm |
| --- | --- | --- |
| **Multimodal Vision & OCR tài liệu** | **`openai:gpt-6-luna`** *(chính)*; dự phòng `openai:gpt-4.1-mini`, `openrouter:openai/gpt-6-luna`, `google:gemini-3.8-flash`, `anthropic:claude-sonnet` | Đọc ảnh chụp hợp đồng/tin nhắn/chứng từ ngân hàng và các trang PDF scan (kết hợp pipeline cục bộ `unpdf` + `@napi-rs/canvas` + `sharp` + `zxing-wasm`). |
| **Phân loại ý định chuyên biệt (JEV)** | **`openrouter:typesafe/jev-1.13`** *(tuyến `FORENSIC_INTENT_SIGNAL`)* | Sàng lọc ý định và tín hiệu ngữ nghĩa tiếng Việt chạy song song với trình trích xuất bằng chứng ở `/forensic`. |
| **Suy luận sâu & Luồng nhanh / Streaming SSE** | **`openai:gpt-6-luna`**, **`openai:gpt-4.1-mini`**, **`google:gemini-3.5-flash-lite`**, **`google:gemini-3.8-flash`**, **`anthropic:claude-3-5-haiku`**, **`anthropic:claude-haiku-4-5`** (và luồng qua **OpenRouter**) | Diễn giải phán quyết SSE, phân tích tác động Bảng tin, tóm tắt tin ngày, trò chuyện hỏi đáp bám sát dossier và giải thích đánh đổi khoản vay. |
| **Vector Embedding (Học liên tục)** | **`openai:text-embedding-3-small`** *(chính)*; dự phòng **`google:gemini-embedding-001`** | Tạo vector ngữ nghĩa cho kho thủ đoạn & phản hồi đã kiểm duyệt, hỗ trợ đối chiếu biến thể lừa đảo theo ngữ nghĩa kết hợp từ điển teencode. |
| **API kiểm chứng kênh ngoài (OSINT / Web3 / Auth)** | **OpenPhish**, **URLhaus (`malware-filter`)**, **GoPlus Security API**, **mempool.space REST API**, **Blockscout API**, **Google OAuth 2.0**, **GitHub OAuth** | Đối chiếu URL độc hại tại máy chủ FinCopilot, kiểm tra cờ rủi ro/hoạt động on-chain địa chỉ ví crypto khi người dùng yêu cầu và đăng nhập OAuth. |
| **Công cụ AI hỗ trợ phát triển** | **Google Antigravity (Gemini)**, **OpenAI Codex**, **`caru-ini/stack-diagram`** | Hỗ trợ thiết kế kiến trúc, sinh mã, kiểm thử đối kháng, xuất tài liệu và vẽ sơ đồ công nghệ. |

> Cấu hình định tuyến chi tiết xem tại [config/ai-routing.yaml](config/ai-routing.yaml) và [ai-gateway.service.ts](apps/api/src/modules/ai-gateway/ai-gateway.service.ts). Khi các tuyến AI không khả dụng, hệ thống chuyển mượt sang đường dự phòng tất định (`FERS-v1` + `decimal.js`) và thông báo rõ trạng thái suy giảm.

### 3. Thư viện mã nguồn mở & Giấy phép · Điều 28.3

Tổng hợp toàn bộ phụ thuộc trực tiếp khai báo trong 5 manifest (`package.json`, `apps/api/package.json`, `apps/web/package.json`, `packages/financial-math/package.json`, `packages/shared-types/package.json`) theo phiên bản khóa trong `pnpm-lock.yaml`:

| Gói | Phiên bản đã khóa | Giấy phép | Workspace |
| --- | --- | --- | --- |
| `@ai-sdk/anthropic` | 3.0.143 | Apache-2.0 | api |
| `@ai-sdk/google` | 3.0.148 | Apache-2.0 | api |
| `@ai-sdk/openai` | 3.0.145 | Apache-2.0 | api |
| `@ai-sdk/openai-compatible` | 2.0.94 | Apache-2.0 | api |
| `@e2e-dev/web` | 0.17.0 | Apache-2.0 | root |
| `@fastify/cookie` | 11.1.5 | MIT | api |
| `@fastify/multipart` | 9.4.0 | MIT | api |
| `@fontsource-variable/newsreader` | 5.3.0 | OFL-1.1 | web |
| `@fontsource/be-vietnam-pro` | 5.3.0 | OFL-1.1 | web |
| `@fontsource/jetbrains-mono` | 5.3.0 | OFL-1.1 | web |
| `@napi-rs/canvas` | 1.2.0 | MIT | api |
| `@nestjs/bullmq` | 11.0.5 | MIT | api |
| `@nestjs/cli` | 11.0.24 | MIT | api |
| `@nestjs/common` | 11.2.11 | MIT | api |
| `@nestjs/config` | 4.0.4 | MIT | api |
| `@nestjs/core` | 11.2.11 | MIT | api |
| `@nestjs/jwt` | 11.0.2 | MIT | api |
| `@nestjs/platform-fastify` | 11.2.11 | MIT | api |
| `@next/eslint-plugin-next` | 15.5.29 | MIT | root |
| `@playwright/test` | 1.65.1 | Apache-2.0 | root |
| `@prisma/client` | 6.19.3 | Apache-2.0 | api |
| `@tailwindcss/postcss` | 4.3.5 | MIT | web |
| `@tanstack/react-query` | 5.108.2 | MIT | web |
| `@types/node` | 24.19.2 | MIT | api, web |
| `@types/react` | 19.3.0 | MIT | web |
| `@types/react-dom` | 19.3.0 | MIT | web |
| `@typescript-eslint/eslint-plugin` | 8.73.0 | MIT | root |
| `@typescript-eslint/parser` | 8.73.0 | MIT | root |
| `ai` | 6.0.336 | Apache-2.0 | api |
| `bullmq` | 5.81.6 | MIT | api |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | web |
| `clsx` | 2.1.1 | MIT | web |
| `decimal.js` | 10.6.0 | MIT | api, web, financial-math |
| `e2e` | 0.25.0 | Apache-2.0 | root |
| `eslint` | 9.39.5 | MIT | root |
| `fastify` | 5.12.8 | MIT | api |
| `ioredis` | 5.11.1 | MIT | api |
| `js-tiktoken` | 1.0.21 | MIT | api |
| `lucide-react` | 0.577.0 | ISC (MIT cho phần Feather) | web |
| `next` | 15.5.29 | MIT | web |
| `prisma` | 6.19.3 | Apache-2.0 | api |
| `react` | 19.3.1 | MIT | web |
| `react-dom` | 19.3.1 | MIT | web |
| `recharts` | 3.11.1 | MIT | web |
| `reflect-metadata` | 0.2.2 | Apache-2.0 | api |
| `rxjs` | 7.8.2 | Apache-2.0 | api |
| `sharp` | 0.35.5 | Apache-2.0 | api |
| `tailwind-merge` | 3.7.1 | MIT | web |
| `tailwindcss` | 4.3.5 | MIT | web |
| `tsx` | 4.23.15 | MIT | api |
| `turbo` | 2.11.13 | MIT | root |
| `tw-animate-css` | 1.4.0 | MIT | web |
| `typescript` | 5.9.3 | Apache-2.0 | root |
| `unpdf` | 2.2.1 | MIT | api |
| `vitest` | 4.1.12 | MIT | api, financial-math |
| `yaml` | 2.9.1 | ISC | api |
| `zod` | 4.6.7 | MIT | api, web, shared-types |
| `zxing-wasm` | 3.1.7 | MIT | api |

*(Các phụ thuộc bắc cầu sử dụng giấy phép upstream tương ứng như `esprima` [BSD-2-Clause], `source-map` [BSD-3-Clause], cùng các base image Docker `node:24-slim`, `postgres:16-alpine`, `redis:7-alpine`. Gói tạo mã QR dùng ngoại tuyến cho tài liệu là `qrcode` [MIT]).*

### 4. Nguồn dữ liệu công khai · Điều 12.4

1. **8 nguồn tin tức & cảnh báo trong [config/sources.yaml](config/sources.yaml):** CafeF, VnEconomy, Vietstock, VnExpress Pháp luật, Dân Trí Pháp luật, Tín nhiệm mạng (NCSC), Tin giả Việt Nam (`tingia.gov.vn`), và cổng thông tin Ngân hàng Nhà nước (`sbv.gov.vn` — hiện tắt trong crawler định kỳ).
2. **Catalog 38 sản phẩm (gồm 18 gói vay thuộc 5 mục đích) từ 16 tổ chức trong [config/loan-rate-snapshot.json](config/loan-rate-snapshot.json):**
   - **Ngân hàng & công ty tài chính:** Vietcombank (vay mua nhà, vay mua ô tô, tiết kiệm), BIDV (bổ sung vốn lưu động, vay mua nhà, tiết kiệm), VietinBank (tiết kiệm), Agribank (kinh doanh, nhà ở xã hội, tiết kiệm), MB (vay kinh doanh thế chấp, tiết kiệm), Techcombank (mua nhà, tiết kiệm), ACB (kinh doanh, tiết kiệm), VPBank (tín chấp, mua ô tô), VIB (tiêu dùng, mua ô tô), TPBank (FAQ vay tiêu dùng cá nhân), FE Credit & Home Credit (vay tiêu dùng trả góp).
   - **Tích lũy & Quỹ mở:** Túi Thần Tài (MoMo), VCBF, VinaCapital, Dragon Capital (DCVFM).
3. **Nguồn đối chiếu kênh thanh toán:** OpenPhish ([điều khoản](https://openphish.com/terms.html)), URLhaus (`malware-filter` [repo](https://gitlab.com/malware-filter/urlhaus-filter)), GoPlus ([tài liệu](https://docs.gopluslabs.io/reference/api-overview)), mempool.space ([API](https://mempool.space/docs/api/rest)), Blockscout ([API](https://docs.blockscout.com/devs/blockscout-api)).
4. **Cam kết dữ liệu cá nhân & dữ liệu doanh nghiệp (Điều 12.4):**
   - Dự án **không sử dụng bất kỳ dữ liệu cá nhân thật** hay **dữ liệu nội bộ của doanh nghiệp/ngân hàng/tổ chức nào**.
   - Toàn bộ hồ sơ BGK (`demo@fincopilot.vn`), ảnh chụp mã QR mẫu, hợp đồng mẫu và bộ 80 kịch bản kiểm thử lừa đảo cho vay (`apps/api/src/modules/forensic/eval/loan-scam-dataset-80.json`) là **dữ liệu tổng hợp giả lập (synthetic)** do nhóm tự biên soạn phục vụ kiểm chứng cuộc thi.
   - Khi người dùng tải lên ảnh hoặc PDF trên hệ thống trực tuyến, FinCopilot AI tự động che thông tin nhạy cảm (PII: SĐT, CCCD, số tài khoản, email) trước khi lưu báo cáo và xóa tệp gốc khỏi RAM (`zero-fill`) ngay sau bước trích xuất.
