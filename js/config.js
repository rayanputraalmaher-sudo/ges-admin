// Konfigurasi Go Exspress Sangkura Dispatch Platform (Firebase Live)
// Sudah terhubung ke Realtime Database Singapore (asia-southeast1)

window.GES_CONFIG = {
  USE_FIREBASE: true,
  firebaseConfig: {
    apiKey: "AIzaSyCYGPksPo6tf0-kDfamtbo6FqOtaIYagzE",
    authDomain: "go-exspress-sangkura.firebaseapp.com",
    databaseURL: "https://go-exspress-sangkura-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "go-exspress-sangkura",
    storageBucket: "go-exspress-sangkura.firebasestorage.app",
    messagingSenderId: "817887487946",
    appId: "1:817887487946:web:d98369b5bb7a43d34dd133"
  },
  DEFAULT_SETTINGS: {
    ratePerKm: 7500,        // Rp 7.500 / KM
    commissionPct: 15,      // Potongan komisi operator 15% dari biaya perjalanan
    minDriverBalance: 20000,// Minimal saldo driver agar dapat menerima tawaran order
    offerTimeoutSec: 25     // Waktu hitung mundur tawaran sebelum otomatis dialihkan ke driver berikutnya
  }
};
