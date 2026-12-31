package com.huskydg.magicv2ray;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** VPN by Anh Du: puts a QR image into the gallery (Pictures/VPN by Anh Du). */
final class ImageSaver {

    private static final String DIR = Environment.DIRECTORY_PICTURES + "/VPN by Anh Du";

    private ImageSaver() {
    }

    /** 0 = saved, 2 = the storage permission was asked for (Android 9 and older), try again after it. */
    static int save(Activity a, String name, byte[] png) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = a.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, DIR);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("cannot create the image");
            try (OutputStream o = cr.openOutputStream(uri)) {
                if (o == null) throw new IOException("cannot open the image");
                o.write(png);
            } catch (IOException | RuntimeException e) {
                cr.delete(uri, null, null);
                throw e;
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(uri, done, null, null);
            return 0;
        }
        if (a.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            a.runOnUiThread(() -> a.requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 40));
            return 2;
        }
        File dir = new File(Environment.getExternalStorageDirectory(), DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create the folder");
        File f = new File(dir, name);
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(png);
        }
        MediaScannerConnection.scanFile(a, new String[]{f.getAbsolutePath()}, new String[]{"image/png"}, null);
        return 0;
    }
}
