// Konfigurasi kredensial Supabase
const SUPABASE_URL = 'https://hjtcvavnyifkecglfbyy.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_cXz7i8OJc-X0MzZsAcH4yg_Sh4TxWs7';

const LOGO_PATH = './assets/logo.jpg';
const DP_AMOUNT = 50000;
const BANK_NAME = 'Bank BCA';
const BANK_ACCOUNT = '8820192834';
const BANK_OWNER = 'Cafe Sip Society';

const LS_TABLES_KEY = 'sip_society_tables_v1';
const LS_RESERVATIONS_KEY = 'sip_society_reservations_v1';
const LS_MY_CODES_KEY = 'sip_society_my_codes_v1';
const LS_ADMIN_AUTH_KEY = 'sip_society_admin_auth_v1';
const LS_ADMIN_SAVED_USER_KEY = 'sip_society_admin_user_v1';

const STATUS = {
  MENUNGGU_KONFIRMASI: 'Menunggu Konfirmasi',
  MENUNGGU_DP: 'Menunggu Pembayaran DP',
  VERIFIKASI_DP: 'Verifikasi DP',
  DP_TERVERIFIKASI: 'DP Terverifikasi',
  CHECKED_IN: 'Checked-in',
  SELESAI: 'Selesai',
  DITOLAK: 'Ditolak',
};

const BLOCKING_STATUSES = new Set([
  STATUS.MENUNGGU_KONFIRMASI,
  STATUS.MENUNGGU_DP,
  STATUS.VERIFIKASI_DP,
  STATUS.DP_TERVERIFIKASI,
  STATUS.CHECKED_IN,
]);

let db = null;
let realtimeChannel = null;
let isSupabaseMode = false;
let fallbackReason = '';

const state = {
  route: 'booking',
  isAdminAuthenticated:
    localStorage.getItem(LS_ADMIN_AUTH_KEY) === 'true' ||
    sessionStorage.getItem(LS_ADMIN_AUTH_KEY) === 'true',
  loading: true,
  tables: [],
  reservations: [],
  filter: {
    date: getTodayStr(),
    startTime: getDefaultStartTime(),
    duration: 2,
    guests: 2,
  },
  selectedTableId: null,
  statusSearchCode: '',
  activeReservationCode: '',
  pendingUploadBase64: '',
  pendingUploadMeta: '',
  isUploadingDP: false,
  adminTab: 'monitor',
  adminStatusFilter: 'ALL',
  adminDateFilter: 'ALL',
  adminSearch: '',
  isSubmittingBooking: false,
};

function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultStartTime() {
  const hour = new Date().getHours();
  const clamped = Math.min(21, Math.max(10, hour + 1));
  return `${String(clamped).padStart(2, '0')}:00`;
}

function timeToMinutes(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + (m || 0);
}

function minutesToTime(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDurationHMS(totalSeconds) {
  const absSec = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const h = Math.floor(absSec / 3600);
  const m = Math.floor((absSec % 3600) / 60);
  const s = absSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDateIndo(dateStr) {
  if (!dateStr) return '-';
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('id-ID', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateBookingCode(dateStr) {
  const compactDate = (dateStr || getTodayStr()).replace(/-/g, '');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `RSV-${compactDate}-${suffix}`;
}

function getCheckInMetrics(res) {
  if (!res || res.status !== STATUS.CHECKED_IN || !res.checked_in_at) {
    return { elapsedSec: 0, allowedSec: 0, remainingSec: 0, isOvertime: false, progressPct: 0 };
  }
  const elapsedSec = Math.max(0, Math.floor((Date.now() - Number(res.checked_in_at)) / 1000));
  const allowedSec = (Number(res.duration) || 1) * 3600;
  const remainingSec = allowedSec - elapsedSec;
  const isOvertime = remainingSec < 0;
  const progressPct = Math.min(100, Math.round((elapsedSec / allowedSec) * 100));
  return { elapsedSec, allowedSec, remainingSec, isOvertime, progressPct };
}

// Data awal untuk mode penyimpanan lokal (saat offline / tanpa koneksi Supabase)
function createSampleReceiptBase64() {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 300;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 480, 300);
  ctx.fillStyle = '#0F4C81';
  ctx.fillRect(0, 0, 480, 58);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('BUKTI TRANSFER m-BCA', 24, 36);
  ctx.fillStyle = '#1E293B';
  ctx.font = '16px monospace';
  ctx.fillText('Tanggal   : ' + getTodayStr() + ' 11:24 WIB', 24, 98);
  ctx.fillText('Rek Tujuan: 8820192834 (Cafe Sip Society)', 24, 130);
  ctx.fillText('Nominal   : Rp 50.000', 24, 162);
  ctx.fillText('Berita    : DP Meja Cafe Sip Society', 24, 194);
  ctx.fillStyle = '#10B981';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('STATUS: BERHASIL', 24, 246);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 472, 292);
  return canvas.toDataURL('image/jpeg', 0.75);
}

function getSeedTables() {
  return [
    { id: 'T-IN-01', name: 'Meja I-01', zone: 'Indoor AC', capacity: 2, shape: 'square', active: true },
    { id: 'T-IN-02', name: 'Meja I-02', zone: 'Indoor AC', capacity: 2, shape: 'square', active: true },
    { id: 'T-IN-03', name: 'Meja I-03', zone: 'Indoor AC', capacity: 4, shape: 'rectangle', active: true },
    { id: 'T-IN-04', name: 'Meja I-04', zone: 'Indoor AC', capacity: 4, shape: 'rectangle', active: true },
    { id: 'T-IN-05', name: 'Meja I-05', zone: 'Indoor AC', capacity: 6, shape: 'round', active: true },
    { id: 'T-OUT-01', name: 'Meja O-01', zone: 'Outdoor Terrace', capacity: 2, shape: 'square', active: true },
    { id: 'T-OUT-02', name: 'Meja O-02', zone: 'Outdoor Terrace', capacity: 4, shape: 'rectangle', active: true },
    { id: 'T-OUT-03', name: 'Meja O-03', zone: 'Outdoor Terrace', capacity: 4, shape: 'rectangle', active: true },
    { id: 'T-OUT-04', name: 'Meja O-04', zone: 'Outdoor Terrace', capacity: 6, shape: 'round', active: true },
    { id: 'T-OUT-05', name: 'Meja O-05', zone: 'Outdoor Terrace', capacity: 8, shape: 'round', active: true },
  ];
}

function getSeedReservations() {
  const today = getTodayStr();
  const compact = today.replace(/-/g, '');
  const now = Date.now();
  const defStart = getDefaultStartTime();
  const defHour = Number(defStart.split(':')[0]);
  const prevHourStr = `${String(Math.max(10, defHour - 1)).padStart(2, '0')}:00`;
  const prev2HourStr = `${String(Math.max(10, defHour - 2)).padStart(2, '0')}:00`;

  return [
    {
      code: `RSV-${compact}-LIVE1`,
      customer_name: 'Nadia Kusuma',
      whatsapp: '081234567890',
      notes: 'Dekat colokan listrik untuk kerja remote',
      table_id: 'T-IN-03',
      date: today,
      start_time: prevHourStr,
      duration: 2,
      guests: 3,
      status: STATUS.CHECKED_IN,
      proof_image: createSampleReceiptBase64(),
      checked_in_at: now - 38 * 60 * 1000,
      created_at: new Date(now - 7200000).toISOString(),
    },
    {
      code: `RSV-${compact}-OVT02`,
      customer_name: 'Bima Pratama',
      whatsapp: '081398765432',
      notes: 'Meeting tim kreatif',
      table_id: 'T-OUT-04',
      date: today,
      start_time: prev2HourStr,
      duration: 1,
      guests: 5,
      status: STATUS.CHECKED_IN,
      proof_image: createSampleReceiptBase64(),
      checked_in_at: now - 74 * 60 * 1000,
      created_at: new Date(now - 9800000).toISOString(),
    },
    {
      code: `RSV-${compact}-DP003`,
      customer_name: 'Clara Wijaya',
      whatsapp: '085611223344',
      notes: 'Ulang tahun kecil, mohon area tenang',
      table_id: 'T-IN-05',
      date: today,
      start_time: defStart,
      duration: 2,
      guests: 5,
      status: STATUS.MENUNGGU_DP,
      proof_image: '',
      checked_in_at: null,
      created_at: new Date(now - 1800000).toISOString(),
    },
    {
      code: `RSV-${compact}-VER04`,
      customer_name: 'Rafi Ramadhan',
      whatsapp: '082144556677',
      notes: 'Outdoor smoking area',
      table_id: 'T-OUT-02',
      date: today,
      start_time: defStart,
      duration: 2,
      guests: 4,
      status: STATUS.VERIFIKASI_DP,
      proof_image: createSampleReceiptBase64(),
      checked_in_at: null,
      created_at: new Date(now - 1200000).toISOString(),
    },
    {
      code: `RSV-${compact}-NEW05`,
      customer_name: 'Sinta Maharani',
      whatsapp: '087899001122',
      notes: 'Mohon meja yang tidak terkena matahari langsung',
      table_id: 'T-OUT-01',
      date: today,
      start_time: defStart,
      duration: 1,
      guests: 2,
      status: STATUS.MENUNGGU_KONFIRMASI,
      proof_image: '',
      checked_in_at: null,
      created_at: new Date(now - 400000).toISOString(),
    },
  ];
}

function ensureLocalSeed() {
  if (!localStorage.getItem(LS_TABLES_KEY)) {
    localStorage.setItem(LS_TABLES_KEY, JSON.stringify(getSeedTables()));
  }
  if (!localStorage.getItem(LS_RESERVATIONS_KEY)) {
    localStorage.setItem(LS_RESERVATIONS_KEY, JSON.stringify(getSeedReservations()));
  }
}

function resetLocalData() {
  localStorage.setItem(LS_TABLES_KEY, JSON.stringify(getSeedTables()));
  localStorage.setItem(LS_RESERVATIONS_KEY, JSON.stringify(getSeedReservations()));
  fetchAllData();
  showToast('Data penyimpanan lokal berhasil direset ke kondisi awal.', 'success');
}

// Koneksi Supabase + fallback localStorage
function isPlaceholderCredentials() {
  return (
    !SUPABASE_URL ||
    !SUPABASE_ANON_KEY ||
    SUPABASE_URL.includes('GANTI_DENGAN_PROJECT_URL_ANDA') ||
    SUPABASE_ANON_KEY.includes('GANTI_DENGAN_ANON_KEY_ANDA') ||
    !SUPABASE_URL.startsWith('http')
  );
}

function activateFallbackMode(reason) {
  isSupabaseMode = false;
  fallbackReason = reason || 'Kredensial Supabase belum diisi.';
  db = null;
  if (realtimeChannel) {
    try { realtimeChannel.unsubscribe(); } catch {}
    realtimeChannel = null;
  }
  ensureLocalSeed();
  const banner = document.getElementById('offline-banner');
  const reasonEl = document.getElementById('offline-banner-reason');
  if (banner && reasonEl) {
    reasonEl.textContent = fallbackReason;
    banner.classList.remove('hidden');
  }
}

async function initBackend() {
  if (isPlaceholderCredentials() || !window.supabase) {
    activateFallbackMode('Kredensial Supabase belum dikonfigurasi. Menggunakan penyimpanan localStorage.');
    await fetchAllData();
    return;
  }

  try {
    const cleanSupabaseUrl = SUPABASE_URL.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
    db = window.supabase.createClient(cleanSupabaseUrl, SUPABASE_ANON_KEY.trim());
    const { data: testTables, error } = await db.from('tables').select('*').order('id', { ascending: true });
    if (error) throw error;

    isSupabaseMode = true;
    document.getElementById('offline-banner')?.classList.add('hidden');

    state.tables = testTables || [];
    await fetchReservationsOnly();
    state.loading = false;
    renderApp();

    realtimeChannel = db
      .channel('sip-society-live')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => {
        fetchAllData();
      })
      .subscribe();
  } catch (err) {
    console.warn('Koneksi Supabase gagal, beralih ke penyimpanan lokal:', err);
    activateFallbackMode('Gagal terhubung ke Supabase (' + (err?.message || 'cek URL/Key/RLS') + '). Beralih ke Penyimpanan Lokal.');
    await fetchAllData();
  }
}

async function fetchReservationsOnly() {
  if (!isSupabaseMode || !db) return;
  const { data, error } = await db
    .from('reservations')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  state.reservations = data || [];
}

async function fetchAllData() {
  try {
    if (isSupabaseMode && db) {
      const [tRes, rRes] = await Promise.all([
        db.from('tables').select('*').order('id', { ascending: true }),
        db.from('reservations').select('*').order('created_at', { ascending: false }),
      ]);
      if (tRes.error) throw tRes.error;
      if (rRes.error) throw rRes.error;
      state.tables = tRes.data || [];
      state.reservations = rRes.data || [];
    } else {
      ensureLocalSeed();
      state.tables = JSON.parse(localStorage.getItem(LS_TABLES_KEY) || '[]');
      state.reservations = JSON.parse(localStorage.getItem(LS_RESERVATIONS_KEY) || '[]');
    }
  } catch (err) {
    console.error('fetchAllData error:', err);
    if (isSupabaseMode) {
      activateFallbackMode('Koneksi Supabase terputus. Beralih ke Penyimpanan Lokal.');
      state.tables = JSON.parse(localStorage.getItem(LS_TABLES_KEY) || '[]');
      state.reservations = JSON.parse(localStorage.getItem(LS_RESERVATIONS_KEY) || '[]');
    }
  } finally {
    state.loading = false;
    renderApp();
  }
}

window.addEventListener('storage', (e) => {
  if (!isSupabaseMode && (e.key === LS_TABLES_KEY || e.key === LS_RESERVATIONS_KEY)) {
    fetchAllData();
  }
});

function formatSupabaseError(err, fallbackMsg) {
  if (err && (err.code === '42501' || (err.message || '').toLowerCase().includes('row-level security'))) {
    return 'Akses ditolak oleh RLS Supabase (42501). Jalankan isi file setup_supabase.sql di Supabase SQL Editor untuk mengaktifkan policy publik.';
  }
  return (err && err.message) ? err.message : (fallbackMsg || 'Terjadi kesalahan');
}

async function dbInsertReservation(payload) {
  if (isSupabaseMode && db) {
    const { error } = await db.from('reservations').insert([payload]);
    if (error) throw new Error(formatSupabaseError(error, 'Gagal menyimpan reservasi'));
    await fetchAllData();
  } else {
    const list = JSON.parse(localStorage.getItem(LS_RESERVATIONS_KEY) || '[]');
    list.unshift(payload);
    localStorage.setItem(LS_RESERVATIONS_KEY, JSON.stringify(list));
    await fetchAllData();
  }
  saveMyCode(payload.code);
}

async function dbUpdateReservation(code, updates) {
  if (isSupabaseMode && db) {
    const { error } = await db.from('reservations').update(updates).eq('code', code);
    if (error) throw new Error(formatSupabaseError(error, 'Gagal memperbarui reservasi'));
    await fetchAllData();
  } else {
    const list = JSON.parse(localStorage.getItem(LS_RESERVATIONS_KEY) || '[]');
    const idx = list.findIndex((r) => r.code === code);
    if (idx === -1) throw new Error('Reservasi tidak ditemukan.');
    list[idx] = { ...list[idx], ...updates };
    localStorage.setItem(LS_RESERVATIONS_KEY, JSON.stringify(list));
    await fetchAllData();
  }
}

async function dbInsertTable(tableObj) {
  if (isSupabaseMode && db) {
    const { error } = await db.from('tables').insert([tableObj]);
    if (error) throw new Error(formatSupabaseError(error, 'Gagal menambah meja'));
    await fetchAllData();
  } else {
    const list = JSON.parse(localStorage.getItem(LS_TABLES_KEY) || '[]');
    list.push(tableObj);
    localStorage.setItem(LS_TABLES_KEY, JSON.stringify(list));
    await fetchAllData();
  }
}

async function dbUpdateTable(id, updates) {
  if (isSupabaseMode && db) {
    const { error } = await db.from('tables').update(updates).eq('id', id);
    if (error) throw new Error(formatSupabaseError(error, 'Gagal mengubah status meja'));
    await fetchAllData();
  } else {
    const list = JSON.parse(localStorage.getItem(LS_TABLES_KEY) || '[]');
    const idx = list.findIndex((t) => t.id === id);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...updates };
      localStorage.setItem(LS_TABLES_KEY, JSON.stringify(list));
    }
    await fetchAllData();
  }
}

