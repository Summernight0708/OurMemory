package cn.ourmemory.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.LinkedHashSet;

public final class MainActivity extends Activity {
    private static final int PICK_FILES = 100;
    private static final int PAPER = Color.rgb(255, 249, 246);
    private WebView web;
    private View connectionError;
    private ValueCallback<Uri[]> chooser;
    private Uri origin;
    private String retryUrl;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        origin = Uri.parse(getString(R.string.ourmemory_origin));
        retryUrl = origin.toString();
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(PAPER);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        web = new WebView(this);
        web.setBackgroundColor(PAPER);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " OurMemoryAndroid/1.0.2");
        if (Build.VERSION.SDK_INT >= 33) web.getSettings().setAlgorithmicDarkeningAllowed(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isOurMemory(request.getUrl());
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame() || !isOurMemory(request.getUrl())) return;
                retryUrl = request.getUrl().toString();
                connectionError.setVisibility(View.VISIBLE);
            }

            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (isOurMemory(Uri.parse(error.getUrl()))) connectionError.setVisibility(View.VISIBLE);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                LinkedHashSet<String> types = acceptedTypes(params);
                boolean multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                boolean photosAndVideos = types.contains("image/*") && types.stream().anyMatch(type -> type.startsWith("video/"));
                if (Build.VERSION.SDK_INT >= 33 && photosAndVideos) {
                    Intent media = new Intent(MediaStore.ACTION_PICK_IMAGES);
                    if (multiple) media.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(30, MediaStore.getPickImagesMaxLimit()));
                    if (launchPicker(media)) return true;
                }
                if (!launchPicker(documentPicker(types, multiple)) && !launchPicker(params.createIntent())) {
                    chooser = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "无法打开文件选择器。", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        frame.addView(web);
        connectionError = createConnectionError();
        frame.addView(connectionError, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        if (state == null || web.restoreState(state) == null) web.loadUrl(retryUrl);
    }

    private boolean isOurMemory(Uri uri) {
        return "https".equals(uri.getScheme()) && origin.getHost().equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null;
    }

    private boolean launchPicker(Intent intent) {
        try {
            startActivityForResult(intent, PICK_FILES);
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            return false;
        }
    }

    private LinkedHashSet<String> acceptedTypes(WebChromeClient.FileChooserParams params) {
        LinkedHashSet<String> types = new LinkedHashSet<>();
        for (String entry : params.getAcceptTypes()) {
            for (String accepted : entry.split(",")) {
                String type = accepted.trim().toLowerCase(java.util.Locale.ROOT);
                if (type.startsWith(".")) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
                if (type != null && type.contains("/")) types.add(type);
            }
        }
        return types;
    }

    private Intent documentPicker(LinkedHashSet<String> types, boolean multiple) {
        boolean images = types.contains("image/*") && types.stream().allMatch(type -> type.startsWith("image/"));
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        picker.setType(images ? "image/*" : types.size() == 1 ? types.iterator().next() : "*/*");
        if (!images && types.size() > 1) picker.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        if (multiple) {
            picker.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        return picker;
    }

    private View createConnectionError() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(32, 24, 32, 24);
        panel.setBackgroundColor(PAPER);
        panel.setVisibility(View.GONE);
        TextView message = new TextView(this);
        message.setText("暂时无法连接 OurMemory\n请确认 EasyTier 已连接，且笔记本上的网站正在运行。");
        message.setGravity(Gravity.CENTER);
        message.setTextSize(16);
        Button retry = new Button(this);
        retry.setText("重新连接");
        retry.setOnClickListener(view -> {
            panel.setVisibility(View.GONE);
            web.loadUrl(retryUrl);
        });
        panel.addView(message);
        panel.addView(retry);
        return panel;
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FILES || chooser == null) return;
        ValueCallback<Uri[]> callback = chooser;
        chooser = null;
        if (resultCode != RESULT_OK) {
            callback.onReceiveValue(null);
            return;
        }
        LinkedHashSet<Uri> selected = new LinkedHashSet<>();
        Uri single = data == null ? null : data.getData();
        if (single != null && "content".equals(single.getScheme())) selected.add(single);
        ClipData clip = data == null ? null : data.getClipData();
        if (clip != null) {
            for (int index = 0; index < clip.getItemCount(); index++) {
                Uri uri = clip.getItemAt(index).getUri();
                if (uri != null && "content".equals(uri.getScheme())) selected.add(uri);
            }
        }
        if (selected.isEmpty()) Toast.makeText(this, "未能读取所选文件，请重新选择。", Toast.LENGTH_SHORT).show();
        callback.onReceiveValue(selected.isEmpty() ? null : selected.toArray(new Uri[0]));
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override protected void onDestroy() {
        if (chooser != null) chooser.onReceiveValue(null);
        ((FrameLayout) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (connectionError.getVisibility() == View.GONE && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
