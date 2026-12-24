package io.github.mumarkh.expensemanager;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Saves a backup, or a monthly report as PDF, where the person chooses, through Android's own "save file" screen.
 *
 * save({ name }): the page first writes the file to the app's cache. Only its name is passed here,
 * because Android limits how much a waiting call may hold while the other screen is open.
 */
@CapacitorPlugin(name = "BackupFile")
public class BackupFilePlugin extends Plugin {

    // Places that are on the phone itself. Others, such as Google Drive, can be picked too.
    private static final List<String> ON_DEVICE = Arrays.asList(
        "com.android.externalstorage.documents",
        "com.android.providers.downloads.documents",
        "com.android.providers.media.documents"
    );

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void save(PluginCall call) {
        File source = source(call);
        if (source == null || !source.isFile()) {
            call.reject("the file was not prepared");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(source.getName().endsWith(".pdf") ? "application/pdf" : "application/json");
        intent.putExtra(Intent.EXTRA_TITLE, source.getName());
        try {
            startActivityForResult(call, intent, "placeChosen");
        } catch (ActivityNotFoundException e) {
            call.reject("this phone has no screen for choosing a folder");
        }
    }

    @ActivityCallback
    private void placeChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri target = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            JSObject ret = new JSObject();
            ret.put("status", "cancelled");
            call.resolve(ret);
            return;
        }
        worker.execute(() -> {
            File source = source(call);
            try {
                copy(source, target);
                JSObject ret = new JSObject();
                ret.put("status", "saved");
                ret.put("name", nameOf(target, source.getName()));
                ret.put("onDevice", ON_DEVICE.contains(target.getAuthority()));
                source.delete();
                call.resolve(ret);
            } catch (Exception e) {
                // Do not leave a half-written file that looks complete.
                try {
                    DocumentsContract.deleteDocument(getContext().getContentResolver(), target);
                } catch (Exception ignored) {
                    // The place does not allow deleting.
                }
                call.reject(e.getMessage() == null ? "the file could not be written" : e.getMessage());
            }
        });
    }

    /** The file in the app's cache, or null for a name that points anywhere else. */
    private File source(PluginCall call) {
        String name = call.getString("name", "");
        if (name == null || !name.matches("[A-Za-z0-9-]+\\.(json|pdf)")) return null;
        return new File(getContext().getCacheDir(), name);
    }

    private void copy(File source, Uri target) throws IOException {
        try (InputStream in = new FileInputStream(source); OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
            if (out == null) throw new IOException("the file could not be opened");
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    /** Android adds "(1)" when the name is taken, so ask what the file is really called. */
    private String nameOf(Uri uri, String fallback) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) {
            // Some places do not tell; the suggested name is close enough.
        }
        return fallback;
    }
}
