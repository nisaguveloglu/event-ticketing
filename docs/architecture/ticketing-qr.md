# Stage 1 bilet ve QR akışı

Misafir önce etkinliğe ait koltukları rezerve eder. Satın alma, misafir çerezi ve bir `Idempotency-Key` ile `POST /events/{event_id}/reservations/{reservation_id}/purchase` üzerinden yapılır. İşlem, rezervasyondaki fiyatları kullanarak siparişi ve her koltuk için benzersiz bilet oluşturur. Koltuklar `EventSeat` üzerinde `SOLD` olur ve veritabanı değişiklikleri birlikte kaydedilir. Ödeme Stage 1’de simüle edilir.

- `GET /tickets/{ticket_code}` bilet ayrıntılarını döndürür.
- `GET /tickets/{ticket_code}/qr` mevcut PNG QR görselini döndürür.
- `POST /check-ins` yetkili personel için biletin etkinliğini doğrular ve ilk başarılı taramada bileti `USED` yapar.
- Sipariş sahibi `GET /orders/{order_id}/tickets.pdf` ile biletleri indirebilir veya `POST /orders/{order_id}/email-deliveries` ile PDF gönderimini kuyruğa alabilir.

[Stage 1 API sözleşmesi](../contracts/s1.md) ve [check-in, PDF ve e-posta sözleşmesi](../contracts/s1-ticket-delivery.md) istek ve yanıt ayrıntılarını içerir.
