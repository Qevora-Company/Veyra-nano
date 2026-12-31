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
import android.graphics.Bitmap;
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
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

/** The live Veyra site in its own app, with the opening animation on top. */
public final class MainActivity extends Activity {
    private static final int GROUND = Color.rgb(10, 12, 15), LIGHT = Color.rgb(242, 243, 245);
    private static final int PICK = 1, SAVE = 2, MIC = 3;
    private static final String SPLASH = "https://appassets.androidplatform.net/assets/splash.html";

    private FrameLayout root, holder;
    private WebView site, splash;
    private boolean modern = true, splashLoaded, siteReady, siteFailed, light;
    private String trouble, waitingCode;
    private ValueCallback<Uri[]> picking;
    private PermissionRequest asking;
    private byte[] saving;
    private final Runnable again = () -> { if (trouble != null && !isDestroyed()) site.loadUrl(Rules.SITE + "/chat"); };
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
        play();
        paint();
        if (state == null || site.restoreState(state) == null) site.loadUrl(Rules.SITE + "/chat");
        if (state == null) finishSignin(getIntent());
    }

    private static ViewGroup.LayoutParams fill() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    /** The site needs a browser part from late 2022 or newer. Phones normally update it by themselves. */
    private void checkBrowser() {
        PackageInfo part = WebViewCompat.getCurrentWebViewPackage(this);
        if (part == null || part.versionName == null) return;
        try { modern = Integer.parseInt(part.versionName.split("\\.")[0]) >= 108; } catch (NumberFormatException e) { return; }
        if (modern) return;
        new AlertDialog.Builder(this).setTitle("Update needed").setMessage("Veyra needs a newer version of Android System WebView to look and work right.")
            .setPositiveButton("Update", (d, w) -> browse(Uri.parse("https://play.google.com/store/apps/details?id=" + part.packageName)))
            .setNegativeButton("Not now", null).show();
    }

    /* The opening */
    @SuppressLint("SetJavaScriptEnabled") private void play() {
        if (!modern) return;
        splashLoaded = false;
        final WebView own = splash = new WebView(this);
        own.setBackgroundColor(Color.TRANSPARENT);
        own.setOverScrollMode(View.OVER_SCROLL_NEVER);
        own.getSettings().setJavaScriptEnabled(true);
        own.getSettings().setAllowFileAccess(false);
        own.getSettings().setTextZoom(100);
        final WebViewAssetLoader files = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        own.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return files.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
            @Override public void onPageFinished(WebView v, String url) { if (own == splash) { splashLoaded = true; tellSplash(); } }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (own == splash) splash = null; drop(own); return true; }
        });
        own.setWebChromeClient(new WebChromeClient() {
            @Override public void onReceivedTitle(WebView v, String title) {
                if (own != splash) return;
                if ("done".equals(title)) { splash = null; drop(own); paint(); site.requestFocus(); }
                else if (title.startsWith("retry")) { trouble = null; site.loadUrl(Rules.SITE + "/chat"); }
            }
        });
        root.addView(own, fill());
        own.loadUrl(SPLASH);
    }

    private void drop(WebView view) { root.removeView(view); view.destroy(); }

    private void tellSplash() {
        if (splash == null || !splashLoaded) return;
        if (trouble != null) splash.evaluateJavascript("veyraFail(" + JSONObject.quote(trouble) + ")", null);
        else if (siteReady) splash.evaluateJavascript("veyraReady()", null);
    }

    /** Matches the bars around the chat to its light or dark theme. The opening is always dark. */
    private void paint() {
        boolean bright = light && splash == null;
        root.setBackgroundColor(light ? LIGHT : GROUND);
        if (Build.VERSION.SDK_INT >= 30) {
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(bright ? flags : 0, flags);
            if (Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(Color.TRANSPARENT); getWindow().setNavigationBarColor(Color.TRANSPARENT); }
        }
    }

    /* The site */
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
            WebViewCompat.addWebMessageListener(view, "veyraApp", ours, (v, message, origin, mainFrame, reply) -> { if (mainFrame) hear(message.getData()); });
            WebViewCompat.addDocumentStartJavaScript(view, read("bridge.js"), ours);
        }
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return r.isForMainFrame() && !follow(r.getUrl()); }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) { siteFailed = false; siteReady = false; }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (!r.isForMainFrame()) return;
                siteFailed = true;
                trouble = "Can’t reach Veyra. Check your internet connection.";
                if (splash == null) { play(); paint(); } else tellSplash();
                // Come back by itself once the internet does.
                root.removeCallbacks(again);
                root.postDelayed(again, 5000);
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (siteFailed) return;
                trouble = null;
                siteReady = true;
                tellSplash();
                CookieManager.getInstance().flush();
                if (waitingCode != null && url.startsWith(Rules.SITE + "/")) { String c = waitingCode; waitingCode = null; exchange(c); }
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

    /** Decides where a link goes. Returns true when the app itself may load it. */
    private boolean follow(Uri url) {
        switch (Rules.where(url.toString())) {
            case APP: return true;
            case SIGNIN: startSignin(); return false;
            case BROWSER: browse(url); return false;
            default: return false;
        }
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
                case "theme": light = "light".equals(m.getString("value")); paint(); break;
                case "save": save(m.getString("name"), m.getString("mime"), m.getString("data")); break;
                case "speak": speak(m.getInt("id"), m.getString("text"), m.optString("lang", "en-US")); break;
                case "hush": if (voice != null) voice.stop(); break;
                default:
            }
        } catch (Exception e) { toast("That didn’t work. Please try again."); }
    }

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
        String at = site.getUrl();
        if (siteReady && at != null && at.startsWith(Rules.SITE + "/")) exchange(code);
        else { waitingCode = code; if (siteReady) site.loadUrl(Rules.SITE + "/chat"); }
    }

    private void exchange(String code) {
        String verifier = kept().getString("verifier", "");
        kept().edit().clear().apply();
        String body = "{\"code\":\"" + code + "\",\"verifier\":\"" + verifier + "\"}";
        site.evaluateJavascript("fetch('/api/app/session',{method:'POST',headers:{'content-type':'application/json'},body:" + JSONObject.quote(body)
            + "}).then(r=>{if(!r.ok)throw 0;location.href='/chat'}).catch(()=>alert('Sign-in did not finish. Please try again.'))", null);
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
        if (splash == null && site.canGoBack()) site.goBack(); else moveTaskToBack(true);
    }

    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); site.saveState(state); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    @Override protected void onDestroy() {
        root.removeCallbacks(again);
        if (voice != null) voice.shutdown();
        if (splash != null) { WebView own = splash; splash = null; drop(own); }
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
