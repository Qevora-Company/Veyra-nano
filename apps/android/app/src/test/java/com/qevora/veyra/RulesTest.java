package com.qevora.veyra;

import static org.junit.Assert.*;
import org.junit.Test;

public class RulesTest {
    @Test public void siteAndEmailCheckStayInTheApp() {
        for (String p : new String[] {"/chat", "/projects", "/auth/email", "/verify-email?state=x"}) assertEquals(Rules.Place.APP, Rules.where(Rules.SITE + p));
        assertEquals(Rules.Place.APP, Rules.where("https://team.cloudflareaccess.com/cdn-cgi/access/login"));
    }
    @Test public void googleAndGithubGoToTheBrowser() {
        assertEquals(Rules.Place.SIGNIN, Rules.where(Rules.SITE + "/auth/google"));
        assertEquals(Rules.Place.SIGNIN, Rules.where(Rules.SITE + "/auth/github"));
    }
    @Test public void otherAddresses() {
        for (String u : new String[] {"https://example.com/", Rules.SITE + ".evil.example/chat", "https://cloudflareaccess.com.evil.example/", "https://x@" + Rules.SITE.substring(8) + "/", "https://example.com/a|b"})
            assertEquals(u, Rules.Place.BROWSER, Rules.where(u));
        for (String u : new String[] {"file:///etc/hosts", "javascript:alert(1)", "intent://x#Intent;end", "content://a/b", "nonsense"})
            assertEquals(u, Rules.Place.NOWHERE, Rules.where(u));
    }
    @Test public void signinCarriesOnlyAHash() { // Example from RFC 7636, appendix B.
        assertEquals(Rules.SITE + "/app/signin?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", Rules.signinUrl("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
    }
    @Test public void codes() { assertTrue(Rules.goodCode("abcdefghijklmnop1234")); assertFalse(Rules.goodCode("a\"b")); assertFalse(Rules.goodCode(null)); }
}
