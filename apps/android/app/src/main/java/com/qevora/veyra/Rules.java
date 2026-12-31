package com.qevora.veyra;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/** Which addresses open in the app, which open in the browser, and the sign-in hand-off. */
final class Rules {
    static final String SITE = "https://qevora-veyra.boykamel8989.workers.dev";

    enum Place { APP, SIGNIN, BROWSER, NOWHERE }

    private Rules() {}

    static Place where(String address) {
        URI url;
        try { url = new URI(address); } catch (Exception e) {
            // Browsers accept addresses that java.net.URI refuses. Those never belong to the app.
            return address != null && address.startsWith("https://") ? Place.BROWSER : Place.NOWHERE;
        }
        String scheme = url.getScheme(), host = url.getHost();
        if (scheme == null) return Place.NOWHERE;
        if (scheme.equals("https") && host != null && url.getUserInfo() == null && url.getPort() == -1) {
            if (SITE.equals("https://" + host)) {
                String path = url.getPath() == null ? "" : url.getPath();
                return path.matches("/auth/(google|github)/?") ? Place.SIGNIN : Place.APP;
            }
            // Email sign-in checks the address on Cloudflare Access, which works inside the app.
            if (host.endsWith(".cloudflareaccess.com")) return Place.APP;
        }
        return scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") ? Place.BROWSER : Place.NOWHERE;
    }

    static String signinUrl(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return SITE + "/app/signin?challenge=" + Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    static boolean goodCode(String code) { return code != null && code.matches("[\\w-]{16,200}"); }
}
