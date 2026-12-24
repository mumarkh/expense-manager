package io.github.mumarkh.expensemanager;

import android.app.KeyguardManager;
import android.content.Context;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * App lock, with the phone's own lock: fingerprint, face, PIN, pattern or password.
 * The app never sees any of these. Android only tells it whether the check passed.
 *
 * status(): { available } is false when the phone has no screen lock.
 * unlock({ title }): { ok } after Android's screen closes.
 * hide({ on }): blanks the app in the recent apps list, which also blocks screenshots.
 */
@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        JSObject ret = new JSObject();
        ret.put("available", keyguard != null && keyguard.isDeviceSecure());
        call.resolve(ret);
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        String title = call.getString("title", "Unlock");
        getActivity().runOnUiThread(() -> {
            try {
                BiometricPrompt prompt = new BiometricPrompt(
                    getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            answer(call, true);
                        }

                        // Cancelled, or too many tries. A single finger that does not match keeps the screen open.
                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence message) {
                            answer(call, false);
                        }
                    }
                );
                prompt.authenticate(
                    new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL)
                        .setConfirmationRequired(false)
                        .build()
                );
            } catch (RuntimeException e) {
                call.reject("the phone's lock could not be opened");
            }
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }

    private void answer(PluginCall call, boolean ok) {
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }
}
