package com.qevora.veyra;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

/**
 * The Veyra app. Its screens come from inside the app, its chats are kept and searched by a small
 * Qore program, and answers come from the Veyra server.
 */
public final class MainActivity extends Activity {
    private static final int GROUND = Color.rgb(8, 9, 12), LIGHT = Color.rgb(238, 240, 244);
    private static final int PICK = 1, SAVE = 2, MIC = 3;
    // The app's own files sit at the site's address, so the page may talk to the server directly.
    private static final String HOME = Rules.SITE + "/native/index.html";

    private FrameLayout root, holder;
    private WebView site;
    private boolean loaded, light;
    private String waitingCode;
    private Core core;
    private JavaScriptReplyProxy page;
    private ValueCallback<Uri[]> picking;
    private PermissionRequest asking;
    private byte[] saving;
    private TextToSpeech voice;
    private boolean voiceReady;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        holder = new FrameLayout(this);
        root.addView(holder, fill());
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            // Keep the chat clear of the system bars, the camera cut-out and the keyboard.
            root.setOnApplyWindowInsetsListener((v, all) -> {
                Insets i = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                holder.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        checkBrowser();
        site = makeSite();
        holder.addView(site, fill());
        core = new Core(new File(getApplicationInfo().nativeLibraryDir, "libveyracore.so"), new File(getFilesDir(), "chats"), this::tell);
        paint();
        site.loadUrl(HOME);
        if (state == null) finishSignin(getIntent());
    }

    private static ViewGroup.LayoutParams fill() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    /** The app needs a browser part from early 2023 or newer. Phones normally update it by themselves. */
    private void checkBrowser() {
        PackageInfo part = WebViewCompat.getCurrentWebViewPackage(this);
        if (part == null || part.versionName == null) return;
        try { if (Integer.parseInt(part.versionName.split("\\.")[0]) >= 111) return; } catch (NumberFormatException e) { return; }
        new AlertDialog.Builder(this).setTitle("Update needed").setMessage("Veyra needs a newer version of Android System WebView to look and work right.")
            .setPositiveButton("Update", (d, w) -> browse(Uri.parse("https://play.google.com/store/apps/details?id=" + part.packageName)))
            .setNegativeButton("Not now", null).show();
    }

    /** Matches the bars around the chat to its light or dark theme. */
    private void paint() {
        root.setBackgroundColor(light ? LIGHT : GROUND);
        if (Build.VERSION.SDK_INT >= 30) {
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(light ? flags : 0, flags);
            if (Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(Color.TRANSPARENT); getWindow().setNavigationBarColor(Color.TRANSPARENT); }
        }
    }

    /* The page */
    @SuppressLint("SetJavaScriptEnabled") private WebView makeSite() {
        final WebView view = new WebView(this);
        view.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " VeyraApp/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        Set<String> ours = Collections.singleton(Rules.SITE);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(view, "veyraApp", ours, (v, message, origin, mainFrame, reply) -> { if (mainFrame) { page = reply; hear(message.getData()); } });
            WebViewCompat.addDocumentStartJavaScript(view, "window.veyraVersion='" + BuildConfig.VERSION_NAME + "';" + read("bridge.js"), ours);
        }
        final WebViewAssetLoader files = new WebViewAssetLoader.Builder().setDomain(Uri.parse(Rules.SITE).getHost())
            .addPathHandler("/native/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return files.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return r.isForMainFrame() && !follow(r.getUrl()); }
            @Override public void onPageFinished(WebView v, String url) {
                loaded = true;
                CookieManager.getInstance().flush();
                if (waitingCode != null) { String c = waitingCode; waitingCode = null; exchange(c); }
            }
            // Android may stop the page's process to free memory. Start again instead of crashing.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { holder.removeView(v); v.destroy(); recreate(); return true; }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams params) {
                if (picking != null) picking.onReceiveValue(null);
                picking = done;
                try { startActivityForResult(params.createIntent(), PICK); return true; }
                catch (ActivityNotFoundException e) { picking = null; toast("No app here can pick files."); return false; }
            }
            @Override public void onPermissionRequest(PermissionRequest r) {
                boolean mic = r.getResources().length == 1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r.getResources()[0]);
                if (!mic || !(Rules.SITE + "/").equals(r.getOrigin().toString())) { r.deny(); return; }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { r.grant(r.getResources()); return; }
                if (asking != null) asking.deny();
                asking = r;
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, MIC);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (asking == r) asking = null; }
        });
        return view;
    }

    /** Links in answers open in the browser. The app itself never leaves its own page. */
    private boolean follow(Uri url) {
        if (HOME.equals(url.toString())) return true;
        if (Rules.opensInBrowser(url.toString())) browse(url);
        return false;
    }

    private void browse(Uri url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException e) { toast("No app here can open that link."); }
    }

    /* Messages from bridge.js, which only runs on our own site */
    private void hear(String text) {
        try {
            JSONObject m = new JSONObject(text);
            switch (m.getString("type")) {
                case "core": core.ask(m.getString("line")); break;
                case "signin": startSignin(); break;
                case "theme": light = "light".equals(m.getString("value")); paint(); break;
                case "save": save(m.getString("name"), m.getString("mime"), m.getString("data")); break;
                case "speak": speak(m.getInt("id"), m.getString("text"), m.optString("lang", "en-US")); break;
                case "hush": if (voice != null) voice.stop(); break;
                default:
            }
        } catch (Exception e) { toast("That didn’t work. Please try again."); }
    }

    /** Sends one line of JSON to the page. */
    private void tell(String line) { runOnUiThread(() -> { if (page != null && !isDestroyed()) page.postMessage(line); }); }

    private void save(String name, String mime, String data) {
        saving = Base64.decode(data, Base64.DEFAULT);
        Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime.isEmpty() ? "application/octet-stream" : mime.split(";")[0]).putExtra(Intent.EXTRA_TITLE, name);
        try { startActivityForResult(pick, SAVE); } catch (ActivityNotFoundException e) { saving = null; toast("No app here can save files."); }
    }

    /** Reads replies aloud with the phone's voice, which web pages inside apps can't reach themselves. */
    private void speak(int id, String text, String lang) {
        if (voice == null) {
            voice = new TextToSpeech(this, status -> { voiceReady = status == TextToSpeech.SUCCESS; say(id, text, lang); });
            voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String u) { spoken(u, "start"); }
                @Override public void onDone(String u) { spoken(u, "end"); }
                @Override public void onError(String u) { spoken(u, "error"); }
                @Override public void onStop(String u, boolean interrupted) { spoken(u, "end"); }
            });
        } else say(id, text, lang);
    }

    private void say(int id, String text, String lang) {
        if (voiceReady) {
            if (voice.setLanguage(Locale.forLanguageTag(lang)) < 0) voice.setLanguage(Locale.getDefault());
            if (voice.speak(text, TextToSpeech.QUEUE_ADD, null, String.valueOf(id)) == TextToSpeech.SUCCESS) return;
        }
        spoken(String.valueOf(id), "error");
    }

    private void spoken(String id, String what) {
        runOnUiThread(() -> { if (!isDestroyed()) site.evaluateJavascript("window.veyraSpoken&&veyraSpoken(" + Integer.parseInt(id) + ",'" + what + "')", null); });
    }

    /* Sign-in happens in the real browser, because Google refuses it inside app windows.
       The code that comes back only works together with the verifier kept here. */
    private SharedPreferences kept() { return getSharedPreferences("signin", MODE_PRIVATE); }

    private void startSignin() {
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        String verifier = Base64.encodeToString(random, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        // Kept on disk because Android may close the app while the browser is open.
        kept().edit().putString("verifier", verifier).commit();
        browse(Uri.parse(Rules.signinUrl(verifier)));
    }

    private void finishSignin(Intent intent) {
        Uri link = intent == null ? null : intent.getData();
        if (link == null || !"veyra".equals(link.getScheme()) || !"signin".equals(link.getHost())) return;
        intent.setData(null);
        String code = link.getQueryParameter("code");
        if (!Rules.goodCode(code) || !kept().contains("verifier")) return;
        if (loaded) exchange(code); else waitingCode = code;
    }

    private void exchange(String code) {
        String verifier = kept().getString("verifier", "");
        kept().edit().clear().apply();
        String body = "{\"code\":\"" + code + "\",\"verifier\":\"" + verifier + "\"}";
        site.evaluateJavascript("fetch('/api/app/session',{method:'POST',headers:{'content-type':'application/json'},body:" + JSONObject.quote(body)
            + "}).then(r=>r.ok,()=>false).then(ok=>veyraApp.onmessage({data:JSON.stringify({event:ok?'signed-in':'signin-failed'})}))", null);
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); finishSignin(intent); }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK && picking != null) {
            picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picking = null;
        } else if (request == SAVE) {
            byte[] bytes = saving;
            saving = null;
            if (result != RESULT_OK || data == null || data.getData() == null) return;
            if (bytes == null) { toast("Couldn’t save the file. Please try again."); return; }
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) { out.write(bytes); toast("Saved"); }
            catch (Exception e) { toast("Couldn’t save the file."); }
        }
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        if (request != MIC || asking == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) asking.grant(asking.getResources());
        else asking.deny();
        asking = null;
    }

    @SuppressLint("GestureBackNavigation") @Override public void onBackPressed() {
        site.evaluateJavascript("window.veyraBack?veyraBack():false", closed -> { if (!"true".equals(closed)) moveTaskToBack(true); });
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    @Override protected void onDestroy() {
        core.stop();
        if (voice != null) voice.shutdown();
        if (site.getParent() != null) { holder.removeView(site); site.destroy(); }
        super.onDestroy();
    }

    private String read(String asset) {
        try (InputStream in = getAssets().open(asset); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] part = new byte[8192];
            for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (java.io.IOException e) { throw new IllegalStateException(e); }
    }

    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show(); }
}
