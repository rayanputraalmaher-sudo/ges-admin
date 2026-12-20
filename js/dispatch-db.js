// Unified Real-Time Dispatch Engine (FIFO + Balance Gate + Ringtone Presets + TopUp & KYC)
(function () {
  const LS_KEY = 'ges_dispatch_local_v1';
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ges_dispatch_channel') : null;
  let fbDb = null;
  let currentRingtonePreset = 'chime';
  const listeners = new Set();

  function defaultData() {
    return {
      settings: Object.assign({
        ringtone: 'chime',
        payment: { gopay: '', ovo: '', qrisName: 'Go Exspress Sangkura', qrisImg: '' }
      }, window.GES_CONFIG.DEFAULT_SETTINGS),
      drivers: {
        'drv-demo-1': {
          id: 'drv-demo-1',
          name: 'Abdul Hadi Saputra',
          phone: '081298352951',
          vehicle: 'Avanza · B 1234 GES',
          plate: 'B 1234 GES',
          pin: '1234',
          balance: 150000,
          active: true,
          verified: true,
          online: false,
          onlineSince: null,
          busyOrderId: null
        },
        'drv-demo-2': {
          id: 'drv-demo-2',
          name: 'Driver Cadangan 2',
          phone: '081200000002',
          vehicle: 'Ertiga · B 5678 GES',
          plate: 'B 5678 GES',
          pin: '1234',
          balance: 75000,
          active: true,
          verified: true,
          online: false,
          onlineSince: null,
          busyOrderId: null
        }
      },
      orders: {},
      topupRequests: {}
    };
  }

  function showToast(msg, isError = true) {
    try {
      let el = document.getElementById('ges-diag-banner');
      if (!el) {
        el = document.createElement('div');
        el.id = 'ges-diag-banner';
        el.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;padding:10px 14px;border-radius:14px;font-family:Inter,system-ui,sans-serif;font-size:12px;font-weight:700;box-shadow:0 10px 25px rgba(0,0,0,0.22);display:flex;align-items:center;justify-content:space-between;gap:10px;';
        document.body.appendChild(el);
      }
      el.style.background = isError ? '#991B1B' : '#065F46';
      el.style.color = '#FFFFFF';
      el.innerHTML = '<span>' + msg + '</span><button type="button" style="background:rgba(255,255,255,0.2);border:none;color:#fff;border-radius:999px;padding:3px 9px;font-size:11px;cursor:pointer;" onclick="this.parentElement.remove()">Tutup</button>';
      if (!isError) setTimeout(() => { if (el && el.style.background === 'rgb(6, 95, 70)') el.remove(); }, 3500);
    } catch (e) {}
  }

  function formatFbError(err) {
    const raw = (err && (err.code || err.message)) ? String(err.code || err.message) : String(err);
    if (/permission/i.test(raw)) {
      return 'Firebase: Akses ditolak (Permission Denied). Periksa tab Rules di Firebase Console.';
    }
    return 'Firebase Error: ' + raw;
  }

  function isFirebaseReady() {
    return Boolean(
      window.GES_CONFIG &&
      window.GES_CONFIG.USE_FIREBASE &&
      window.GES_CONFIG.firebaseConfig &&
      window.GES_CONFIG.firebaseConfig.databaseURL &&
      typeof firebase !== 'undefined'
    );
  }

  function normalize(val) {
    if (!val || typeof val !== 'object') return defaultData();
    if (!val.drivers) val.drivers = {};
    if (!val.orders) val.orders = {};
    if (!val.topupRequests) val.topupRequests = {};
    if (!val.settings) val.settings = Object.assign({}, window.GES_CONFIG.DEFAULT_SETTINGS);
    if (!val.settings.ringtone) val.settings.ringtone = 'chime';
    if (!val.settings.payment) val.settings.payment = { gopay: '', ovo: '', qrisName: 'Go Exspress Sangkura', qrisImg: '' };
    currentRingtonePreset = val.settings.ringtone;
    return val;
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.drivers && parsed.orders && parsed.settings) return normalize(parsed);
      }
    } catch (e) {}
    const d = defaultData();
    saveLocal(d, false);
    return d;
  }

  function saveLocal(data, broadcast = true) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch (e) {}
    if (broadcast && bc) bc.postMessage({ type: 'sync', ts: Date.now() });
    if (broadcast) notify(data);
  }

  function notify(data) {
    listeners.forEach(fn => {
      try { fn(data); } catch (e) { console.error(e); }
    });
  }

  function init() {
    if (isFirebaseReady()) {
      try {
        if (!firebase.apps.length) firebase.initializeApp(window.GES_CONFIG.firebaseConfig);
        fbDb = firebase.database();
        fbDb.ref('/').on('value', snap => {
          const val = snap.val();
          if (!val) {
            const seed = defaultData();
            fbDb.ref('/').set(seed).catch(err => showToast(formatFbError(err), true));
            notify(seed);
          } else {
            notify(normalize(val));
          }
        }, err => {
          console.error('Firebase listen error:', err);
          showToast(formatFbError(err), true);
        });
      } catch (err) {
        showToast(formatFbError(err), true);
      }
    } else {
      if (bc) bc.onmessage = () => notify(loadLocal());
      window.addEventListener('storage', e => {
        if (e.key === LS_KEY) notify(loadLocal());
      });
    }
  }

  async function readAll() {
    if (fbDb) {
      try {
        const snap = await fbDb.ref('/').once('value');
        return normalize(snap.val());
      } catch (err) {
        showToast(formatFbError(err), true);
        throw err;
      }
    }
    return loadLocal();
  }

  async function writeAll(data) {
    if (fbDb) {
      try {
        await fbDb.ref('/').set(data);
      } catch (err) {
        showToast(formatFbError(err), true);
        throw err;
      }
    } else {
      saveLocal(data, true);
    }
  }

  async function subscribe(fn) {
    listeners.add(fn);
    try {
      const data = await readAll();
      fn(data);
    } catch (e) {}
    return () => listeners.delete(fn);
  }

  function getEligibleDrivers(data, excludeIds) {
    const minBal = Number((data.settings && data.settings.minDriverBalance) || 20000);
    const excluded = new Set(excludeIds || []);
    return Object.values(data.drivers || {})
      .filter(d => d && d.active !== false && d.verified !== false && d.online && !d.busyOrderId && Number(d.balance || 0) >= minBal && !excluded.has(d.id))
      .sort((a, b) => {
        const qa = (a.queueOrder !== undefined && a.queueOrder !== null) ? Number(a.queueOrder) : 999999;
        const qb = (b.queueOrder !== undefined && b.queueOrder !== null) ? Number(b.queueOrder) : 999999;
        if (qa !== qb) return qa - qb;
        return (Number(a.onlineSince) || 0) - (Number(b.onlineSince) || 0);
      });
  }

  function calcCommission(fare, settings) {
    const pct = Number((settings && settings.commissionPct) || 15);
    return Math.round((Number(fare) || 0) * (pct / 100));
  }

  async function createOrder(payload) {
    const data = await readAll();
    const id = 'ord-' + Date.now();
    const eligible = getEligibleDrivers(data, []);
    const first = eligible[0] || null;
    const timeoutSec = Number((data.settings && data.settings.offerTimeoutSec) || 25);
    const commission = calcCommission(payload.fareDist, data.settings);

    const order = {
      id,
      createdAt: Date.now(),
      customerName: payload.customerName,
      customerPhone: payload.customerPhone || '',
      pickup: payload.pickup,
      dropoff: payload.dropoff,
      stops: Array.isArray(payload.stops) && payload.stops.length ? payload.stops : [payload.dropoff],
      km: payload.km,
      fareDist: payload.fareDist,
      toll: payload.toll || 0,
      total: payload.total,
      commission,
      status: first ? 'offering' : 'no_driver',
      offeredDriverId: first ? first.id : null,
      offerExpiresAt: first ? (Date.now() + timeoutSec * 1000) : null,
      rejectedBy: [],
      assignedDriverId: null,
      assignedDriverName: null,
      assignedDriverPhone: null,
      assignedDriverVehicle: null
    };
    data.orders[id] = order;
    await writeAll(data);
    return order;
  }

  async function acceptOrder(orderId, driverId) {
    const data = await readAll();
    const order = data.orders[orderId];
    const driver = data.drivers[driverId];
    if (!order || !driver) throw new Error('Order atau driver tidak ditemukan');
    if (order.status !== 'offering' || order.offeredDriverId !== driverId) {
      throw new Error('Tawaran order sudah berpindah atau tidak aktif');
    }
    const fee = Number(order.commission || 0);
    if (Number(driver.balance || 0) < fee) {
      throw new Error('Saldo driver tidak mencukupi untuk potongan komisi');
    }

    driver.balance = Math.max(0, Number(driver.balance || 0) - fee);
    driver.busyOrderId = orderId;
    order.status = 'accepted';
    order.assignedDriverId = driver.id;
    order.assignedDriverName = driver.name;
    order.assignedDriverPhone = driver.phone || '';
    order.assignedDriverVehicle = driver.vehicle || driver.plate || '';
    order.offeredDriverId = null;
    order.offerExpiresAt = null;
    order.acceptedAt = Date.now();
    await writeAll(data);
    return order;
  }

  async function passOrder(orderId, driverId) {
    const data = await readAll();
    const order = data.orders[orderId];
    if (!order || order.status !== 'offering') return null;
    const rejected = Array.isArray(order.rejectedBy) ? order.rejectedBy : [];
    if (!rejected.includes(driverId)) rejected.push(driverId);
    order.rejectedBy = rejected;

    const nextEligible = getEligibleDrivers(data, rejected);
    const next = nextEligible[0] || null;
    const timeoutSec = Number((data.settings && data.settings.offerTimeoutSec) || 25);
    if (next) {
      order.offeredDriverId = next.id;
      order.offerExpiresAt = Date.now() + timeoutSec * 1000;
      order.status = 'offering';
    } else {
      order.offeredDriverId = null;
      order.offerExpiresAt = null;
      order.status = 'no_driver';
    }
    await writeAll(data);
    return order;
  }

  async function redispatchPending(orderId) {
    const data = await readAll();
    const order = data.orders[orderId];
    if (!order || order.status !== 'no_driver') return null;
    order.rejectedBy = [];
    const eligible = getEligibleDrivers(data, []);
    const first = eligible[0] || null;
    const timeoutSec = Number((data.settings && data.settings.offerTimeoutSec) || 25);
    if (first) {
      order.status = 'offering';
      order.offeredDriverId = first.id;
      order.offerExpiresAt = Date.now() + timeoutSec * 1000;
      await writeAll(data);
    }
    return order;
  }

  async function updateOrderStatus(orderId, status) {
    const data = await readAll();
    const order = data.orders[orderId];
    if (!order) return null;
    order.status = status;
    if (status === 'completed') order.completedAt = Date.now();
    if ((status === 'completed' || status === 'cancelled') && order.assignedDriverId && data.drivers[order.assignedDriverId]) {
      data.drivers[order.assignedDriverId].busyOrderId = null;
      if (status === 'completed') data.drivers[order.assignedDriverId].onlineSince = Date.now();
    }
    if (status === 'cancelled') {
      order.offeredDriverId = null;
      order.offerExpiresAt = null;
    }
    await writeAll(data);
    return order;
  }

  async function setDriverOnline(driverId, isOnline) {
    const data = await readAll();
    const d = data.drivers[driverId];
    if (!d) { showToast('Data driver tidak ditemukan.', true); return null; }
    if (isOnline && d.verified === false) {
      showToast('Akun Anda masih menunggu verifikasi Admin.', true);
      return null;
    }
    d.online = Boolean(isOnline);
    d.onlineSince = d.online ? Date.now() : null;
    await writeAll(data);
    showToast(d.online ? 'Status diubah: ONLINE' : 'Status diubah: OFFLINE', false);
    return d;
  }

  async function saveDriver(driverObj) {
    const data = await readAll();
    const id = driverObj.id || ('drv-' + Date.now());
    const prev = data.drivers[id] || {};
    data.drivers[id] = Object.assign({
      id,
      active: true,
      verified: true,
      online: false,
      onlineSince: null,
      busyOrderId: null,
      balance: 0,
      pin: '1234'
    }, prev, driverObj);
    await writeAll(data);
    showToast('Driver berhasil disimpan!', false);
    return data.drivers[id];
  }

  async function submitDriverRegistration(reg) {
    const data = await readAll();
    const id = 'drv-' + Date.now();
    data.drivers[id] = {
      id,
      name: reg.name,
      plate: reg.plate,
      vehicle: reg.vehicle || reg.plate,
      phone: reg.phone || '',
      photoSelfie: reg.photoSelfie || '',
      photoVehicle: reg.photoVehicle || '',
      photoStnk: reg.photoStnk || '',
      balance: 0,
      active: false,
      verified: false,
      online: false,
      onlineSince: null,
      busyOrderId: null,
      registeredAt: Date.now()
    };
    await writeAll(data);
    showToast('Pendaftaran terkirim! Menunggu verifikasi Admin.', false);
    return data.drivers[id];
  }

  async function approveDriver(driverId) {
    const data = await readAll();
    const d = data.drivers[driverId];
    if (!d) return null;
    d.verified = true;
    d.active = true;
    await writeAll(data);
    showToast('Driver disetujui & aktif!', false);
    return d;
  }

  async function adjustDriverBalance(driverId, delta, methodLabel) {
    const data = await readAll();
    const d = data.drivers[driverId];
    if (!d) return null;
    const amt = Number(delta || 0);
    d.balance = Math.max(0, Number(d.balance || 0) + amt);
    const updates = { ['drivers/' + driverId + '/balance']: d.balance };
    if (amt > 0) {
      if (!data.topupRequests) data.topupRequests = {};
      const rid = 'top-' + Date.now();
      const rec = {
        id: rid,
        driverId: d.id,
        driverName: d.name,
        method: methodLabel || 'Manual',
        amount: amt,
        note: 'Top-up cepat oleh Admin',
        status: 'approved',
        createdAt: Date.now(),
        processedAt: Date.now()
      };
      data.topupRequests[rid] = rec;
      updates['topupRequests/' + rid] = rec;
    }
    await writePaths(updates, data);
    showToast('Saldo driver ditambah & dicatat di riwayat!', false);
    return d;
  }

  async function setDriverBalance(driverId, newBal) {
    const data = await readAll();
    const d = data.drivers[driverId];
    if (!d) return null;
    d.balance = Math.max(0, Number(newBal || 0));
    await writeAll(data);
    showToast('Saldo driver berhasil diatur!', false);
    return d;
  }

  async function deleteDriver(driverId) {
    const data = await readAll();
    if (!data.drivers[driverId]) return null;
    delete data.drivers[driverId];
    await writeAll(data);
    showToast('Driver dihapus.', false);
    return true;
  }

  async function deleteOrder(orderId) {
    const data = await readAll();
    if (!data.orders[orderId]) return null;
    const ord = data.orders[orderId];
    if (ord.assignedDriverId && data.drivers[ord.assignedDriverId] && data.drivers[ord.assignedDriverId].busyOrderId === orderId) {
      data.drivers[ord.assignedDriverId].busyOrderId = null;
    }
    delete data.orders[orderId];
    await writeAll(data);
    showToast('Order dihapus.', false);
    return true;
  }

  async function submitTopupRequest(req) {
    const data = await readAll();
    const id = 'top-' + Date.now();
    if (!data.topupRequests) data.topupRequests = {};
    data.topupRequests[id] = {
      id,
      driverId: req.driverId,
      driverName: req.driverName,
      method: req.method,
      amount: Number(req.amount || 0),
      note: req.note || '',
      status: 'pending',
      createdAt: Date.now()
    };
    await writeAll(data);
    showToast('Permintaan top-up terkirim ke Admin!', false);
    return data.topupRequests[id];
  }

  async function approveTopupRequest(reqId) {
    const data = await readAll();
    const r = (data.topupRequests || {})[reqId];
    if (!r || r.status !== 'pending') return null;
    const d = data.drivers[r.driverId];
    const updates = {
      ['topupRequests/' + reqId + '/status']: 'approved',
      ['topupRequests/' + reqId + '/processedAt']: Date.now()
    };
    if (d) {
      d.balance = Math.max(0, Number(d.balance || 0) + Number(r.amount || 0));
      updates['drivers/' + d.id + '/balance'] = d.balance;
    }
    r.status = 'approved';
    r.processedAt = Date.now();
    await writePaths(updates, data);
    showToast('Top-up disetujui & saldo langsung bertambah!', false);
    return r;
  }

  async function rejectTopupRequest(reqId) {
    const data = await readAll();
    const r = (data.topupRequests || {})[reqId];
    if (!r) return null;
    r.status = 'rejected';
    r.processedAt = Date.now();
    await writeAll(data);
    showToast('Permintaan top-up ditolak.', false);
    return r;
  }

  async function saveSettings(newSettings) {
    const data = await readAll();
    data.settings = Object.assign({}, data.settings, newSettings);
    if (newSettings.ringtone) currentRingtonePreset = newSettings.ringtone;
    await writeAll(data);
    showToast('Pengaturan operator tersimpan!', false);
    return data.settings;
  }

  function compressImageToDataUrl(file, maxSide = 520, quality = 0.68) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve('');
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
      reader.onload = ev => {
        const img = new Image();
        img.onerror = () => reject(new Error('Format gambar tidak valid'));
        img.onload = () => {
          let w = img.width, h = img.height;
          if (w > h && w > maxSide) { h = Math.round(h * maxSide / w); w = maxSide; }
          else if (h >= w && h > maxSide) { w = Math.round(w * maxSide / h); h = maxSide; }
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(cv.toDataURL('image/jpeg', quality));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function fmtRp(n) {
    return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
  }

  // Synthesized ringtone presets controlled by Admin
  function playOfferRing(overridePreset) {
    const preset = overridePreset || currentRingtonePreset || 'chime';
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const tone = (freq, start, dur, type, vol) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type || 'triangle';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
        gain.gain.setValueAtTime(vol || 0.22, ctx.currentTime + start);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur + 0.02);
      };
      if (preset === 'urgent') {
        [0, 0.18, 0.36, 0.62, 0.80].forEach((t, i) => tone(i % 2 === 0 ? 1240 : 980, t, 0.14, 'square', 0.16));
      } else if (preset === 'double') {
        [0, 0.12, 0.45, 0.57].forEach(t => tone(1046, t, 0.11, 'sine', 0.26));
        [0.05, 0.50].forEach(t => tone(1318, t, 0.18, 'triangle', 0.20));
      } else if (preset === 'soft') {
        tone(523, 0, 0.35, 'sine', 0.18);
        tone(659, 0.20, 0.35, 'sine', 0.18);
        tone(784, 0.40, 0.48, 'sine', 0.20);
      } else if (preset === 'siren') {
        [0, 0.26, 0.52].forEach(t => {
          tone(700, t, 0.12, 'sawtooth', 0.12);
          tone(1120, t + 0.12, 0.13, 'sawtooth', 0.12);
        });
      } else {
        // default 'chime'
        [0, 0.28, 0.56].forEach(t => {
          tone(880, t, 0.24, 'triangle', 0.22);
          tone(1174, t + 0.10, 0.20, 'triangle', 0.20);
        });
      }
      if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 350]);
    } catch (e) {}
  }



  async function updateOrderStops(orderId, stops, km, fareDist, total) {
    const data = await readAll();
    const order = data.orders[orderId];
    if (!order || !Array.isArray(stops) || !stops.length) return null;
    const finalDrop = stops[stops.length - 1];
    const commission = calcCommission(fareDist, data.settings);
    order.stops = stops;
    order.dropoff = finalDrop;
    order.km = km;
    order.fareDist = fareDist;
    order.total = total;
    order.commission = commission;
    order.updatedAt = Date.now();
    await writePaths({
      ['orders/' + orderId + '/stops']: stops,
      ['orders/' + orderId + '/dropoff']: finalDrop,
      ['orders/' + orderId + '/km']: km,
      ['orders/' + orderId + '/fareDist']: fareDist,
      ['orders/' + orderId + '/total']: total,
      ['orders/' + orderId + '/commission']: commission,
      ['orders/' + orderId + '/updatedAt']: order.updatedAt
    }, data);
    showToast('Tujuan & tarif berhasil diperbarui!', false);
    return order;
  }

  let checkingExpired = false;
  async function checkExpiredOffers() {
    if (checkingExpired) return;
    checkingExpired = true;
    try {
      const data = await readAll();
      const now = Date.now();
      const expired = Object.values(data.orders || {}).filter(
        o => o && o.status === 'offering' && o.offeredDriverId && o.offerExpiresAt && now >= Number(o.offerExpiresAt)
      );
      for (const ord of expired) {
        await passOrder(ord.id, ord.offeredDriverId);
      }
    } catch (e) {}
    finally { checkingExpired = false; }
  }

  async function swapDriverOrder(driverId, dir) {
    const data = await readAll();
    const active = Object.values(data.drivers || {})
      .filter(d => d && d.verified !== false)
      .sort((a, b) => {
        const qa = (a.queueOrder !== undefined && a.queueOrder !== null) ? Number(a.queueOrder) : 999999;
        const qb = (b.queueOrder !== undefined && b.queueOrder !== null) ? Number(b.queueOrder) : 999999;
        if (qa !== qb) return qa - qb;
        return (Number(a.onlineSince) || 0) - (Number(b.onlineSince) || 0);
      });
    const idx = active.findIndex(d => d.id === driverId);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= active.length) return null;
    // Normalize queueOrder sequentially then swap
    const tmp = active[idx];
    active[idx] = active[targetIdx];
    active[targetIdx] = tmp;
    const updates = {};
    active.forEach((d, i) => {
      d.queueOrder = i + 1;
      updates['drivers/' + d.id + '/queueOrder'] = i + 1;
    });
    await writePaths(updates, data);
    showToast('Urutan antrean driver diperbarui!', false);
    return active;
  }

  init();

  window.GES_DB = {
    isFirebaseReady,
    subscribe,
    readAll,
    getEligibleDrivers,
    createOrder,
    acceptOrder,
    passOrder,
    redispatchPending,
    updateOrderStatus,
    setDriverOnline,
    saveDriver,
    submitDriverRegistration,
    approveDriver,
    adjustDriverBalance,
    setDriverBalance,
    deleteDriver,
    deleteOrder,
    submitTopupRequest,
    approveTopupRequest,
    rejectTopupRequest,
    updateOrderStops,
    swapDriverOrder,
    checkExpiredOffers,
    saveSettings,
    compressImageToDataUrl,
    fmtRp,
    playOfferRing
  };
})();
