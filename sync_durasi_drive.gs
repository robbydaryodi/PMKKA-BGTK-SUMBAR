/**
 * Google Apps Script: Sinkronisasi Durasi Video Eksak (videoMediaMetadata.durationMillis)
 * Jalankan di akun Google pemilik rekaman: sekolahmodelsumbar@gmail.com
 *
 * CARA PAKAI (1 MENIT):
 * 1. Buka https://script.google.com (login sebagai sekolahmodelsumbar@gmail.com) -> Proyek Baru.
 * 2. Di menu kiri "Services (+)" / "Layanan (+)", tambahkan "Drive API" (biarkan identifier = Drive).
 * 3. Tempel seluruh skrip ini, simpan, lalu klik "Run" pada fungsi: sinkronkanDurasiEksakKeFirebase
 * 4. Selesai! Durasi eksak seluruh video (~979+ rekaman) langsung tersimpan di Firebase
 *    dan otomatis tampil di https://pmkka-bgtk-sumbar.vercel.app/ruang-kelas.html
 */

const FIREBASE_DB_URL = "https://sekolah-model-2026-default-rtdb.asia-southeast1.firebasedatabase.app";
const FIREBASE_API_KEY = "AIzaSyCAMKzhVnGGUxdVKAWeoPXYTAZvPSq6yKY";
const TARGET_NODE = "/jadwal_sesi_kombel/_meta_durasi_drive.json";

function sinkronkanDurasiEksakKeFirebase() {
  if (typeof Drive === "undefined" || !Drive.Files) {
    throw new Error("Layanan 'Drive API' belum diaktifkan! Klik '+' pada menu Services/Layanan di sebelah kiri -> pilih 'Drive API' -> Add.");
  }

  const isV3 = typeof Drive.Files.list === "function" &&
    !Drive.Files.list.toString().includes("maxResults");

  const durasiMap = {};
  let pageToken = null;
  let totalVideos = 0;
  let withDuration = 0;

  do {
    let resp;
    try {
      // Coba format Drive API v3 (default di Apps Script modern)
      const paramsV3 = {
        q: "mimeType contains 'video/' and trashed = false and 'me' in owners",
        pageSize: 200,
        fields: "nextPageToken, files(id, name, videoMediaMetadata(durationMillis))"
      };
      if (pageToken) paramsV3.pageToken = pageToken;
      resp = Drive.Files.list(paramsV3);
    } catch (eV3) {
      // Fallback otomatis jika user memilih Drive API v2
      const paramsV2 = {
        q: "mimeType contains 'video/' and trashed = false and 'me' in owners",
        maxResults: 200,
        fields: "nextPageToken, items(id, title, videoMediaMetadata(durationMillis))"
      };
      if (pageToken) paramsV2.pageToken = pageToken;
      resp = Drive.Files.list(paramsV2);
    }

    const items = resp.files || resp.items || [];
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (!f || !f.id) continue;
      totalVideos++;

      const msRaw = f.videoMediaMetadata && f.videoMediaMetadata.durationMillis;
      if (!msRaw) continue;

      const ms = Number(msRaw);
      if (!ms || isNaN(ms) || ms <= 0) continue;

      withDuration++;
      durasiMap[f.id] = {
        durasi: formatDurasiEksak_(ms),
        durasi_menit: Math.round(ms / 60000),
        durasi_ms: ms
      };
    }

    pageToken = resp.nextPageToken || null;
  } while (pageToken);

  Logger.log("Total video dipindai: " + totalVideos + " | Memiliki durasi eksak: " + withDuration);

  // Dapatkan token Anonymous Auth Firebase agar memenuhi rule .write: "auth != null"
  const idToken = getFirebaseAnonToken_();

  // Kirim per chunk 150 item via PATCH agar cepat & aman
  const keys = Object.keys(durasiMap);
  const CHUNK = 150;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const slice = {};
    keys.slice(i, i + CHUNK).forEach(function (k) {
      slice[k] = durasiMap[k];
    });
    patchFirebaseWithAuth_(TARGET_NODE, slice, idToken);
  }

  Logger.log("BERHASIL! " + keys.length + " durasi video eksak telah disinkronkan ke Firebase.");
}

function formatDurasiEksak_(ms) {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return "< 1 menit";
  const totalMin = Math.round(totalSec / 60);
  const jam = Math.floor(totalMin / 60);
  const menit = totalMin % 60;
  if (jam > 0 && menit > 0) return jam + " jam " + menit + " menit";
  if (jam > 0) return jam + " jam";
  return menit + " menit";
}

function getFirebaseAnonToken_() {
  const url = "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + encodeURIComponent(FIREBASE_API_KEY);
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ returnSecureToken: true }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 400) {
    throw new Error("Firebase Anonymous Auth gagal (" + res.getResponseCode() + "): " + res.getContentText());
  }
  const data = JSON.parse(res.getContentText());
  return data.idToken;
}

function patchFirebaseWithAuth_(path, payload, idToken) {
  const url = FIREBASE_DB_URL + path + "?auth=" + encodeURIComponent(idToken);
  const res = UrlFetchApp.fetch(url, {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 400) {
    throw new Error("Firebase PATCH error (" + res.getResponseCode() + "): " + res.getContentText());
  }
}
