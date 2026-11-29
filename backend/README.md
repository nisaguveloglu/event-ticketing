# Backend Kurulum, Çalıştırma ve Test Rehberi (PowerShell)

Aşağıdaki tüm komut blokları proje kök dizini (`event-ticketing`) başlangıç dizini alınarak taşınabilir biçimde yazılmıştır.

## 1. Ön Koşullar

- Docker Desktop çalışır durumda olmalıdır (`Engine running`).
- Python 3.13 kurulu olmalıdır.

## 2. PostgreSQL Servisini Başlatma

**Başlangıç dizini:** Proje kök dizini (`event-ticketing`)

```powershell
docker compose up -d postgres
if ($LASTEXITCODE -ne 0) { throw "PostgreSQL container baslatilamadi (exit code: $LASTEXITCODE)." }
```

> **Önemli:** Mevcut verileri ve Docker volume'ünü korumak için `docker compose down -v` komutunu **kullanmayın**.

## 3. Sanal Ortam ve Bağımlılıkların Kurulumu

**Başlangıç dizini:** Proje kök dizini (`event-ticketing`) — komut bloğu `backend` dizinine geçip tamamlandığında tekrar proje kök dizinine döner:

```powershell
Push-Location .\backend
try {
    if (-not (Test-Path .\venv)) {
        py -3.13 -m venv venv
        if ($LASTEXITCODE -ne 0) { throw "Sanal ortam olusturulamadi." }
    }
    .\venv\Scripts\python.exe -m pip install -r requirements-dev.txt
    if ($LASTEXITCODE -ne 0) { throw "Bagimlilik kurulumu basarisiz oldu." }
} finally {
    Pop-Location
}
```

## 4. Ortam Değişkenleri (`backend/.env`)

`app/core/config.py` içindeki `Settings` sınıfı çalışma dizinindeki `.env` dosyasından `DATABASE_URL` dahil yapılandırma alanlarını okur. Yerel HTTP geliştirmesi için `SESSION_COOKIE_SECURE=false` kullanın. HTTPS ortamlarında varsayılan güvenli çerez ayarını koruyun. `backend/.env` dosyası mevcut değilse `backend/.env.example` şablonunu kopyalayarak oluşturun (mevcut `backend/.env` dosyanız varsa üzerine yazmayın):

**Başlangıç dizini:** Proje kök dizini (`event-ticketing`) — komut bloğu `backend` dizinine geçip tamamlandığında tekrar proje kök dizinine döner:

```powershell
Push-Location .\backend
try {
    if (-not (Test-Path .\.env)) {
        Copy-Item .\.env.example .\.env
    }
} finally {
    Pop-Location
}
```

## 5. Backend Sunucusunu Başlatma

`.env` dosyasının doğru okunması için `uvicorn` süreci `backend` dizini içinden çalışmalıdır. Aşağıdaki komut bloğu proje kök dizininden başlayıp `backend` dizinine geçer ve sunucuyu başlatır:

**Başlangıç dizini:** Proje kök dizini (`event-ticketing`)

```powershell
cd .\backend
.\venv\Scripts\python.exe -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { throw "Veritabani gecisi basarisiz oldu." }
.\venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

> **Terminal Notu:** `uvicorn` çalıştığı sürece bu PowerShell terminali sunucu tarafından meşgul tutulur (ve çalışma dizini `backend` olarak kalır). Sunucuyu kapatmadan **Bölüm 6 (Seed)** ve **Bölüm 7 (Test)** adımlarını uygulamak için proje kök dizininde (`event-ticketing`) **yeni/ayrı bir PowerShell terminali** açın.

Stage 1 şemasını Alembic yükseltmesi hazırlar. Sunucunun açılması mevcut şemayı değiştirmez.

Swagger UI adresi:
- `http://127.0.0.1:8001/docs`

## 6. İdempotent Seed Dosyasını Çalıştırma

**Başlangıç dizini:** Proje kök dizininde (`event-ticketing`) açılan **ayrı bir PowerShell terminali** (`uvicorn` çalışan terminal meşgul olduğu için):

İki salon, üç etkinlik ve etkinlik bazlı koltuk envanterini yerel demo veritabanına eklemek için:

```powershell
Get-Content .\database\seed\002_s1_two_halls_three_events_seed.sql -Raw | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d cinema
if ($LASTEXITCODE -ne 0) { throw "Seed calistirma islemi basarisiz oldu (exit code: $LASTEXITCODE)." }
```

Stage 1 seed betiği tekrar çalıştırılabilir ve mevcut satış durumlarını korur.

## 7. İzole Test Veritabanında (`cinema_test`) Testleri Çalıştırma

Testler demo veritabanına (`cinema`) dokunmaz; ayrı `cinema_test` veritabanını kullanır. `TEST_DATABASE_URL` değeri `.env` dosyasına yazılmaz, PowerShell ortam değişkeni olarak verilir. `uvicorn` çalışıyorsa aşağıdaki adımları proje kök dizininde (`event-ticketing`) açılan **ayrı bir PowerShell terminalinden** yürütün.

**Adım 7.1 — `cinema_test` veritabanını kontrol etme ve yoksa oluşturma**
**Başlangıç dizini:** Proje kök dizini (`event-ticketing`)

```powershell
$dbCheck = docker compose exec -T postgres psql -U postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'cinema_test'"
if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL baglanti veya sorgu hatasi (exit code: $LASTEXITCODE)."
}

$dbExists = ($dbCheck -split "`r?`n" | ForEach-Object { $_.Trim() }) -contains "1"
if (-not $dbExists) {
    docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -c "CREATE DATABASE cinema_test;"
    if ($LASTEXITCODE -ne 0) {
        throw "cinema_test veritabani olusturulamadi (exit code: $LASTEXITCODE)."
    }
}
```

**Adım 7.2 — Pytest çalıştırma**
**Başlangıç dizini:** Proje kök dizini (`event-ticketing`) — komut bloğu `backend` dizinine geçip testleri çalıştırdıktan sonra tekrar proje kök dizinine döner:

```powershell
Push-Location .\backend
try {
    $env:TEST_DATABASE_URL = "postgresql+psycopg2://postgres:postgres@localhost:5432/cinema_test"
    .\venv\Scripts\python.exe -m pytest -v
    if ($LASTEXITCODE -ne 0) { throw "Test paketi basarisiz oldu (exit code: $LASTEXITCODE)." }
} finally {
    Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
    Pop-Location
}
```

## 8. QR check-in and email delivery configuration

- `POST /check-ins` is disabled with HTTP 503 unless `CHECKIN_STAFF_TOKEN` is configured. Keep this token private; it is used as a Bearer credential by authorized staff.
- `POST /orders/{order_id}/email-deliveries` queues email, but it does **not** confirm SMTP delivery. The 5-second background worker will send due deliveries and record retries/failures.
- The provided `docker-compose.yml` runs PostgreSQL only. For email delivery, supply a reachable SMTP service and configure `SMTP_HOST`, `SMTP_PORT` and `SMTP_FROM` (and optional SMTP credentials) in the backend process environment. Without an SMTP server, sends will fail and be retried.
- `opencv-python-headless` and `numpy` are required only for QR decoding verification tests, not for generating order PDFs in the production API. Install `requirements-dev.txt` to run Murat's full test suite.