async function dbDeleteTable(id) {
  const hasBlocking = state.reservations.some(
    (r) => r.table_id === id && BLOCKING_STATUSES.has(r.status)
  );
  if (hasBlocking) {
    throw new Error('Meja masih memiliki reservasi aktif. Selesaikan atau tolak reservasi terlebih dahulu.');
  }

  if (isSupabaseMode && db) {
    const { error } = await db.from('tables').delete().eq('id', id);
    if (error) throw new Error(formatSupabaseError(error, 'Gagal menghapus meja'));
    await fetchAllData();
  } else {
    const list = JSON.parse(localStorage.getItem(LS_TABLES_KEY) || '[]');
    const filtered = list.filter((t) => t.id !== id);
    localStorage.setItem(LS_TABLES_KEY, JSON.stringify(filtered));
    await fetchAllData();
  }
}

function saveMyCode(code) {
  try {
    const existing = JSON.parse(localStorage.getItem(LS_MY_CODES_KEY) || '[]');
    const next = [code, ...existing.filter((c) => c !== code)].slice(0, 5);
    localStorage.setItem(LS_MY_CODES_KEY, JSON.stringify(next));
  } catch {}
}

function getMyCodes() {
  try {
    return JSON.parse(localStorage.getItem(LS_MY_CODES_KEY) || '[]');
  } catch {
    return [];
  }
}

// Cek ketersediaan meja & bentrok jam reservasi
function findOverlappingReservation(tableId, date, startTime, duration) {
  const qStart = timeToMinutes(startTime);
  const qEnd = qStart + Number(duration) * 60;

  const matches = state.reservations.filter((r) => {
    if (r.table_id !== tableId) return false;
    if (r.date !== date) return false;
    if (!BLOCKING_STATUSES.has(r.status)) return false;

    const rStart = timeToMinutes(r.start_time);
    const rEnd = rStart + Number(r.duration) * 60;
    const timeOverlap = rStart < qEnd && rEnd > qStart;

    if (r.status === STATUS.CHECKED_IN && date === getTodayStr()) {
      return timeOverlap || true;
    }
    return timeOverlap;
  });

  if (matches.length === 0) return null;
  const priority = {
    [STATUS.CHECKED_IN]: 1,
    [STATUS.DP_TERVERIFIKASI]: 2,
    [STATUS.VERIFIKASI_DP]: 3,
    [STATUS.MENUNGGU_DP]: 4,
    [STATUS.MENUNGGU_KONFIRMASI]: 5,
  };
  matches.sort((a, b) => (priority[a.status] || 99) - (priority[b.status] || 99));
  return matches[0];
}

function getTableFloorState(table) {
  if (!table.active) {
    return {
      code: 'INACTIVE',
      label: 'Nonaktif',
      clickable: false,
      colorClass: 'border-gray-300 bg-gray-100/90 text-gray-500 opacity-75 cursor-not-allowed',
      badgeClass: 'bg-gray-200 text-gray-600',
      chairClass: 'bg-gray-300 border-gray-400',
      tableBodyClass: 'bg-gray-200 border-gray-400 text-gray-500',
      reservation: null,
    };
  }

  const overlap = findOverlappingReservation(
    table.id,
    state.filter.date,
    state.filter.startTime,
    state.filter.duration
  );

  if (overlap) {
    if (overlap.status === STATUS.CHECKED_IN) {
      return {
        code: 'CHECKED_IN',
        label: 'Checked-in',
        clickable: false,
        colorClass: 'border-red-300 bg-red-50/90 text-red-900 cursor-not-allowed',
        badgeClass: 'bg-red-500 text-white',
        chairClass: 'bg-red-200 border-red-400',
        tableBodyClass: 'bg-red-100 border-red-500 text-red-900',
        reservation: overlap,
      };
    }

    if (overlap.status === STATUS.DP_TERVERIFIKASI) {
      return {
        code: 'OCCUPIED',
        label: 'Terisi',
        clickable: false,
        colorClass: 'border-red-300 bg-red-50/80 text-red-900 cursor-not-allowed',
        badgeClass: 'bg-red-500 text-white',
        chairClass: 'bg-red-200 border-red-400',
        tableBodyClass: 'bg-red-100 border-red-400 text-red-900',
        reservation: overlap,
      };
    }

    return {
      code: 'PENDING',
      label: overlap.status === STATUS.MENUNGGU_KONFIRMASI ? 'Menunggu Konfirmasi' : overlap.status,
      clickable: false,
      colorClass: 'border-amber-300 bg-amber-50/90 text-amber-950 cursor-not-allowed',
      badgeClass: 'bg-amber-500 text-white',
      chairClass: 'bg-amber-200 border-amber-400',
      tableBodyClass: 'bg-amber-100 border-amber-500 text-amber-950',
      reservation: overlap,
    };
  }

  if (Number(table.capacity) < Number(state.filter.guests)) {
    return {
      code: 'LOW_CAPACITY',
      label: 'Kapasitas Kurang',
      clickable: false,
      colorClass: 'border-gray-300 bg-gray-100/80 text-gray-500 opacity-80 cursor-not-allowed',
      badgeClass: 'bg-gray-200 text-gray-600',
      chairClass: 'bg-gray-300 border-gray-400',
      tableBodyClass: 'bg-gray-200 border-gray-300 text-gray-500',
      reservation: null,
    };
  }

  if (state.selectedTableId === table.id) {
    return {
      code: 'SELECTED',
      label: 'Dipilih',
      clickable: true,
      colorClass: 'border-amber-500 bg-amber-50 text-amber-950 ring-2 ring-amber-400/60 cursor-pointer table-card-available',
      badgeClass: 'bg-amber-500 text-white',
      chairClass: 'bg-amber-300 border-amber-500',
      tableBodyClass: 'bg-amber-100 border-amber-600 text-amber-950',
      reservation: null,
    };
  }

  return {
    code: 'AVAILABLE',
    label: 'Tersedia',
    clickable: true,
    colorClass: 'border-emerald-300 bg-white hover:border-emerald-500 text-coffee-espresso cursor-pointer table-card-available',
    badgeClass: 'bg-emerald-500 text-white',
    chairClass: 'bg-emerald-100 border-emerald-400',
    tableBodyClass: 'bg-emerald-50 border-emerald-500 text-emerald-950',
    reservation: null,
  };
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const palette = {
    success: {
      bg: 'bg-emerald-950 text-emerald-50 border-emerald-700',
      icon: 'check-circle-2',
      iconColor: 'text-emerald-400',
    },
    error: {
      bg: 'bg-red-950 text-red-50 border-red-700',
      icon: 'alert-circle',
      iconColor: 'text-red-400',
    },
    warning: {
      bg: 'bg-amber-950 text-amber-50 border-amber-700',
      icon: 'alert-triangle',
      iconColor: 'text-amber-400',
    },
    info: {
      bg: 'bg-coffee-espresso text-amber-50 border-amber-900',
      icon: 'info',
      iconColor: 'text-amber-400',
    },
  }[type] || {
    bg: 'bg-coffee-espresso text-amber-50 border-amber-900',
    icon: 'info',
    iconColor: 'text-amber-400',
  };

  const toast = document.createElement('div');
  toast.className = `pointer-events-auto toast-enter flex items-start gap-3 px-4 py-3 rounded-xl border shadow-xl ${palette.bg}`;
  toast.innerHTML = `
    <i data-lucide="${palette.icon}" class="w-5 h-5 shrink-0 mt-0.5 ${palette.iconColor}"></i>
    <p class="text-sm font-medium leading-snug flex-1">${escapeHtml(message)}</p>
    <button onclick="this.parentElement.remove()" class="opacity-70 hover:opacity-100 cursor-pointer">
      <i data-lucide="x" class="w-4 h-4"></i>
    </button>
  `;

  container.appendChild(toast);
  if (window.lucide) lucide.createIcons({ nodes: [toast] });

  setTimeout(() => {
    toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    setTimeout(() => toast.remove(), 220);
  }, 3600);
}

async function copyText(text, successMsg = 'Berhasil disalin!') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg, 'success');
  }
}

// Ilustrasi visual bentuk meja dan kursi
function renderTableIllustration(table, chairClass, tableBodyClass) {
  const cap = Number(table.capacity) || 2;
  const shape = table.shape || 'rectangle';

  if (shape === 'square') {
    return `
      <div class="flex flex-col items-center justify-center py-2">
        <div class="w-7 h-2.5 rounded-t-md border ${chairClass} mb-1"></div>
        <div class="flex items-center gap-1.5">
          ${cap > 2 ? `<div class="w-2.5 h-7 rounded-l-md border ${chairClass}"></div>` : ''}
          <div class="w-14 h-12 rounded-lg border-2 ${tableBodyClass} flex items-center justify-center shadow-inner">
            <span class="text-xs font-bold">${cap}P</span>
          </div>
          ${cap > 3 ? `<div class="w-2.5 h-7 rounded-r-md border ${chairClass}"></div>` : ''}
        </div>
        <div class="w-7 h-2.5 rounded-b-md border ${chairClass} mt-1"></div>
      </div>
    `;
  }

  if (shape === 'round') {
    const seatCount = Math.min(8, Math.max(4, cap));
    let seatsHtml = '';
    for (let i = 0; i < seatCount; i++) {
      const angle = (i / seatCount) * Math.PI * 2 - Math.PI / 2;
      const rx = 38;
      const ry = 34;
      const x = Math.round(50 + Math.cos(angle) * rx);
      const y = Math.round(50 + Math.sin(angle) * ry);
      seatsHtml += `<div class="absolute w-3.5 h-3.5 rounded-full border ${chairClass} -translate-x-1/2 -translate-y-1/2" style="left:${x}%; top:${y}%"></div>`;
    }
    return `
      <div class="relative w-28 h-24 mx-auto flex items-center justify-center">
        ${seatsHtml}
        <div class="w-14 h-14 rounded-full border-2 ${tableBodyClass} flex items-center justify-center shadow-inner z-10">
          <span class="text-xs font-bold">${cap}P</span>
        </div>
      </div>
    `;
  }

  const topBottomPairs = Math.max(2, Math.ceil(Math.min(cap, 6) / 2));
  const topChairs = Array(topBottomPairs)
    .fill(`<div class="w-5 h-2.5 rounded-t-md border ${chairClass}"></div>`)
    .join('');
  const bottomChairs = Array(topBottomPairs)
    .fill(`<div class="w-5 h-2.5 rounded-b-md border ${chairClass}"></div>`)
    .join('');

  return `
    <div class="flex flex-col items-center justify-center py-2">
      <div class="flex items-center justify-center gap-2 mb-1">${topChairs}</div>
      <div class="flex items-center gap-1.5">
        ${cap >= 6 ? `<div class="w-2.5 h-6 rounded-l-md border ${chairClass}"></div>` : ''}
        <div class="w-20 h-11 rounded-lg border-2 ${tableBodyClass} flex items-center justify-center shadow-inner">
          <span class="text-xs font-bold">${cap}P</span>
        </div>
        ${cap >= 7 ? `<div class="w-2.5 h-6 rounded-r-md border ${chairClass}"></div>` : ''}
      </div>
      <div class="flex items-center justify-center gap-2 mt-1">${bottomChairs}</div>
    </div>
  `;
}

function generateDeterministicQRSvg(seedStr, darkColor = '#291509', lightColor = '#FFFFFF') {
  if (typeof window.qrcode === 'function') {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(String(seedStr));
      qr.make();
      const count = qr.getModuleCount();
      const pad = 2;
      const total = count + pad * 2;
      let rects = '';
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            rects += `<rect x="${c + pad}" y="${r + pad}" width="1" height="1" fill="${darkColor}" />`;
          }
        }
      }
      return `
        <svg viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" class="w-full h-full rounded-lg" style="background:${lightColor}">
          ${rects}
        </svg>
      `;
    } catch (err) {
      console.warn('QR generator fallback:', err);
    }
  }

  const size = 21;
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const isFinder = (r, c) => {
    const inTopLeft = r < 7 && c < 7;
    const inTopRight = r < 7 && c >= size - 7;
    const inBottomLeft = r >= size - 7 && c < 7;
    if (!inTopLeft && !inTopRight && !inBottomLeft) return null;

    const lr = r >= size - 7 ? r - (size - 7) : r;
    const lc = c >= size - 7 ? c - (size - 7) : c;
    if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
    if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
    return false;
  };

  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const finder = isFinder(r, c);
      let filled = false;
      if (finder !== null) {
        filled = finder;
      } else if (r === 7 || c === 7) {
        filled = false;
      } else {
        const v = Math.imul(hash ^ (r * 31 + c * 17), 2654435761) >>> 0;
        filled = (v & 3) !== 0 && ((v >> 2) % 2 === 0);
      }
      if (filled) {
        rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="${darkColor}" />`;
      }
    }
  }

  return `
    <svg viewBox="0 0 ${size} ${size}" class="w-full h-full rounded-lg" style="background:${lightColor}">
      ${rects}
    </svg>
  `;
}

function downloadTicketQR(code) {
  if (typeof window.qrcode !== 'function') {
    showToast('Generator QR belum siap, silakan muat ulang halaman.', 'warning');
    return;
  }
  const qr = window.qrcode(0, 'M');
  qr.addData(String(code));
  qr.make();
  const count = qr.getModuleCount();
  const cellSize = 12;
  const pad = 28;
  const qrPx = count * cellSize;
  const canvas = document.createElement('canvas');
  canvas.width = qrPx + pad * 2;
  canvas.height = qrPx + pad * 2 + 44;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#111827';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        ctx.fillRect(pad + c * cellSize, pad + r * cellSize, cellSize, cellSize);
      }
    }
  }

  ctx.fillStyle = '#451A03';
  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(code, canvas.width / 2, qrPx + pad + 26);

  ctx.fillStyle = '#78716C';
  ctx.font = '12px sans-serif';
  ctx.fillText('Cafe Sip Society — Tiket Check-in', canvas.width / 2, qrPx + pad + 44);

  const link = document.createElement('a');
  link.download = `QR-${code}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
  showToast('Gambar QR Tiket berhasil diunduh.', 'success');
}

