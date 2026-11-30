# FinCopilot AI V2.3.1

Bản phát hành dự thi MoMo Tech Contest 2026 · Nhánh tích hợp `dev`

FinCopilot AI giúp cá nhân và hộ gia đình Việt Nam kiểm tra dấu hiệu lừa đảo trước khi chuyển tiền, hiểu chi phí vay và lập kế hoạch tích lũy. Sản phẩm dự thi theo hai chủ đề **Trợ lý AI (Trợ lý tài chính)** và **Chống lừa đảo**.

## Trải nghiệm dành cho Ban Giám khảo

Chế độ khách mở ngay từ trang chủ. Tài khoản dùng thử **`demo@fincopilot.vn`** với mật khẩu **`Demo@FinCopilot2026!`** có hồ sơ tài chính, một khoản vay, một mục tiêu và hai báo cáo tổng hợp. Cấu hình tài khoản này dành cho môi trường demo chứa dữ liệu mẫu. [Hướng dẫn A4 (PDF)](docs/submission/HuongDanSuDung_FinCopilotAI_A4.pdf) · [Slide dự thi (PDF)](docs/submission/Slide_FinCopilotAI_MoMoTechContest2026.pdf)

| Màn hình | Trải nghiệm |
| --- | --- |
| `/` | Đọc Spotlight theo hai chủ đề An toàn và Tài chính. Mở một trong ba mẫu Giám định trực tiếp từ banner để xem xử lý theo luồng. |
| `/forensic` | Thẩm định tin nhắn, mã VietQR, ảnh hoặc hợp đồng PDF. Đọc FERS-v1, xem Contract X-Ray và hỏi đáp theo bằng chứng. Có thể xuất báo cáo JSON và hồ sơ tình báo STIX 2.1. |
| `/survey` | **Vay & Đảo nợ** gồm Khảo sát vay, Đổi khoản vay / Đảo nợ và Tự nhập so sánh. **Tích lũy & Mục tiêu** gồm Đầu tư / tích lũy và Lập kế hoạch mục tiêu. |
| `/profile` | Xem sức khỏe tài chính, Sổ vay và Sổ mục tiêu. Đăng nhập tài khoản BGK để mở hai báo cáo đã lưu trong lịch sử Giám định. |
| `/radar` | Đọc tin, phân tích tác động bằng tiếng Việt, xem cảnh báo đã qua kiểm duyệt và mở nguồn gốc. |

Liên kết từ báo cáo hợp đồng chuyển các điều khoản sang chế độ Đảo nợ. Có thể mở thẳng năm chế độ bằng `?mode=loan|refinance|manual|invest|goal`, mở phiên đã lưu bằng `?sessionId=` hoặc nạp báo cáo thuộc chính người dùng bằng `?auditId=`.

## Kiến trúc và vận hành

| Thành phần | Công nghệ và vị trí |
| --- | --- |
| Web | Next.js 15, React 19, Tailwind CSS v4, TanStack Query và Recharts trong `apps/web` |
| API | NestJS 11, Fastify, Prisma 6, PostgreSQL 16, Redis 7 và BullMQ trong `apps/api` |
| Hợp đồng dữ liệu | Kiểm tra kiểu và định dạng bằng Zod trong `packages/shared-types` |
| Công cụ tính toán | `decimal.js` trong `packages/financial-math` cho APR/EAR, DTI, so sánh đảo nợ và lập kế hoạch tích lũy |
| Cơ sở dữ liệu | **20** migration Prisma, mới nhất là `20261130235500_add_perf_and_maintenance_indexes` |
| Quản trị | `/admin` dùng quyền ADMIN để cập nhật nguồn, danh mục và duyệt cảnh báo trước khi công bố |

FERS-v1 ghi nhận bằng chứng, mức độ tin cậy và hướng xử lý. Khi quy tắc tất định khóa kết luận rủi ro cao, diễn giải của mô hình phải giữ kết luận đó. API kiểm tra quyền truy cập báo cáo và nguồn gốc yêu cầu. Web áp dụng CSP, còn dữ liệu cá nhân dùng phản hồi `no-store`.

