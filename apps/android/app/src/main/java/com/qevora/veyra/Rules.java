package com.qevora.veyra;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/** Which addresses open in the browser, and the sign-in hand-off. */
final class Rules {
    static final String SITE = "https://qevora-veyra.boykamel8989.workers.dev";

    private Rules() {}

    /** The app never leaves its own page, so every web link goes to the browser. */
    static boolean opensInBrowser(String address) { return address != null && address.matches("(?i)(https?|mailto):.+"); }

    static String signinUrl(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return SITE + "/app/signin?challenge=" + Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    static boolean goodCode(String code) { return code != null && code.matches("[\\w-]{16,200}"); }
}
