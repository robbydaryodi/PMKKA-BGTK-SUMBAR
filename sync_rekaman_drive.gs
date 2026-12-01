/**
 * Google Apps Script: Sinkronisasi Otomatis Rekaman Google Meet -> Firebase RTDB
 * Jalankan di akun Google pemilik rekaman (sekolahmodelsumbar@gmail.com).
 *
 * Perbaikan utama dibanding versi sebelumnya:
 * 1. Memindai SEMUA folder bernama "Google Meet" (karena Drive memecah menjadi 4+ folder).
 * 2. Menelusuri subfolder secara rekursif untuk mengambil seluruh file video/mp4.
 * 3. Memastikan izin akses file ANYONE_WITH_LINK (VIEW) agar bisa diputar di iframe web.
 * 4. Menulis ke node /arsip_rekaman_drive/{fileId} di Firebase RTDB.
 */

const FIREBASE_DB_URL = "https://sekolah-model-2026-default-rtdb.asia-southeast1.firebasedatabase.app";
// Opsional: isi Database Secret / Auth Token jika Firebase Rules mewajibkan auth tulis
const FIREBASE_AUTH_TOKEN = "";

function sinkronkanSemuaRekamanGMeet() {
  const meetFolders = DriveApp.getFoldersByName("Google Meet");
  const batchPayload = {};
  let totalVideos = 0;

  while (meetFolders.hasNext()) {
    const rootFolder = meetFolders.next();
    scanFolderRekursif_(rootFolder, batchPayload);
  }

  const keys = Object.keys(batchPayload);
  totalVideos = keys.length;
  Logger.log("Total video ditemukan di seluruh folder Google Meet: " + totalVideos);

  // Push per batch (100 item) via PATCH agar aman dari timeout & rate limit
  const CHUNK = 100;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const slice = {};
    keys.slice(i, i + CHUNK).forEach((k) => {
      slice[k] = batchPayload[k];
    });
    patchFirebase_("/arsip_rekaman_drive.json", slice);
  }

  Logger.log("Sinkronisasi selesai: " + totalVideos + " rekaman dikirim ke Firebase.");
}

function scanFolderRekursif_(folder, outMap) {
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const mime = file.getMimeType() || "";
    if (mime.indexOf("video/") !== 0) continue;

    // Pastikan bisa diputar publik via iframe arsip-rekaman.html
    try {
      if (file.getSharingAccess() === DriveApp.Access.PRIVATE) {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      }
    } catch (e) {
      Logger.log("Gagal set sharing untuk " + file.getName() + ": " + e);
    }

    const id = file.getId();
    const created = file.getDateCreated();
    const wib = Utilities.formatDate(created, "Asia/Jakarta", "yyyy-MM-dd HH:mm").split(" ");
    const name = file.getName();

    outMap[id] = {
      id: id,
      judul: name.replace(/\s*-\s*Recording$/i, "").trim(),
      nama_file: name,
      tanggal: wib[0],
      jam: wib[1],
      kategori: deteksiKategori_(name),
      ukuran: formatUkuran_(file.getSize()),
      link: "https://drive.google.com/file/d/" + id + "/view",
      updated_at: new Date().toISOString(),
      updated_by: "Apps Script Multi-Folder"
    };
  }

  const subFolders = folder.getFolders();
  while (subFolders.hasNext()) {
    scanFolderRekursif_(subFolders.next(), outMap);
  }
}

function deteksiKategori_(name) {
  const u = (name || "").toUpperCase();
  if (u.indexOf("PM-KKA") !== -1 || /^[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i.test(name)) {
    return "PM-KKA Reguler";
  }
  if (u.indexOf("HGN") !== -1 || u.indexOf("KLINIK") !== -1 || u.indexOf("APRESIASI") !== -1) {
    return "HGN / Klinik";
  }
  if (u.indexOf("PENDAMPINGAN") !== -1 || u.indexOf("SEKOLAH MODEL") !== -1) {
    return "Sekolah Model";
  }
  return "Lainnya";
}

function formatUkuran_(bytes) {
  if (!bytes) return "";
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + " GB";
  if (bytes >= 1048576) return Math.round(bytes / 1048576) + " MB";
  return Math.round(bytes / 1024) + " KB";
}

function patchFirebase_(path, data) {
  const url = FIREBASE_DB_URL + path + (FIREBASE_AUTH_TOKEN ? "?auth=" + encodeURIComponent(FIREBASE_AUTH_TOKEN) : "");
  const res = UrlFetchApp.fetch(url, {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify(data),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 400) {
    throw new Error("Firebase PATCH error " + res.getResponseCode() + ": " + res.getContentText());
  }
}
