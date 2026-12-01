# Benchmark máy tính tài chính

## Mục đích

Bộ benchmark kiểm tra hồi quy công thức khi bấm **Tính và xem phương án**. Nó trả lời câu hỏi: với dữ liệu đầu vào đã biết và một oracle độc lập, bộ tính hiện tại có tạo ra lịch gốc/lãi đúng hay không.

Benchmark này không chứng minh ngân hàng sẽ thu đúng số tiền đó. Số thực tế còn phụ thuộc hợp đồng, ngày giải ngân, ngày đến hạn, quy tắc làm tròn, phí bắt buộc và việc thay đổi lãi suất.

## Phạm vi hiện tại

`packages/financial-math/src/benchmark.spec.ts` có đúng 100 case deterministic:

| Nhóm | Số case | Nội dung |
|---|---:|---|
| EMI tháng | 25 | Dư nợ giảm dần, nhiều số tiền/lãi suất/kỳ hạn, có cả lãi 0% và phí tháng |
| Gốc đều tháng | 20 | Gốc cố định, lãi giảm dần |
| Lãi phẳng | 15 | Tính lãi trên gốc ban đầu, có flat base |
| ACTUAL_365 | 20 | Số ngày thực tế, năm nhuận, ngày 28/29/30/31 và phí tháng |
| Ưu đãi rồi thả nổi | 20 | Đổi lãi sau tháng 12, cả MONTHLY_12 và ACTUAL_365 |

Oracle trong benchmark là một phép triển khai độc lập bằng `Number`, không gọi `amortizeLoan`. Mỗi dòng được so sánh khoản trả, gốc, lãi, dư nợ, ngày trả và số ngày tính lãi với sai số tối đa 1 VNĐ.

## Tiêu chí đạt

- Có đủ 100 case và ID không trùng.
- Ít nhất 90/100 case khớp oracle.
- Không quá 10 case lệch.

Kết quả hiện tại: **100/100 case khớp**, cùng với các golden vector V1–V4 và test API hiện có.

## Chạy benchmark

```powershell
cd D:\Momo\AI-DSF
corepack pnpm --filter @fincopilot/financial-math test -- benchmark.spec.ts
```

Chạy toàn bộ test package:

```powershell
corepack pnpm --filter @fincopilot/financial-math test
```

## Để chứng minh độ chính xác với ngân hàng

Bộ 100 case trên là **synthetic/golden benchmark**. Muốn tuyên bố “độ chính xác khoảng 90% với dữ liệu thực”, cần bổ sung một bộ holdout không dùng để sửa công thức:

1. Thu thập bảng tính hoặc hợp đồng đã che PII từ từng sản phẩm.
2. Ghi lại số tiền, ngày giải ngân, ngày đến hạn, phương thức, lãi từng giai đoạn và toàn bộ phí.
3. Lưu nguồn, ngày lấy dữ liệu và phiên bản sản phẩm.
4. So sánh khoản trả từng kỳ, tổng phải trả và APR/XIRR.
5. Báo cáo tỷ lệ case đạt ngưỡng, sai số trung bình và sai số lớn nhất theo từng ngân hàng.

Ngưỡng khởi đầu có thể dùng: 90% case có khoản trả tháng lệch không quá 1%, tổng phải trả lệch không quá 2% và APR lệch không quá 0,5 điểm phần trăm. Đây là tiêu chí QA của sản phẩm, không phải cam kết của ngân hàng.
