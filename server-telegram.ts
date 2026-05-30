import { Order } from './src/types';

export const telegramService = {
  sendNotification: async (order: Order, type: 'create' | 'approve'): Promise<boolean> => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!token || !chatId) {
      console.log('[Telegram Notification] Bypassed - Bot token or Chat ID not configured in environment variables.');
      return false;
    }

    try {
      const seatsFormatted = order.seatIds.map(id => {
        const parts = id.split('-');
        return `${parts[0].toUpperCase()} #${parts[1]}`;
      }).join(', ');

      const amountFormatted = new Intl.NumberFormat('vi-VN').format(order.totalAmount);
      const isTest = order.id.startsWith('TEST-');
      
      let message = '';
      if (type === 'create') {
        message = `🔔 <b>${isTest ? 'YÊU CẦU ĐẶT VÉ THỬ NGHIỆM' : 'YÊU CẦU ĐẶT VÉ MỚI'}</b>\n` +
                  `-------------------------------\n` +
                  `• <b>Mã đơn:</b> <code>${order.id}</code>\n` +
                  `• <b>Khách hàng:</b> {customerName}\n` +
                  `• <b>Số điện thoại:</b> <code>${order.customerPhone}</code>\n` +
                  `• <b>Email:</b> ${order.customerEmail}\n` +
                  `• <b>Số ghế đặt:</b> ${seatsFormatted}\n` +
                  `• <b>Tổng tiền:</b> <b>${amountFormatted} VND</b>\n` +
                  `• <b>Thanh toán:</b> ${order.paymentMethod === 'bank_transfer' ? 'Chuyển khoản (Vietcombank)' : order.paymentMethod}\n` +
                  `• <b>Trạng thái:</b> Đang chờ duyệt thanh toán\n` +
                  `-------------------------------\n` +
                  `📩 <i>Ban tổ chức vui lòng kiểm tra đối soát thanh toán và duyệt vé trên Google Sheet hoặc Admin Dashboard!</i>`;
      } else if (type === 'approve') {
        message = `✅ <b>ĐÃ DUYỆT ĐƠN HÀNG THÀNH CÔNG</b>\n` +
                  `-------------------------------\n` +
                  `• <b>Mã đơn:</b> <code>${order.id}</code>\n` +
                  `• <b>Khách hàng:</b> {customerName}\n` +
                  `• <b>Số điện thoại:</b> <code>${order.customerPhone}</code>\n` +
                  `• <b>Số ghế đặt:</b> ${seatsFormatted}\n` +
                  `• <b>Tổng tiền:</b> <b>${amountFormatted} VND</b>\n` +
                  `• <b>Trạng thái:</b> Đã thanh toán (Email vé điện tử đã được tạo)\n` +
                  `-------------------------------\n` +
                  `🎉 <i>Đơn hàng đã được duyệt thành công!</i>`;
      }

      // Escape HTML tags to prevent broken Telegram formatting
      const escapedName = order.customerName.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      message = message.replace('{customerName}', escapedName);

      const url = `https://api.telegram.org/bot${token}/sendMessage`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          parse_mode: 'HTML'
        })
      });

      if (response.ok) {
        console.log(`[Telegram Notification] Real-time notification dispatched successfully for order ${order.id}`);
        return true;
      } else {
        const errText = await response.text();
        console.error(`[Telegram Notification] Telegram API returned error: ${response.status} - ${errText}`);
        return false;
      }
    } catch (err) {
      console.error('[Telegram Notification] Error sending notification:', err);
      return false;
    }
  }
};
