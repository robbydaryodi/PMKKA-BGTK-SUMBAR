/**
 * Google Apps Script: Ekspor Durasi Video Eksak (videoMediaMetadata.durationMillis)
 * Jalankan di akun Google pemilik rekaman: sekolahmodelsumbar@gmail.com
 *
 * Hasil akan langsung disimpan sebagai file: durasi_rekaman_eksak.json
 * di My Drive akun sekolahmodelsumbar@gmail.com (bebas error izin Firebase!).
 */

const OUTPUT_FILENAME = "durasi_rekaman_eksak.json";

function sinkronkanDurasiEksakKeDrive() {
  if (typeof Drive === "undefined" || !Drive.Files) {
    throw new Error("Layanan 'Drive API' belum diaktifkan! Klik '+' pada menu Services/Layanan -> Drive API.");
  }

  const durasiMap = {};
  let pageToken = null;
  let totalVideos = 0;
  let withDuration = 0;

  do {
    let resp;
    try {
      const paramsV3 = {
        q: "mimeType contains 'video/' and trashed = false and 'me' in owners",
        pageSize: 200,
        fields: "nextPageToken, files(id, name, videoMediaMetadata(durationMillis))"
      };
      if (pageToken) paramsV3.pageToken = pageToken;
      resp = Drive.Files.list(paramsV3);
    } catch (eV3) {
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

  const jsonContent = JSON.stringify(durasiMap);

  // Perbarui file jika sudah ada, atau buat baru di My Drive
  const existing = DriveApp.getFilesByName(OUTPUT_FILENAME);
  let outFile;
  if (existing.hasNext()) {
    outFile = existing.next();
    outFile.setContent(jsonContent);
  } else {
    outFile = DriveApp.createFile(OUTPUT_FILENAME, jsonContent, MimeType.PLAIN_TEXT);
  }

  Logger.log("BERHASIL! Total video dipindai: " + totalVideos + " | Durasi eksak: " + withDuration);
  Logger.log("File tersimpan di Drive: " + outFile.getName() + " | ID: " + outFile.getId());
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
