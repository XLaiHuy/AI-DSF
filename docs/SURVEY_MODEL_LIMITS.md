# Giới hạn mô hình tính khoản vay

`calcMethod` thuộc về từng sản phẩm trong catalog; cùng một mục đích vay không có nghĩa mọi ngân hàng dùng cùng một phương thức.

- Đã hỗ trợ lãi theo ngày thực tế/365 cho sản phẩm có `interestBasis = ACTUAL_365`, gồm ngày giải ngân, ngày trả kỳ đầu tùy chỉnh (mặc định cộng 1 tháng nếu bỏ trống), ngày trả và số ngày lãi trong từng kỳ, cũng như **ân hạn gốc** (`gracePeriodMonths`, chỉ trả lãi trong giai đoạn đầu) cho cả hai cơ sở tính lãi. Trả gốc theo quý, giải ngân nhiều đợt và số dư thay đổi giữa hai ngày chưa được mô hình hóa.
- Với lãi suất thả nổi, nếu catalog không có mức tham chiếu cho giai đoạn sau, hệ thống không ngoại suy tổng chi phí cho kỳ hạn dài; chỉ cho tính trong phạm vi có dữ liệu.
- Nhãn “thế chấp” chỉ là phân nhóm catalog. Hệ thống chưa tự tính giá trị tài sản, LTV, phí công chứng hoặc phí đăng ký.
- Khi có hợp đồng cụ thể, cần dùng số liệu trong hợp đồng hoặc kết quả giám định thay cho lãi suất tham khảo trong catalog.

## Quy tắc chống tính sai

- Gói `PROMO_THEN_FLOATING` chỉ được tính vượt qua thời gian ưu đãi khi snapshot có mức lãi sau ưu đãi. Nếu thiếu, API trả `NO_MATCH` thay vì kéo dài lãi ưu đãi cho toàn bộ khoản vay.
- DTI dùng khoản trả lớn nhất trong lịch cơ sở, không chỉ dùng tháng đầu. Cách này không đánh giá thấp nghĩa vụ với lịch gốc đều hoặc lịch có lãi suất tăng sau ưu đãi.
- Gói `FLOATING` có một khoảng lãi suất sẽ dùng biên trên của khoảng hiện có cho mô phỏng; đây là giả định thận trọng, không phải lãi suất được ngân hàng cam kết.
- Với sản phẩm `MONTHLY_12`, kết quả vẫn là mô phỏng theo tháng. Với `ACTUAL_365`, hệ thống suy ra các kỳ tiếp theo bằng cách cộng tháng từ ngày trả kỳ đầu (hoặc ngày giải ngân nếu không nhập ngày trả kỳ đầu); ngày đến hạn, quy tắc làm tròn, ngày nghỉ và cách ghi nhận giải ngân thực tế của ngân hàng có thể khác.
- Lãi tham chiếu + biên độ chỉ được tính trực tiếp khi catalog có đủ `referenceRatePct` và `floatingMargin`; thiếu một thành phần thì phải dùng kịch bản catalog được ghi rõ, không được coi là báo giá ràng buộc.
- Các phí chỉ làm tăng APR khi đã có dữ liệu trong catalog. Phí chưa biết, bảo hiểm bắt buộc chưa khai báo hoặc phí phát sinh theo tài sản bảo đảm không được tự đoán.
