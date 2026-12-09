package com.reppy.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

    private static final int REQ_CAMERA = 1001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 1) 运行时相机权限：打包后 WebView 取流必须先有系统授权
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }

        WebView web = this.getBridge().getWebView();
        // 摄像头/音频在无用户手势时也允许播放（训练中连续播报需要）
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        // 原生屏幕常亮接口：JS 调 window.AndroidKeepAwake.setKeepAwake(true/false)
        web.addJavascriptInterface(new KeepAwakeBridge(), "AndroidKeepAwake");

        // 2) getUserMedia 授权：默认 WebView 会拒绝 RESOURCE_VIDEO_CAPTURE，导致打包后黑屏
        web.setWebChromeClient(new BridgeWebChromeClient(this.getBridge()) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    try {
                        request.grant(request.getResources());
                    } catch (Exception e) {
                        request.deny();
                    }
                });
            }
        });
    }

    /** 训练态屏幕常亮（原生 FLAG_KEEP_SCREEN_ON，不依赖第三方插件） */
    public class KeepAwakeBridge {
        @JavascriptInterface
        public void setKeepAwake(final boolean on) {
            runOnUiThread(() -> {
                if (on) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public boolean isKeepAwake() {
            return (getWindow().getAttributes().flags
                    & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
        }
    }
}