// Navigasi & render halaman utama
function navigate(route, extra = {}) {
  state.route = route;
  if (extra.code) {
    state.statusSearchCode = extra.code;
    state.activeReservationCode = extra.code;
    state.pendingUploadBase64 = '';
    state.pendingUploadMeta = '';
  }
  if (route === 'staff_login' && state.isAdminAuthenticated) {
    state.route = 'admin';
  }
  if (route === 'admin' && !state.isAdminAuthenticated) {
    state.route = 'staff_login';
  }
  closeModal();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderApp() {
  const app = document.getElementById('app');
  if (!app) return;

  if (state.route === 'staff_login') {
    app.innerHTML = renderStaffLoginView();
  } else if (state.route === 'admin') {
    app.innerHTML = renderAdminView();
  } else {
    app.innerHTML = `
      ${renderPublicHeader()}
      <main class="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        ${state.route === 'status' ? renderCustomerStatusView() : renderCustomerFloorPlanView()}
      </main>
      ${renderPublicFooter()}
    `;
  }

  if (window.lucide) {
    lucide.createIcons();
  }
}

function renderPublicHeader() {
  const isBooking = state.route === 'booking';
  const isStatus = state.route === 'status';

  return `
    <header class="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-coffee-border shadow-sm">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-4">
        <button onclick="navigate('booking')" class="flex items-center gap-3 text-left group cursor-pointer">
          <img
            src="${LOGO_PATH}"
            alt="Logo Cafe Sip Society"
            class="w-11 h-11 rounded-xl object-cover border border-amber-200 shadow-sm group-hover:scale-105 transition-transform bg-[#F2EDD7]"
          />
          <div>
            <h1 class="text-base sm:text-lg font-extrabold tracking-tight text-coffee-espresso leading-none">
              Cafe Sip Society
            </h1>
            <p class="text-[11px] text-stone-500 font-medium mt-0.5 hidden sm:block">
              Specialty Coffee &amp; Table Reservation
            </p>
          </div>
        </button>

        <nav class="flex items-center gap-1.5 sm:gap-2">
          <button
            onclick="navigate('booking')"
            class="px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              isBooking
                ? 'bg-coffee-espresso text-white shadow-sm'
                : 'text-coffee-roast hover:bg-amber-50 hover:text-coffee-espresso'
            }">
            <i data-lucide="layout-grid" class="w-4 h-4 hidden sm:inline"></i>
            <span>1. Reservasi Meja</span>
          </button>
          <button
            onclick="navigate('status')"
            class="px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              isStatus
                ? 'bg-coffee-espresso text-white shadow-sm'
                : 'text-coffee-roast hover:bg-amber-50 hover:text-coffee-espresso'
            }">
            <i data-lucide="timer" class="w-4 h-4 hidden sm:inline"></i>
            <span>2. Cek Status &amp; Live Durasi</span>
          </button>
        </nav>
      </div>
    </header>
  `;
}

function renderPublicFooter() {
  return `
    <footer class="mt-auto border-t border-coffee-border bg-white/80">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-center justify-between text-xs text-stone-500">
        <span>© 2026 Cafe Sip Society</span>
        <button
          onclick="navigate('staff_login')"
          class="text-stone-400 hover:text-coffee-espresso transition-colors font-medium cursor-pointer">
          Staff Portal
        </button>
      </div>
    </footer>
  `;
}

// Halaman denah meja pelanggan
function renderCustomerFloorPlanView() {
  const indoorTables = state.tables.filter((t) => t.zone === 'Indoor AC');
  const outdoorTables = state.tables.filter((t) => t.zone === 'Outdoor Terrace');

  const timeOptions = [];
  for (let h = 10; h <= 21; h++) {
    const val = `${String(h).padStart(2, '0')}:00`;
    timeOptions.push(`<option value="${val}" ${state.filter.startTime === val ? 'selected' : ''}>${val} WIB</option>`);
  }

  const guestOptions = [];
  for (let g = 1; g <= 8; g++) {
    guestOptions.push(`<option value="${g}" ${Number(state.filter.guests) === g ? 'selected' : ''}>${g} Orang</option>`);
  }

  return `
    <div class="space-y-6">
      <section class="bg-white rounded-2xl border border-coffee-border p-5 sm:p-6 shadow-sm">
        <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5">
          <div>
            <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold mb-2">
              <i data-lucide="calendar-check" class="w-3.5 h-3.5"></i>
              <span>Reservasi Online Tanpa DP di Awal</span>
            </div>
            <h2 class="text-xl sm:text-2xl font-extrabold text-coffee-espresso tracking-tight">
              Pilih Jadwal &amp; Meja Favorit Anda
            </h2>
            <p class="text-sm text-stone-500 mt-1">
              Atur waktu kedatangan untuk melihat ketersediaan meja secara real-time di Zona Indoor AC maupun Outdoor Terrace.
            </p>
          </div>
          <div class="flex items-center gap-2 text-xs font-medium text-stone-500 bg-coffee-bg px-3 py-2 rounded-xl border border-coffee-border self-start lg:self-auto">
            <span class="w-2 h-2 rounded-full ${isSupabaseMode ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}"></span>
            <span>${isSupabaseMode ? 'Live Sync Supabase Aktif' : 'Mode Lokal'}</span>
          </div>
        </div>

        <form onsubmit="handleFilterSubmit(event)" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div>
            <label class="block text-xs font-semibold text-coffee-roast mb-1.5">Tanggal</label>
            <input
              id="filter-date"
              type="date"
              value="${escapeHtml(state.filter.date)}"
              min="${getTodayStr()}"
              required
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg/60 text-sm font-medium text-coffee-espresso focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-coffee-roast mb-1.5">Jam Mulai</label>
            <select
              id="filter-start"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg/60 text-sm font-medium text-coffee-espresso focus:outline-none focus:ring-2 focus:ring-amber-500">
              ${timeOptions.join('')}
            </select>
          </div>

          <div>
            <label class="block text-xs font-semibold text-coffee-roast mb-1.5">Durasi</label>
            <select
              id="filter-duration"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg/60 text-sm font-medium text-coffee-espresso focus:outline-none focus:ring-2 focus:ring-amber-500">
              <option value="1" ${Number(state.filter.duration) === 1 ? 'selected' : ''}>1 Jam</option>
              <option value="2" ${Number(state.filter.duration) === 2 ? 'selected' : ''}>2 Jam</option>
              <option value="3" ${Number(state.filter.duration) === 3 ? 'selected' : ''}>3 Jam</option>
            </select>
          </div>

          <div>
            <label class="block text-xs font-semibold text-coffee-roast mb-1.5">Jumlah Tamu</label>
            <select
              id="filter-guests"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg/60 text-sm font-medium text-coffee-espresso focus:outline-none focus:ring-2 focus:ring-amber-500">
              ${guestOptions.join('')}
            </select>
          </div>

          <div class="flex items-end">
            <button
              type="submit"
              class="w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer">
              <i data-lucide="search" class="w-4 h-4"></i>
              <span>Cek Ketersediaan</span>
            </button>
          </div>
        </form>
      </section>

      <section class="bg-white rounded-2xl border border-coffee-border p-4 sm:p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold">
            <div class="flex items-center gap-2">
              <span class="w-3.5 h-3.5 rounded-md bg-[#10B981] inline-block"></span>
              <span>Tersedia (Klik untuk pilih)</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="w-3.5 h-3.5 rounded-md bg-[#F59E0B] inline-block"></span>
              <span>Menunggu Konfirmasi / Proses DP / Dipilih</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="w-3.5 h-3.5 rounded-md bg-[#EF4444] inline-block"></span>
              <span>Checked-in / Terisi</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="w-3.5 h-3.5 rounded-md bg-[#9CA3AF] inline-block"></span>
              <span>Kapasitas Kurang / Nonaktif</span>
            </div>
          </div>
          <div class="text-xs text-stone-500 font-medium">
            Slot: <strong class="text-coffee-espresso">${formatDateIndo(state.filter.date)}</strong> •
            <strong class="text-coffee-espresso">${escapeHtml(state.filter.startTime)}–${minutesToTime(timeToMinutes(state.filter.startTime) + state.filter.duration * 60)} WIB</strong> •
            <strong class="text-coffee-espresso">${state.filter.guests} Tamu</strong>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-coffee-border">
          <div class="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-coffee-espresso text-xs font-bold tracking-wider uppercase">
            <i data-lucide="door-open" class="w-4 h-4 text-amber-700"></i>
            <span>PINTU MASUK</span>
          </div>
          <div class="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-coffee-espresso text-amber-300 text-xs font-bold tracking-wider uppercase shadow-sm">
            <i data-lucide="coffee" class="w-4 h-4 text-amber-400"></i>
            <span>COFFEE BAR &amp; KASIR</span>
          </div>
          <div class="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-stone-100 border border-stone-200 text-stone-700 text-xs font-bold tracking-wider uppercase">
            <i data-lucide="map-pin" class="w-4 h-4 text-stone-500"></i>
            <span>TOILET &amp; MUSHOLA</span>
          </div>
        </div>
      </section>

      ${state.loading ? renderLoadingSkeleton() : `
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section class="bg-white rounded-2xl border border-coffee-border p-5 shadow-sm flex flex-col">
            <div class="flex items-center justify-between gap-2 pb-4 mb-4 border-b border-coffee-border">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center">
                  <i data-lucide="wind" class="w-4 h-4"></i>
                </div>
                <div>
                  <h3 class="font-bold text-coffee-espresso text-base">Zona Indoor (AC &amp; Non-Smoking)</h3>
                  <p class="text-xs text-stone-500">Sejuk, tenang, cocok untuk kerja &amp; diskusi</p>
                </div>
              </div>
              <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-stone-100 text-stone-600">
                ${indoorTables.length} Meja
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              ${indoorTables.length ? indoorTables.map(renderCustomerTableCard).join('') : '<p class="text-sm text-stone-400 col-span-2 py-6 text-center">Belum ada meja di zona ini.</p>'}
            </div>
          </section>

          <section class="bg-white rounded-2xl border border-coffee-border p-5 shadow-sm flex flex-col">
            <div class="flex items-center justify-between gap-2 pb-4 mb-4 border-b border-coffee-border">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
                  <i data-lucide="sun" class="w-4 h-4"></i>
                </div>
                <div>
                  <h3 class="font-bold text-coffee-espresso text-base">Zona Outdoor Terrace (Smoking Area)</h3>
                  <p class="text-xs text-stone-500">Teras terbuka semi-garden, santai &amp; lega</p>
                </div>
              </div>
              <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-stone-100 text-stone-600">
                ${outdoorTables.length} Meja
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              ${outdoorTables.length ? outdoorTables.map(renderCustomerTableCard).join('') : '<p class="text-sm text-stone-400 col-span-2 py-6 text-center">Belum ada meja di zona ini.</p>'}
            </div>
          </section>
        </div>
      `}
    </div>
  `;
}

function renderCustomerTableCard(table) {
  const st = getTableFloorState(table);
  const clickAttr = st.clickable ? `onclick="openBookingFormModal('${escapeHtml(table.id)}')"` : '';

  let liveTimerHtml = '';
  if (st.code === 'CHECKED_IN' && st.reservation) {
    const metrics = getCheckInMetrics(st.reservation);
    liveTimerHtml = `
      <div class="mt-2 pt-2 border-t border-red-200 flex items-center justify-center gap-1.5 text-xs font-bold text-red-600 font-mono-code">
        <span class="w-2 h-2 rounded-full bg-red-500 animate-ping"></span>
        <span>Berjalan: <span data-timer-code="${escapeHtml(st.reservation.code)}" data-timer-type="elapsed">${formatDurationHMS(metrics.elapsedSec)}</span></span>
      </div>
    `;
  } else if (st.reservation) {
    const endT = minutesToTime(timeToMinutes(st.reservation.start_time) + Number(st.reservation.duration) * 60);
    liveTimerHtml = `
      <div class="mt-2 pt-2 border-t border-black/10 text-[11px] font-medium opacity-80 text-center">
        Terjadwal ${escapeHtml(st.reservation.start_time)}–${endT} WIB
      </div>
    `;
  }

  return `
    <div
      ${clickAttr}
      class="rounded-2xl border-2 p-3.5 flex flex-col justify-between transition-all ${st.colorClass}">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="font-bold text-sm text-coffee-espresso">${escapeHtml(table.name)}</h4>
          <p class="text-[11px] text-stone-500 font-medium">${escapeHtml(table.id)} • Maks ${table.capacity} Kursi</p>
        </div>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide shrink-0 ${st.badgeClass}">
          ${escapeHtml(st.label)}
        </span>
      </div>

      <div class="my-1">
        ${renderTableIllustration(table, st.chairClass, st.tableBodyClass)}
      </div>

      ${liveTimerHtml || `
        <div class="mt-1 pt-2 border-t border-stone-100 flex items-center justify-between text-[11px] font-semibold">
          <span class="text-stone-500 capitalize">${table.shape === 'square' ? 'Persegi' : table.shape === 'round' ? 'Bundar' : 'Persegi Panjang'}</span>
          ${st.clickable ? '<span class="text-emerald-600 flex items-center gap-0.5">Pilih Meja <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i></span>' : `<span class="text-stone-400">${escapeHtml(st.label)}</span>`}
        </div>
      `}
    </div>
  `;
}

function renderLoadingSkeleton() {
  return `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div class="h-72 rounded-2xl bg-white border border-coffee-border animate-pulse p-6"></div>
      <div class="h-72 rounded-2xl bg-white border border-coffee-border animate-pulse p-6"></div>
    </div>
  `;
}

function handleFilterSubmit(e) {
  e.preventDefault();
  state.filter.date = document.getElementById('filter-date').value || getTodayStr();
  state.filter.startTime = document.getElementById('filter-start').value;
  state.filter.duration = Number(document.getElementById('filter-duration').value);
  state.filter.guests = Number(document.getElementById('filter-guests').value);
  state.selectedTableId = null;
  renderApp();
  showToast('Ketersediaan meja diperbarui sesuai jadwal pilihan.', 'info');
}

// Modal pengajuan reservasi dan tiket E-Booking
function openBookingFormModal(tableId) {
  const table = state.tables.find((t) => t.id === tableId);
  if (!table) return;

  const st = getTableFloorState(table);
  if (!st.clickable) {
    showToast('Maaf, meja ini tidak tersedia untuk jadwal atau jumlah tamu tersebut.', 'warning');
    return;
  }

  state.selectedTableId = tableId;
  renderApp();

  const endTime = minutesToTime(timeToMinutes(state.filter.startTime) + state.filter.duration * 60);
  const modalRoot = document.getElementById('modal-root');
  modalRoot.classList.remove('hidden');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div class="modal-enter bg-white rounded-2xl border border-coffee-border max-w-lg w-full shadow-2xl overflow-hidden my-auto">
        <div class="bg-coffee-espresso text-white px-6 py-4 flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <i data-lucide="calendar-check" class="w-5 h-5 text-amber-400"></i>
            <div>
              <h3 class="font-bold text-base">Pengajuan Reservasi Meja</h3>
              <p class="text-xs text-amber-200/80">Lengkapi data diri Anda untuk verifikasi admin</p>
            </div>
          </div>
          <button onclick="closeBookingModal()" class="p-1.5 rounded-lg hover:bg-white/10 text-amber-100 cursor-pointer">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <form onsubmit="submitReservationForm(event, '${escapeHtml(table.id)}')" class="p-6 space-y-4">
          <div class="bg-coffee-bg rounded-xl border border-coffee-border p-4 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold uppercase tracking-wider text-stone-500">Ringkasan Terkunci</span>
              <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">${escapeHtml(table.zone)}</span>
            </div>
            <div class="grid grid-cols-2 gap-2.5 text-sm pt-1">
              <div>
                <p class="text-[11px] text-stone-500">Meja Dipilih</p>
                <p class="font-bold text-coffee-espresso">${escapeHtml(table.name)} (${table.capacity} Kursi)</p>
              </div>
              <div>
                <p class="text-[11px] text-stone-500">Tanggal</p>
                <p class="font-bold text-coffee-espresso">${formatDateIndo(state.filter.date)}</p>
              </div>
              <div>
                <p class="text-[11px] text-stone-500">Waktu &amp; Durasi</p>
                <p class="font-bold text-coffee-espresso">${escapeHtml(state.filter.startTime)}–${endTime} (${state.filter.duration} Jam)</p>
              </div>
              <div>
                <p class="text-[11px] text-stone-500">Jumlah Tamu</p>
                <p class="font-bold text-coffee-espresso">${state.filter.guests} Orang</p>
              </div>
            </div>
          </div>

          <div class="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950">
            <i data-lucide="info" class="w-5 h-5 text-amber-600 shrink-0 mt-0.5"></i>
            <p class="text-xs leading-relaxed font-medium">
              <strong>Tanpa DP di Awal:</strong> DP <strong>Rp 50.000</strong> baru dibayarkan setelah Admin menyetujui ketersediaan meja. Anda dapat memantau status di menu <em>Cek Status &amp; Live Durasi</em>.
            </p>
          </div>

          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Nama Lengkap <span class="text-red-500">*</span></label>
            <input
              id="res-name"
              type="text"
              required
              placeholder="Contoh: Andi Wijaya"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Nomor WhatsApp <span class="text-red-500">*</span></label>
            <input
              id="res-wa"
              type="tel"
              required
              placeholder="Contoh: 081234567890"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Catatan Khusus (Opsional)</label>
            <textarea
              id="res-notes"
              rows="2"
              placeholder="Contoh: Dekat stop kontak, bawa bayi, dll."
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            ></textarea>
          </div>

          <div class="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onclick="closeBookingModal()"
              class="px-4 py-2.5 rounded-xl border border-coffee-border text-sm font-semibold text-stone-600 hover:bg-stone-50 cursor-pointer">
              Batal
            </button>
            <button
              id="btn-submit-booking"
              type="submit"
              class="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold shadow-sm flex items-center gap-2 cursor-pointer">
              <i data-lucide="send" class="w-4 h-4"></i>
              <span>Ajukan Reservasi Sekarang</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons({ nodes: [modalRoot] });
}

function closeBookingModal() {
  state.selectedTableId = null;
  closeModal();
  renderApp();
}

let activeQrScanner = null;

async function stopQrScanner() {
  const readerEl = document.getElementById('qr-reader');
  if (readerEl) {
    readerEl.querySelectorAll('video').forEach((vid) => {
      if (vid.srcObject && typeof vid.srcObject.getTracks === 'function') {
        vid.srcObject.getTracks().forEach((track) => track.stop());
      }
    });
  }
  if (activeQrScanner) {
    try {
      if (activeQrScanner.isScanning) {
        await activeQrScanner.stop();
      }
      activeQrScanner.clear();
    } catch {}
    activeQrScanner = null;
  }
}

function closeModal() {
  stopQrScanner();
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot) {
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
  }
}

