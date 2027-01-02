package com.qevora.veyra;

import static org.junit.Assert.*;
import org.junit.Test;

public class RulesTest {
    @Test public void webLinksOpenInTheBrowserAndNothingElseDoes() {
        for (String u : new String[] {"https://example.com/", Rules.SITE + "/chat", "https://example.com/a|b", "mailto:a@b.co"}) assertTrue(u, Rules.opensInBrowser(u));
        for (String u : new String[] {"file:///etc/hosts", "javascript:alert(1)", "intent://x#Intent;end", "content://a/b", "nonsense", null}) assertFalse(u, Rules.opensInBrowser(u));
    }
    @Test public void signinCarriesOnlyAHash() { // Example from RFC 7636, appendix B.
        assertEquals(Rules.SITE + "/app/signin?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", Rules.signinUrl("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
    }
    @Test public void codes() { assertTrue(Rules.goodCode("abcdefghijklmnop1234")); assertFalse(Rules.goodCode("a\"b")); assertFalse(Rules.goodCode(null)); }
}