Huy phụ trách nền tảng và Giám định. Tân phụ trách Khảo sát và tài chính định lượng. Tài phụ trách Radar, quản trị và dữ liệu. [Kiến trúc và ERD](docs/specs/03_TechStack_KienTruc_ERD.md) · [Hợp đồng API và ca mẫu](docs/specs/05_Agent_Coding_Spec.md)

## Cấu trúc mã nguồn

| Thư mục | Nội dung |
| --- | --- |
| `apps/` | Web, API, schema, migration và seed |
| `packages/` | Hợp đồng dữ liệu và thư viện tính toán tài chính |
| `config/` | Nguồn dữ liệu, danh mục lãi suất và định tuyến AI |
| `deploy/oci/` | [Vận hành Docker Compose, Caddy và sao lưu trên OCI](deploy/oci/README.md) |
| `docs/` | [Mục lục đặc tả, thiết kế, kiểm thử và hồ sơ dự thi](docs/README.md) |
| `scripts/` | Công cụ thu thập, phân tích nguồn và xuất PDF |
| `tests/` | Kiểm thử đầu cuối trên trình duyệt |

## Chạy cục bộ

Cần Node.js 24, pnpm 10.33.2 và Docker Compose v2. Mở nhánh `dev`, sao chép `.env.example` thành `.env` cho lần thiết lập đầu tiên và cấu hình `JWT_SECRET`. Khóa OAuth hoặc khóa nhà cung cấp AI có thể để trống để trải nghiệm các phép tính, các quy tắc giám định và đường dự phòng tất định.

```powershell
git switch dev
corepack enable
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm --filter api exec prisma migrate deploy
pnpm build
pnpm db:seed
pnpm dev
```

Mở `http://localhost:3000`. API trên cổng `4000` cung cấp điểm kiểm tra `/api/v1/health`. Seed chạy lại được và tạo dữ liệu tham chiếu, tài khoản quản trị và tài khoản BGK với dữ liệu mẫu. Từ `/admin`, dùng **Thu thập ngay từ mọi nguồn** để nạp tin và danh mục từ nguồn. Chỉ duyệt cảnh báo đủ bằng chứng trước khi công bố.

Để chạy bản build cục bộ, dùng `pnpm --filter api start` và `pnpm --filter web start` trong hai terminal. Playwright dựng lại `apps/web/.next` để trỏ sang cổng API giả lập 4400. Sau khi chạy E2E, bỏ biến `API_PORT` khỏi môi trường shell và chạy `pnpm --filter web build` trước khi mở web cục bộ.

## Triển khai production

### VPS bằng Docker Compose và HTTPS

Máy `fincopilot-v23` trên Oracle Cloud có hướng dẫn riêng cho DNS, TLS, SSE và sao lưu. [Runbook OCI](deploy/oci/README.md)

1. Dùng bản sao `.env.example` trong thư mục triển khai. Điền `APP_BASE_URL` bằng origin HTTPS công khai, đặt `JWT_SECRET` và `ADMIN_SEED_PASSWORD` riêng cho môi trường, rồi đặt `POSTGRES_PASSWORD` và `PROD_DATABASE_URL` tương ứng. Mã hóa URL các ký tự đặc biệt trong thông tin đăng nhập PostgreSQL. Lưu giá trị bí mật trong môi trường triển khai.
2. Đặt `RUN_MIGRATIONS_ON_START=true` cho lần khởi tạo với một bản sao API. Sau khi migrate và seed thành công, đặt lại `false` và tái tạo riêng API trong lần triển khai sau. Sao lưu PostgreSQL trước mỗi đợt chạy migration.
3. Kiểm tra cấu hình và chạy bốn dịch vụ. File Compose giữ PostgreSQL, Redis và API trên mạng nội bộ, còn web chỉ lắng nghe cổng host loopback. Đặt DNS trỏ vào VPS và dùng Caddy làm reverse proxy TLS.

```powershell
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up -d --build --wait
docker compose -f docker-compose.prod.yml ps
```

```caddyfile
demo.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Sau khi kiểm tra HTTPS, chạy `node scripts/export-submission-pdfs.mjs --url=https://demo.example.com` với địa chỉ công khai của đội để xuất lại hướng dẫn A4 và slide. Khi dùng proxy khác, cần chuyển tiếp phản hồi streaming của Giám định và cho phép kích thước tải lên theo cấu hình API. [Thứ tự khởi động Compose](https://docs.docker.com/compose/how-tos/startup-order/)

