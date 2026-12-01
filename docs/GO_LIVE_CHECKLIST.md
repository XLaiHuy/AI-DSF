# Checklist go-live FinCopilot

Tài liệu này dành cho môi trường production. Không dùng `migrate reset`, không dùng mật khẩu mẫu và không commit `.env`.

## 3. Xoay vòng secret trước khi public

Các key từng xuất hiện trong máy local hoặc cuộc trò chuyện phải được thu hồi ở dashboard nhà cung cấp và tạo key mới:

- OpenAI: tạo/revoke key trong project API.
- Google OAuth: tạo secret mới nếu secret cũ đã bị lộ.
- Google Generative AI, Anthropic, OpenRouter: revoke key cũ và tạo key mới nếu đang dùng.
- `JWT_SECRET`, `ADMIN_API_KEY`, `ADMIN_SEED_PASSWORD`: tạo giá trị mới riêng cho production.

Chỉ nhập key mới vào secret manager của nền tảng deploy. Không đưa chúng vào GitHub, log, ảnh chụp màn hình hoặc file `.env.example`.

Kiểm tra local/production:

```powershell
$env:NODE_ENV = 'production'
node scripts/check-production-env.mjs
```

## 4. Upload và object storage

Forensic hiện không cần object storage: file ảnh/PDF được đọc trong memory, chuyển qua pipeline trích xuất, sau đó buffer được zero-fill trong controller. Kết quả lưu chỉ chứa dữ liệu đã che PII và `sourceFilesPurgedAt`.

Đây là chủ ý bảo vệ dữ liệu. Không bật lưu file forensic vào disk của container hoặc bucket lâu dài.

Nếu sau này cần lưu bằng chứng theo yêu cầu người dùng, phải dùng bucket private với đầy đủ các điều kiện sau:

1. SSE/KMS encryption.
2. Không public bucket và không dùng URL không hết hạn.
3. Object key ngẫu nhiên, không chứa email/tên người dùng.
4. Lifecycle tự xóa sau thời hạn được phê duyệt.
5. Xóa object trong cả nhánh thành công, lỗi và người dùng yêu cầu xóa.
6. Audit log không ghi tên file, URL ký hoặc nội dung PII.

## 5. Backup, HTTPS và monitoring

### Backup PostgreSQL

Chạy từ máy backup có PostgreSQL client và quyền chỉ đọc phù hợp:

```powershell
$env:DATABASE_URL = 'postgresql://...'
.\scripts\backup-postgres.ps1 -OutputDirectory 'D:\fincopilot-backups'
```

Giữ backup ngoài máy ứng dụng, mã hóa khi lưu, kiểm tra restore định kỳ và đặt retention theo chính sách dữ liệu. Railway/Render managed PostgreSQL vẫn cần bật backup/PITR trong dashboard; script trên là lớp kiểm tra bổ sung, không thay thế managed backup.

### HTTPS và domain

- Frontend dùng domain HTTPS của Vercel.
- API dùng domain HTTPS của Railway/Render.
- Đặt `APP_BASE_URL=https://<domain-frontend>` trong API production.
- Chỉ cho CORS đúng origin frontend; không dùng `*` với credentials.
- Cập nhật callback URL Google OAuth theo domain production.

### Railway/Render backend

Tạo một Web Service từ GitHub với root là repository:

```text
Build command: corepack pnpm install --frozen-lockfile && corepack pnpm --filter api build
Start command: corepack pnpm --filter api start
Health check: /api/v1/health
```

Nền tảng sẽ cấp `PORT`; API đã fallback sang biến này nếu `API_PORT` không được đặt. Khai báo `DATABASE_URL` và `REDIS_URL` của managed PostgreSQL/Redis, không dùng `localhost`.

Với Vercel frontend, đặt:

```text
API_INTERNAL_URL=https://<domain-api-production>
```

Next.js sẽ proxy `/api/v1/*` tới backend này. Local vẫn mặc định proxy về `http://localhost:4000`.

### Health check và cảnh báo

API đã có endpoint:

```text
GET /api/v1/health
```

Endpoint chỉ trả `status: ok` khi PostgreSQL và Redis đều hoạt động. Cấu hình platform monitor gọi endpoint này mỗi 30–60 giây và cảnh báo khi nhận HTTP 503 hoặc timeout. Theo dõi tối thiểu:

- API 5xx, latency và restart count.
- PostgreSQL connection/error/backup status.
- Redis connection và queue failures.
- AI provider error/timeout và chi phí token.
- Upload rejection, rate-limit rejection và lỗi migration.

## Quy trình deploy production

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm --filter api exec prisma migrate deploy
corepack pnpm --filter api db:seed
node scripts/check-production-env.mjs
```

`prisma migrate deploy` chỉ chạy migration đã commit; không dùng `prisma migrate reset` trên production.
