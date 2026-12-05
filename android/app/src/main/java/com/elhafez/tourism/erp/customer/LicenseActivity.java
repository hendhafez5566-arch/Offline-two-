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
import java.util.Date;
import java.text.DateFormat;

public final class LicenseActivity extends Activity {
    static final String VIEW_STATUS = "view_license_status";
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
            long expiry = expiration(context, prefs.getString("token", ""), now);
            return Math.max(0, expiry - now);
        } catch (Exception error) {
            return 0;
        }
    }

    private static long expiration(Context context, String token, long now) throws Exception {
        return OfflineLicense.expiration(OfflineLicense.publicKey(BuildConfig.ELHAFEZ_LICENSE_PUBLIC_KEY),
            token, deviceId(context), now);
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
        boolean showStatus = getIntent().getBooleanExtra(VIEW_STATUS, false);
        if (!showStatus && remaining(this) > 0) {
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
        title.setText("ترخيص الحافظ للمحاسبة");
        body.addView(title);
        TextView status = new TextView(this);
        status.setPadding(0, pad / 2, 0, pad);
        status.setTextSize(17);
        try {
            long now = trustedTime(this, prefs);
            long expiry = expiration(this, prefs.getString("token", ""), now);
            String date = DateFormat.getDateTimeInstance().format(new Date(expiry));
            long hours = (Math.max(0, expiry - now) + 3_599_999L) / 3_600_000L;
            status.setText((expiry > now ? "الحالة: ساري" : "الحالة: انتهى")
                + "\nتاريخ الانتهاء: " + date
                + (expiry > now ? "\nالمتبقي: " + hours / 24 + " يوم و" + hours % 24 + " ساعة تقريبًا" : ""));
        } catch (Exception error) {
            status.setText(prefs.contains("token") ? "الحالة: تعذر التحقق" : "الحالة: يحتاج للتفعيل");
        }
        body.addView(status);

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
        input.setHint("الصق كود التفعيل أو التجديد");
        input.setFilters(new android.text.InputFilter[] { new android.text.InputFilter.LengthFilter(512) });
        input.setTextDirection(View.TEXT_DIRECTION_LTR);
        input.setSingleLine();
        body.addView(input);
        TextView message = new TextView(this);
        Button activate = new Button(this);
        activate.setText("حفظ كود الترخيص");
        activate.setOnClickListener(view -> {
            try {
                String token = input.getText().toString().trim();
                long now = trustedTime(this, prefs);
                long expiry = expiration(this, token, now);
                if (expiry <= now) {
                    message.setText("انتهت مدة هذا الكود. اطلب كودًا جديدًا.");
                    return;
                }
                long currentExpiry;
                try {
                    currentExpiry = expiration(this, prefs.getString("token", ""), now);
                } catch (Exception ignored) {
                    currentExpiry = 0;
                }
                if (currentExpiry > now && expiry <= currentExpiry) {
                    message.setText("الترخيص الحالي ينتهي في نفس الموعد أو بعد الكود الجديد.");
                    return;
                }
                if (!prefs.edit().putString("token", token).commit()) throw new IllegalStateException();
                if (showStatus) {
                    android.widget.Toast.makeText(this, "تم تجديد الترخيص", android.widget.Toast.LENGTH_SHORT).show();
                    finish();
                } else {
                    openAccounting();
                }
            } catch (Exception error) {
                message.setText("الكود غير صالح لهذا الجهاز. تأكد من نسخه بالكامل ومن ضبط تاريخ الموبايل.");
            }
        });
        body.addView(activate);
        body.addView(message);
    }
}
