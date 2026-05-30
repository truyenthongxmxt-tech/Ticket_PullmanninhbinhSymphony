import nodemailer from 'nodemailer';
import { dbService } from './server-db';
import { Order, EmailLog } from './src/types';

// Create helper to generate a stunning HTML ticket email matching the user's template
function generateTicketHtml(order: Order, formattedSeats: string): string {
  const seatsList = order.seatIds.map(id => {
    const parts = id.split('-');
    const category = parts[0].toUpperCase();
    const num = parts[1];
    return `<span style="display:inline-block; padding: 2px 6px; background-color: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; font-family: monospace; font-weight: bold; margin-right: 4px; color: #334155;">${category} #${num}</span>`;
  }).join(' ');

  const orderDate = new Date(order.createdAt);
  const formattedDate = `${String(orderDate.getDate()).padStart(2, '0')}/${String(orderDate.getMonth() + 1).padStart(2, '0')}/${orderDate.getFullYear()}`;

  const CATEGORY_DETAILS: Record<string, { name: string; price: number }> = {
    svip: { name: 'SVIP', price: 3500000 },
    platinum: { name: 'PLATINUM', price: 2800000 },
    gold: { name: 'GOLD', price: 2300000 },
    silver: { name: 'SILVER', price: 1800000 },
    standard: { name: 'STANDARD', price: 1500000 }
  };

  const categoryGroups: Record<string, { name: string; price: number; count: number }> = {};

  for (const seatId of order.seatIds) {
    const parts = seatId.split('-');
    const catKey = parts[0].toLowerCase();
    const catInfo = CATEGORY_DETAILS[catKey] || { name: catKey.toUpperCase(), price: 0 };
    
    if (!categoryGroups[catKey]) {
      categoryGroups[catKey] = {
        name: catInfo.name,
        price: catInfo.price,
        count: 0
      };
    }
    categoryGroups[catKey].count++;
  }

  let rowIdx = 1;
  const rowsHtml = Object.values(categoryGroups).map(group => {
    const groupTotal = group.count * group.price;
    return `
      <tr>
        <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: center;">${rowIdx++}</td>
        <td style="padding: 10px; border: 1px solid #cbd5e1; font-weight: 600;">Hạng vé ${group.name}</td>
        <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: center; font-weight: 600;">${group.count}</td>
        <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">${new Intl.NumberFormat('vi-VN').format(group.price)}</td>
        <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-weight: 600;">${new Intl.NumberFormat('vi-VN').format(groupTotal)}</td>
      </tr>
    `;
  }).join('');

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 8px; background-color: #ffffff; color: #1e293b; line-height: 1.6;">
      <!-- Header Info -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <tr>
          <td>
            <h2 style="margin: 0; color: #0f172a; font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px;">PULLMAN NINH BINH SYMPHONY JUNE</h2>
            <p style="margin: 4px 0 0 0; font-size: 12px; color: #64748b; line-height: 1.4;">
              <b>Địa chỉ:</b> Số 128 Lê Thái Tổ, Khu đô thị Xuân Thành, Phường Hoa Lư, Tỉnh Ninh Bình<br>
              <b>Hotline hỗ trợ:</b> 0832 833 833<br>
              <b>Fanpage:</b> Pullman Ninh Bình<br>
              <b>Website:</b> <a href="http://event.xuanthuygroup.vn/symphonyjune" style="color: #3b82f6; text-decoration: none;">event.xuanthuygroup.vn/symphonyjune</a>
            </p>
          </td>
        </tr>
      </table>

      <!-- Border divider -->
      <div style="border-top: 1px solid #e2e8f0; margin: 15px 0;"></div>

      <!-- Main Title -->
      <div style="text-align: center; margin: 25px 0 15px 0;">
        <h1 style="margin: 0; color: #0d1b2a; font-size: 24px; font-weight: 800; letter-spacing: 1.5px;">XÁC NHẬN ĐẶT VÉ</h1>
      </div>

      <!-- Metadata Box -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px; font-size: 14px;">
        <tr>
          <td style="padding: 6px 0; width: 50%;"><b>Ngày:</b> ${formattedDate}</td>
          <td style="padding: 6px 0; width: 50%;"><b>Số:</b> #${order.id}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0;"><b>Người gửi:</b> Pullman Ninh Binh Symphony</td>
          <td style="padding: 6px 0;"><b>Khách hàng:</b> ${order.customerName}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0;"><b>Điện thoại:</b> 0832 833 833</td>
          <td style="padding: 6px 0;"><b>Số điện thoại:</b> ${order.customerPhone}</td>
        </tr>
      </table>

      <!-- Greeting -->
      <p style="font-size: 14px; margin-bottom: 20px;">
        Hân hạnh chào đón Quý khách đến với đêm nhạc Pullman Ninh Bình Symphony – “Ký ức thanh xuân”. Dưới đây là thông tin xác nhận đặt vé của Quý khách:
      </p>

      <!-- Section 1: THÔNG TIN KHÁCH THAM DỰ -->
      <div style="margin-bottom: 25px;">
        <h3 style="margin: 0 0 10px 0; font-size: 14px; font-weight: 700; color: #0f172a; border-left: 3px solid #f97316; padding-left: 8px; text-transform: uppercase;">
          1. THÔNG TIN KHÁCH THAM DỰ:
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left;">
          <thead>
            <tr style="background-color: #f8fafc; border-bottom: 2px solid #e2e8f0;">
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 8%; text-align: center;">STT</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 27%;">Tên khách</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 35%;">Thời gian diễn ra show diễn</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 12%; text-align: center;">Số lượng vé</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 18%;">Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: center;">1</td>
              <td style="padding: 10px; border: 1px solid #cbd5e1; font-weight: 600;">${order.customerName}</td>
              <td style="padding: 10px; border: 1px solid #cbd5e1;">20h00 - 22h30, ngày 13/06/2026</td>
              <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: center; font-weight: 600;">${order.seatIds.length}</td>
              <td style="padding: 10px; border: 1px solid #cbd5e1; font-family: monospace; font-size: 11px;">${seatsList}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Section 2: THÔNG TIN VÉ ĐÃ ĐẶT -->
      <div style="margin-bottom: 25px;">
        <h3 style="margin: 0 0 10px 0; font-size: 14px; font-weight: 700; color: #0f172a; border-left: 3px solid #f97316; padding-left: 8px; text-transform: uppercase;">
          2. THÔNG TIN VÉ ĐÃ ĐẶT:
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left;">
          <thead>
            <tr style="background-color: #f8fafc; border-bottom: 2px solid #e2e8f0;">
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 8%; text-align: center;">STT</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 32%;">Hạng vé</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 15%; text-align: center;">Số lượng</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 20%; text-align: right;">Đơn giá (VNĐ)</th>
              <th style="padding: 10px; border: 1px solid #cbd5e1; width: 25%; text-align: right;">Thành tiền (VNĐ)</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            <tr style="font-weight: 800; background-color: #f1f5f9;">
              <td colspan="4" style="padding: 12px 10px; border: 1px solid #cbd5e1; text-align: right; text-transform: uppercase; font-size: 12px; letter-spacing: 0.5px;">Tổng tiền (VNĐ)</td>
              <td style="padding: 12px 10px; border: 1px solid #cbd5e1; text-align: right; color: #e11d48; font-size: 15px;">${new Intl.NumberFormat('vi-VN').format(order.totalAmount)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Terms & conditions Section -->
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 15px; margin-bottom: 25px; font-size: 12px; color: #475569; line-height: 1.6;">
        <h4 style="margin: 0 0 8px 0; font-weight: 700; color: #1e293b; text-transform: uppercase; font-size: 12px; letter-spacing: 0.5px; border-bottom: 1px dashed #cbd5e1; padding-bottom: 6px;">
          ĐIỀU KHOẢN & QUY ĐỊNH THAM GIA:
        </h4>
        <ul style="margin: 0; padding-left: 16px;">
          <li>Quý khách vui lòng giữ “Xác nhận đặt vé” để quy đổi thành vé cứng khi tham gia chương trình.</li>
          <li>Vé chỉ có giá trị sử dụng đúng thời gian và khu vực ghi trên xác nhận.</li>
          <li>Ban tổ chức không hỗ trợ đổi/trả hoặc hoàn huỷ vé sau khi thanh toán thành công, trừ trường hợp chương trình bị hoãn hoặc huỷ bởi Ban tổ chức.</li>
          <li>Quý khách vui lòng có mặt trước giờ diễn tối thiểu 45 phút để làm thủ tục check-in và nhận vòng tay sự kiện.</li>
          <li>Vòng tay bắt buộc đeo trong suốt thời gian tham dự chương trình.</li>
          <li>Vòng tay chỉ có giá trị sử dụng cho 01 người và không được chuyển nhượng.</li>
          <li>Vòng tay không thể thay thế nếu bị mất, hư hỏng hoặc rách.</li>
          <li>Vui lòng xuất trình vòng tay khi vào cổng, di chuyển trong khu vực sự kiện hoặc khi được yêu cầu.</li>
          <li>Chương trình chỉ dành cho khán giả trên 16 tuổi.</li>
          <li>Vui lòng đến đúng giờ để đảm bảo có trải nghiệm trọn vẹn chương trình.</li>
          <li>Không mang theo vũ khí, chất gây nổ, chất cấm hoặc các vật dụng nguy hiểm vào khu vực sự kiện.</li>
          <li>Không quay phim, chụp ảnh, livestream chuyên nghiệp khi chưa được sự cho phép của Ban tổ chức.</li>
          <li>Không mang đồ ăn, thức uống từ bên ngoài vào khu vực sự kiện.</li>
          <li>Giữ gìn trật tự, không gây rối, không chen lấn, xô đẩy.</li>
          <li>Ban tổ chức có quyền từ chối phục vụ hoặc mời ra khỏi sự kiện đối với các trường hợp vi phạm nội quy.</li>
          <li>Quy định có thể được cập nhật mà không cần báo trước.</li>
        </ul>
      </div>

      <p style="font-size: 13px; font-style: italic; text-align: center; margin-bottom: 20px; color: #64748b;">
        Kính chúc Quý khách có những trải nghiệm đáng nhớ tại chương trình!
      </p>

      <!-- Signature -->
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <tr>
          <td style="width: 50%;"></td>
          <td style="width: 50%; text-align: center; vertical-align: top;">
            <p style="margin: 0; font-weight: 700; text-transform: uppercase; font-size: 12px; color: #0d1b2a; letter-spacing: 0.5px;">
              BAN TỔ CHỨC CHƯƠNG TRÌNH
            </p>
            <p style="margin: 4px 0 0 0; color: #64748b; font-weight: 600; font-style: italic;">
              Pullman Ninh Binh Symphony.
            </p>
          </td>
        </tr>
      </table>
    </div>
  `;
}

export const emailService = {
  sendConfirmation: async (order: Order): Promise<EmailLog> => {
    const formattedSeats = order.seatIds.join(', ');
    const subject = `[PULLMAN NINH BINH SYMPHONY] Xác Nhận Lịch Đặt Vé Thành Công - Mã Vé #${order.id}`;
    const mailHtml = generateTicketHtml(order, formattedSeats);

    // Initialize variables
    const host = process.env.SMTP_HOST || '';
    const port = parseInt(process.env.SMTP_PORT || '587');
    const user = process.env.SMTP_USER || '';
    const pass = process.env.SMTP_PASS || '';

    const isSmtpConfigured = false; // Disabled by user request to transition to manual email dispatching
    const now = new Date().toISOString();

    const log: EmailLog = {
      id: `mail-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      to: order.customerEmail,
      subject,
      body: mailHtml,
      sentAt: now,
      status: 'success'
    };

    console.log(`[MANUAL MODE] SMTP outgoing email bypassed. Preserving high-fidelity email draft in Virtual Inbox logs for Admin to manually dispatch.`);
    log.status = 'success'; // Kept as local draft log so user can copy and send manually

    // Save to server database logs so client UI can pick it up
    await dbService.addEmailLog(log);
    return log;
  }
};
