package com.shmueldev.pdforganizer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** שמירת קובץ במקום שהמשתמש בוחר, וקבלת קבצים שנפתחו מאפליקציות אחרות. */
@CapacitorPlugin(name = "PdfFiles")
public class PdfFilesPlugin extends Plugin {

    private final List<Uri> opened = new ArrayList<>();

    @Override
    public void load() {
        // אחרי סיבוב מסך או חזרה מהרקע המערכת מוסרת שוב את אותו Intent, ולכן בודקים שלא טופל כבר
        collect(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (collect(intent)) notifyListeners("opened", new JSObject());
    }

    private synchronized boolean collect(Intent intent) {
        if (intent == null || intent.getAction() == null) return false;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        List<Uri> found = new ArrayList<>();
        switch (intent.getAction()) {
            case Intent.ACTION_VIEW:
                found.add(intent.getData());
                break;
            case Intent.ACTION_SEND:
                found.add(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
                break;
            case Intent.ACTION_SEND_MULTIPLE:
                List<Uri> many = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
                if (many != null) found.addAll(many);
                break;
            default:
                return false;
        }
        intent.setAction(null);
        // רק content: אפליקציה אחרת לא תוכל לגרום לנו לקרוא קובץ פנימי שלנו
        for (Uri uri : found) {
            if (uri != null && ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) opened.add(uri);
        }
        return !opened.isEmpty();
    }

    @PluginMethod
    public void takeOpened(PluginCall call) {
        List<Uri> uris;
        synchronized (this) {
            uris = new ArrayList<>(opened);
            opened.clear();
        }
        ContentResolver resolver = getContext().getContentResolver();
        File dir = new File(getContext().getCacheDir(), "opened");
        File[] old = dir.listFiles();
        if (!uris.isEmpty() && old != null) for (File f : old) f.delete();
        dir.mkdirs();

        JSArray files = new JSArray();
        for (int i = 0; i < uris.size(); i++) {
            Uri uri = uris.get(i);
            File copy = new File(dir, "file" + i);
            try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(copy)) {
                copy(in, out);
            } catch (IOException | SecurityException e) {
                Logger.error("PdfFiles", "Cannot read shared file", e);
                call.reject("Cannot read shared file");
                return;
            }
            JSObject file = new JSObject();
            file.put("path", copy.getAbsolutePath());
            file.put("name", displayName(resolver, uri));
            file.put("type", resolver.getType(uri));
            files.put(file);
        }
        JSObject result = new JSObject();
        result.put("files", files);
        call.resolve(result);
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        String[] columns = { OpenableColumns.DISPLAY_NAME };
        try (Cursor c = resolver.query(uri, columns, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (RuntimeException e) {
            // לא כל אפליקציה מספקת שם
        }
        return "מסמך.pdf";
    }

    @PluginMethod
    public void saveAs(PluginCall call) {
        if (call.getString("path") == null || call.getString("name") == null) {
            call.reject("path and name are required");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/pdf")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "onLocationPicked");
    }

    @ActivityCallback
    private void onLocationPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        File source = new File(Uri.parse(call.getString("path")).getPath());
        getBridge().execute(() -> {
            try (
                InputStream in = new FileInputStream(source);
                // wt: מרוקן קודם את הקובץ, כדי שלא יישארו שאריות אם בחרו לדרוס קובץ ארוך יותר
                OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")
            ) {
                copy(in, out);
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException e) {
                call.reject("Saving failed", e instanceof IOException ? (IOException) e : new IOException(e));
            }
        });
    }

    /** מוחק את הצילומים הזמניים. Capacitor שומר אותם בתיקיית התמונות הפרטית של האפליקציה ולא מוחק אותם. */
    @PluginMethod
    public void clearCaptures(PluginCall call) {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] photos = dir == null ? null : dir.listFiles();
        if (photos != null) for (File photo : photos) photo.delete();
        call.resolve();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        if (in == null || out == null) throw new FileNotFoundException();
        byte[] buffer = new byte[64 * 1024];
        int n;
        while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
    }
}
