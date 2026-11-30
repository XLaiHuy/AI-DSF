# Phân hệ Khảo sát & Máy tính tài chính

## 1. Mục đích

Phân hệ giúp người dùng khảo sát khoản vay, tính khả năng trả nợ, mô phỏng tích lũy và so sánh các phương án tài chính. Kết quả chỉ hỗ trợ quyết định; không phải cam kết ngân hàng duyệt vay hoặc cam kết lợi nhuận.

## 2. Kiến trúc và luồng tổng quát

```text
Người dùng -> Web /survey -> API SurveyCalcService -> Trust Filter -> Catalog -> Financial Math -> Kết quả
                                                        |
                                                        +-> Prisma lưu phiên/lịch sử
```

- Giao diện: `apps/web/src/components/survey/SurveyWorkspace.tsx`.
- API: `apps/api/src/modules/survey-calc/`.
- Công thức: `packages/financial-math/src/`.
- DTO/schema: `packages/shared-types/src/dto/survey.dto.ts`.
- Database: `apps/api/prisma/schema.prisma`.

## 3. Ba tab khảo sát

### 3.1. Khảo sát vay

Người dùng nhập số tiền, kỳ hạn, loại vay, ngày giải ngân dự kiến, thu nhập, chi phí, nợ hiện tại và tên tổ chức cần kiểm tra. Loại vay hiện có là `UNSECURED_LOAN` (tín chấp) và `SECURED_LOAN` (thế chấp). Ngày giải ngân được lưu cùng phiên để lịch sử tính lại đúng cùng mốc thời gian.

Luồng: chuẩn hóa input -> Trust Filter -> lọc catalog -> tính từng gói -> tính DTI -> xếp hạng -> hiển thị phương án, lịch trả nợ và cảnh báo.

### 3.2. Đầu tư / tích lũy

Người dùng nhập vốn ban đầu, khoản góp mỗi tháng và thời gian. API hiện trả một kết quả duy nhất với lợi suất giả định `5%/năm`, gồm giá trị ròng và lãi ròng. Đây là mô phỏng, không phải lợi nhuận bảo đảm.

### 3.3. Tự nhập so sánh

Người dùng nhập Gói A và Gói B. Mỗi gói có số tiền, lãi suất năm, kỳ hạn và phí trả trước nếu có. Hệ thống tính khoản trả tháng, tổng lãi, tổng phải trả và APR theo dòng tiền.

## 4. Trust Filter và catalog

Nếu người dùng nhập tên tổ chức, hệ thống chuẩn hóa tên, kiểm tra từ khóa rủi ro và tìm tổ chức có `trustStatus = LICENSED`. Nếu không xác minh được, request bị chặn và chuyển tới `/forensic?claimedEntity=<tên tổ chức>`.

Trust Filter không tự kết luận tổ chức phạm pháp; nó chỉ ngăn nguồn chưa xác minh được đưa vào bảng so sánh như lựa chọn an toàn.

Một sản phẩm chỉ được chọn khi:

- `isActive = true`.
- Đúng `productCategory`.
- Số tiền nằm giữa `minAmountVnd` và `maxAmountVnd`.
- Kỳ hạn nằm giữa `minTermMonths` và `maxTermMonths`.
- Tổ chức có trạng thái `LICENSED`.
- `effectiveDate` đã bắt đầu và `rateValidUntil` còn hiệu lực (hoặc không có ngày hết hiệu lực).

Nếu catalog rỗng, tín chấp có thể dùng dữ liệu tham khảo dự phòng. Thế chấp không dùng fallback tín chấp để tránh hiển thị sai loại sản phẩm.

Nếu Radar gửi cú sốc lãi suất, công thức dùng `lãi suất catalog + rateShockDeltaPct`. Đây chỉ là mô phỏng.

## 5. Công thức khoản vay

### 5.1. Dư nợ giảm dần, trả đều EMI

Ký hiệu: `P` là tiền vay, `R` là lãi suất năm, `r = R / 100 / 12` là lãi suất tháng và `n` là số tháng.

`EMI = P × r × (1 + r)^n / ((1 + r)^n - 1)`.

Nếu lãi suất bằng 0 thì `EMI = P / n`.

Mỗi tháng, hệ thống tính:

- Lãi tháng = dư nợ đầu tháng × `r`.
- Gốc trả = khoản trả tháng - lãi tháng.
- Dư nợ mới = dư nợ cũ - gốc trả.

Khoản trả gần như đều, nhưng tháng đầu có phần lãi cao hơn và các tháng sau phần gốc tăng dần.

### 5.2. Gốc đều

