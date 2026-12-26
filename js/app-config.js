/**
 * Future Academy — App Release Configuration
 * 
 * Centralized configuration for the Future Academy Android App distribution.
 * All download buttons on the site directly fetch the local APK file.
 */

const APP_CONFIG = {
    appName: "Future Academy",
    packageName: "com.angelmindai.futureacademy",
    // Note: version/apkFilename below reflect the local direct-download APK currently stored in downloads/.
    // Intended initial Google Play release versionName is "1.0.0".
    version: "2.1.0",
    versionCode: 3,
    fileSize: "21.5 MB",
    fileSizeBytes: 22528132,
    releaseDate: "September 2026",
    minAndroidVersion: "Android 7.0 (Nougat, API 24) or higher",
    targetAndroidVersion: "Android 15 (API 35)",
    apkFilename: "future-academy-v2.1.0.apk",
    // Local direct APK download path
    apkDownloadUrl: "downloads/future-academy-v2.1.0.apk"
};

// Auto-hydrate DOM elements if they exist
document.addEventListener('DOMContentLoaded', () => {
    // Primary Direct Download Buttons
    document.querySelectorAll('[data-app-download]').forEach(el => {
        el.setAttribute('href', APP_CONFIG.apkDownloadUrl);
        el.setAttribute('download', APP_CONFIG.apkFilename);
    });

    // Version Text
    document.querySelectorAll('[data-app-version]').forEach(el => {
        el.textContent = `v${APP_CONFIG.version}`;
    });

    // File Size Text
    document.querySelectorAll('[data-app-size]').forEach(el => {
        el.textContent = APP_CONFIG.fileSize;
    });

    // Min Android Version Text
    document.querySelectorAll('[data-app-min-android]').forEach(el => {
        el.textContent = APP_CONFIG.minAndroidVersion;
    });
});
