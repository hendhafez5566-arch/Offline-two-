package com.elhafez.license.owner;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.elhafez.license.OfflineLicense;

import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.text.DateFormat;
import java.util.Date;
import java.util.Locale;

public final class OwnerActivity extends Activity {
    private static final String ALIAS = "elhafez-license-signing-v1";
    private KeyStore keys;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad * 3, pad, pad);
        scroll.addView(body);
        setContentView(scroll);

        TextView title = new TextView(this);
        title.setText("إدارة تراخيص الحافظ");
        title.setTextSize(26);
        body.addView(title);
        try {
            keys = KeyStore.getInstance("AndroidKeyStore");
            keys.load(null);
            if (!keys.containsAlias(ALIAS)) {
                KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore");
                generator.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                    .setDigests(KeyProperties.DIGEST_SHA256).build());
                generator.generateKeyPair();
            }
        } catch (Exception error) {
            title.setText("تعذر تجهيز مفتاح التوقيع على هذا الجهاز");
            return;
        }

        EditText device = field(body, "رقم جهاز العميل", InputType.TYPE_CLASS_TEXT);
        EditText days = field(body, "عدد الأيام", InputType.TYPE_CLASS_NUMBER);
        days.setText("5");
        TextView result = new TextView(this);
        result.setTextIsSelectable(true);
        Button shareCode = button(body, "مشاركة كود الترخيص");
        shareCode.setEnabled(false);
        button(body, "إصدار أو تمديد الترخيص").setOnClickListener(view -> {
            result.setText("");
            shareCode.setEnabled(false);
            try {
                String id = device.getText().toString().trim().toLowerCase(Locale.ROOT);
                int count = Integer.parseInt(days.getText().toString().trim());
                if (!id.matches("[0-9a-f]{32}") || count < 1 || count > 36500) {
                    throw new IllegalArgumentException();
                }
                long now = System.currentTimeMillis();
                long currentExpiry = getPreferences(MODE_PRIVATE).getLong(id, 0);
                long expiry = Math.max(now, currentExpiry) + count * OfflineLicense.DAY;
                String code = OfflineLicense.issue((java.security.PrivateKey) keys.getKey(ALIAS, null), id, now, expiry);
                if (!getPreferences(MODE_PRIVATE).edit().putLong(id, expiry).commit()) {
                    throw new IllegalStateException();
                }
                result.setText("ينتهي في " + DateFormat.getDateTimeInstance().format(new Date(expiry)) + "\n\n" + code);
                shareCode.setOnClickListener(clicked -> share(code));
                shareCode.setEnabled(true);
            } catch (Exception error) {
                Toast.makeText(this, "راجع رقم الجهاز وعدد الأيام وحاول مرة أخرى", Toast.LENGTH_LONG).show();
            }
        });
        body.addView(result);
        button(body, "مشاركة المفتاح العام لتجهيز نسخة العميل").setOnClickListener(view -> {
            try {
                share(OfflineLicense.encode(keys.getCertificate(ALIAS).getPublicKey().getEncoded()));
            } catch (Exception error) {
                Toast.makeText(this, "تعذر قراءة المفتاح العام", Toast.LENGTH_LONG).show();
            }
        });
    }

    private EditText field(LinearLayout body, String label, int type) {
        EditText input = new EditText(this);
        input.setHint(label);
        input.setInputType(type);
        input.setSingleLine(true);
        body.addView(input);
        return input;
    }

    private Button button(LinearLayout body, String label) {
        Button button = new Button(this);
        button.setText(label);
        body.addView(button);
        return button;
    }

    private void share(String text) {
        Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain");
        intent.putExtra(Intent.EXTRA_TEXT, text);
        startActivity(Intent.createChooser(intent, "مشاركة"));
    }
}
