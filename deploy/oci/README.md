# Triển khai FinCopilot trên Oracle Cloud

## 1. Chuẩn bị máy chủ và mạng

Tạo máy `fincopilot-v23` trong `vcn-fincopilot`. Chọn `VM.Standard.E5.Flex` với 2 OCPU (4 vCPU), 16 GB RAM, boot volume 60 GB và ảnh Ubuntu 24.04 Minimal. Gán public IP ổn định và trỏ bản ghi DNS A của tên miền vào IP này.

Trong Security List áp dụng cho subnet của máy, thêm ingress stateful TCP 80 và 443 từ `0.0.0.0/0`. Nếu công bố bản ghi AAAA, cấu hình thêm IPv6 tương ứng. Giữ SSH 22 giới hạn ở CIDR quản trị hoặc dùng OCI Bastion. Kiểm tra cả Security List mặc định và NSG gắn với instance. PostgreSQL (5432), Redis (6379), API (4000) và web (3000) chỉ phục vụ qua mạng Docker hoặc loopback. [OCI Security Lists](https://docs.oracle.com/en-us/iaas/Content/Network/Concepts/securitylists.htm)

## 2. Cài công cụ và cấu hình HTTPS

Đặt checkout tại `/opt/fincopilot` và dùng đúng phiên bản cần triển khai. Trên máy chủ, chạy:

```bash
cd /opt/fincopilot
sudo bash deploy/oci/setup-oci-ubuntu.sh
sudo install -m 0644 deploy/oci/Caddyfile /etc/caddy/Caddyfile
sudo install -d -m 0755 /etc/systemd/system/caddy.service.d
sudoedit /etc/caddy/fincopilot-domain
sudoedit /etc/systemd/system/caddy.service.d/fincopilot.conf
```

Trong `/etc/caddy/fincopilot-domain`, đặt `APP_DOMAIN=demo.example.com` bằng tên miền đã trỏ DNS. Tệp `fincopilot.conf` chứa:

```ini
[Service]
EnvironmentFile=/etc/caddy/fincopilot-domain
```

```bash
sudo systemctl daemon-reload
sudo systemctl restart caddy
sudo systemctl is-active caddy
```

Setup cấu hình swap 4 GiB và lưu quy tắc iptables cho TCP 80/443, đồng thời giữ quy tắc SSH và firewall hiện có. Chạy setup lần đầu trước khi khởi tạo container. Caddy 2.10 trở lên kiểm soát tổng dung lượng tải lên 25 MB và chuyển phản hồi SSE của Giám định ngay khi có dữ liệu. [Docker Engine cho Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Cài Caddy](https://caddyserver.com/docs/install) · [Cấu hình SSE](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)

## 3. Khởi tạo production

```bash
cd /opt/fincopilot
if ! sudo test -e .env; then sudo install -m 0600 .env.example .env; fi
sudoedit .env
```

Chỉ sao chép tệp mẫu lần đầu. Sau đó chỉnh tệp đã có qua `sudoedit`. Cấu hình các biến sau:

| Biến | Giá trị cần đặt |
| --- | --- |
| `APP_BASE_URL` | Origin HTTPS trùng tên miền của Caddy, ví dụ `https://demo.example.com` |
| `WEB_PORT` / `API_INTERNAL_URL` | `3000` / `http://api:4000` để Caddy chuyển qua web trên loopback và web gọi API qua Docker |
| `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` | Tài khoản, cơ sở dữ liệu và mật khẩu riêng của môi trường |
| `PROD_DATABASE_URL` | URL của API trỏ tới service `postgres:5432`, khớp tên/mật khẩu PostgreSQL. Mã hóa URL các ký tự đặc biệt trong thông tin xác thực |
| `PROD_REDIS_URL` | `redis://redis:6379` trên mạng Compose |
| `JWT_SECRET`, `THREAT_FINGERPRINT_SECRET`, `ADMIN_SEED_PASSWORD` | Giá trị riêng, đủ mạnh và lưu trữ an toàn. Đặt `ADMIN_SEED_EMAIL` phù hợp |
| `AI_PROVIDER_CHAIN` | Danh sách theo thứ tự ưu tiên trong `openai,google,anthropic,openrouter`. Chỉ liệt kê nhà cung cấp có khóa hợp lệ và quyền truy cập mô hình. Bỏ tên và khóa của tuyến vô hiệu, sai khóa hoặc hết hạn. Đặt `AI_PROVIDER_CHAIN=` nếu dùng đường dự phòng tất định |
| `RUN_MIGRATIONS_ON_START` | `true` trong lần khởi tạo, `false` sau khi API lên thành công |
| `DEMO_JUDGE_EMAIL`, `DEMO_JUDGE_PASSWORD` | Khớp hồ sơ BGK. Thông tin công khai của tài liệu dự thi chỉ dùng với dữ liệu mẫu |

```bash
sudo docker compose -f docker-compose.prod.yml config --quiet
sudo docker compose -f docker-compose.prod.yml up -d --build --wait
sudo docker compose -f docker-compose.prod.yml ps
curl --fail --silent --show-error https://demo.example.com/api/v1/health
```

Thay tên miền trong lệnh kiểm tra bằng tên miền đã cấu hình. Sau lần khởi tạo, đổi `RUN_MIGRATIONS_ON_START=false` rồi chạy `sudo docker compose -f docker-compose.prod.yml up -d --no-deps --wait api`. Trước một đợt cập nhật schema, chạy bản sao lưu, sau đó áp dụng migration trên một API instance trước khi đưa lại lưu lượng.

## 4. Sao lưu và chạy thử

Chạy thử backup một lần và kiểm tra tệp nén. Sau đó thêm lịch vào `sudo crontab -e` bằng đường dẫn checkout thực tế:

```bash
sudo bash /opt/fincopilot/deploy/oci/backup-postgres.sh
sudo ls -lh /var/backups/fincopilot
```

```cron
15 2 * * * /usr/bin/bash /opt/fincopilot/deploy/oci/backup-postgres.sh
```

Script tạo bản `pg_dump` nén hằng ngày, giữ bản của 7 ngày gần nhất trong `/var/backups/fincopilot`. Kiểm tra `gzip -t` trên tệp mới nhất và diễn tập khôi phục vào một cơ sở dữ liệu thử nghiệm. Sao chép bản sao lưu ra khỏi VM nếu cần khôi phục sau khi mất boot volume. [PostgreSQL pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html)

- Mở HTTPS và xác nhận `/api/v1/health` trả HTTP 200.
- Ở chế độ khách, mở mẫu Giám định VietQR và kiểm tra tiến trình SSE, FERS-v1 và kết quả.
- Đăng nhập tài khoản BGK bằng thông tin dùng thử đã cấp. Mở `/profile`, xem dữ liệu mẫu và mở một báo cáo hợp đồng để kiểm tra luồng sang Đảo nợ.
- Soạn lại hai PDF sau khi có HTTPS bằng `node scripts/export-submission-pdfs.mjs --url=https://demo.example.com` trên máy có Node.js và Chromium của Playwright.

Logs của bốn dịch vụ được Docker xoay vòng ở 10 MB mỗi tệp, tối đa ba tệp mỗi dịch vụ. Khi trang không lên, kiểm tra `docker compose -f docker-compose.prod.yml ps`, trạng thái Caddy, DNS, Security List và dung lượng đĩa. Bảo toàn các volume hiện hữu khi quay về phiên bản ứng dụng trước đó. [Docker json-file logging](https://docs.docker.com/engine/logging/drivers/json-file/)