async function submitReservationForm(e, tableId) {
  e.preventDefault();
  if (state.isSubmittingBooking) return;

  const customerName = document.getElementById('res-name').value.trim();
  const whatsapp = document.getElementById('res-wa').value.trim();
  const notes = document.getElementById('res-notes').value.trim();

  if (!customerName || !whatsapp) {
    showToast('Nama lengkap dan nomor WhatsApp wajib diisi.', 'warning');
    return;
  }

  const overlap = findOverlappingReservation(
    tableId,
    state.filter.date,
    state.filter.startTime,
    state.filter.duration
  );
  if (overlap) {
    showToast('Maaf, meja baru saja diajukan tamu lain pada jam tersebut.', 'error');
    closeBookingModal();
    return;
  }

  state.isSubmittingBooking = true;
  const btn = document.getElementById('btn-submit-booking');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>Mengirim Pengajuan...</span>';
  }

  try {
    const code = generateBookingCode(state.filter.date);
    const newReservation = {
      code,
      customer_name: customerName,
      whatsapp,
      notes,
      table_id: tableId,
      date: state.filter.date,
      start_time: state.filter.startTime,
      duration: Number(state.filter.duration),
      guests: Number(state.filter.guests),
      status: STATUS.MENUNGGU_KONFIRMASI,
      proof_image: '',
      checked_in_at: null,
      created_at: new Date().toISOString(),
    };

    await dbInsertReservation(newReservation);
    state.selectedTableId = null;
    showToast('Reservasi berhasil diajukan! Simpan kode booking Anda.', 'success');
    openETicketModal(newReservation);
  } catch (err) {
    console.error(err);
    showToast('Gagal menyimpan reservasi: ' + (err?.message || 'Error'), 'error');
  } finally {
    state.isSubmittingBooking = false;
  }
}

function openETicketModal(res) {
  const table = state.tables.find((t) => t.id === res.table_id);
  const endTime = minutesToTime(timeToMinutes(res.start_time) + Number(res.duration) * 60);
  const qrSvg = generateDeterministicQRSvg(res.code, '#291509', '#FFFBEB');

  const modalRoot = document.getElementById('modal-root');
  modalRoot.classList.remove('hidden');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div class="modal-enter max-w-md w-full rounded-3xl overflow-hidden shadow-2xl border border-[#F59E0B]/40 bg-[#291509] text-amber-50 my-auto">
        <div class="p-6 pb-5 border-b border-dashed border-[#F59E0B]/30 ticket-divider relative">
          <div class="flex items-center justify-between mb-3">
            <span class="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-[#F59E0B]">
              <img src="${LOGO_PATH}" alt="Logo" class="w-7 h-7 rounded-lg object-cover border border-[#F59E0B]/40 bg-[#F2EDD7]" />
              <span>Cafe Sip Society</span>
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/40">
              E-BOOKING TICKET
            </span>
          </div>

          <h3 class="text-xl font-extrabold text-white">Pengajuan Terkirim!</h3>
          <p class="text-xs text-amber-200/80 mt-1">
            Status saat ini: <strong class="text-[#F59E0B]">${escapeHtml(res.status)}</strong>. Admin akan segera memverifikasi meja Anda.
          </p>

          <div class="mt-4 bg-black/30 rounded-2xl p-3.5 border border-[#F59E0B]/30 flex items-center justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-wider text-amber-200/70 font-semibold">Kode Booking Anda</p>
              <p class="text-lg sm:text-xl font-bold font-mono-code text-[#F59E0B] tracking-wider">${escapeHtml(res.code)}</p>
            </div>
            <button
              onclick="copyText('${escapeHtml(res.code)}', 'Kode booking berhasil disalin!')"
              class="px-3 py-2 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-[#291509] font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors">
              <i data-lucide="copy" class="w-3.5 h-3.5"></i>
              <span>Salin Kode</span>
            </button>
          </div>
        </div>

        <div class="p-6 pt-5 space-y-5">
          <div class="flex items-center gap-4">
            <div class="flex flex-col items-center gap-1.5 shrink-0">
              <div class="w-24 h-24 p-2 rounded-2xl bg-amber-50 shadow-md border-2 border-[#F59E0B]/50">
                ${qrSvg}
              </div>
              <button
                type="button"
                onclick="downloadTicketQR('${escapeHtml(res.code)}')"
                class="text-[11px] font-bold text-[#F59E0B] hover:text-amber-300 flex items-center gap-1 cursor-pointer">
                <i data-lucide="download" class="w-3 h-3"></i>
                <span>Unduh QR</span>
              </button>
            </div>
            <div class="space-y-1.5 text-xs flex-1 min-w-0">
              <div>
                <span class="text-amber-200/60 block text-[10px] uppercase">Tamu</span>
                <span class="font-bold text-white text-sm truncate block">${escapeHtml(res.customer_name)}</span>
              </div>
              <div>
                <span class="text-amber-200/60 block text-[10px] uppercase">Meja &amp; Zona</span>
                <span class="font-semibold text-amber-100">${escapeHtml(table ? table.name : res.table_id)} • ${escapeHtml(table ? table.zone : '')}</span>
              </div>
              <div>
                <span class="text-amber-200/60 block text-[10px] uppercase">Jadwal</span>
                <span class="font-semibold text-amber-100">${formatDateIndo(res.date)}, ${escapeHtml(res.start_time)}–${endTime} (${res.guests} Tamu)</span>
              </div>
            </div>
          </div>

          <div class="text-[11px] text-amber-200/75 bg-white/5 rounded-xl p-3 border border-white/10 leading-relaxed">
            Tunjukkan QR Check-in atau Kode Booking ini kepada kasir saat tiba di cafe setelah pembayaran DP terverifikasi.
          </div>

          <div class="flex flex-col sm:flex-row gap-2.5">
            <button
              onclick="closeModal()"
              class="flex-1 py-2.5 px-4 rounded-xl border border-amber-200/25 text-amber-100 hover:bg-white/10 text-xs font-bold cursor-pointer">
              Tutup
            </button>
            <button
              onclick="navigate('status', { code: '${escapeHtml(res.code)}' })"
              class="flex-1 py-2.5 px-4 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-[#291509] text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-lg cursor-pointer transition-colors">
              <span>Cek Status Sekarang →</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons({ nodes: [modalRoot] });
}

// Halaman cek status, upload bukti DP, dan monitor durasi live
function renderCustomerStatusView() {
  const targetCode = (state.activeReservationCode || '').trim().toUpperCase();
  const reservation = targetCode
    ? state.reservations.find((r) => r.code.toUpperCase() === targetCode)
    : null;

  const myCodes = getMyCodes();
  const fallbackHints = !isSupabaseMode ? state.reservations.slice(0, 4).map((r) => r.code) : [];
  const quickCodes = Array.from(new Set([...myCodes, ...fallbackHints])).slice(0, 5);

  return `
    <div class="max-w-3xl mx-auto space-y-6">
      <section class="bg-white rounded-2xl border border-coffee-border p-5 sm:p-6 shadow-sm">
        <h2 class="text-xl sm:text-2xl font-extrabold text-coffee-espresso tracking-tight">
          Cek Status Reservasi &amp; Live Durasi
        </h2>
        <p class="text-sm text-stone-500 mt-1">
          Masukkan Kode Booking untuk memantau persetujuan admin, mengunggah bukti transfer DP, atau memantau timer meja saat check-in.
        </p>

        <form onsubmit="handleSearchReservation(event)" class="mt-4 flex flex-col sm:flex-row gap-2.5">
          <div class="relative flex-1">
            <i data-lucide="search" class="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2"></i>
            <input
              id="status-search-input"
              type="text"
              value="${escapeHtml(state.statusSearchCode)}"
              placeholder="Contoh: RSV-20261213-ABCD"
              class="w-full pl-10 pr-4 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg/60 font-mono-code text-sm font-semibold text-coffee-espresso uppercase focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            class="px-5 py-2.5 rounded-xl bg-coffee-espresso hover:bg-amber-900 text-white font-bold text-sm shadow-sm cursor-pointer transition-colors">
            Lacak Reservasi
          </button>
        </form>

        ${quickCodes.length ? `
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-semibold text-stone-400">Riwayat Perangkat Ini:</span>
            ${quickCodes.map((c) => `
              <button
                onclick="selectQuickStatusCode('${escapeHtml(c)}')"
                class="px-2.5 py-1 rounded-lg text-[11px] font-mono-code font-semibold border transition-colors cursor-pointer ${
                  c.toUpperCase() === targetCode
                    ? 'bg-amber-100 border-amber-400 text-amber-950'
                    : 'bg-coffee-bg border-coffee-border text-stone-600 hover:border-amber-400'
                }">
                ${escapeHtml(c)}
              </button>
            `).join('')}
          </div>
        ` : ''}
      </section>

      ${targetCode && !reservation ? `
        <section class="bg-white rounded-2xl border border-red-200 p-8 text-center shadow-sm">
          <div class="w-12 h-12 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center mx-auto mb-3">
            <i data-lucide="search-x" class="w-6 h-6"></i>
          </div>
          <h3 class="font-bold text-coffee-espresso text-base">Kode Booking Tidak Ditemukan</h3>
          <p class="text-sm text-stone-500 mt-1">
            Tidak ada reservasi dengan kode <span class="font-mono-code font-bold text-red-600">${escapeHtml(targetCode)}</span>. Periksa kembali penulisan kode Anda.
          </p>
        </section>
      ` : ''}

      ${reservation ? renderReservationDetailPanel(reservation) : (!targetCode ? `
        <section class="bg-white/70 rounded-2xl border border-dashed border-coffee-border p-10 text-center">
          <div class="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3">
            <i data-lucide="ticket" class="w-6 h-6"></i>
          </div>
          <h3 class="font-bold text-coffee-espresso text-base">Belum Ada Kode Dipilih</h3>
          <p class="text-sm text-stone-500 mt-1 max-w-md mx-auto">
            Masukkan kode booking Anda di atas untuk melihat progres 4 tahap reservasi, instruksi pembayaran DP, dan live timer meja.
          </p>
        </section>
      ` : '')}
    </div>
  `;
}

function handleSearchReservation(e) {
  e.preventDefault();
  const val = (document.getElementById('status-search-input')?.value || '').trim().toUpperCase();
  if (!val) {
    showToast('Masukkan kode booking terlebih dahulu.', 'warning');
    return;
  }
  state.statusSearchCode = val;
  state.activeReservationCode = val;
  state.pendingUploadBase64 = '';
  state.pendingUploadMeta = '';
  renderApp();
}

function selectQuickStatusCode(code) {
  state.statusSearchCode = code;
  state.activeReservationCode = code;
  state.pendingUploadBase64 = '';
  state.pendingUploadMeta = '';
  renderApp();
}

