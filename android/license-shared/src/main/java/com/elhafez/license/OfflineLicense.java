package com.elhafez.license;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import android.util.Base64;

public final class OfflineLicense {
    private static final String FORMAT = "ELHAFEZ-ACCOUNTING-1";
    public static final long DAY = 86_400_000L;

    private OfflineLicense() {}

    public static String encode(byte[] data) {
        return Base64.encodeToString(data, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static byte[] decode(String value) {
        return Base64.decode(value, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    public static PublicKey publicKey(String encoded) throws Exception {
        return KeyFactory.getInstance("EC").generatePublic(
            new X509EncodedKeySpec(decode(encoded)));
    }

    public static String issue(PrivateKey key, String device, long issued, long expires) throws Exception {
        if (!device.matches("[0-9a-f]{32}") || issued <= 0 || expires <= issued) {
            throw new IllegalArgumentException("Invalid license parameters");
        }
        String payload = FORMAT + ":" + device + ":" + issued + ":" + expires;
        byte[] bytes = payload.getBytes(StandardCharsets.US_ASCII);
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(key);
        signer.update(bytes);
        return encode(bytes) + "." + encode(signer.sign());
    }

    public static long expiration(PublicKey key, String token, String device, long now) throws Exception {
        if (token == null || token.length() > 512) throw new IllegalArgumentException();
        String[] parts = token.trim().split("\\.", -1);
        if (parts.length != 2) throw new IllegalArgumentException();
        byte[] payload = decode(parts[0]);
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(key);
        verifier.update(payload);
        if (!verifier.verify(decode(parts[1]))) throw new IllegalArgumentException();
        String[] fields = new String(payload, StandardCharsets.US_ASCII).split(":", -1);
        if (fields.length != 4 || !FORMAT.equals(fields[0]) || !device.equals(fields[1])) {
            throw new IllegalArgumentException();
        }
        long issued = Long.parseLong(fields[2]);
        long expires = Long.parseLong(fields[3]);
        if (issued <= 0 || issued > now + 300_000L || expires <= issued) throw new IllegalArgumentException();
        return expires;
    }
}
