package io.github.mumarkh.expensemanager;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Updates the app from the "android-latest" GitHub release, since it is not on the Play Store.
 *
 * check():   reads version.json from the release and compares it with the installed version.
 * install(): downloads the new APK, checks its SHA-256, and opens Android's installer. Android
 *            itself refuses an APK signed with a different key, so only our own builds install.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String RELEASE = "https://github.com/mumarkh/expense-manager/releases/download/android-latest/";
    private static final String MANIFEST_URL = RELEASE + "version.json";
    private static final String APK_URL = RELEASE + "expense-manager.apk";
    private static final long MAX_APK_BYTES = 200L * 1024 * 1024;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private JSONObject latest; // the last version.json read by check()

    @PluginMethod
    public void check(PluginCall call) {
        worker.execute(() -> {
            try {
                JSONObject info = readManifest();
                latest = info;
                PackageInfo pkg = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                long current = pkg.getLongVersionCode();
                long code = info.optLong("versionCode", 0);
                JSObject ret = new JSObject();
                ret.put("currentCode", current);
                ret.put("currentName", pkg.versionName);
                ret.put("versionCode", code);
                ret.put("versionName", info.optString("versionName", ""));
                ret.put("notes", info.optString("notes", ""));
                ret.put("available", code > current);
                if (code <= current) clean(new File(getContext().getCacheDir(), "updates")); // last update is installed
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not check for updates: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void install(PluginCall call) {
        if (latest == null) {
            call.reject("Check for updates first.");
            return;
        }
        // Android asks once per app: "Allow installing apps from this source".
        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(allow);
            JSObject ret = new JSObject();
            ret.put("status", "permission");
            call.resolve(ret);
            return;
        }
        worker.execute(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no space for the download");
                // Releases can come out minutes apart, and the APK at the fixed URL is always the
                // newest one. So read version.json again now, not the copy from the last check, and
                // if the file still does not match, read it once more in case a release landed
                // during the download.
                File apk = null;
                JSONObject info = null;
                for (int attempt = 0; attempt < 3 && apk == null; attempt++) {
                    info = readManifest();
                    long code = info.optLong("versionCode", 0);
                    String sha = info.optString("sha256", "").toLowerCase(Locale.ROOT);
                    if (sha.isEmpty()) throw new IOException("the release has no checksum");
                    File f = new File(dir, "expense-manager-" + code + ".apk");
                    if (f.isFile() && sha256(f).equals(sha)) { apk = f; break; }
                    clean(dir);
                    download(APK_URL, f);
                    if (sha256(f).equals(sha)) apk = f;
                    else f.delete();
                }
                if (apk == null) throw new IOException("the download was damaged, please try again in a few minutes");
                latest = info;
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("status", "installing");
                ret.put("versionCode", info.optLong("versionCode", 0));
                ret.put("versionName", info.optString("versionName", ""));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not download the update: " + e.getMessage());
            }
        });
    }

    private JSONObject readManifest() throws Exception {
        return new JSONObject(new String(fetch(MANIFEST_URL, 64 * 1024), StandardCharsets.UTF_8));
    }

    private HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true); // GitHub redirects release files to its download host
        c.setRequestProperty("Cache-Control", "no-cache");
        if (c.getResponseCode() != 200) throw new IOException("server answered " + c.getResponseCode());
        if (!"https".equals(c.getURL().getProtocol())) throw new IOException("insecure redirect");
        return c;
    }

    private byte[] fetch(String url, int max) throws IOException {
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > max) throw new IOException("answer too large");
            }
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    private void download(String url, File dest) throws IOException {
        HttpURLConnection c = open(url);
        long total = c.getContentLengthLong();
        if (total > MAX_APK_BYTES) throw new IOException("file too large");
        long done = 0;
        int lastPct = -1;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                done += n;
                if (done > MAX_APK_BYTES) throw new IOException("file too large");
                int pct = total > 0 ? (int) (done * 100 / total) : -1;
                if (pct != lastPct) {
                    lastPct = pct;
                    JSObject ev = new JSObject();
                    ev.put("percent", pct);
                    notifyListeners("progress", ev);
                }
            }
        } catch (IOException e) {
            dest.delete();
            throw e;
        } finally {
            c.disconnect();
        }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.ROOT, "%02x", b));
        return sb.toString();
    }

    private static void clean(File dir) {
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
    }
}