Với `DECLINING_PRINCIPAL`, gốc mỗi tháng = `P / n`; lãi tháng = dư nợ đầu tháng × `r`; khoản trả = gốc + lãi. Khoản trả tháng đầu cao nhất rồi giảm dần.

### 5.3. Lịch trả nợ theo tháng và theo ngày thực tế

Mỗi dòng gồm `month`, `paymentVnd`, `principalVnd`, `interestVnd` và `remainingBalanceVnd`. Giao diện làm nổi bật tháng đầu để người dùng thấy áp lực thanh toán ban đầu.

Catalog có `interestBasis`:

- `MONTHLY_12`: lãi suất năm chia 12, dùng cho các snapshot chỉ công bố kỳ tháng và giữ tương thích với V1–V4.
- `ACTUAL_365`: lãi kỳ = dư nợ đầu kỳ × lãi suất năm × số ngày thực tế / 365. Ngày đến hạn được tạo bằng cách cộng tháng và chặn vào ngày cuối tháng; vì vậy 31/01 có thể có kỳ đầu kết thúc 28/02 hoặc 29/02.

Với `ACTUAL_365`, mỗi dòng còn có `paymentDate` và `interestDays`. EMI được tính theo tổng hệ số chiết khấu của từng kỳ ngày thực tế; gốc đều vẫn chia gốc theo số kỳ. APR dùng XIRR theo số ngày/365 khi lịch có ngày trả.

## 6. APR và lãi suất

APR là `Annual Percentage Rate`, tức chi phí khoản vay quy đổi theo năm. APR thực có thể bao gồm lãi suất, phí hồ sơ, phí dịch vụ và các phí bắt buộc.

Ở catalog vay hiện tại, trường hiển thị dưới nhãn APR được tính lại từ dòng tiền mô phỏng, gồm số tiền thực nhận sau phí trả trước và toàn bộ các khoản trả theo lịch. Tuy vậy, nếu catalog chưa có đủ phí bắt buộc, bảo hiểm hoặc cách tính theo ngày của hợp đồng, con số này vẫn chưa phải APR pháp lý đầy đủ.

APR thực cần tính từ dòng tiền: ngày 0 là số tiền người vay thực nhận; các kỳ sau là khoản phải trả. Lịch tháng dùng IRR tháng quy đổi thành `APR = IRR tháng × 12 × 100`; lịch ACTUAL_365 dùng XIRR với số ngày thực tế. Đây là APR mô phỏng theo dữ liệu catalog, không phải APR pháp lý nếu còn thiếu phí hoặc điều khoản hợp đồng.

### 6.1. Catalog lãi và phí

Mỗi sản phẩm có thể lưu:

- `nominalRateMin`/`nominalRateMax`: khoảng lãi công bố hoặc khoảng dùng cho mô phỏng.
- `promoMonths`: số tháng ưu đãi.
- `referenceRateName`, `referenceRatePct`, `floatingMargin`: lãi tham chiếu + biên độ. Khi đủ hai thành phần, lãi thả nổi được mô phỏng bằng `referenceRatePct + floatingMargin`; nếu chưa đủ, hệ thống dùng mức catalog được ghi rõ trong `rateAssumption`.
- `effectiveDate`, `rateValidUntil`: thời gian dữ liệu được phép xuất hiện trong kết quả.
- `upfrontFeeRate`, `insuranceFeeRate`, `upfrontFeeVnd`, `appraisalFeeVnd`, `registrationFeeVnd`, `otherUpfrontFeeVnd`, `monthlyFeeVnd`, `earlySettlementFeeRate`: phí theo tỷ lệ, phí cố định, phí định kỳ và phí tất toán.

`upfrontFeeVnd` trong response là tổng phí trả trước đã biết. `feeSummary` tách phần theo tỷ lệ, phần cố định, bảo hiểm, thẩm định, đăng ký, phí khác và tỷ lệ tất toán để người dùng không nhầm số tiền vay với số tiền thực nhận.

## 7. DTI và độ phù hợp

DTI (`Debt-to-Income`) là tỷ lệ thu nhập dùng để trả nợ.

`DTI = (nợ hiện tại + khoản trả mới) / thu nhập tháng × 100`.

Tiền còn lại = thu nhập - chi phí sinh hoạt - nợ hiện tại - khoản trả mới.

Để không đánh giá thấp áp lực trả nợ, khoản trả mới dùng cho DTI là khoản lớn nhất trong lịch cơ sở, không mặc định chỉ là tháng đầu.

Ngưỡng tham khảo:

| DTI | Nhóm |
|---:|---|
| <= 35% | `SAFE` |
| > 35% và <= 45% | `MODERATE` |
| > 45% và <= 50% | `HIGH_PRESSURE` |
| > 50% | `CRITICAL_OVERLOAD` |

