package com.elhafez.tourism.erp.customer;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.ScrollView;

import com.elhafez.license.OfflineLicense;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

public final class LicenseActivity extends Activity {
    private static final String PREFS = "offline_license";

    static boolean enabled() { return BuildConfig.ELHAFEZ_LICENSE_REQUIRED; }

    private static String deviceId(Context context) throws Exception {
        String androidId = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
        if (androidId == null || androidId.isEmpty()) throw new IllegalStateException();
        byte[] digest = MessageDigest.getInstance("SHA-256")
            .digest((context.getPackageName() + ":" + androidId).getBytes(StandardCharsets.UTF_8));
        StringBuilder result = new StringBuilder(32);
        for (int i = 0; i < 16; i++) result.append(String.format(Locale.ROOT, "%02x", digest[i] & 255));
        return result.toString();
    }

    static long remaining(Context context) {
        if (!enabled()) return Long.MAX_VALUE;
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
            long now = trustedTime(context, prefs);
            long expiry = OfflineLicense.expiration(OfflineLicense.publicKey(BuildConfig.ELHAFEZ_LICENSE_PUBLIC_KEY),
                prefs.getString("token", ""), deviceId(context), now);
            return Math.max(0, expiry - now);
        } catch (Exception error) {
            return 0;
        }
    }

    private static synchronized long trustedTime(Context context, SharedPreferences prefs) {
        long wall = System.currentTimeMillis();
        long elapsed = SystemClock.elapsedRealtime();
        int boot = Settings.Global.getInt(context.getContentResolver(), "boot_count", -1);
        long previous = prefs.getLong("last_time", 0);
        long oldElapsed = prefs.getLong("elapsed", elapsed);
        boolean sameBoot = boot >= 0 && boot == prefs.getInt("boot", -1) && elapsed >= oldElapsed;
        if (!sameBoot && previous > 0 && wall < previous - 300_000L) {
            throw new IllegalStateException("Device date moved backwards");
        }
        long now = Math.max(wall, previous + (sameBoot ? elapsed - oldElapsed : 0));
        if (!prefs.edit().putLong("last_time", now).putLong("elapsed", elapsed).putInt("boot", boot).commit()) {
            throw new IllegalStateException();
        }
        return now;
    }

    static void showLock(Activity activity) {
        Intent intent = new Intent(activity, LicenseActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity.startActivity(intent);
        activity.finish();
    }

    private void openAccounting() {
        startActivity(new Intent(this, MainActivity.class));
        finish();
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (remaining(this) > 0) {
            openAccounting();
            return;
        }

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad * 3, pad, pad);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(body);
        setContentView(scroll);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        TextView title = new TextView(this);
        title.setTextSize(24);
        title.setText(prefs.contains("token") ? "انتهت صلاحية الترخيص أو تعذر التحقق منه" : "تفعيل الحافظ للمحاسبة");
        body.addView(title);

        final String device;
        try {
            device = deviceId(this);
        } catch (Exception error) {
            title.setText("تعذر قراءة رقم الجهاز");
            return;
        }
        TextView number = new TextView(this);
        number.setText("رقم الجهاز\n" + device);
        number.setTextIsSelectable(true);
        body.addView(number);
        Button copy = new Button(this);
        copy.setText("نسخ رقم الجهاز");
        copy.setOnClickListener(view -> getSystemService(ClipboardManager.class)
            .setPrimaryClip(ClipData.newPlainText("رقم الجهاز", device)));
        body.addView(copy);

        EditText input = new EditText(this);
        input.setHint("الصق كود الترخيص");
        input.setTextDirection(View.TEXT_DIRECTION_LTR);
        input.setSingleLine();
        body.addView(input);
        TextView message = new TextView(this);
        Button activate = new Button(this);
        activate.setText("تفعيل");
        activate.setOnClickListener(view -> {
            try {
                String token = input.getText().toString().trim();
                long now = trustedTime(this, prefs);
                long expiry = OfflineLicense.expiration(OfflineLicense.publicKey(BuildConfig.ELHAFEZ_LICENSE_PUBLIC_KEY),
                    token, device, now);
                if (expiry <= now) {
                    message.setText("انتهت مدة هذا الكود. اطلب كودًا جديدًا.");
                    return;
                }
                if (!prefs.edit().putString("token", token).commit()) throw new IllegalStateException();
                openAccounting();
            } catch (Exception error) {
                message.setText("الكود غير صالح لهذا الجهاز. تأكد من نسخه بالكامل ومن ضبط تاريخ الموبايل.");
            }
        });
        body.addView(activate);
        body.addView(message);
    }
}
