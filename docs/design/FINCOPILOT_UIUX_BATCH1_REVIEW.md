# FINCOPILOT — Kết quả Vòng 1 của review UI/UX độc lập

**Ngày:** 01/12/2026. **Phạm vi:** chỉ Radar Cảnh báo, kết quả Survey sau khi tính và bằng chứng Giám định. Không triển khai Vòng 2–3. Bản vá bàn giao trên nhánh `feature/uiux-batch1-latest-dev` dựa trên `origin/dev` tại `39ff4a2`; nhóm sẽ review trước khi merge vào `dev`.

## Cập nhật đồng bộ `dev` và kiểm tra conflict (01/12/2026)

- Đã fetch `origin/dev` và fast-forward nhánh Vòng 1 từ `72ca72b` lên `39ff4a2` (2 commit mới, PR #12 của Tân). Sau đó chuyển toàn bộ bản vá chưa commit sang **nhánh `dev` local** và fast-forward `dev` local tới cùng `39ff4a2`. Tại bước đồng bộ này không tạo merge commit hay cập nhật remote. File chưa commit được giữ bằng stash và bản sao tạm rồi áp lại; commit nền trùng `origin/dev`.
- `dev` mới sửa 19 file; chỉ `SurveyWorkspace.tsx` và `RefinanceWorkspace.tsx` trùng đường dẫn với bản vá Vòng 1. Thử `git apply --check` và `git apply --3way` trong worktree tạm đều **áp sạch, không conflict**. Diff sau fast-forward chỉ thêm phần xác nhận/focus kết quả; các thay đổi catalog, bố cục và tính toán mới của Tân vẫn còn. Không có file chưa theo dõi nào trùng tên với file mới của `dev`.
- Build web lần đầu trên `39ff4a2` phát hiện hai biến không dùng (`amount`, `rateNote`) trong phần Survey do commit mới mang vào. Đã bỏ hai binding thừa, không đổi hành vi; **production build sau đó đạt** (10 route), `git diff --check` đạt.
- Docker Desktop hiện không kết nối được (`dockerDesktopLinuxEngine` pipe không tồn tại), nên **chưa chạy lại bộ E2E có API/database trên `39ff4a2`**. Các ảnh/số liệu E2E đầy đủ bên dưới thuộc nền `72ca72b`. Đã chụp thêm Radar và Survey đầu vào trên `39ff4a2` bằng mock API, cùng một fixture tổng hợp để kiểm bố cục kết quả Survey 320/390px; đây không phải dữ liệu gói thật. Không chỉnh backend, schema hay database trong lần đồng bộ này.
- Ảnh kiểm tra nhanh trên `39ff4a2`: [Radar 1440](../../artifacts/uiux-batch1/on-dev-39ff4a2/radar-alerts-1440.png), [Radar 390](../../artifacts/uiux-batch1/on-dev-39ff4a2/radar-alerts-390.png), [Radar 320](../../artifacts/uiux-batch1/on-dev-39ff4a2/radar-alerts-320.png), [Survey đầu vào 390](../../artifacts/uiux-batch1/on-dev-39ff4a2/survey-input-390.png). Các ảnh này dùng mock API để soát bố cục, không thay cho E2E có database.

## 1. Git và dữ liệu dùng để đối chiếu

- Đã đọc toàn bộ `FINCOPILOT_INDEPENDENT_UIUX_REVIEW.md` và `FINCOPILOT_CODEX_UIUX_IMPROVEMENT_BATCHES.md` trong ZIP người dùng cung cấp. Review độc lập dựa trên 124 ảnh.
- **Đính chính nền Git:** lượt đầu làm ở `0c7f706`; khi người dùng nhắc, đã `git fetch origin dev` và xác nhận `origin/dev` mới là `72ca72b`, đi trước 20 commit. Đó là nền của bộ ảnh và test Vòng 1 bên dưới. Sau lượt đồng bộ mới, worktree ở nhánh `dev` local, HEAD `39ff4a2`, bằng `origin/dev` tại lúc kiểm tra; các thay đổi Vòng 1 khi ấy nằm trong working tree, chưa commit. Bản vá cũ và bản đã ghép được giữ trong Git stash và file sao lưu tạm; mọi thay đổi chưa commit, kể cả `artifacts/` có sẵn, được bảo vệ.
- Bản vá Vòng 1 đã được ghép vào code `dev` mới. Các xung đột ở `ForensicReport.tsx`, `SurveyWorkspace.tsx`, `RefinanceWorkspace.tsx` đã xử lý thủ công để giữ X-Ray hợp đồng, Goal, NO_MATCH và handoff mới của `dev`. Mọi diff nguồn chỉ thuộc frontend Radar/Survey/Giám định và test E2E liên quan; không sửa API, Prisma, migration, công thức tài chính, logic AI, consent hay auth.
- Đã tạo **database thử nghiệm riêng** `fincopilot_uiux_batch1_dev_20261201` trong container PostgreSQL thử nghiệm có sẵn, áp 20 migration và seed của `dev` để chạy API cục bộ. Không dùng database dự án. Seed mới cố ý để các sản phẩm tài chính mẫu ở trạng thái *inactive*, do đó các luồng khảo sát dựa trên danh mục trả về 0 gói; UI phải diễn đạt đúng trạng thái này. Không có RSS, AI trả phí hay dữ liệu production trong lượt UI.
- Bộ ảnh so sánh `before-current-dev/` và `after-current-dev/` được chụp trên **cùng commit nền `72ca72b`, cùng API và cùng database thử nghiệm**; chưa chụp lại sau PR #12. Bộ ảnh cũ `before/`, `after/` được giữ để truy vết lượt đầu, không dùng làm đối chứng cho bản `dev` mới.

## 2. Đối chiếu đủ mười nhận xét của review độc lập

| # | Kết quả đối chiếu source + ảnh thực tế | Quyết định Vòng 1 |
|---|---|---|
| 01 Radar Cảnh báo | **Xác nhận.** `ThreatTrendBoard` từng render ngay sau intro trong `apps/web/src/app/radar/page.tsx`, trước `publishedAlerts`; [ảnh trước 1440](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-1440-viewport.png) chỉ thấy bảng xu hướng, không thấy bài cảnh báo. | **Đã sửa.** |
| 02 Survey sau tính | **Đúng một phần, cần chỉnh cách mô tả.** Ảnh handoff cũ cuộn lại đầu trang. Khi thử click thật ở 390/320px, Playwright tự cuộn tới nút; [ảnh trước 390](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-390-viewport.png) đã thấy trạng thái không có gói ngay dưới form, nhưng không có xác nhận phép tính hoàn tất. Tuy nhiên `SurveyWorkspace`/`RefinanceWorkspace` chỉ lưu kết quả, chưa thông báo hoàn tất hay đưa focus có chủ đích. | **Đã sửa** phần xác nhận/focus/đường tới kết quả, không tạo KPI trùng. |
| 03 Giám định | **Xác nhận.** Trong `ForensicReport.tsx`, `IncidentActionKit` (mẫu trình báo) từng ở ngay sau verdict; `Explanation` và `FersEvidenceLedger` nằm sâu hơn. [Ảnh trước 390](../../artifacts/uiux-batch1/before-current-dev/forensic-result-390-viewport.png) cho thấy mẫu trình báo chiếm màn đầu. | **Đã sửa.** |
| 04 Bảng mobile | **Xác nhận thiếu gợi ý trực quan**, không xác nhận bảng mất chức năng cuộn: `DataCatalogPanel.tsx` và bảng đầu tư trong `SurveyWorkspace.tsx` đã có vùng `overflow`/focus. [Admin 390](../../artifacts/ui-review-handoff/02_MOBILE/admin-catalog-390-viewport.jpg). | Để Vòng 2; không sửa bảng. |
| 05 Header Radar mobile | **Xác nhận ở Xu hướng/Dành cho bạn** qua `radar/page.tsx`, `desk.css` và [ảnh Xu hướng 390](../../artifacts/ui-review-handoff/02_MOBILE/radar-trending-mobile-390-viewport.png). Tab Cảnh báo đã có cách thu gọn riêng. | Để Vòng 2; giữ shell Bace. |
| 06 Input Giám định 320 | **Xác nhận mật độ ví dụ cao** trong `ForensicWorkbench.tsx` và [ảnh 320](../../artifacts/ui-review-handoff/02_MOBILE/forensic-input-320-viewport.jpg). Ảnh không chứng minh bàn phím ảo che composer. | Để Vòng 2; không sửa input. |
| 07 Profile guest | **Xác nhận thứ tự** form tài chính trước login trong `ProfileCenter.tsx`; [ảnh guest 390 full](../../artifacts/ui-review-handoff/02_MOBILE/profile-guest-390-full.jpg). CTA đã có anchor tới login, nên không phải lối cụt; khả năng hiểu về lưu dữ liệu cần test tương tác. | Để Vòng 2. |
| 08 Admin KPI | **Xác nhận bốn card trước queue** trong `ThreatReviewPanel.tsx`; [ảnh 390](../../artifacts/ui-review-handoff/02_MOBILE/admin-review-390-viewport.jpg). `0%` đi cùng `0/0` là dữ liệu thử; ý nghĩa nghiệp vụ khi chưa có mẫu chưa được quyết định. | Để Vòng 3 và hỏi chủ module. |
| 09 Hai featured Xu hướng | **Xác nhận hình minh họa lặp** với fixture cùng chủ đề qua `CategoryArtwork.tsx`/`EditorialImage.tsx` và [ảnh 1440](../../artifacts/ui-review-handoff/01_DESKTOP/radar-trending-desktop-viewport.png). Nhãn `Xu hướng #1/#2` dựa trên vị trí mảng; cơ sở xếp hạng API chưa được xác minh trong lượt UI này. | Để Vòng 3; không đổi nhãn/ảnh. |
| 10 Daily Brief | **Xác nhận khung mục đồng dạng** trong `RadarDailyBrief.tsx`; [ảnh mở rộng](../../artifacts/ui-review-handoff/02_MOBILE/radar-daily-brief-expanded-mobile-390-brief-focus.png). Sáu câu lặp là fixture synthetic, không chứng minh AI thật lặp. | Để Vòng 3. |

## 3. Thay đổi đã triển khai

### Radar Cảnh báo

- `apps/web/src/app/radar/page.tsx`: render cảnh báo **đã xác minh và đã công bố** trước bảng `Xu hướng thủ đoạn lừa đảo`; không thay điều kiện lọc/công bố. Khi danh sách trống, trạng thái rỗng vẫn ở trước bảng.
- `apps/web/src/components/radar/ThreatTrendBoard.tsx`: khi dưới ngưỡng thống kê, ghi rõ các thủ đoạn bên dưới là **danh mục tham chiếu**, không phải kết quả tăng/giảm trong kỳ. `apps/web/src/app/radar/desk.css` chỉ thêm khoảng cách theo thứ tự mới.
- [Ảnh sau desktop](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-1440-viewport.png) cho thấy headline, một phần tóm lược và hình cảnh báo đầu trong 900px; [mobile](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-390-viewport.png) giữ lối Giám định, search/tab, link nguồn và hình minh họa có chú thích.

### Survey

- Trước sửa, click thật đưa nút và trạng thái không có gói vào viewport, nhưng focus rơi về `body`; ảnh cũ cuộn về đầu trang nên phóng đại khoảng cách đến kết quả. Không làm một thẻ số liệu tài chính mới.
- `SurveyWorkspace.tsx`, `RefinanceWorkspace.tsx` và `SurveyResultArrival.tsx`: sau khi API trả thành công, bốn chế độ Survey hiện một dòng `Đã tính xong · N phương án` với **N từ `offers.length` của response**, hoặc `chưa có phương án phù hợp` khi danh mục không trả gói; focus/scroll đến dòng này; có link `Xem kết quả chi tiết` (hoặc `Xem lý do` khi 0 gói) và `Sửa thông tin`. Link hash tới section/form được focus đúng. Kết quả và biểu đồ cũ giữ nguyên.
- Vòng chụp đầu phát hiện dòng xác nhận desktop bị cắt ở đáy ảnh. Đã đổi vị trí cuộn sang giữa viewport rồi chụp lại. [Ảnh sau 1440](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-1440-viewport.png), [390](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-390-viewport.png) và [320](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-320-viewport.png) đều thấy dòng xác nhận và trạng thái không có gói trên seed `dev` mới. Không đổi thuật toán, thứ tự gói hay API.
- Sau PR #12, kiểm tra fixture có tên tổ chức dài xác nhận hàng gói vay 320/390px ép tên xuống cột quá hẹp. Đã xếp tên và tiền trả tháng thành hai hàng trên mobile; từ `sm` trở lên giữ hai cột. [320 trước](../../artifacts/uiux-batch1/on-dev-39ff4a2/survey-offer-synthetic-320.png) → [320 sau](../../artifacts/uiux-batch1/on-dev-39ff4a2/survey-offer-synthetic-after-320.png); [390 trước](../../artifacts/uiux-batch1/on-dev-39ff4a2/survey-offer-synthetic-390.png) → [390 sau](../../artifacts/uiux-batch1/on-dev-39ff4a2/survey-offer-synthetic-after-390.png). Fixture chỉ dùng để thử bố cục, không phải gói vay thực.

### Giám định

- `ForensicReport.tsx`, `FersAssessment.tsx`: verdict → tối đa ba **lý do mô tả đã có trong audit** → link mở Sổ bằng chứng và link quy định khi API có URL hợp lệ → việc nên làm ngay → giải thích đầy đủ → mẫu trình báo tùy chọn. Link bằng chứng mở `<details>`, cuộn tới và focus summary. Khi không có lý do để tóm tắt, UI nói rõ; không kéo raw `quoteOrDecoded` hoặc `evidenceQuote` lên màn đầu.
- Kết luận FERS, mức chắc chắn, nguồn, dấu hiệu chi tiết, nội dung pháp luật, dữ liệu kiểm toán và bản in giữ nguyên; chỉ đổi thứ tự/điểm vào của UI. [Ảnh sau 390](../../artifacts/uiux-batch1/after-current-dev/forensic-result-390-viewport.png) và [320](../../artifacts/uiux-batch1/after-current-dev/forensic-result-320-viewport.png) thấy lý do/link ngay dưới kết luận, rồi phần ứng cứu.

## 4. Ảnh trước/sau cùng viewport

Mỗi cặp được chụp trên cùng nền `origin/dev` và cùng API/database thử nghiệm trước và sau thay đổi; `viewport` giữ hành vi cuộn thật. Ảnh `full` desktop chỉ dùng CSS tạm trong Playwright để mở vùng cuộn lồng, nhằm thấy toàn nội dung; không dùng ảnh đó để kết luận sticky behavior. Ảnh Survey là **sau click thật**, không cuộn tay về đầu trang.

| Màn | Kích thước | Trước | Sau |
|---|---:|---|---|
| Radar Cảnh báo | 1440×900 | [viewport](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-1440-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-1440-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-1440-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-1440-full.png) |
| Radar Cảnh báo | 390×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-390-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-390-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-390-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-390-full.png) |
| Radar Cảnh báo | 320×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-320-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/radar-alerts-320-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-320-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/radar-alerts-320-full.png) |
| Survey Vay sau tính | 1440×900 | [viewport](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-1440-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-1440-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-1440-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-1440-full.png) |
| Survey Vay sau tính | 390×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-390-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-390-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-390-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-390-full.png) |
| Survey Vay sau tính | 320×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-320-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/survey-loan-post-submit-320-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-320-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/survey-loan-post-submit-320-full.png) |
| Giám định kết quả | 1440×900 | [viewport](../../artifacts/uiux-batch1/before-current-dev/forensic-result-1440-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/forensic-result-1440-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/forensic-result-1440-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/forensic-result-1440-full.png) |
| Giám định kết quả | 390×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/forensic-result-390-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/forensic-result-390-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/forensic-result-390-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/forensic-result-390-full.png) |
| Giám định kết quả | 320×844 | [viewport](../../artifacts/uiux-batch1/before-current-dev/forensic-result-320-viewport.png) · [full](../../artifacts/uiux-batch1/before-current-dev/forensic-result-320-full.png) | [viewport](../../artifacts/uiux-batch1/after-current-dev/forensic-result-320-viewport.png) · [full](../../artifacts/uiux-batch1/after-current-dev/forensic-result-320-full.png) |