### Railway hoặc Render

- **Railway** · Tạo một dịch vụ web công khai và một dịch vụ API nội bộ từ thư mục gốc. Trỏ `RAILWAY_DOCKERFILE_PATH` lần lượt tới `Dockerfile.web` và `Dockerfile.api`. Đặt cổng web 3000, cổng API 4000, cấu hình PostgreSQL và Redis qua kết nối nội bộ. [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles)
- **Render** · Tạo Docker Web Service và Docker Private Service trong cùng vùng, chọn hai Dockerfile từ thư mục gốc của repo. Kết nối API với Render Postgres và Key Value qua địa chỉ nội bộ. Đặt cổng web 3000 và cổng API 4000. [Docker trên Render](https://render.com/docs/docker)
- Cấp `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `ADMIN_SEED_PASSWORD` và `APP_BASE_URL` cho API qua biến dịch vụ. `API_INTERNAL_URL` là địa chỉ HTTP nội bộ của API và phải được cấp khi **build web**. Cài đặt `UPLOAD_MAX_MB` và `PDF_MAX_PAGES` đồng nhất giữa hai dịch vụ.
- Chuẩn bị dữ liệu ở một API instance với `RUN_MIGRATIONS_ON_START=true`, rồi kiểm tra `/api/v1/health` qua HTTPS của web. Chạy thử đăng nhập BGK và một mẫu Giám định qua URL công khai trước khi nộp.

## Kiểm chứng V2.3.1

| Cổng kiểm tra | Kết quả V2.3.1 | Lệnh |
| --- | --- | --- |
| Toán tài chính | 85 ca đạt | `pnpm --filter @fincopilot/financial-math test` |
| Bộ đọc nguồn ngân hàng | 15 ca đạt | `node --test scripts/bank-parsers/*.test.mjs` |
| API và benchmark FERS | 1017 ca mặc định và 1 ca tích hợp Postgres/Redis khi bật `RUN_LOAN_RATE_INTEGRATION` | `pnpm --filter api exec vitest run src --pool=threads --maxWorkers=4 --testTimeout=15000` |
| Trình duyệt Chromium | 132 ca đạt | `pnpm test:e2e -- --workers=2` |
| Chất lượng mã và bản build | TypeScript cho API và web, ESLint và bản build đều đạt | `pnpm lint` và `pnpm build` |

Trên Windows, chạy Vitest và `pnpm build` tuần tự để tránh khóa file Prisma. Bộ kiểm thử trình duyệt bao gồm chuyển mode trực tiếp, chuyển dữ liệu từ Giám định và Radar, khôi phục phiên và giao diện ở 320px, 360px, 390px và 1280px.

## Khai báo theo thể lệ MoMo Tech Contest

Các khai báo dưới đây đối chiếu Điều 12 và Điều 28. [Thể lệ chính thức](https://techday.momo.vn/assets/docs/the-le-cuoc-thi.pdf)

### Tài sản có sẵn · Điều 12.5 và 28.1

Đội phát triển mã nguồn sản phẩm, giao diện FinCopilot AI, prompt, bộ quy tắc và cách triển khai phép tính riêng phục vụ Cuộc thi. Các tài sản tham chiếu có sẵn gồm các tài liệu dưới đây, dữ liệu công bố và các gói nguồn mở được kê khai trong các bảng tiếp theo.

| Tài sản tham chiếu | Phần sử dụng |
| --- | --- |
| Danh mục 24 hình thức lừa đảo của Cục An toàn thông tin | Ba nhóm và các mã nội bộ `VN-AIS-01` đến `VN-AIS-24` trong FERS-v1. |
| Phân loại lừa đảo của Global Anti-Scam Alliance (GASA) | Nhãn đối chiếu bổ sung cho các thủ đoạn trong báo cáo và Radar. |
| OASIS STIX 2.1 | Cấu trúc dữ liệu xuất hồ sơ tình báo đã che thông tin định danh. [Đặc tả](https://docs.oasis-open.org/cti/stix/v2.1/os/stix-v2.1-os.html) |
| Thang NATO Admiralty | Tham chiếu cho thang độ tin cậy A1–D4 do FinCopilot rút gọn. [Phụ lục A của STIX 2.1](https://docs.oasis-open.org/cti/stix/v2.1/os/stix-v2.1-os.html) |
| NIST RMF, ISO 31000 và SIMO (NHNN) | Tham chiếu quản trị rủi ro và thông tin gian lận. FERS-v1 triển khai cách chấm và trình bày riêng cho sản phẩm. |
| shadcn/ui, các gói phần mềm và bộ biểu tượng | Thành phần nền của giao diện và hạ tầng. Các biểu tượng Lucide có phần kế thừa Feather. |

### Thư viện mã nguồn mở và giấy phép · Điều 28.3

Bảng tổng hợp toàn bộ phụ thuộc trực tiếp khai báo trong năm manifest ở gốc, `apps/api`, `apps/web`, `packages/financial-math` và `packages/shared-types`. Phiên bản và giấy phép lấy từ metadata của các gói đã khóa trong `pnpm-lock.yaml`. Hai gói `@fincopilot/*` là mã nội bộ của monorepo.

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
| `lucide-react` | 0.577.0 | ISC, MIT cho phần Feather | web |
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

Các phụ thuộc bắc cầu có giấy phép riêng, gồm `esprima` (BSD-2-Clause) và `source-map` (BSD-3-Clause). `node:24-slim`, `postgres:16-alpine` và `redis:7-alpine` dùng theo giấy phép của image và phiên bản upstream tương ứng.

### Công cụ và mô hình AI · Điều 28.4

| Công cụ | Vai trò |
| --- | --- |
| OpenAI | GPT-4.1 mini cho luồng nhanh, phân tích và diễn giải. Định danh `gpt-6-luna` được cấu hình cho trích xuất ảnh và suy luận sâu. |
| Google Gemini | Các định danh `gemini-3.5-flash-lite` và `gemini-3.8-flash` được cấu hình dự phòng cho các tác vụ theo tuyến. |
| Anthropic | Các định danh Claude 3.5 Haiku, Claude Haiku 4.5 và Claude Sonnet được cấu hình dự phòng cho diễn giải, luồng và ảnh. |
| OpenRouter | Định tuyến thay thế tới các định danh OpenAI và phân loại ý định với `typesafe/jev-1.13`. |
| OpenAI Codex | Hỗ trợ phát triển, soát xét thay đổi và kiểm chứng bản V2.3. |
| Google Antigravity (Gemini) | Hỗ trợ kiến trúc, soát xét mã nguồn, kiểm thử và đóng gói bản nộp bài. |

Định danh và thứ tự trên là cấu hình của dự án. AI Gateway chọn tuyến có khóa phù hợp; khi tuyến AI khả dụng không trả được kết quả, các luồng hỗ trợ dự phòng dùng quy tắc tất định hoặc hiển thị trạng thái suy giảm. Phép tính tiền tệ dùng mã `decimal.js`. [Cấu hình định tuyến](config/ai-routing.yaml)

### Nguồn dữ liệu và căn cứ sử dụng · Điều 12.4

| Nguồn trong `config/sources.yaml` | Phạm vi sử dụng và căn cứ |
| --- | --- |
| [CafeF](https://cafef.vn/thi-truong-chung-khoan.rss) | RSS công khai về thị trường, dùng để phát hiện, tóm tắt và liên kết tin. |
| [VnEconomy](https://vneconomy.vn/tin-moi.rss) | RSS tin mới công khai, dùng cho Radar và phân tích tác động. |
| [Vietstock](https://vietstock.vn/830/thi-truong-chung-khoan.rss) | RSS thị trường công khai, dùng cho Radar và Spotlight. |
| [Ngân hàng Nhà nước](https://www.sbv.gov.vn/) | Cổng thông tin công khai để đối chiếu. Nguồn được cấu hình nhưng hiện tắt trong crawler. |
| [Tín nhiệm mạng (NCSC)](https://tinnhiemmang.vn/canh-bao-lua-dao) | Cảnh báo công khai để đối chiếu thủ đoạn và xem xét bằng chứng trước khi duyệt. |
| [Tin giả VN (Tài chính - Ngân hàng)](https://tingia.gov.vn/tai-chinh-ngan-hang) | Tin cảnh báo công khai để đối chiếu nội dung tài chính và ngân hàng. |
| [VnExpress Pháp luật](https://vnexpress.net/rss/phap-luat.rss) | RSS công khai để phát hiện tin về hành vi gian lận và liên kết bài nguồn. |
| [Dân Trí Pháp luật](https://dantri.com.vn/rss/phap-luat.rss) | RSS công khai để phát hiện tin về hành vi gian lận và liên kết bài nguồn. |

Bản chụp lãi suất dùng các trang sản phẩm, biểu lãi suất bán lẻ và công bố công khai. Mỗi bản ghi giữ URL, ngày tham chiếu và trạng thái kiểm chứng. [Dữ liệu gốc](config/loan-rate-snapshot.json)

| Ngân hàng có trong snapshot | Phạm vi nguồn công bố lưu trong snapshot |
| --- | --- |
| Vietcombank (VCB) | Vay nhà và tiết kiệm. |
| BIDV (BIDV) | Vay mua nhà và tiết kiệm. |
| VietinBank (CTG) | Biểu lãi suất tiết kiệm. |
| Agribank (AGR) | Vay kinh doanh, nhà ở xã hội và tiết kiệm. |
| MB (MBB) | Biểu lãi suất tiết kiệm. |
| Techcombank (TCB) | Vay mua nhà và biểu lãi suất tiết kiệm. |
| ACB (ACB) | Vay kinh doanh và tiết kiệm. |
| VPBank (VPB) | Vay tín chấp và vay mua ô tô. |
| VIB (VIB) | Vay tiêu dùng và vay mua ô tô. |
| TPBank (TPB) | FAQ công khai về sản phẩm vay cá nhân. |

Ngoài 10 ngân hàng, snapshot còn dẫn trang công khai của FE Credit, Home Credit, Túi Thần Tài, VCBF, VinaCapital và Dragon Capital. Dữ liệu là nguồn tham khảo có dẫn xuất xứ. Radar liên kết tới bài gốc và trích thông tin cần thiết cho việc đối chiếu, không lưu bản sao toàn văn trong bản nộp.

| Nguồn đối chiếu kênh thanh toán và liên kết | Dữ liệu, phạm vi và điều kiện sử dụng |
| --- | --- |
| OpenPhish và danh sách URLhaus từ malware-filter | Tải danh sách về bộ nhớ để đối chiếu liên kết tại máy chủ FinCopilot. URL người dùng gửi không được chuyển cho hai nguồn. OpenPhish giới hạn mục đích sử dụng và yêu cầu đồng ý trước bằng văn bản cho sử dụng thương mại. URLhaus Community áp dụng nguyên tắc sử dụng hợp lý. [Điều khoản OpenPhish](https://openphish.com/terms.html) · [URLhaus](https://urlhaus.abuse.ch/api/) · [malware-filter](https://gitlab.com/malware-filter/urlhaus-filter) |
| GoPlus, mempool.space và Blockscout | Khi người dùng yêu cầu giám định ví, dịch vụ truy vấn địa chỉ ví công khai theo mạng tương ứng để xem cờ rủi ro hoặc hoạt động on-chain. Khâu tra cứu gửi địa chỉ ví và thông tin mạng cần thiết qua API công khai của nhà cung cấp. [GoPlus](https://docs.gopluslabs.io/reference/api-overview) · [mempool.space](https://mempool.space/docs/api/rest) · [Blockscout](https://docs.blockscout.com/devs/blockscout-api) |

Ảnh QR, hợp đồng và hồ sơ BGK là dữ liệu tổng hợp dùng thử. Nội dung người dùng chủ động nhập được xử lý để phục vụ phiên và thực hiện tính năng họ yêu cầu. Tệp tải lên được xử lý trong bộ nhớ rồi xóa trong cùng lượt xử lý, có dấu thời gian `sourceFilesPurgedAt`. Số điện thoại, email, CCCD, số tài khoản và số thẻ được che trong nội dung báo cáo công khai hoặc lưu trữ theo luồng giám định. Dữ liệu hồ sơ và báo cáo cá nhân dùng quyền truy cập theo phiên. [Nguồn đối chiếu bổ sung cho Giám định](config/sources.yaml)