Điểm phù hợp mô phỏng khi có DTI là `clamp(100 - DTI, 0, 100)`. Ví dụ DTI 24% tương ứng 76/100. Đây không phải điểm CIC và không bảo đảm được duyệt.

## 8. Uy tín và xếp hạng

Điểm uy tín phản ánh chất lượng nguồn dữ liệu, không phản ánh khả năng trả nợ. Catalog chính thức đã xác minh được điểm cao hơn nguồn web tham khảo; nguồn tham khảo phải có chú thích cần đối chiếu.

Thứ tự xếp hạng hiện tại:

1. `trustScore` giảm dần.
2. `fitScore` giảm dần.
3. Tiêu chí người dùng chọn: APR thấp, tổng chi phí thấp hoặc khoản trả tháng thấp.

Vì uy tín được ưu tiên trước, gói có nguồn chính thức có thể đứng trước gói có lãi suất tham khảo thấp hơn.

## 9. Công thức đầu tư / tích lũy

Với vốn ban đầu `V0`, góp tháng `C`, lợi suất năm `R`, lợi suất tháng `r = R / 100 / 12` và `n` tháng, mỗi tháng cập nhật: `giá trị mới = giá trị cũ × (1 + r) + C`.

Tổng tiền tự góp = `V0 + C × n`.

Kết quả gồm `grossValueVnd` trước phí/thuế, `sellFeeVnd`, `taxVnd`, `netValueVnd` sau phí/thuế và `netProfitVnd = netValueVnd - tổng tiền góp`.

Hiện tại lợi suất cố định là 5%/năm. Nếu người dùng góp tổng cộng 92 triệu và giá trị ròng là 96 triệu, lãi ròng mô phỏng là khoảng 4 triệu; không có nghĩa chắc chắn nhận được số tiền đó.

## 10. Luồng so sánh thủ công

API đọc số tiền và phí trả trước, xác định số tiền thực nhận, tạo lịch trả nợ, tính tổng lãi/tổng trả và tính APR bằng IRR. Giao diện hiển thị khoản trả tháng, Tổng lãi ở bên trái và APR ở bên phải của mỗi thẻ.

## 11. Cấu trúc dữ liệu chính

Request vay có các trường: `principalVnd`, `termMonths`, `productCategory`, `priority`, `disbursementDate`, `checkEntityName`, `dtiOverride` và `rateShockDeltaPct`.

Kết quả vay có `sessionId`, danh sách `offers`, `dtiAssessment` và `meta` gồm trạng thái catalog/lưu lịch sử nếu có.

Kết quả đầu tư có một `scenario` với `annualReturnPct`, `totalContributedVnd`, `grossValueVnd`, `sellFeeVnd`, `taxVnd`, `netValueVnd` và `netProfitVnd`.

## 12. Lỗi và fallback

- Không có sản phẩm: hiển thị chưa có dữ liệu phù hợp, không tự gắn nhãn sản phẩm khác loại.
- Tổ chức không xác minh: chặn request và chuyển sang forensic.
- AI không kết nối: công thức tài chính vẫn chạy; chỉ phần phân loại/giải thích AI bị thiếu hoặc fallback.
- Database tạm thời lỗi: lưu lịch sử có thể thất bại, nhưng chế độ degraded có thể vẫn trả kết quả tính toán.

## 13. Chạy local

```powershell
cd D:\Momo\AI-DSF
$env:COREPACK_HOME="D:\Momo\.corepack"
docker compose up -d
docker compose ps
corepack pnpm install
corepack pnpm --filter @fincopilot/shared-types build
corepack pnpm --filter @fincopilot/financial-math build
corepack pnpm --filter api exec prisma generate
corepack pnpm --filter api db:migrate
corepack pnpm --filter api db:seed
```

API ở terminal 1: `corepack pnpm --filter api dev`.

Web ở terminal 2: `corepack pnpm --filter web dev`.

Địa chỉ: `http://localhost:3000`, khảo sát tại `http://localhost:3000/survey`, API tại `http://localhost:4000`.

## 14. Kiểm thử

```powershell
corepack pnpm --filter @fincopilot/financial-math test
corepack pnpm --filter api test -- survey-calc
corepack pnpm --filter web exec tsc --noEmit --incremental false
corepack pnpm --filter api exec tsc --noEmit --incremental false -p tsconfig.json
```

Checklist giao diện:

1. Tín chấp: nhập số tiền, kỳ hạn, thu nhập, chi phí, nợ; kiểm tra khoản trả, APR, lịch và DTI.
2. Thế chấp: chọn thế chấp; xác nhận chỉ có catalog thế chấp thật sự mới được hiển thị.
3. Đầu tư: nhập vốn, góp tháng, thời gian; xác nhận chỉ có một kết quả với 5%/năm.
4. So sánh thủ công: nhập A/B; kiểm tra Tổng lãi bên trái và APR bên phải.
5. Trust Filter: nhập tổ chức lạ; xác nhận bị chặn và chuyển `/forensic`.

## 15. Giới hạn và nguyên tắc an toàn

- Uy tín là điểm chất lượng nguồn, không phải điểm tín dụng.
- APR catalog có thể mới là lãi suất danh nghĩa nếu thiếu dữ liệu phí.
- `ACTUAL_365` chỉ áp dụng cho sản phẩm đã được catalog xác nhận cơ sở ngày; nếu người dùng không nhập ngày, API dùng ngày hiện tại và ghi rõ đây là giả định.
- Ngày hết hiệu lực không tự cập nhật lãi suất mới; cần chạy đồng bộ catalog và đối chiếu nguồn chính thức.
- Vay thế chấp cần catalog riêng trước khi so sánh thực tế.
- Lợi suất 5% là giả định, không phải cam kết.
- Dữ liệu web phải được đối chiếu với website chính thức.
- Không gọi sản phẩm là đã duyệt chỉ vì có trong catalog.
- Không kết luận tổ chức phạm pháp chỉ vì chưa xác minh được.
- Không dùng AI để thay đổi số liệu do bộ công thức tạo ra.
- Không commit `.env` hoặc API key.

## 16. Ma trận mục đích vay và nguồn đối chiếu

Phương thức tính là thuộc tính của từng sản phẩm trong catalog, không phải một quy tắc cứng cho mọi ngân hàng cùng mục đích. Snapshot hiện có các nhóm sau:

| Mục đích | Phương thức đang cấu hình | Căn cứ mô phỏng |
|---|---|---|
| Tín chấp theo lương | VIB: `FLAT_RATE`; VPBank/TPBank: `REDUCING_BALANCE` | VIB công bố 1,9%/tháng và mô tả vay trả góp theo lãi phẳng; các sản phẩm còn lại ghi rõ giả định dư nợ giảm dần |
| Mua nhà | `REDUCING_BALANCE` | Các trang sản phẩm có công cụ/bảng tính theo dư nợ giảm dần; lãi sau ưu đãi phải được ghi rõ hoặc đánh dấu giả định |
| Mua ô tô | VIB: `DECLINING_PRINCIPAL`; VPBank: `REDUCING_BALANCE` | VIB minh họa gốc hàng tháng bằng tiền vay chia số tháng và lãi trên dư nợ; sản phẩm VPBank được mô phỏng dư nợ giảm dần |
| Bổ sung vốn kinh doanh | `DECLINING_PRINCIPAL` | Snapshot Agribank/ACB ghi mô phỏng gốc đều và lãi trên dư nợ còn lại |
| Trả góp tiêu dùng | `FLAT_RATE` | FE Credit dùng khoảng lãi theo tháng trên dư nợ ban đầu; Home Credit có mức quy đổi lãi phẳng |

Các nguồn chính thức đã dùng để đối chiếu:

- Vietcombank, vay mua nhà/đất: https://www.vietcombank.com.vn/vi-VN/KHCN/SPDV/Vay/Vay-mua-nha-dat
- BIDV, vay mua ô tô: https://bidv.com.vn/vn/ca-nhan/san-pham-dich-vu/vay-ca-nhan/vay-mua-o-to
- VIB, vay tiêu dùng tín chấp: https://www.vib.com.vn/vn/vay-tieu-dung
- VIB, cách tính vay mua ô tô: https://www.vib.com.vn/vn/cam-nang/vay/vay-mua-oto/vay-mua-xe
- Techcombank, vay mua bất động sản: https://techcombank.com/khach-hang-ca-nhan/vay/vay-mua-nha/vay-mua-nha-o
- Agribank, vốn ưu đãi kinh doanh: https://www.agribank.com.vn/wcm/connect/AGBank/khuyen-mai/khuyen-mai-ca-nhan/Tin-dung-uu-dai/Chuong-trinh-von-uu-dai-kinh-doanh-but-pha
- FE Credit, lãi suất vay mua xe: https://www.fecredit.com.vn/cam-nang-truc-tuyen/meo-tai-chinh/lai-suat-vay-mua-xe/

Các mức lãi suất là dữ liệu có thời hạn và phụ thuộc hồ sơ. Khi snapshot hết hiệu lực, cần cập nhật lại `config/loan-rate-snapshot.json`, giữ URL nguồn, ngày hiệu lực, phương thức tính và ghi chú giả định.