Đã mở xem ảnh sau ở cả ba kích thước. Script chụp tạo **18 ảnh trước + 18 ảnh sau**; kiểm tra chiều rộng/chiều cao viewport hợp lệ và cả 9 cặp viewport trước/sau đều khác nhau. Radar 1440 có lead trước board; Survey 1440/390/320 không cắt dòng hoàn tất và nói rõ chưa có phương án; Giám định 390/320 có lý do và link bằng chứng trong màn đầu. Không thấy tràn ngang trong các test có assertion; chưa kiểm mọi viewport hay thiết bị thật.

## 5. Kiểm thử

Trên `39ff4a2` sau chuyển sang `dev` local: **production web build đạt** (10 route, bao gồm kiểm tra type và lint). Playwright chạy với fixture gói vay tổng hợp ở 320/390px: response đúng schema, tên tổ chức rộng lần lượt 209/260px, không tràn ngang; đã xem ảnh sau render. Radar Cảnh báo được mở và chụp ở 1440/390/320px với mock API. E2E cần API/PostgreSQL chưa chạy lại vì Docker daemon không hoạt động.

### Kết quả lịch sử trên `72ca72b` (trước PR #12)

| Kiểm tra | Kết quả thực tế |
|---|---|
| `corepack pnpm install --frozen-lockfile` (pnpm 10.33.2), build `shared-types`, `financial-math`, API và web | **Đạt** sau khi dùng đúng pnpm của repo. Lượt cài đầu bằng pnpm 11 thất bại vì chính sách build script; đã hoàn nguyên thay đổi tự sinh trong `pnpm-workspace.yaml`. Web production build sau khi ghép Vòng 1 exit 0, tạo 10 route. Máy đang dùng Node 22.19.0 trong khi repo yêu cầu Node ≥24; cần chạy lại ở runtime chuẩn của team. |
| PostgreSQL thử nghiệm | 20 migration áp thành công trên database **mới, riêng biệt**; Prisma Client generate, seed và API build đạt. Không chỉnh file schema/migration. |
| Radar Playwright: `fraud-alert-ui.spec.ts`, `threat-trends.spec.ts` | **15/15 đạt** trên build `72ca72b` + bản vá Vòng 1; gồm trạng thái rỗng/tải/lỗi, công bố/xác minh, thứ tự bài trước board và 1440/390/320. |
| Survey Playwright: `survey-result-entry.spec.ts` | **2/2 đạt** sau khi test đọc `offers.length` và chấp nhận trạng thái 0 gói do seed inactive. Bao phủ bốn chế độ cũ ở 390px, Vay ở 320px, focus, link tới kết quả/lý do, quay lại form và không tràn ngang. Chế độ Goal mới chưa nằm trong Vòng 1. |
| Giám định Playwright: `fers-assessment.spec.ts` | **3/3 đạt** ở 1280/390/320; kiểm thứ tự kết luận → lý do → actions, lối mở/focus Sổ bằng chứng, bản xuất STIX và không tràn ngang. X-Ray mới của `dev` còn trong code. |
| Upstream `refinance-contract.spec.ts` | **1/5 đạt; 4/5 fail** tại assertion `offers` phải có 3 gói, nhưng API trên database thử nghiệm mới trả `[]` vì seed đánh dấu toàn bộ sản phẩm mẫu inactive. Đây là điều kiện dữ liệu của `dev` mới tại bước assertion này; bốn test dừng ở đây nên các assertion phía sau chưa được kiểm. Không kích hoạt gói mẫu để làm test xanh giả. |
| `web typecheck`, `web lint`, ESLint các test liên quan, `git diff --check` | **Đạt**, exit 0. Không có diff Backend/schema. |