function renderReservationDetailPanel(res) {
  const table = state.tables.find((t) => t.id === res.table_id);
  const endTime = minutesToTime(timeToMinutes(res.start_time) + Number(res.duration) * 60);
  const isRejected = res.status === STATUS.DITOLAK;

  const steps = [
    { num: 1, title: 'Pengajuan Data' },
    { num: 2, title: 'Konfirmasi Admin' },
    { num: 3, title: 'Pembayaran DP' },
    { num: 4, title: 'Check-in & Selesai' },
  ];

  let completedUpTo = 1;
  let activeStep = 2;
  if (res.status === STATUS.MENUNGGU_KONFIRMASI) {
    completedUpTo = 1;
    activeStep = 2;
  } else if (res.status === STATUS.MENUNGGU_DP || res.status === STATUS.VERIFIKASI_DP) {
    completedUpTo = 2;
    activeStep = 3;
  } else if (res.status === STATUS.DP_TERVERIFIKASI || res.status === STATUS.CHECKED_IN) {
    completedUpTo = 3;
    activeStep = 4;
  } else if (res.status === STATUS.SELESAI) {
    completedUpTo = 4;
    activeStep = 5;
  } else if (isRejected) {
    completedUpTo = 1;
    activeStep = 2;
  }

  return `
    <section class="bg-white rounded-2xl border border-coffee-border p-5 sm:p-6 shadow-sm space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-coffee-border">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-mono-code font-bold text-lg text-coffee-espresso">${escapeHtml(res.code)}</span>
            ${renderStatusBadge(res.status)}
          </div>
          <p class="text-sm text-stone-600 mt-1">
            Atas nama <strong class="text-coffee-espresso">${escapeHtml(res.customer_name)}</strong> (${escapeHtml(res.whatsapp)})
          </p>
        </div>
        <div class="text-left sm:text-right text-xs text-stone-500">
          <p class="font-bold text-coffee-espresso text-sm">${escapeHtml(table ? table.name : res.table_id)} (${escapeHtml(table ? table.zone : '')})</p>
          <p>${formatDateIndo(res.date)} • ${escapeHtml(res.start_time)}–${endTime} (${res.duration} Jam, ${res.guests} Tamu)</p>
        </div>
      </div>

      <div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          ${steps.map((s) => {
            const isDone = s.num <= completedUpTo;
            const isCurrent = s.num === activeStep;
            const rejectedHere = isRejected && s.num === 2;

            let boxClass = 'border-stone-200 bg-stone-50 text-stone-400';
            let circleClass = 'bg-stone-200 text-stone-600';
            if (rejectedHere) {
              boxClass = 'border-red-300 bg-red-50 text-red-900';
              circleClass = 'bg-red-500 text-white';
            } else if (isDone) {
              boxClass = 'border-emerald-300 bg-emerald-50 text-emerald-950';
              circleClass = 'bg-emerald-500 text-white';
            } else if (isCurrent) {
              boxClass = 'border-amber-400 bg-amber-50 text-amber-950 ring-2 ring-amber-200';
              circleClass = 'bg-amber-500 text-white';
            }

            return `
              <div class="rounded-xl border p-3 flex items-center gap-2.5 ${boxClass}">
                <div class="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${circleClass}">
                  ${isDone ? '<i data-lucide="check" class="w-4 h-4"></i>' : rejectedHere ? '<i data-lucide="x" class="w-4 h-4"></i>' : s.num}
                </div>
                <div class="min-w-0">
                  <p class="text-[10px] uppercase tracking-wider opacity-70 font-semibold">Tahap ${s.num}</p>
                  <p class="text-xs font-bold leading-tight">${escapeHtml(s.title)}</p>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${renderAdaptiveStatusContent(res)}
    </section>
  `;
}

function renderAdaptiveStatusContent(res) {
  if (res.status === STATUS.MENUNGGU_KONFIRMASI) {
    return `
      <div class="rounded-2xl bg-amber-50/70 border border-amber-200 p-5 space-y-4">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <i data-lucide="clock" class="w-5 h-5"></i>
          </div>
          <div>
            <h4 class="font-bold text-coffee-espresso">Sedang Diverifikasi Admin</h4>
            <p class="text-sm text-stone-600 mt-1">
              Pengajuan meja Anda telah diterima. Mohon tunggu persetujuan Admin/Kasir terlebih dahulu sebelum melakukan pembayaran DP.
            </p>
          </div>
        </div>
        <div class="rounded-xl bg-white/80 border border-stone-200 p-4 flex items-center gap-3 text-stone-400">
          <i data-lucide="lock" class="w-5 h-5 shrink-0"></i>
          <span class="text-xs font-semibold">Panel Unggah Bukti DP Terkunci — Akan otomatis terbuka setelah Admin menyetujui pengajuan Anda.</span>
        </div>
      </div>
    `;
  }

  if (res.status === STATUS.DITOLAK) {
    return `
      <div class="rounded-2xl bg-red-50 border border-red-200 p-5 flex items-start gap-3">
        <div class="w-10 h-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
          <i data-lucide="ban" class="w-5 h-5"></i>
        </div>
        <div>
          <h4 class="font-bold text-red-900">Pengajuan Reservasi Ditolak</h4>
          <p class="text-sm text-red-700 mt-1">
            Mohon maaf, meja atau jadwal yang Anda ajukan tidak dapat dipenuhi. Silakan ajukan jadwal atau meja lain di halaman Reservasi Meja.
          </p>
          <button onclick="navigate('booking')" class="mt-3 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer">
            Pilih Meja Lain
          </button>
        </div>
      </div>
    `;
  }

  if (res.status === STATUS.MENUNGGU_DP) {
    const qrisSvg = generateDeterministicQRSvg('QRIS-CAFE-SIP-SOCIETY-8820192834', '#1E293B', '#FFFFFF');
    return `
      <div class="space-y-5">
        <div class="rounded-2xl bg-amber-50 border border-amber-300 p-5">
          <div class="flex items-start gap-3 mb-4">
            <div class="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <i data-lucide="credit-card" class="w-5 h-5"></i>
            </div>
            <div>
              <h4 class="font-bold text-coffee-espresso">Meja Disetujui! Silakan Transfer DP Rp 50.000</h4>
              <p class="text-xs text-stone-600 mt-0.5">Transfer sesuai nominal DP untuk mengamankan meja Anda, lalu unggah bukti transfer di bawah ini.</p>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="bg-white rounded-xl border border-amber-200 p-4 flex flex-col justify-between">
              <div>
                <span class="text-[11px] font-bold uppercase tracking-wider text-stone-400">Transfer Bank</span>
                <p class="text-base font-extrabold text-coffee-espresso mt-1">${BANK_NAME}</p>
                <p class="font-mono-code text-xl font-bold text-amber-700 mt-1 tracking-wide">${BANK_ACCOUNT}</p>
                <p class="text-xs font-semibold text-stone-600 mt-0.5">a.n. ${BANK_OWNER}</p>
              </div>
              <div class="mt-3 pt-3 border-t border-stone-100 flex items-center justify-between">
                <span class="text-xs font-bold text-coffee-espresso">Nominal: Rp 50.000</span>
                <button
                  type="button"
                  onclick="copyText('${BANK_ACCOUNT}', 'Nomor rekening BCA berhasil disalin!')"
                  class="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold flex items-center gap-1 cursor-pointer">
                  <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                  <span>Salin Rek</span>
                </button>
              </div>
            </div>

            <div class="bg-white rounded-xl border border-amber-200 p-4 flex items-center gap-4">
              <div class="w-24 h-24 p-1.5 rounded-xl border border-stone-200 bg-white shrink-0">
                ${qrisSvg}
              </div>
              <div>
                <span class="inline-block px-2 py-0.5 rounded bg-coffee-espresso text-amber-300 text-[10px] font-bold tracking-wider">QRIS OFFICIAL</span>
                <p class="font-bold text-sm text-coffee-espresso mt-1.5">Cafe Sip Society</p>
                <p class="text-[11px] text-stone-500 mt-0.5">Scan menggunakan GoPay, OVO, DANA, ShopeePay, atau Mobile Banking.</p>
                <p class="text-xs font-bold text-amber-700 mt-1">Rp 50.000</p>
              </div>
            </div>
          </div>
        </div>

        <div class="rounded-2xl border border-coffee-border bg-coffee-bg/50 p-5 space-y-4">
          <div>
            <h4 class="font-bold text-sm text-coffee-espresso">Unggah Bukti Transfer DP</h4>
            <p class="text-xs text-stone-500 mt-0.5">Gambar akan otomatis dikompres (maks lebar 800px, JPEG 0.7) agar cepat tersimpan.</p>
          </div>

          <label class="flex flex-col items-center justify-center w-full border-2 border-dashed border-amber-300 hover:border-amber-500 rounded-2xl p-5 bg-white cursor-pointer transition-colors">
            <i data-lucide="upload" class="w-7 h-7 text-amber-600 mb-2"></i>
            <span class="text-sm font-bold text-coffee-espresso">Pilih Foto / Screenshot Bukti Transfer</span>
            <span class="text-xs text-stone-400 mt-0.5">Format JPG, PNG, atau WEBP</span>
            <input
              type="file"
              accept="image/*"
              onchange="handleProofFileSelected(event)"
              class="hidden"
            />
          </label>

          ${state.pendingUploadBase64 ? `
            <div class="bg-white rounded-xl border border-coffee-border p-3.5 space-y-3">
              <div class="flex items-center justify-between text-xs">
                <span class="font-bold text-emerald-700 flex items-center gap-1.5">
                  <i data-lucide="check-circle-2" class="w-4 h-4"></i>
                  Siap Dikirim (${escapeHtml(state.pendingUploadMeta)})
                </span>
                <button onclick="clearPendingProof()" class="text-red-500 hover:underline font-semibold cursor-pointer">Hapus</button>
              </div>
              <img src="${state.pendingUploadBase64}" alt="Pratinjau Bukti Transfer" class="max-h-64 rounded-xl mx-auto border border-stone-200 object-contain" />
            </div>
          ` : ''}

          <button
            type="button"
            onclick="submitProofOfPayment('${escapeHtml(res.code)}')"
            ${!state.pendingUploadBase64 || state.isUploadingDP ? 'disabled' : ''}
            class="w-full py-3 px-4 rounded-xl font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition-colors ${
              state.pendingUploadBase64 && !state.isUploadingDP
                ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer'
                : 'bg-stone-200 text-stone-400 cursor-not-allowed'
            }">
            <i data-lucide="send" class="w-4 h-4"></i>
            <span>${state.isUploadingDP ? 'Mengirim Bukti...' : 'Kirim Bukti Transfer'}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (res.status === STATUS.VERIFIKASI_DP || res.status === STATUS.DP_TERVERIFIKASI) {
    const isVerified = res.status === STATUS.DP_TERVERIFIKASI;
    const checkInQrSvg = isVerified ? generateDeterministicQRSvg(res.code, '#291509', '#FFFFFF') : '';
    return `
      <div class="rounded-2xl border p-5 space-y-4 ${isVerified ? 'bg-emerald-50/70 border-emerald-300' : 'bg-amber-50/70 border-amber-300'}">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${isVerified ? 'bg-emerald-500 text-white' : 'bg-amber-500 text-white'}">
            <i data-lucide="${isVerified ? 'shield-check' : 'hourglass'}" class="w-5 h-5"></i>
          </div>
          <div>
            <h4 class="font-bold text-coffee-espresso">
              ${isVerified ? 'DP Terverifikasi — Meja Siap Menyambut Anda!' : 'Bukti Transfer Sedang Diverifikasi Kasir'}
            </h4>
            <p class="text-sm text-stone-600 mt-1">
              ${isVerified
                ? 'Pembayaran DP Rp 50.000 telah dikonfirmasi lunas. Tunjukkan QR Check-in di bawah ini kepada kasir saat tiba di cafe.'
                : 'Terima kasih! Kasir sedang memeriksa bukti transfer yang Anda unggah. Status akan diperbarui otomatis secara real-time.'}
            </p>
          </div>
        </div>

        ${isVerified ? `
          <div class="bg-[#291509] text-amber-50 rounded-2xl p-4 border border-[#F59E0B]/40 flex flex-col sm:flex-row items-center gap-4">
            <div class="w-28 h-28 p-2 rounded-2xl bg-white shrink-0 shadow-md">
              ${checkInQrSvg}
            </div>
            <div class="text-center sm:text-left space-y-2 flex-1">
              <span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/40 uppercase tracking-wider">
                QR Check-in Resmi
              </span>
              <p class="font-mono-code text-lg font-bold text-[#F59E0B]">${escapeHtml(res.code)}</p>
              <p class="text-xs text-amber-200/80">Tunjukkan QR ini ke kasir untuk scan check-in meja secara instan.</p>
              <button
                type="button"
                onclick="downloadTicketQR('${escapeHtml(res.code)}')"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-[#291509] text-xs font-bold cursor-pointer transition-colors">
                <i data-lucide="download" class="w-3.5 h-3.5"></i>
                <span>Unduh QR Check-in</span>
              </button>
            </div>
          </div>
        ` : `
          <div class="rounded-xl bg-white/85 border border-amber-200 p-3.5 flex items-center gap-3 text-amber-900">
            <i data-lucide="qr-code" class="w-5 h-5 text-amber-600 shrink-0"></i>
            <span class="text-xs font-medium">
              <strong>QR Check-in Menunggu Verifikasi:</strong> Barcode/QR Check-in resmi akan otomatis muncul di sini setelah Admin mengonfirmasi bukti DP Anda lunas.
            </span>
          </div>
        `}

        ${res.proof_image ? `
          <div class="bg-white rounded-xl border border-coffee-border p-4">
            <p class="text-xs font-bold text-stone-500 mb-2">Pratinjau Bukti Transfer Anda</p>
            <img src="${res.proof_image}" alt="Bukti Transfer DP" class="max-h-72 rounded-xl mx-auto border border-stone-200 object-contain" />
          </div>
        ` : ''}
      </div>
    `;
  }

  if (res.status === STATUS.CHECKED_IN) {
    const metrics = getCheckInMetrics(res);
    return `
      <div class="rounded-2xl border-2 p-5 sm:p-6 space-y-5 ${metrics.isOvertime ? 'bg-red-50 border-red-400' : 'bg-[#291509] text-white border-amber-700'}" data-timer-card="${escapeHtml(res.code)}">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full ${metrics.isOvertime ? 'bg-red-500 animate-ping' : 'bg-emerald-400 animate-pulse'}"></span>
            <span class="text-xs font-bold uppercase tracking-widest ${metrics.isOvertime ? 'text-red-700' : 'text-amber-300'}">
              Live Monitor Durasi Sesi
            </span>
          </div>
          <span class="px-3 py-1 rounded-full text-xs font-bold ${metrics.isOvertime ? 'bg-red-600 text-white' : 'bg-white/10 text-amber-200'}">
            Paket Durasi: ${res.duration} Jam
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div class="rounded-2xl p-4 ${metrics.isOvertime ? 'bg-white border border-red-200 text-red-950' : 'bg-black/30 border border-white/10'}">
            <p class="text-[11px] uppercase tracking-wider font-semibold ${metrics.isOvertime ? 'text-red-600' : 'text-amber-200/70'}">Waktu Berjalan</p>
            <p class="text-3xl sm:text-4xl font-extrabold font-mono-code mt-1 tracking-tight" data-timer-code="${escapeHtml(res.code)}" data-timer-type="elapsed">
              ${formatDurationHMS(metrics.elapsedSec)}
            </p>
          </div>

          <div class="rounded-2xl p-4 ${metrics.isOvertime ? 'bg-red-600 text-white' : 'bg-black/30 border border-white/10'}">
            <p class="text-[11px] uppercase tracking-wider font-semibold ${metrics.isOvertime ? 'text-red-100' : 'text-amber-200/70'}" data-timer-code="${escapeHtml(res.code)}" data-timer-type="remaining-label">
              ${metrics.isOvertime ? 'Overtime / Lewat Waktu' : 'Sisa Waktu'}
            </p>
            <p class="text-3xl sm:text-4xl font-extrabold font-mono-code mt-1 tracking-tight ${metrics.isOvertime ? 'text-white' : 'text-emerald-400'}" data-timer-code="${escapeHtml(res.code)}" data-timer-type="remaining">
              ${metrics.isOvertime ? '+' + formatDurationHMS(Math.abs(metrics.remainingSec)) : formatDurationHMS(metrics.remainingSec)}
            </p>
          </div>
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs font-semibold ${metrics.isOvertime ? 'text-red-800' : 'text-amber-200/80'}">
            <span>Progres Penggunaan Meja</span>
            <span data-timer-code="${escapeHtml(res.code)}" data-timer-type="pct">${metrics.progressPct}%</span>
          </div>
          <div class="w-full h-3 rounded-full overflow-hidden ${metrics.isOvertime ? 'bg-red-200' : 'bg-white/15'}">
            <div
              data-timer-code="${escapeHtml(res.code)}"
              data-timer-type="bar"
              class="h-full transition-all duration-500 ${metrics.isOvertime ? 'bg-red-600 animate-pulse' : 'bg-amber-400'}"
              style="width: ${metrics.progressPct}%">
            </div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-6 text-center space-y-2">
      <div class="w-12 h-12 rounded-2xl bg-emerald-500 text-white flex items-center justify-center mx-auto">
        <i data-lucide="check-circle-2" class="w-6 h-6"></i>
      </div>
      <h4 class="font-bold text-coffee-espresso text-base">Sesi Reservasi Selesai</h4>
      <p class="text-sm text-stone-600 max-w-md mx-auto">
        Terima kasih telah berkunjung ke <strong>Cafe Sip Society</strong>. Kami tunggu kehadiran Anda kembali!
      </p>
    </div>
  `;
}

// Kompresi bukti transfer lewat canvas sebelum disimpan ke database
function handleProofFileSelected(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    showToast('Mohon pilih file gambar (JPG, PNG, atau WEBP).', 'warning');
    return;
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const maxWidth = 800;
      let targetW = img.width;
      let targetH = img.height;
      if (targetW > maxWidth) {
        targetH = Math.round((img.height * maxWidth) / img.width);
        targetW = maxWidth;
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const compressedBase64 = canvas.toDataURL('image/jpeg', 0.7);
      const kb = Math.round((compressedBase64.length * 3) / 4 / 1024);
      state.pendingUploadBase64 = compressedBase64;
      state.pendingUploadMeta = `${targetW}x${targetH}px • ~${kb} KB`;
      renderApp();
      showToast('Gambar berhasil dikompres dan siap dikirim.', 'success');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function clearPendingProof() {
  state.pendingUploadBase64 = '';
  state.pendingUploadMeta = '';
  renderApp();
}

async function submitProofOfPayment(code) {
  if (!state.pendingUploadBase64 || state.isUploadingDP) return;
  state.isUploadingDP = true;
  renderApp();

  try {
    await dbUpdateReservation(code, {
      proof_image: state.pendingUploadBase64,
      status: STATUS.VERIFIKASI_DP,
    });
    state.pendingUploadBase64 = '';
    state.pendingUploadMeta = '';
    showToast('Bukti transfer berhasil dikirim! Menunggu verifikasi kasir.', 'success');
  } catch (err) {
    console.error(err);
    showToast('Gagal mengunggah bukti transfer: ' + (err?.message || 'Error'), 'error');
  } finally {
    state.isUploadingDP = false;
    renderApp();
  }
}

// Portal login staf
function renderStaffLoginView() {
  const savedUsername = localStorage.getItem(LS_ADMIN_SAVED_USER_KEY) || '';
  return `
    <div class="min-h-screen flex flex-col justify-center items-center px-4 py-10 bg-coffee-bg">
      <div class="max-w-md w-full bg-white rounded-3xl border border-coffee-border shadow-xl overflow-hidden">
        <div class="bg-[#291509] text-white p-6 text-center space-y-2.5">
          <img
            src="${LOGO_PATH}"
            alt="Logo Cafe Sip Society"
            class="w-16 h-16 rounded-2xl object-cover mx-auto border-2 border-amber-400/50 shadow-md bg-[#F2EDD7]"
          />
          <div>
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[11px] font-bold tracking-widest uppercase">
              <i data-lucide="shield-alert" class="w-3.5 h-3.5"></i>
              AUTHORIZED PERSONNEL ONLY
            </span>
          </div>
          <h2 class="text-xl font-extrabold">Staff Portal — Cafe Sip Society</h2>
          <p class="text-xs text-amber-200/75">Masuk sebagai Admin atau Kasir untuk mengelola reservasi &amp; denah meja.</p>
        </div>

        <form onsubmit="handleStaffLogin(event)" class="p-6 space-y-4">
          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Username Staf</label>
            <input
              id="staff-username"
              type="text"
              value="${escapeHtml(savedUsername)}"
              required
              autocomplete="username"
              placeholder="Masukkan username"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Kata Sandi</label>
            <input
              id="staff-password"
              type="password"
              required
              autocomplete="current-password"
              placeholder="Masukkan kata sandi"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <label class="flex items-center gap-2.5 text-xs font-medium text-coffee-roast cursor-pointer select-none pt-1">
            <input
              id="staff-remember"
              type="checkbox"
              checked
              class="w-4 h-4 rounded border-coffee-border text-amber-600 focus:ring-amber-500 cursor-pointer"
            />
            <span>Simpan akun &amp; tetap masuk di perangkat ini</span>
          </label>

          <button
            type="submit"
            class="w-full py-3 px-4 rounded-xl bg-coffee-espresso hover:bg-amber-900 text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-colors">
            <i data-lucide="log-in" class="w-4 h-4"></i>
            <span>Masuk ke Dashboard Admin</span>
          </button>

          <button
            type="button"
            onclick="navigate('booking')"
            class="w-full py-2.5 px-4 rounded-xl border border-coffee-border text-stone-600 hover:bg-stone-50 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer">
            <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
            <span>Kembali ke Halaman Pelanggan</span>
          </button>
        </form>
      </div>
    </div>
  `;
}

function handleStaffLogin(e) {
  e.preventDefault();
  const u = (document.getElementById('staff-username')?.value || '').trim();
  const p = (document.getElementById('staff-password')?.value || '').trim();
  const remember = Boolean(document.getElementById('staff-remember')?.checked);

  if (u === 'admin' && p === 'admin123') {
    state.isAdminAuthenticated = true;
    sessionStorage.setItem(LS_ADMIN_AUTH_KEY, 'true');
    if (remember) {
      localStorage.setItem(LS_ADMIN_AUTH_KEY, 'true');
      localStorage.setItem(LS_ADMIN_SAVED_USER_KEY, u);
    } else {
      localStorage.removeItem(LS_ADMIN_AUTH_KEY);
      localStorage.removeItem(LS_ADMIN_SAVED_USER_KEY);
    }
    state.route = 'admin';
    renderApp();
    showToast('Selamat datang di Dashboard Admin Cafe Sip Society.', 'success');
  } else {
    showToast('Username atau kata sandi salah.', 'error');
  }
}

function handleStaffLogout() {
  state.isAdminAuthenticated = false;
  sessionStorage.removeItem(LS_ADMIN_AUTH_KEY);
  localStorage.removeItem(LS_ADMIN_AUTH_KEY);
  navigate('booking');
  showToast('Anda telah keluar dari Staff Portal.', 'info');
}

// Dashboard Admin & Kasir
function renderAdminView() {
  const pendingNewCount = state.reservations.filter((r) => r.status === STATUS.MENUNGGU_KONFIRMASI).length;
  const waitingDpCount = state.reservations.filter(
    (r) => r.status === STATUS.MENUNGGU_DP || r.status === STATUS.VERIFIKASI_DP
  ).length;
  const checkedInList = state.reservations.filter((r) => r.status === STATUS.CHECKED_IN);
  const checkedInCount = checkedInList.length;
  const overtimeCount = checkedInList.filter((r) => getCheckInMetrics(r).isOvertime).length;

  return `
    <header class="sticky top-0 z-30 bg-[#291509] text-white border-b border-amber-900 shadow-md">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <img
            src="${LOGO_PATH}"
            alt="Logo Cafe Sip Society"
            class="w-10 h-10 rounded-xl object-cover border border-amber-400/50 bg-[#F2EDD7]"
          />
          <div>
            <div class="flex items-center gap-2">
              <h1 class="font-extrabold text-sm sm:text-base tracking-tight">Dashboard Kasir &amp; Admin</h1>
              <span class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${isSupabaseMode ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}">
                <span class="w-1.5 h-1.5 rounded-full ${isSupabaseMode ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}"></span>
                ${isSupabaseMode ? 'Realtime Sync' : 'Mode Lokal'}
              </span>
            </div>
            <p class="text-[11px] text-amber-200/70">Cafe Sip Society Operations</p>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            onclick="openQrCheckInModal()"
            class="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors">
            <i data-lucide="qr-code" class="w-3.5 h-3.5"></i>
            <span class="hidden sm:inline">Scan QR Check-in</span>
            <span class="sm:hidden">Scan QR</span>
          </button>
          <button
            onclick="state.adminTab='monitor'; renderApp();"
            class="px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${state.adminTab === 'monitor' ? 'bg-amber-500 text-[#291509]' : 'text-amber-100 hover:bg-white/10'}">
            Monitor &amp; Reservasi
          </button>
          <button
            onclick="state.adminTab='tables'; renderApp();"
            class="px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${state.adminTab === 'tables' ? 'bg-amber-500 text-[#291509]' : 'text-amber-100 hover:bg-white/10'}">
            Master Meja
          </button>
          <button
            onclick="navigate('booking')"
            title="Lihat Tampilan Pelanggan"
            class="hidden md:flex items-center gap-1 px-3 py-1.5 rounded-xl border border-white/20 text-xs font-semibold text-amber-100 hover:bg-white/10 cursor-pointer">
            <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
            <span>Sisi Pelanggan</span>
          </button>
          <button
            onclick="handleStaffLogout()"
            class="px-3 py-1.5 rounded-xl bg-red-600/90 hover:bg-red-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
            <span class="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </div>
    </header>

    <main class="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white rounded-2xl border border-coffee-border p-4 shadow-sm flex items-center justify-between">
          <div>
            <p class="text-xs font-semibold text-stone-500">Pengajuan Baru</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-amber-600 mt-1">${pendingNewCount}</p>
            <p class="text-[11px] text-stone-400 mt-0.5">Perlu konfirmasi meja</p>
          </div>
          <div class="w-11 h-11 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <i data-lucide="bell-ring" class="w-5 h-5"></i>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-coffee-border p-4 shadow-sm flex items-center justify-between">
          <div>
            <p class="text-xs font-semibold text-stone-500">Menunggu DP</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-coffee-espresso mt-1">${waitingDpCount}</p>
            <p class="text-[11px] text-stone-400 mt-0.5">Transfer / verifikasi bukti</p>
          </div>
          <div class="w-11 h-11 rounded-2xl bg-amber-50 text-coffee-espresso flex items-center justify-center">
            <i data-lucide="wallet" class="w-5 h-5"></i>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-coffee-border p-4 shadow-sm flex items-center justify-between">
          <div>
            <p class="text-xs font-semibold text-stone-500">Tamu Check-in</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-emerald-600 mt-1">${checkedInCount}</p>
            <p class="text-[11px] text-stone-400 mt-0.5">Sedang menempati meja</p>
          </div>
          <div class="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <i data-lucide="users" class="w-5 h-5"></i>
          </div>
        </div>

        <div class="bg-white rounded-2xl border ${overtimeCount > 0 ? 'border-red-400 bg-red-50/40' : 'border-coffee-border'} p-4 shadow-sm flex items-center justify-between">
          <div>
            <p class="text-xs font-semibold ${overtimeCount > 0 ? 'text-red-700' : 'text-stone-500'}">Overtime / Lewat Waktu</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-red-600 mt-1">${overtimeCount}</p>
            <p class="text-[11px] text-stone-400 mt-0.5">Melebihi durasi paket</p>
          </div>
          <div class="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center ${overtimeCount > 0 ? 'animate-pulse' : ''}">
            <i data-lucide="alarm-clock" class="w-5 h-5"></i>
          </div>
        </div>
      </section>

      ${state.adminTab === 'monitor' ? renderAdminMonitorAndTableSection() : renderAdminMasterTablesSection()}
    </main>
  `;
}

function renderAdminMonitorAndTableSection() {
  const today = getTodayStr();
  const filteredReservations = state.reservations.filter((r) => {
    if (state.adminStatusFilter !== 'ALL' && r.status !== state.adminStatusFilter) return false;
    if (state.adminDateFilter === 'TODAY' && r.date !== today) return false;
    if (state.adminSearch) {
      const q = state.adminSearch.toLowerCase();
      const tbl = state.tables.find((t) => t.id === r.table_id);
      const hay = `${r.code} ${r.customer_name} ${r.whatsapp} ${r.table_id} ${tbl ? tbl.name : ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return `
    <div class="space-y-6">
      <section class="bg-white rounded-2xl border border-coffee-border p-5 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-coffee-espresso flex items-center gap-2">
              <i data-lucide="layout-grid" class="w-5 h-5 text-amber-600"></i>
              <span>Live Floor Monitor</span>
            </h2>
            <p class="text-xs text-stone-500">Pantau status meja real-time. Kartu berkedip merah menandakan tamu melewati batas durasi (Overtime).</p>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="openQrCheckInModal()" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm">
              <i data-lucide="scan-line" class="w-3.5 h-3.5"></i>
              <span>Scan QR Check-in</span>
            </button>
            <button onclick="fetchAllData(); showToast('Data disinkronkan.', 'info')" class="px-3 py-1.5 rounded-xl border border-coffee-border hover:bg-stone-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          ${state.tables.map(renderAdminFloorCard).join('')}
        </div>
      </section>

      <section class="bg-white rounded-2xl border border-coffee-border p-5 shadow-sm space-y-4">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-coffee-espresso">Manajemen Reservasi Pelanggan</h2>
            <p class="text-xs text-stone-500">Setujui pengajuan, verifikasi bukti transfer DP, check-in, hingga perpanjangan waktu.</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="relative">
              <i data-lucide="search" class="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
              <input
                type="text"
                value="${escapeHtml(state.adminSearch)}"
                oninput="handleAdminSearch(this.value)"
                placeholder="Cari kode / nama / WA..."
                class="pl-8 pr-3 py-2 rounded-xl border border-coffee-border text-xs font-medium bg-coffee-bg/60 focus:outline-none focus:ring-2 focus:ring-amber-500 w-48 sm:w-56"
              />
            </div>

            <select
              onchange="state.adminDateFilter=this.value; renderApp();"
              class="px-3 py-2 rounded-xl border border-coffee-border text-xs font-semibold bg-coffee-bg/60 focus:outline-none focus:ring-2 focus:ring-amber-500">
              <option value="ALL" ${state.adminDateFilter === 'ALL' ? 'selected' : ''}>Semua Tanggal</option>
              <option value="TODAY" ${state.adminDateFilter === 'TODAY' ? 'selected' : ''}>Hari Ini (${today})</option>
            </select>

            <select
              onchange="state.adminStatusFilter=this.value; renderApp();"
              class="px-3 py-2 rounded-xl border border-coffee-border text-xs font-semibold bg-coffee-bg/60 focus:outline-none focus:ring-2 focus:ring-amber-500">
              <option value="ALL" ${state.adminStatusFilter === 'ALL' ? 'selected' : ''}>Semua Status</option>
              ${Object.values(STATUS).map((st) => `
                <option value="${escapeHtml(st)}" ${state.adminStatusFilter === st ? 'selected' : ''}>${escapeHtml(st)}</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="overflow-x-auto rounded-xl border border-coffee-border">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-coffee-bg text-coffee-roast border-b border-coffee-border uppercase tracking-wider text-[11px]">
                <th class="py-3 px-3.5 font-bold">Kode &amp; Tamu</th>
                <th class="py-3 px-3.5 font-bold">Meja &amp; Jadwal</th>
                <th class="py-3 px-3.5 font-bold">Status</th>
                <th class="py-3 px-3.5 font-bold">Catatan</th>
                <th class="py-3 px-3.5 font-bold text-right">Aksi Kasir / Admin</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-coffee-border bg-white">
              ${filteredReservations.length ? filteredReservations.map(renderAdminReservationRow).join('') : `
                <tr>
                  <td colspan="5" class="py-10 text-center text-stone-400 font-medium">
                    Tidak ada data reservasi yang cocok dengan filter saat ini.
                  </td>
                </tr>
              `}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderAdminFloorCard(table) {
  const activeCheckedIn = state.reservations.find(
    (r) => r.table_id === table.id && r.status === STATUS.CHECKED_IN
  );
  const todayPending = !activeCheckedIn
    ? state.reservations.find(
        (r) =>
          r.table_id === table.id &&
          r.date === getTodayStr() &&
          BLOCKING_STATUSES.has(r.status)
      )
    : null;

  if (!table.active) {
    return `
      <div class="rounded-xl border border-gray-300 bg-gray-100 p-3 text-gray-500 opacity-75">
        <div class="flex items-center justify-between">
          <span class="font-bold text-xs">${escapeHtml(table.name)}</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-200 text-gray-600">Nonaktif</span>
        </div>
        <p class="text-[11px] mt-1">${escapeHtml(table.zone)} • ${table.capacity}P</p>
      </div>
    `;
  }

  if (activeCheckedIn) {
    const m = getCheckInMetrics(activeCheckedIn);
    return `
      <div
        data-admin-floor-code="${escapeHtml(activeCheckedIn.code)}"
        class="rounded-xl border-2 p-3 transition-all ${
          m.isOvertime
            ? 'border-red-500 bg-red-50 text-red-950 animate-pulse shadow-md shadow-red-200'
            : 'border-red-300 bg-red-50/70 text-red-950'
        }">
        <div class="flex items-center justify-between gap-1">
          <span class="font-bold text-xs">${escapeHtml(table.name)}</span>
          <span
            data-timer-code="${escapeHtml(activeCheckedIn.code)}"
            data-timer-type="admin-badge"
            class="text-[10px] font-bold px-2 py-0.5 rounded-full ${m.isOvertime ? 'bg-red-600 text-white' : 'bg-red-500 text-white'}">
            ${m.isOvertime ? 'OVERTIME' : 'Checked-in'}
          </span>
        </div>
        <p class="text-[11px] font-semibold truncate mt-1">${escapeHtml(activeCheckedIn.customer_name)}</p>
        <div class="mt-1.5 pt-1.5 border-t border-red-200 font-mono-code text-[11px] font-bold flex items-center justify-between">
          <span>${m.isOvertime ? 'Lewat:' : 'Sisa:'}</span>
          <span data-timer-code="${escapeHtml(activeCheckedIn.code)}" data-timer-type="remaining">
            ${m.isOvertime ? '+' + formatDurationHMS(Math.abs(m.remainingSec)) : formatDurationHMS(m.remainingSec)}
          </span>
        </div>
      </div>
    `;
  }

  if (todayPending) {
    return `
      <div class="rounded-xl border border-amber-300 bg-amber-50/80 p-3 text-amber-950">
        <div class="flex items-center justify-between gap-1">
          <span class="font-bold text-xs">${escapeHtml(table.name)}</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500 text-white">Booked</span>
        </div>
        <p class="text-[11px] font-semibold truncate mt-1">${escapeHtml(todayPending.customer_name)}</p>
        <p class="text-[10px] text-amber-800 mt-1">${escapeHtml(todayPending.start_time)} WIB • ${escapeHtml(todayPending.status)}</p>
      </div>
    `;
  }

  return `
    <div class="rounded-xl border border-emerald-300 bg-emerald-50/50 p-3 text-emerald-950">
      <div class="flex items-center justify-between gap-1">
        <span class="font-bold text-xs">${escapeHtml(table.name)}</span>
        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-white">Tersedia</span>
      </div>
      <p class="text-[11px] text-stone-500 mt-1">${escapeHtml(table.zone)} • ${table.capacity} Kursi</p>
      <p class="text-[10px] text-emerald-700 font-semibold mt-1">Siap ditempati</p>
    </div>
  `;
}

function renderAdminReservationRow(r) {
  const table = state.tables.find((t) => t.id === r.table_id);
  const endT = minutesToTime(timeToMinutes(r.start_time) + Number(r.duration) * 60);

  let timerInline = '';
  if (r.status === STATUS.CHECKED_IN) {
    const m = getCheckInMetrics(r);
    timerInline = `
      <div class="mt-1 font-mono-code text-[11px] font-bold ${m.isOvertime ? 'text-red-600' : 'text-emerald-700'}">
        <span data-timer-code="${escapeHtml(r.code)}" data-timer-type="elapsed">${formatDurationHMS(m.elapsedSec)}</span>
        / ${r.duration}j
        (<span data-timer-code="${escapeHtml(r.code)}" data-timer-type="remaining">${m.isOvertime ? '+' + formatDurationHMS(Math.abs(m.remainingSec)) : formatDurationHMS(m.remainingSec)}</span>)
      </div>
    `;
  }

  let actionBtns = '<span class="text-stone-400 italic">Tidak ada aksi</span>';
  if (r.status === STATUS.MENUNGGU_KONFIRMASI) {
    actionBtns = `
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <button
          onclick="adminApproveForDP('${escapeHtml(r.code)}')"
          class="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer">
          Setujui &amp; Minta DP
        </button>
        <button
          onclick="adminRejectReservation('${escapeHtml(r.code)}')"
          class="px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 font-bold cursor-pointer">
          Tolak
        </button>
      </div>
    `;
  } else if (r.status === STATUS.VERIFIKASI_DP) {
    actionBtns = `
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <button
          onclick="openProofPreviewModal('${escapeHtml(r.code)}')"
          class="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-coffee-espresso font-bold flex items-center gap-1 cursor-pointer">
          <i data-lucide="eye" class="w-3.5 h-3.5"></i>
          <span>Lihat Bukti</span>
        </button>
        <button
          onclick="adminConfirmDPPaid('${escapeHtml(r.code)}')"
          class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer">
          Konfirmasi Lunas
        </button>
      </div>
    `;
  } else if (r.status === STATUS.MENUNGGU_DP) {
    actionBtns = `
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <span class="px-2 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-medium">Menunggu Customer Upload</span>
        <button
          onclick="adminRejectReservation('${escapeHtml(r.code)}')"
          class="px-2 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 font-bold cursor-pointer">
          Batalkan
        </button>
      </div>
    `;
  } else if (r.status === STATUS.DP_TERVERIFIKASI) {
    actionBtns = `
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        ${r.proof_image ? `
          <button
            onclick="openProofPreviewModal('${escapeHtml(r.code)}')"
            class="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-coffee-espresso font-bold cursor-pointer">
            Bukti
          </button>
        ` : ''}
        <button
          onclick="adminCheckInCustomer('${escapeHtml(r.code)}')"
          class="px-3 py-1.5 rounded-lg bg-coffee-espresso hover:bg-amber-900 text-white font-bold cursor-pointer">
          Check-in Tamu
        </button>
      </div>
    `;
  } else if (r.status === STATUS.CHECKED_IN) {
    actionBtns = `
      <div class="flex items-center justify-end gap-1.5 flex-wrap">
        <button
          onclick="adminExtendDuration('${escapeHtml(r.code)}', ${Number(r.duration)})"
          class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold cursor-pointer">
          Perpanjang (+1 Jam)
        </button>
        <button
          onclick="adminFinishSession('${escapeHtml(r.code)}')"
          class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer">
          Selesai
        </button>
      </div>
    `;
  }

  return `
    <tr class="hover:bg-coffee-bg/40 transition-colors">
      <td class="py-3.5 px-3.5 align-top">
        <p class="font-mono-code font-bold text-coffee-espresso">${escapeHtml(r.code)}</p>
        <p class="font-bold text-sm text-coffee-roast mt-0.5">${escapeHtml(r.customer_name)}</p>
        <p class="text-stone-500">${escapeHtml(r.whatsapp)}</p>
      </td>
      <td class="py-3.5 px-3.5 align-top">
        <p class="font-bold text-coffee-espresso">${escapeHtml(table ? table.name : r.table_id)}</p>
        <p class="text-stone-500">${formatDateIndo(r.date)}</p>
        <p class="font-semibold text-coffee-roast">${escapeHtml(r.start_time)}–${endT} (${r.duration}j • ${r.guests} tamu)</p>
      </td>
      <td class="py-3.5 px-3.5 align-top">
        ${renderStatusBadge(r.status)}
        ${timerInline}
      </td>
      <td class="py-3.5 px-3.5 align-top max-w-[180px]">
        <p class="text-stone-600 break-words">${r.notes ? escapeHtml(r.notes) : '<span class="text-stone-300">-</span>'}</p>
      </td>
      <td class="py-3.5 px-3.5 align-top text-right">
        ${actionBtns}
      </td>
    </tr>
  `;
}

function renderStatusBadge(status) {
  let cls = 'bg-stone-100 text-stone-700';
  if (status === STATUS.DP_TERVERIFIKASI || status === STATUS.SELESAI) {
    cls = 'bg-[#10B981]/15 text-[#047857] border border-[#10B981]/40';
  } else if (
    status === STATUS.MENUNGGU_KONFIRMASI ||
    status === STATUS.MENUNGGU_DP ||
    status === STATUS.VERIFIKASI_DP
  ) {
    cls = 'bg-[#F59E0B]/15 text-[#B45309] border border-[#F59E0B]/40';
  } else if (status === STATUS.CHECKED_IN || status === STATUS.DITOLAK) {
    cls = 'bg-[#EF4444]/15 text-[#B91C1C] border border-[#EF4444]/40';
  }
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${cls}">${escapeHtml(status)}</span>`;
}

function handleAdminSearch(val) {
  state.adminSearch = val;
  const activeEl = document.activeElement;
  const selStart = activeEl ? activeEl.selectionStart : null;
  renderApp();
  const input = document.querySelector('input[oninput^="handleAdminSearch"]');
  if (input) {
    input.focus();
    if (selStart !== null) input.setSelectionRange(selStart, selStart);
  }
}

async function adminApproveForDP(code) {
  try {
    await dbUpdateReservation(code, { status: STATUS.MENUNGGU_DP });
    showToast(`${code} disetujui. Pelanggan kini dapat mengunggah bukti DP.`, 'success');
  } catch (err) {
    showToast('Gagal memperbarui status: ' + err.message, 'error');
  }
}

async function adminRejectReservation(code) {
  try {
    await dbUpdateReservation(code, { status: STATUS.DITOLAK });
    showToast(`Reservasi ${code} ditolak.`, 'warning');
  } catch (err) {
    showToast('Gagal menolak reservasi: ' + err.message, 'error');
  }
}

async function adminConfirmDPPaid(code) {
  try {
    await dbUpdateReservation(code, { status: STATUS.DP_TERVERIFIKASI });
    closeModal();
    showToast(`DP untuk ${code} dikonfirmasi lunas!`, 'success');
  } catch (err) {
    showToast('Gagal konfirmasi DP: ' + err.message, 'error');
  }
}

async function adminCheckInCustomer(code) {
  try {
    await dbUpdateReservation(code, {
      status: STATUS.CHECKED_IN,
      checked_in_at: Date.now(),
    });
    showToast(`Tamu ${code} berhasil Check-in! Timer berjalan.`, 'success');
  } catch (err) {
    showToast('Gagal check-in tamu: ' + err.message, 'error');
  }
}

async function adminExtendDuration(code, currentDuration) {
  try {
    await dbUpdateReservation(code, { duration: Number(currentDuration) + 1 });
    showToast(`Durasi ${code} diperpanjang +1 Jam.`, 'success');
  } catch (err) {
    showToast('Gagal memperpanjang durasi: ' + err.message, 'error');
  }
}

async function adminFinishSession(code) {
  try {
    await dbUpdateReservation(code, { status: STATUS.SELESAI });
    showToast(`Sesi meja ${code} selesai. Meja kembali tersedia.`, 'success');
  } catch (err) {
    showToast('Gagal menyelesaikan sesi: ' + err.message, 'error');
  }
}

function openQrCheckInModal() {
  stopQrScanner();
  const modalRoot = document.getElementById('modal-root');
  modalRoot.classList.remove('hidden');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div class="modal-enter bg-white rounded-2xl border border-coffee-border max-w-lg w-full shadow-2xl overflow-hidden my-auto">
        <div class="bg-[#291509] text-white px-5 py-4 flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg bg-emerald-500 text-white flex items-center justify-center">
              <i data-lucide="qr-code" class="w-4 h-4"></i>
            </div>
            <div>
              <h3 class="font-bold text-sm">Scan QR Check-in Tamu</h3>
              <p class="text-[11px] text-amber-200/80">Pindai QR Tiket E-Booking via kamera, gambar, atau kode</p>
            </div>
          </div>
          <button onclick="closeModal()" class="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <div class="p-5 space-y-4">
          <!-- Area Kamera -->
          <div id="qr-camera-section" class="space-y-3">
            <div id="qr-reader-wrap" class="rounded-2xl overflow-hidden border border-coffee-border bg-stone-900 min-h-[210px] flex flex-col items-center justify-center relative">
              <div id="qr-reader" class="w-full"></div>
              <div id="qr-camera-placeholder" class="p-6 text-center space-y-3">
                <div class="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
                  <i data-lucide="camera" class="w-6 h-6"></i>
                </div>
                <div>
                  <p class="text-sm font-bold text-white">Kamera Pemindai QR</p>
                  <p class="text-xs text-stone-400 mt-0.5">Klik tombol di bawah untuk mengaktifkan kamera HP/Webcam.</p>
                </div>
                <button
                  type="button"
                  onclick="startLiveQrCamera()"
                  class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#291509] text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5">
                  <i data-lucide="video" class="w-3.5 h-3.5"></i>
                  <span>Aktifkan Kamera</span>
                </button>
              </div>
            </div>

            <div class="flex flex-col sm:flex-row gap-2">
              <label class="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-coffee-border bg-coffee-bg hover:bg-amber-50 text-coffee-espresso text-xs font-bold cursor-pointer transition-colors">
                <i data-lucide="image" class="w-4 h-4 text-amber-600"></i>
                <span>Scan dari Gambar / Screenshot</span>
                <input type="file" accept="image/*" onchange="handleQrImageUpload(event)" class="hidden" />
              </label>
              <button
                type="button"
                id="btn-stop-camera"
                onclick="stopQrScannerAndResetUI()"
                class="hidden px-3.5 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-bold cursor-pointer">
                Hentikan Kamera
              </button>
            </div>

            <form onsubmit="handleManualQrSubmit(event)" class="flex gap-2 pt-1 border-t border-coffee-border">
              <input
                id="qr-manual-code"
                type="text"
                placeholder="Atau ketik kode: RSV-20261213-XXXX"
                class="flex-1 px-3.5 py-2 rounded-xl border border-coffee-border font-mono-code text-xs uppercase focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <button
                type="submit"
                class="px-4 py-2 rounded-xl bg-coffee-espresso hover:bg-amber-900 text-white text-xs font-bold cursor-pointer">
                Cari
              </button>
            </form>
          </div>

          <div id="qr-reader-file-tmp" class="hidden"></div>

          <!-- Area Hasil Scan -->
          <div id="qr-scan-result" class="hidden"></div>
        </div>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons({ nodes: [modalRoot] });
}

async function stopQrScannerAndResetUI() {
  await stopQrScanner();
  document.getElementById('qr-camera-placeholder')?.classList.remove('hidden');
  document.getElementById('btn-stop-camera')?.classList.add('hidden');
}

async function startLiveQrCamera() {
  if (typeof window.Html5Qrcode !== 'function') {
    showToast('Library scanner QR belum termuat. Gunakan upload gambar atau input kode.', 'warning');
    return;
  }

  const placeholder = document.getElementById('qr-camera-placeholder');
  const stopBtn = document.getElementById('btn-stop-camera');

  try {
    await stopQrScanner();
    if (placeholder) placeholder.classList.add('hidden');
    if (stopBtn) stopBtn.classList.remove('hidden');

    activeQrScanner = new window.Html5Qrcode('qr-reader');
    await activeQrScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 210, height: 210 } },
      (decodedText) => {
        handleQrDecoded(decodedText);
      },
      () => {}
    );
  } catch (err) {
    console.warn('Camera start error:', err);
    await stopQrScannerAndResetUI();
    showToast('Kamera tidak tersedia atau izin ditolak. Gunakan Scan dari Gambar atau ketik kode.', 'warning');
  }
}

async function handleQrImageUpload(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (typeof window.Html5Qrcode !== 'function') {
    showToast('Library scanner QR belum termuat.', 'warning');
    return;
  }

  try {
    await stopQrScannerAndResetUI();
    const fileScanner = new window.Html5Qrcode('qr-reader-file-tmp');
    const decodedText = await fileScanner.scanFile(file, false);
    fileScanner.clear();
    handleQrDecoded(decodedText);
  } catch (err) {
    console.warn('QR image decode failed:', err);
    showToast('QR Code tidak terbaca pada gambar tersebut. Pastikan gambar jelas & tidak terpotong.', 'error');
  } finally {
    e.target.value = '';
  }
}

function handleManualQrSubmit(e) {
  e.preventDefault();
  const val = (document.getElementById('qr-manual-code')?.value || '').trim();
  if (!val) {
    showToast('Masukkan kode booking terlebih dahulu.', 'warning');
    return;
  }
  handleQrDecoded(val);
}

async function handleQrDecoded(rawText) {
  await stopQrScannerAndResetUI();
  const cleaned = String(rawText || '').trim().toUpperCase();
  const match = cleaned.match(/RSV-[A-Z0-9-]+/);
  const code = match ? match[0] : cleaned;

  const res = state.reservations.find((r) => r.code.toUpperCase() === code);
  const camSec = document.getElementById('qr-camera-section');
  const resBox = document.getElementById('qr-scan-result');
  if (!resBox) return;

  if (camSec) camSec.classList.add('hidden');
  resBox.classList.remove('hidden');

  if (!res) {
    resBox.innerHTML = `
      <div class="rounded-2xl border border-red-200 bg-red-50 p-5 text-center space-y-3">
        <div class="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mx-auto">
          <i data-lucide="search-x" class="w-6 h-6"></i>
        </div>
        <div>
          <h4 class="font-bold text-red-900">Tiket Tidak Ditemukan</h4>
          <p class="text-xs text-red-700 mt-1">Kode hasil pindai: <span class="font-mono-code font-bold">${escapeHtml(code)}</span></p>
        </div>
        <button onclick="resetQrModalToScan()" class="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer">
          Scan Ulang
        </button>
      </div>
    `;
    if (window.lucide) lucide.createIcons({ nodes: [resBox] });
    return;
  }

  const table = state.tables.find((t) => t.id === res.table_id);
  const endT = minutesToTime(timeToMinutes(res.start_time) + Number(res.duration) * 60);
  const canCheckIn = res.status === STATUS.DP_TERVERIFIKASI;
  const alreadyIn = res.status === STATUS.CHECKED_IN;

  let statusActionHtml = '';
  if (canCheckIn) {
    statusActionHtml = `
      <div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
        <i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600 shrink-0"></i>
        <span>DP terverifikasi lunas. Tamu siap untuk Check-in meja!</span>
      </div>
      <div class="flex gap-2">
        <button onclick="resetQrModalToScan()" class="flex-1 py-2.5 px-4 rounded-xl border border-coffee-border text-xs font-bold text-stone-600 hover:bg-stone-50 cursor-pointer">
          Scan Lainnya
        </button>
        <button onclick="confirmQrCheckIn('${escapeHtml(res.code)}')" class="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer">
          Konfirmasi Check-in Sekarang
        </button>
      </div>
    `;
  } else if (alreadyIn) {
    const m = getCheckInMetrics(res);
    statusActionHtml = `
      <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-semibold">
        Tamu sudah berstatus <strong>Checked-in</strong> (Berjalan: <span class="font-mono-code">${formatDurationHMS(m.elapsedSec)}</span>).
      </div>
      <button onclick="resetQrModalToScan()" class="w-full py-2.5 px-4 rounded-xl bg-coffee-espresso text-white text-xs font-bold cursor-pointer">
        Scan Tiket Lainnya
      </button>
    `;
  } else {
    statusActionHtml = `
      <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs">
        Belum bisa Check-in karena status saat ini masih <strong>${escapeHtml(res.status)}</strong>. Pastikan DP telah dikonfirmasi lunas terlebih dahulu.
      </div>
      <div class="flex gap-2">
        <button onclick="resetQrModalToScan()" class="flex-1 py-2.5 px-4 rounded-xl border border-coffee-border text-xs font-bold text-stone-600 hover:bg-stone-50 cursor-pointer">
          Scan Ulang
        </button>
        ${res.status === STATUS.VERIFIKASI_DP ? `
          <button onclick="openProofPreviewModal('${escapeHtml(res.code)}')" class="flex-1 py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer">
            Lihat Bukti DP
          </button>
        ` : ''}
      </div>
    `;
  }

  resBox.innerHTML = `
    <div class="space-y-4">
      <div class="rounded-2xl border border-coffee-border bg-coffee-bg p-4 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono-code font-bold text-sm text-coffee-espresso">${escapeHtml(res.code)}</span>
          ${renderStatusBadge(res.status)}
        </div>
        <div class="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-coffee-border/70">
          <div>
            <span class="text-stone-400 block text-[10px] uppercase">Tamu</span>
            <strong class="text-coffee-espresso">${escapeHtml(res.customer_name)}</strong>
          </div>
          <div>
            <span class="text-stone-400 block text-[10px] uppercase">Meja</span>
            <strong class="text-coffee-espresso">${escapeHtml(table ? table.name : res.table_id)} (${escapeHtml(table ? table.zone : '')})</strong>
          </div>
          <div>
            <span class="text-stone-400 block text-[10px] uppercase">Jadwal</span>
            <strong class="text-coffee-espresso">${formatDateIndo(res.date)}</strong>
          </div>
          <div>
            <span class="text-stone-400 block text-[10px] uppercase">Jam &amp; Tamu</span>
            <strong class="text-coffee-espresso">${escapeHtml(res.start_time)}–${endT} (${res.guests} org)</strong>
          </div>
        </div>
      </div>
      ${statusActionHtml}
    </div>
  `;
  if (window.lucide) lucide.createIcons({ nodes: [resBox] });
}

function resetQrModalToScan() {
  document.getElementById('qr-scan-result')?.classList.add('hidden');
  document.getElementById('qr-camera-section')?.classList.remove('hidden');
}

async function confirmQrCheckIn(code) {
  await adminCheckInCustomer(code);
  closeModal();
}

function openProofPreviewModal(code) {
  const res = state.reservations.find((r) => r.code === code);
  if (!res) return;

  const modalRoot = document.getElementById('modal-root');
  modalRoot.classList.remove('hidden');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div class="modal-enter bg-white rounded-2xl border border-coffee-border max-w-lg w-full shadow-2xl overflow-hidden my-auto">
        <div class="bg-coffee-espresso text-white px-5 py-4 flex items-center justify-between">
          <div>
            <h3 class="font-bold text-sm">Bukti Transfer DP — ${escapeHtml(res.code)}</h3>
            <p class="text-xs text-amber-200/80">${escapeHtml(res.customer_name)} (${escapeHtml(res.whatsapp)})</p>
          </div>
          <button onclick="closeModal()" class="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>
        <div class="p-5 space-y-4">
          ${res.proof_image
            ? `<img src="${res.proof_image}" alt="Bukti Transfer Customer" class="max-h-[60vh] w-full object-contain rounded-xl border border-stone-200 bg-stone-50" />`
            : `<p class="text-sm text-stone-500 text-center py-8">Belum ada gambar bukti transfer yang tersimpan.</p>`
          }
          <div class="flex items-center justify-end gap-2 pt-2 border-t border-coffee-border">
            <button onclick="closeModal()" class="px-4 py-2 rounded-xl border border-coffee-border text-xs font-bold text-stone-600 hover:bg-stone-50 cursor-pointer">
              Tutup
            </button>
            ${res.status === STATUS.VERIFIKASI_DP ? `
              <button onclick="adminConfirmDPPaid('${escapeHtml(res.code)}')" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer">
                Konfirmasi Lunas
              </button>
            ` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
  if (window.lucide) lucide.createIcons({ nodes: [modalRoot] });
}

// Pengelolaan data master meja
function renderAdminMasterTablesSection() {
  return `
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div class="lg:col-span-5 bg-white rounded-2xl border border-coffee-border p-5 sm:p-6 shadow-sm">
        <div class="flex items-center gap-2.5 pb-4 mb-4 border-b border-coffee-border">
          <div class="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <i data-lucide="plus" class="w-5 h-5"></i>
          </div>
          <div>
            <h2 class="font-extrabold text-base text-coffee-espresso">Tambah Meja Baru</h2>
            <p class="text-xs text-stone-500">Meja baru otomatis tampil di denah pelanggan</p>
          </div>
        </div>

        <form onsubmit="handleAddMasterTable(event)" class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Nomor / Nama Meja <span class="text-red-500">*</span></label>
            <input
              id="new-table-name"
              type="text"
              required
              placeholder="Contoh: Meja I-06 atau VIP-01"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label class="block text-xs font-bold text-coffee-roast mb-1.5">Zona Ruangan</label>
            <select
              id="new-table-zone"
              class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm bg-coffee-bg/50 focus:outline-none focus:ring-2 focus:ring-amber-500">
              <option value="Indoor AC">Indoor AC (Non-Smoking)</option>
              <option value="Outdoor Terrace">Outdoor Terrace (Smoking Area)</option>
            </select>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-coffee-roast mb-1.5">Kapasitas Kursi</label>
              <input
                id="new-table-capacity"
                type="number"
                min="1"
                max="12"
                value="4"
                required
                class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-coffee-roast mb-1.5">Bentuk Visual</label>
              <select
                id="new-table-shape"
                class="w-full px-3.5 py-2.5 rounded-xl border border-coffee-border text-sm bg-coffee-bg/50 focus:outline-none focus:ring-2 focus:ring-amber-500">
                <option value="square">Square (2 Kursi)</option>
                <option value="rectangle" selected>Rectangle (4 Kursi)</option>
                <option value="round">Round (6-8 Kursi)</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            class="w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-colors">
            <i data-lucide="plus-circle" class="w-4 h-4"></i>
            <span>Simpan Meja Baru</span>
          </button>
        </form>
      </div>

      <div class="lg:col-span-7 bg-white rounded-2xl border border-coffee-border p-5 sm:p-6 shadow-sm space-y-4">
        <div class="flex items-center justify-between pb-3 border-b border-coffee-border">
          <div>
            <h2 class="font-extrabold text-base text-coffee-espresso">Daftar Master Meja (${state.tables.length})</h2>
            <p class="text-xs text-stone-500">Nonaktifkan sementara untuk maintenance atau hapus meja permanen.</p>
          </div>
        </div>

        <div class="space-y-2.5">
          ${state.tables.map((t) => `
            <div class="rounded-xl border border-coffee-border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${t.active ? 'bg-white' : 'bg-stone-50 opacity-80'}">
              <div class="flex items-center gap-3">
                <div class="w-11 h-11 rounded-xl border flex items-center justify-center font-bold text-xs shrink-0 ${t.active ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-gray-200 border-gray-300 text-gray-500'}">
                  ${t.capacity}P
                </div>
                <div>
                  <div class="flex items-center gap-2">
                    <h4 class="font-bold text-sm text-coffee-espresso">${escapeHtml(t.name)}</h4>
                    <span class="font-mono-code text-[10px] text-stone-400">${escapeHtml(t.id)}</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${t.active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-600'}">
                      ${t.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <p class="text-xs text-stone-500 mt-0.5">
                    ${escapeHtml(t.zone)} • Bentuk: <span class="capitalize">${escapeHtml(t.shape)}</span>
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-2 self-end sm:self-auto">
                <button
                  onclick="handleToggleTableActive('${escapeHtml(t.id)}', ${!t.active})"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                    t.active
                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                      : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800'
                  }">
                  <i data-lucide="power" class="w-3.5 h-3.5"></i>
                  <span>${t.active ? 'Nonaktifkan' : 'Aktifkan'}</span>
                </button>
                <button
                  onclick="handleDeleteMasterTable('${escapeHtml(t.id)}')"
                  class="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                  <span>Hapus</span>
                </button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    </section>
  `;
}

async function handleAddMasterTable(e) {
  e.preventDefault();
  const name = document.getElementById('new-table-name').value.trim();
  const zone = document.getElementById('new-table-zone').value;
  const capacity = Number(document.getElementById('new-table-capacity').value);
  const shape = document.getElementById('new-table-shape').value;

  if (!name || capacity < 1) {
    showToast('Lengkapi nama meja dan kapasitas kursi.', 'warning');
    return;
  }

  const prefix = zone === 'Indoor AC' ? 'T-IN-' : 'T-OUT-';
  const randSuffix = String(Math.floor(100 + Math.random() * 900));
  const newTable = {
    id: prefix + randSuffix,
    name,
    zone,
    capacity,
    shape,
    active: true,
  };

  try {
    await dbInsertTable(newTable);
    showToast(`${name} berhasil ditambahkan dan tersinkron ke denah!`, 'success');
  } catch (err) {
    showToast('Gagal menambah meja: ' + (err?.message || 'Error'), 'error');
  }
}

async function handleToggleTableActive(id, nextActive) {
  try {
    await dbUpdateTable(id, { active: nextActive });
    showToast(`Status meja ${id} diubah menjadi ${nextActive ? 'Aktif' : 'Nonaktif'}.`, 'info');
  } catch (err) {
    showToast('Gagal mengubah status meja: ' + (err?.message || 'Error'), 'error');
  }
}

async function handleDeleteMasterTable(id) {
  try {
    await dbDeleteTable(id);
    showToast(`Meja ${id} berhasil dihapus.`, 'success');
  } catch (err) {
    showToast(err?.message || 'Gagal menghapus meja.', 'error');
  }
}

// Pembaruan timer setiap detik tanpa me-render ulang input yang sedang aktif
function tickLiveTimers() {
  const checkedInReservations = state.reservations.filter(
    (r) => r.status === STATUS.CHECKED_IN && r.checked_in_at
  );

  for (const res of checkedInReservations) {
    const m = getCheckInMetrics(res);

    document.querySelectorAll(`[data-timer-code="${res.code}"]`).forEach((el) => {
      const type = el.getAttribute('data-timer-type');
      if (type === 'elapsed') {
        el.textContent = formatDurationHMS(m.elapsedSec);
      } else if (type === 'remaining') {
        el.textContent = m.isOvertime
          ? '+' + formatDurationHMS(Math.abs(m.remainingSec))
          : formatDurationHMS(m.remainingSec);
        if (m.isOvertime && el.classList.contains('text-emerald-400')) {
          el.classList.remove('text-emerald-400');
          el.classList.add('text-white');
        }
      } else if (type === 'remaining-label') {
        el.textContent = m.isOvertime ? 'Overtime / Lewat Waktu' : 'Sisa Waktu';
      } else if (type === 'pct') {
        el.textContent = `${m.progressPct}%`;
      } else if (type === 'bar') {
        el.style.width = `${m.progressPct}%`;
        if (m.isOvertime) {
          el.className = 'h-full transition-all duration-500 bg-red-600 animate-pulse';
        }
      } else if (type === 'admin-badge') {
        el.textContent = m.isOvertime ? 'OVERTIME' : 'Checked-in';
        el.className = `text-[10px] font-bold px-2 py-0.5 rounded-full ${m.isOvertime ? 'bg-red-600 text-white' : 'bg-red-500 text-white'}`;
      }
    });

    const adminFloorCard = document.querySelector(`[data-admin-floor-code="${res.code}"]`);
    if (adminFloorCard && m.isOvertime && !adminFloorCard.classList.contains('animate-pulse')) {
      adminFloorCard.classList.add('animate-pulse', 'border-red-500', 'shadow-md', 'shadow-red-200');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderApp();
  initBackend();
  setInterval(tickLiveTimers, 1000);
});
