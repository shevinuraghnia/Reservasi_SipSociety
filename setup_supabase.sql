-- ============================================================================
-- Cafe Sip Society - Sistem Reservasi Meja Berbasis Web
-- Script Setup Database Supabase (PostgreSQL + RLS + Realtime)
-- ============================================================================
-- Cara penggunaan:
-- 1. Buka Dashboard Project Supabase Anda -> SQL Editor -> New Query
-- 2. Salin & tempel seluruh isi file ini, lalu klik "Run"
-- 3. Buka Project Settings -> API, salin Project URL & anon public key
-- 4. Tempelkan ke konstanta SUPABASE_URL & SUPABASE_ANON_KEY di file script.js
-- ============================================================================

-- 1. Tabel Master Meja (tables)
CREATE TABLE IF NOT EXISTS public.tables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  zone TEXT NOT NULL CHECK (zone IN ('Indoor AC', 'Outdoor Terrace')),
  capacity INT NOT NULL CHECK (capacity > 0),
  shape TEXT NOT NULL CHECK (shape IN ('square', 'rectangle', 'round')),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

-- 2. Tabel Reservasi (reservations)
CREATE TABLE IF NOT EXISTS public.reservations (
  code TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  notes TEXT DEFAULT '',
  table_id TEXT NOT NULL REFERENCES public.tables(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration INT NOT NULL CHECK (duration > 0),
  guests INT NOT NULL CHECK (guests > 0),
  status TEXT NOT NULL DEFAULT 'Menunggu Konfirmasi',
  proof_image TEXT DEFAULT '',
  checked_in_at BIGINT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index untuk mempercepat query berdasarkan tanggal & status
CREATE INDEX IF NOT EXISTS idx_reservations_date ON public.reservations(date);
CREATE INDEX IF NOT EXISTS idx_reservations_table_date ON public.reservations(table_id, date);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON public.reservations(status);

-- 3. Aktifkan Row Level Security (RLS) & Kebijakan Publik
-- Catatan: Kebijakan publik ini memungkinkan pelanggan (HP) dan admin (Laptop)
-- membaca serta memperbarui data secara langsung via Supabase Anon Key.
ALTER TABLE public.tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public full access tables" ON public.tables;
CREATE POLICY "Public full access tables"
  ON public.tables
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Public full access reservations" ON public.reservations;
CREATE POLICY "Public full access reservations"
  ON public.reservations
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

-- 4. Aktifkan Replica Identity & Publikasi Realtime
ALTER TABLE public.tables REPLICA IDENTITY FULL;
ALTER TABLE public.reservations REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tables'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tables;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'reservations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.reservations;
  END IF;
END $$;

-- 5. Data Awal 10 Meja Cafe Sip Society
INSERT INTO public.tables (id, name, zone, capacity, shape, active) VALUES
  ('T-IN-01', 'Meja I-01', 'Indoor AC', 2, 'square', TRUE),
  ('T-IN-02', 'Meja I-02', 'Indoor AC', 2, 'square', TRUE),
  ('T-IN-03', 'Meja I-03', 'Indoor AC', 4, 'rectangle', TRUE),
  ('T-IN-04', 'Meja I-04', 'Indoor AC', 4, 'rectangle', TRUE),
  ('T-IN-05', 'Meja I-05', 'Indoor AC', 6, 'round', TRUE),
  ('T-OUT-01', 'Meja O-01', 'Outdoor Terrace', 2, 'square', TRUE),
  ('T-OUT-02', 'Meja O-02', 'Outdoor Terrace', 4, 'rectangle', TRUE),
  ('T-OUT-03', 'Meja O-03', 'Outdoor Terrace', 4, 'rectangle', TRUE),
  ('T-OUT-04', 'Meja O-04', 'Outdoor Terrace', 6, 'round', TRUE),
  ('T-OUT-05', 'Meja O-05', 'Outdoor Terrace', 8, 'round', TRUE)
ON CONFLICT (id) DO NOTHING;