Một lượt tổng hợp 25 test sau khi ghép: **21 đạt, 4 fail** đúng ở assertion Đảo nợ nêu trên. Kiểm tra ở đây dùng fixture Radar và PostgreSQL/Redis thử nghiệm cho Survey/Giám định. Chưa xác nhận nguồn tin thật, hiệu quả AI, quyền ảnh hay bàn phím ảo và screen reader trên thiết bị vật lý.

## 6. Còn tồn tại và đề xuất dừng

- **Vòng 2–3 chưa làm**: bảng mobile, header Radar trên các tab tin, input Giám định 320, Profile guest, Admin KPI, ảnh featured Xu hướng và Daily Brief. Các mục này đã được đối chiếu ở §2 nhưng cần duyệt phạm vi riêng.
- Giám định mới được chụp với **một tình huống nguy cơ cao**. Cần fixture nguy cơ thấp/thiếu bằng chứng để đánh giá giọng điệu và thứ tự sau này. Không có nguồn pháp lý mới nào được tạo ở frontend.
- Survey chụp trước/sau chi tiết cho luồng Vay với **0 gói đúng trạng thái seed mới**; test tương tác phủ bốn chế độ cũ, trong đó Tự nhập vẫn tạo phương án. Chế độ Goal mới, dữ liệu gói đang hoạt động, bàn phím ảo và screen reader đầy đủ chưa được kiểm trong Vòng 1. Bốn test Đảo nợ upstream cần fixture sản phẩm hoạt động có nguồn kiểm chứng trước khi có thể đạt trên database trống này.
- Radar thống kê xu hướng lấy môi trường thử; câu danh mục nói rõ ngưỡng, nhưng việc đánh giá xu hướng thật cần dữ liệu đủ mẫu. Không xác minh RSS hoặc quyền ảnh trong lượt này.

**Đề xuất:** đưa bộ ảnh này cho nhóm xem để quyết định chấp thuận Vòng 1. Ba mục ưu tiên có thay đổi cụ thể và test UI mục tiêu đạt trên fixture; bốn test Đảo nợ phụ thuộc dữ liệu sản phẩm còn fail; chưa coi đó là phê duyệt sản phẩm hoặc dữ liệu production. **Dừng tại Vòng 1**, không bắt đầu Vòng 2 khi chưa có phản hồi của người dùng.
