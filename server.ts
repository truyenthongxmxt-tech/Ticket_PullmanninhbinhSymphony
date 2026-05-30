import dotenv from "dotenv";
dotenv.config();

import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { dbService } from "./server-db";
import { emailService } from "./server-mailer";
import { telegramService } from "./server-telegram";
import { Order } from "./src/types";

async function getPrimarySheetTitle(spreadsheetId: string, accessToken: string): Promise<string> {
  try {
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`, {
      headers: { "Authorization": `Bearer ${accessToken}` }
    });
    if (res.ok) {
      const data: any = await res.json();
      const title = data.sheets?.[0]?.properties?.title;
      if (title) {
        console.log(`[Google Sheets] Dynamically resolved primary sheet title: "${title}"`);
        return title;
      }
    } else {
      const errText = await res.text();
      console.warn(`[Google Sheets] Dynamic title fetch failed, status: ${res.status}, body: ${errText}`);
      if (res.status === 401) {
        console.warn(`[Google Sheets] Token expired (401). Auto-disconnecting Google Sheets to allow clean reconnection...`);
        try {
          await dbService.saveGoogleSheetsConfig({
            accessToken: null,
            spreadsheetId: null,
            spreadsheetUrl: null
          });
        } catch (dbErr) {
          console.error("Error auto-disconnecting Google Sheets after 401:", dbErr);
        }
      }
    }
  } catch (err) {
    console.error("[Google Sheets] Error fetching spreadsheet sheet title dynamically:", err);
  }
  return "Sheet1"; // default/fallback
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Middleware to parse incoming request JSON bodies
  app.use(express.json());

  // --- API ROUTES FIRST ---

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  // Fetch status of whether Firebase connection is configured
  app.get("/api/firebase-status", (req, res) => {
    res.json({
      configured: dbService.isFirebaseConfigured(),
      fallbackLocal: !dbService.isFirebaseConfigured()
    });
  });

  // Get all seats
  app.get("/api/seats", async (req, res) => {
    try {
      const seats = await dbService.getSeats();
      res.json(seats);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch seats" });
    }
  });

  // Lock a seat (temporary seat reserving prior to payment)
  app.post("/api/seats/lock", async (req, res) => {
    const { seatId, sessionId } = req.body;
    if (!seatId || !sessionId) {
      return res.status(400).json({ error: "Missing seatId or sessionId" });
    }

    try {
      const success = await dbService.lockSeat(seatId, sessionId);
      if (success) {
        res.json({ success: true, message: `Seat ${seatId} successfully held.` });
      } else {
        res.status(409).json({ error: `Seat ${seatId} is already held or reserved by another buyer.` });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Unlock a held/reserved seat
  app.post("/api/seats/unlock", async (req, res) => {
    const { seatId, sessionId } = req.body;
    if (!seatId || !sessionId) {
      return res.status(400).json({ error: "Missing seatId or sessionId" });
    }

    try {
      const success = await dbService.unlockSeat(seatId, sessionId);
      if (success) {
        res.json({ success: true, message: `Seat ${seatId} released.` });
      } else {
        res.status(400).json({ error: `Could not unlock seat ${seatId}. Check ownership.` });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Submit a ticket purchase order (online simulated checkout - starts as pending)
  app.post("/api/orders", async (req, res) => {
    const { customerName, customerEmail, customerPhone, seatIds, totalAmount, paymentMethod, sessionId } = req.body;

    if (!customerName || !customerEmail || !customerPhone || !seatIds || !Array.isArray(seatIds) || seatIds.length === 0 || !totalAmount || !paymentMethod) {
      return res.status(400).json({ error: "Thông tin thanh toán không hợp lệ hoặc thiếu thông tin bắt buộc." });
    }

    try {
      // Create a unique Order ID
      const orderId = `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const order: Order = {
        id: orderId,
        customerName,
        customerEmail,
        customerPhone,
        seatIds,
        totalAmount,
        paymentMethod,
        status: "pending", // Start as pending manual verification
        createdAt: new Date().toISOString()
      };

      // Create booking logs and save
      const orderStatus = await dbService.createOrder(order);
      
      if (orderStatus) {
        // Log to Google Sheet if connected
        const googleConfig = await dbService.getGoogleSheetsConfig();
        if (googleConfig && googleConfig.spreadsheetId && googleConfig.accessToken) {
          try {
            const sheetTitle = await getPrimarySheetTitle(googleConfig.spreadsheetId, googleConfig.accessToken);
            const appendRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${googleConfig.spreadsheetId}/values/${encodeURIComponent(sheetTitle)}!A:I:append?valueInputOption=USER_ENTERED`, {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${googleConfig.accessToken}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                values: [
                  [
                    order.id,
                    order.customerName,
                    order.customerEmail,
                    order.customerPhone,
                    order.seatIds.join(", "),
                    order.totalAmount.toLocaleString("vi-VN") + " VND",
                    order.paymentMethod === 'bank_transfer' ? 'Chuyển khoản (Vietcombank)' : order.paymentMethod,
                    "Chưa duyệt (Đang chờ thanh toán)",
                    new Date(order.createdAt).toLocaleString("vi-VN")
                  ]
                ]
              })
            });
            if (!appendRes.ok) {
              const errBody = await appendRes.text();
              console.error(`Google Sheets sync order failed. Status: ${appendRes.status}. Error body: ${errBody}`);
              if (appendRes.status === 401) {
                console.warn(`[Google Sheets] Active sync token expired (401). Auto-disconnecting Google Sheets...`);
                try {
                  await dbService.saveGoogleSheetsConfig({
                    accessToken: null,
                    spreadsheetId: null,
                    spreadsheetUrl: null
                  });
                } catch (dbErr) {
                  console.error("Error auto-disconnecting Google Sheets after 401:", dbErr);
                }
              }
            } else {
              console.log("Logged order to Google Sheets successfully:", order.id);
            }
          } catch (sheetErr) {
            console.error("Failed to append order to Google Sheets async:", sheetErr);
          }
        }

        // Send confirmation email automatically upon successful booking order creation
        try {
          await emailService.sendConfirmation(order);
          console.log(`Automatic confirmation email generated for order: ${order.id}`);
        } catch (mailErr) {
          console.error("Failed to automatically dispatch order email:", mailErr);
        }

        // Send real-time Telegram notification to host's phone if configured
        try {
          await telegramService.sendNotification(order, 'create');
        } catch (teleErr) {
          console.error("Failed to dispatch Telegram notification:", teleErr);
        }

        res.json({ success: true, order });
      } else {
        res.status(500).json({ error: "Lỗi lưu trữ giao dịch đặt vé. Vui lòng thử lại." });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Approve order manually and send email
  app.post("/api/orders/:id/approve", async (req, res) => {
    const { id } = req.params;
    try {
      const orders = await dbService.getOrders();
      const order = orders.find(o => o.id === id);
      if (!order) {
        return res.status(404).json({ error: "Không tìm thấy đơn đặt vé." });
      }

      // Update status to paid
      await dbService.updateOrderStatus(id, "paid");
      order.status = "paid";

      // Append row to Google Sheet to signal manual status change
      const googleConfig = await dbService.getGoogleSheetsConfig();
      if (googleConfig && googleConfig.spreadsheetId && googleConfig.accessToken) {
        try {
          const sheetTitle = await getPrimarySheetTitle(googleConfig.spreadsheetId, googleConfig.accessToken);
          const appendRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${googleConfig.spreadsheetId}/values/${encodeURIComponent(sheetTitle)}!A:I:append?valueInputOption=USER_ENTERED`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${googleConfig.accessToken}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              values: [
                [
                  order.id,
                  order.customerName,
                  order.customerEmail,
                  order.customerPhone,
                  order.seatIds.join(", "),
                  order.totalAmount.toLocaleString("vi-VN") + " VND",
                  order.paymentMethod === 'bank_transfer' ? 'Chuyển khoản (Vietcombank)' : order.paymentMethod,
                  "ĐÃ DUYỆT ĐƠN (Xác nhận thủ công)",
                  new Date().toLocaleString("vi-VN")
                ]
              ]
            })
          });
          if (!appendRes.ok) {
            const errBody = await appendRes.text();
            console.error(`Google Sheets approve append failed. Status: ${appendRes.status}. Error body: ${errBody}`);
            if (appendRes.status === 401) {
              console.warn(`[Google Sheets] Active sync token expired (401). Auto-disconnecting Google Sheets...`);
              try {
                await dbService.saveGoogleSheetsConfig({
                  accessToken: null,
                  spreadsheetId: null,
                  spreadsheetUrl: null
                });
              } catch (dbErr) {
                console.error("Error auto-disconnecting Google Sheets after 401:", dbErr);
              }
            }
          } else {
            console.log("Appended approval record to Google Sheets:", order.id);
          }
        } catch (sheetErr) {
          console.error("Google Sheets append error in approve order:", sheetErr);
        }
      }

      // Send confirmation email
      try {
        await emailService.sendConfirmation(order);
      } catch (mailErr) {
        console.error("Mailer confirm manually error:", mailErr);
      }

      // Send real-time Telegram approval notification to host's phone if configured
      try {
        await telegramService.sendNotification(order, 'approve');
      } catch (teleErr) {
        console.error("Failed to dispatch Telegram approval notification:", teleErr);
      }

      res.json({ success: true, order });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reject/Cancel order manually (e.g. customer has not paid or made transfer) and release their seats
  app.post("/api/orders/:id/reject", async (req, res) => {
    const { id } = req.params;
    try {
      const orders = await dbService.getOrders();
      const order = orders.find(o => o.id === id);
      if (!order) {
        return res.status(404).json({ error: "Không tìm thấy đơn đặt vé." });
      }

      // Update status to failed (this will automatically release the seats in dbService)
      await dbService.updateOrderStatus(id, "failed");
      order.status = "failed";

      // Append row to Google Sheet to signal cancel/release
      const googleConfig = await dbService.getGoogleSheetsConfig();
      if (googleConfig && googleConfig.spreadsheetId && googleConfig.accessToken) {
        try {
          const sheetTitle = await getPrimarySheetTitle(googleConfig.spreadsheetId, googleConfig.accessToken);
          const appendRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${googleConfig.spreadsheetId}/values/${encodeURIComponent(sheetTitle)}!A:I:append?valueInputOption=USER_ENTERED`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${googleConfig.accessToken}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              values: [
                [
                  order.id,
                  order.customerName,
                  order.customerEmail,
                  order.customerPhone,
                  order.seatIds.join(", "),
                  order.totalAmount.toLocaleString("vi-VN") + " VND",
                  order.paymentMethod === 'bank_transfer' ? 'Chuyển khoản (Vietcombank)' : order.paymentMethod,
                  "ĐÃ THU HỒI VÉ / HUỶ ĐƠN (Nhả lại ghế trống)",
                  new Date().toLocaleString("vi-VN")
                ]
              ]
            })
          });
          if (!appendRes.ok) {
            const errBody = await appendRes.text();
            console.error(`Google Sheets reject append failed. Status: ${appendRes.status}. Error body: ${errBody}`);
            if (appendRes.status === 401) {
              console.warn(`[Google Sheets] Active sync token expired (401). Auto-disconnecting Google Sheets...`);
              try {
                await dbService.saveGoogleSheetsConfig({
                  accessToken: null,
                  spreadsheetId: null,
                  spreadsheetUrl: null
                });
              } catch (dbErr) {
                console.error("Error auto-disconnecting Google Sheets after 401:", dbErr);
              }
            }
          } else {
            console.log("Appended rejection record to Google Sheets:", order.id);
          }
        } catch (sheetErr) {
          console.error("Google Sheets append error in reject order:", sheetErr);
        }
      }

      // Send telegram alert for cancel/release if configured
      try {
        const seatsFormatted = order.seatIds.map(id => {
          const parts = id.split('-');
          return `${parts[0].toUpperCase()} #${parts[1]}`;
        }).join(', ');
        const amountFormatted = new Intl.NumberFormat('vi-VN').format(order.totalAmount);
        const isTest = order.id.startsWith('TEST-');
        
        let message = `⚠️ <b>${isTest ? 'GIAO DỊCH THỬ NGHIỆM ĐÃ HUỶ' : 'ĐÃ THU HỒI GHẾ / HUỶ ĐƠN ĐẶT VÉ'}</b>\n` +
                      `-------------------------------\n` +
                      `• <b>Mã đơn:</b> <code>${order.id}</code>\n` +
                      `• <b>Khách hàng:</b> ${order.customerName.replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n` +
                      `• <b>Số điện thoại:</b> <code>${order.customerPhone}</code>\n` +
                      `• <b>Danh sách ghế thu hồi:</b> ${seatsFormatted}\n` +
                      `• <b>Tổng tiền:</b> <b>${amountFormatted} VND</b>\n` +
                      `• <b>Lý do:</b> Khách chưa chuyển khoản thanh toán / Huỷ thủ công bởi Admin\n` +
                      `-------------------------------\n` +
                      `🔄 <i>Các vị trí ghế trên đã được nhả trống lại trên sơ đồ để khách khác chọn mua!</i>`;

        const token = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (token && chatId) {
          const url = `https://api.telegram.org/bot${token}/sendMessage`;
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: message,
              parse_mode: 'HTML'
            })
          });
        }
      } catch (teleErr) {
        console.error("Failed to dispatch Telegram cancel notification:", teleErr);
      }

      res.json({ success: true, order });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Fetch Google sync status settings
  app.get("/api/google/config", async (req, res) => {
    try {
      const config = await dbService.getGoogleSheetsConfig();
      res.json({
        connected: !!config.accessToken,
        spreadsheetId: config.spreadsheetId || null,
        spreadsheetUrl: config.spreadsheetUrl || null
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Set up new Google Sheet integration automatically
  app.post("/api/google/setup", async (req, res) => {
    const { accessToken } = req.body;
    if (!accessToken) {
      return res.status(400).json({ error: "Thiếu accessToken" });
    }

    try {
      // 1. Create spreadsheet API with explicit Sheet1 structure to support English reference names
      const createRes = await fetch("https://sheets.googleapis.com/v4/spreadsheets", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          properties: {
            title: "Pullman Symphony June - Ký Ức Thanh Xuân - Ticket Bookings"
          },
          sheets: [
            {
              properties: {
                title: "Sheet1"
              }
            }
          ]
        })
      });

      if (!createRes.ok) {
        const errText = await createRes.text();
        throw new Error(`Failed to create spreadsheet: ${errText}`);
      }

      const sheetData: any = await createRes.json();
      const spreadsheetId = sheetData.spreadsheetId;
      const spreadsheetUrl = sheetData.spreadsheetUrl;

      // Determine first sheet's title dynamically just in case Google behaves unexpectedly
      const sheetTitle = sheetData.sheets?.[0]?.properties?.title || "Sheet1";

      // 2. Put headers
      const headerRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(sheetTitle)}!A1:I1?valueInputOption=USER_ENTERED`, {
        method: "PUT",
        headers: {
          "Authorization": `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          values: [
            ["Mã Đơn Hàng", "Tên Khách Hàng", "Email", "Số Điện Thoại", "Danh Sách Ghế", "Tổng Tiền", "Phương Thức", "Trạng Thái Duyệt", "Ngày Đặt Vé"]
          ]
        })
      });

      if (!headerRes.ok) {
        const errText = await headerRes.text();
        console.error("Warning: Sheet header write error:", errText);
      }

      // 3. Save to local Database
      await dbService.saveGoogleSheetsConfig({
        accessToken,
        spreadsheetId,
        spreadsheetUrl
      });

      res.json({ success: true, spreadsheetId, spreadsheetUrl });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  });

  // Disconnect Google Sheet Integration
  app.post("/api/google/disconnect", async (req, res) => {
    try {
      await dbService.saveGoogleSheetsConfig({
        accessToken: null,
        spreadsheetId: null,
        spreadsheetUrl: null
      });
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Admin-specific automated test suite API for simulating order generation, payments, and automatic confirmation email dispatch
  app.post("/api/admin/test-checkout", async (req, res) => {
    const { customerName, customerEmail, customerPhone, category, seatCount, status, paymentMethod } = req.body;

    if (!customerName || !customerEmail || !customerPhone || !category || !seatCount || !status || !paymentMethod) {
      return res.status(400).json({ error: "Thiếu thông tin cấu hình kiểm thử." });
    }

    try {
      // 1. Find N available seats of this category
      const seats = await dbService.getSeats();
      const availableSeats = seats.filter(s => s.category === category && s.status === 'available');

      if (availableSeats.length < seatCount) {
        return res.status(400).json({ error: `Không đủ ghế trống hạng ${category.toUpperCase()} (Cần ${seatCount}, còn ${availableSeats.length}). Vui lòng giải phóng ghế hoặc chọn hạng khác.` });
      }

      const allocatedSeats = availableSeats.slice(0, seatCount);
      const seatIds = allocatedSeats.map(s => s.id);
      const totalAmount = allocatedSeats[0].price * seatCount;

      // 2. Build unique Order
      const testOrderId = `TEST-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;
      const order: Order = {
        id: testOrderId,
        customerName,
        customerEmail,
        customerPhone,
        seatIds,
        totalAmount,
        paymentMethod,
        status, // 'pending' or 'paid'
        createdAt: new Date().toISOString()
      };

      // 3. Save Order and mark seats as booked
      await dbService.createOrder(order);

      // 4. Sync row to Google Sheets if connected
      let sheetsSynced = false;
      const googleConfig = await dbService.getGoogleSheetsConfig();
      if (googleConfig && googleConfig.spreadsheetId && googleConfig.accessToken) {
        try {
          const sheetTitle = await getPrimarySheetTitle(googleConfig.spreadsheetId, googleConfig.accessToken);
          const appendRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${googleConfig.spreadsheetId}/values/${encodeURIComponent(sheetTitle)}!A:I:append?valueInputOption=USER_ENTERED`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${googleConfig.accessToken}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              values: [
                [
                  order.id,
                  `${order.customerName} [QUẢN TRỊ VIÊN TEST - ${status === 'paid' ? 'Đã Thanh Toán' : 'Chờ Chuyển Khoản'}]`,
                  order.customerEmail,
                  order.customerPhone,
                  order.seatIds.join(", "),
                  order.totalAmount.toLocaleString("vi-VN") + " VND",
                  order.paymentMethod === 'bank_transfer' ? 'Chuyển khoản (Vietcombank)' : order.paymentMethod,
                  order.status === 'paid' ? 'ĐÃ THANH TOÁN THÀNH CÔNG' : 'Chờ duyệt thanh toán (Trình kiểm thử)',
                  new Date().toLocaleString("vi-VN")
                ]
              ]
            })
          });
          if (appendRes.ok) {
            sheetsSynced = true;
          } else {
            const errBody = await appendRes.text();
            console.error(`Google Sheets test-sync append error. Status: ${appendRes.status}. Body: ${errBody}`);
            if (appendRes.status === 401) {
              console.warn(`[Google Sheets] Active sync token expired (401). Auto-disconnecting Google Sheets...`);
              try {
                await dbService.saveGoogleSheetsConfig({
                  accessToken: null,
                  spreadsheetId: null,
                  spreadsheetUrl: null
                });
              } catch (dbErr) {
                console.error("Error auto-disconnecting Google Sheets after 401:", dbErr);
              }
            }
          }
        } catch (sheetErr) {
          console.error("Google Sheets test-sync append error:", sheetErr);
        }
      }

      // 5. Send confirmation email (virtual or real email depending on SMTP credentials presence)
      let emailSent = false;
      let emailLog: any = null;
      try {
        emailLog = await emailService.sendConfirmation(order);
        emailSent = true;
      } catch (mailErr) {
        console.error("Test execution mailer error:", mailErr);
      }

      // Send real-time Telegram notification to host's phone if configured
      try {
        await telegramService.sendNotification(order, order.status === 'paid' ? 'approve' : 'create');
      } catch (teleErr) {
        console.error("Failed to dispatch Telegram test-checkout notification:", teleErr);
      }

      res.json({
        success: true,
        order,
        sheetsSynced,
        emailSent,
        emailLogId: emailLog?.id || null,
        message: `Đã khởi tạo thành công giao dịch giả lập ${status === 'paid' ? 'ĐÃ DUYỆT' : 'CHỜ DUYỆT'}. Hệ thống đã lưu trữ hồ sơ, đánh dấu ghế và tự động gửi email xác nhận.`
      });

    } catch (err: any) {
      res.status(500).json({ error: err.message || "Quá trình kiểm thử thất bại." });
    }
  });

  // Get all orders list for auditing
  app.get("/api/orders", async (req, res) => {
    try {
      const orders = await dbService.getOrders();
      res.json(orders);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get virtual/local sent emails log for quick simulator checking in UI
  app.get("/api/emails", async (req, res) => {
    try {
      const emails = await dbService.getEmailLogs();
      res.json(emails);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Redirect /admin to /?admin=true for direct administrative access
  app.get("/admin", (req, res) => {
    res.redirect("/?admin=true");
  });

  // --- VITE MIDDLEWARE SETUP ---

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite dev middleware mounted on Express app.");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("Serving static file assets in Production mode.");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Express Full-Stack Server running on http://localhost:${PORT}`);
  });
}

startServer();
