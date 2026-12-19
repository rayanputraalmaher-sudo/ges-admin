// Unified Real-Time Dispatch Engine (FIFO by onlineSince + Minimum Balance Gate)
// With visible Firebase diagnostic banner for mobile troubleshooting
(function () {
  const LS_KEY = 'ges_dispatch_local_v1';
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ges_dispatch_channel') : null;
  let fbDb = null;
  let fbError = null;
  const listeners = new Set();

  function defaultData() {
    return {
      settings: Object.assign({}, window.GES_CONFIG.DEFAULT_SETTINGS),
      drivers: {
        'drv-demo-1': {
          id: 'drv-demo-1',
          name: 'Abdul Hadi Saputra',
          phone: '081298352951',
          vehicle: 'Avanza · B 1234 GES',
          pin: '1234',
          balance: 150000,
          active: true,
          online: false,
          onlineSince: null,
          busyOrderId: null
        },
        'drv-demo-2': {
          id: 'drv-demo-2',
          name: 'Driver Cadangan 2',
          phone: '081200000002',
          vehicle: 'Ertiga · B 5678 GES',
          pin: '1234',
          balance: 75000,
          active: true,
          online: false,
          onlineSince: null,
          busyOrderId: null
        }
      },
      orders: {}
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
    } catch (e) {}
  }

  function formatFbError(err) {
    const raw = (err && (err.code || err.message)) ? String(err.code || err.message) : String(err);
    if (/permission/i.test(raw)) {
      return 'Firebase: Akses ditolak (Permission Denied). Buka Firebase Console → Realtime Database → tab Rules → ubah .read & .write jadi true → klik Publish.';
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

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.drivers && parsed.orders && parsed.settings) return parsed;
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

  function normalize(val) {
    if (!val || typeof val !== 'object') return defaultData();
    if (!val.drivers) val.drivers = {};
    if (!val.orders) val.orders = {};
    if (!val.settings) val.settings = Object.assign({}, window.GES_CONFIG.DEFAULT_SETTINGS);
    return val;
  }

  function init() {
    if (isFirebaseReady()) {
      try {
        if (!firebase.apps.length) firebase.initializeApp(window.GES_CONFIG.firebaseConfig);
        fbDb = firebase.database();
        fbDb.ref('/').on('value', snap => {
          fbError = null;
          const val = snap.val();
          if (!val) {
            const seed = defaultData();
            fbDb.ref('/').set(seed).catch(err => {
              fbError = err;
              showToast(formatFbError(err), true);
            });
            notify(seed);
          } else {
            notify(normalize(val));
          }
        }, err => {
          fbError = err;
          console.error('Firebase listen error:', err);
          showToast(formatFbError(err), true);
        });
      } catch (err) {
        fbError = err;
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
        const val = snap.val();
        if (!val) return defaultData();
        return normalize(val);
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
    } catch (e) {
      // Error already surfaced via banner
    }
    return () => listeners.delete(fn);
  }

  function getEligibleDrivers(data, excludeIds) {
    const minBal = Number((data.settings && data.settings.minDriverBalance) || 20000);
    const excluded = new Set(excludeIds || []);
    return Object.values(data.drivers || {})
      .filter(d => d && d.active !== false && d.online && !d.busyOrderId && Number(d.balance || 0) >= minBal && !excluded.has(d.id))
      .sort((a, b) => (Number(a.onlineSince) || 0) - (Number(b.onlineSince) || 0));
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
      customerPhone: payload.customerPhone,
      pickup: payload.pickup,
      dropoff: payload.dropoff,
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
    order.assignedDriverPhone = driver.phone;
    order.assignedDriverVehicle = driver.vehicle;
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
    if (!d) {
      showToast('Data driver tidak ditemukan di database.', true);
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

  async function adjustDriverBalance(driverId, delta) {
    const data = await readAll();
    const d = data.drivers[driverId];
    if (!d) return null;
    d.balance = Math.max(0, Number(d.balance || 0) + Number(delta || 0));
    await writeAll(data);
    showToast('Saldo driver diperbarui!', false);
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

  async function saveSettings(newSettings) {
    const data = await readAll();
    data.settings = Object.assign({}, data.settings, newSettings);
    await writeAll(data);
    showToast('Pengaturan operator tersimpan!', false);
    return data.settings;
  }

  function fmtRp(n) {
    return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
  }

  function playOfferRing() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [0, 0.28, 0.56].forEach(offset => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, ctx.currentTime + offset);
        osc.frequency.setValueAtTime(1174, ctx.currentTime + offset + 0.11);
        gain.gain.setValueAtTime(0.22, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.25);
      });
      if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 350]);
    } catch (e) {}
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
    adjustDriverBalance,
    setDriverBalance,
    deleteDriver,
    deleteOrder,
    saveSettings,
    fmtRp,
    playOfferRing
  };
})();
